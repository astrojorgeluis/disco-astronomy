"""Revision-checked, native-resolution FITS export of a viewer snapshot."""

from __future__ import annotations

import io
import os
from pathlib import Path

import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from disco.core.units import header_frequency
from disco.server.jobs import _lock
from disco.server.pyramid import resolve_array
from disco.server.session import store

router = APIRouter(prefix="/api/v2/exports", tags=["exports"])


class ExportSnapshot(BaseModel):
    image_id: str
    product: str = "data"
    source_revision: float
    run_id: str | None = None
    scope: str = "visible"
    bounds: list[int] | None = Field(default=None, min_length=4, max_length=4)


def validate_snapshot(p):
    image = store.images.get(p.image_id)
    if image is None or image.created_at != p.source_revision:
        raise HTTPException(409, "The source changed. Capture a new export snapshot.")
    fingerprint = getattr(image.data, "file_revision", None)
    if fingerprint:
        try:
            stat = os.stat(image.path)
            current = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)
        except OSError:
            raise HTTPException(409, "The source file is missing. Reopen the image before exporting.")
        if current != fingerprint:
            raise HTTPException(409, "The source file changed on disk. Reopen it before exporting.")
    if p.product != "data" and (not image.analysis or image.analysis["id"] != p.run_id):
        raise HTTPException(409, "The analysis changed. Capture a new export snapshot.")
    if p.scope not in ("visible", "full"):
        raise HTTPException(422, "Export scope must be visible or full")
    return image


@router.post("/validate")
def validate(p: ExportSnapshot):
    with _lock:
        validate_snapshot(p)
    return {"valid": True}


@router.post("/fits")
def export_fits(p: ExportSnapshot):
    with _lock:
        image = validate_snapshot(p)
        source = resolve_array(image, p.product)
        metadata = image.product_metadata.get(p.product)
        original_header = image.header.copy()
        filename = image.filename
        if p.scope == "full" and p.product == "data":
            return FileResponse(image.path, media_type="application/fits", filename=filename)
        ny, nx = source.shape
        if p.scope == "full":
            x0, y0, x1, y1 = 0, 0, nx, ny
        else:
            if p.bounds is None:
                raise HTTPException(422, "Visible export requires pixel bounds")
            x0, y0, x1, y1 = p.bounds
            x0, y0, x1, y1 = max(0, x0), max(0, y0), min(nx, x1), min(ny, y1)
            if x1 <= x0 or y1 <= y0:
                raise HTTPException(422, "The visible field does not intersect the image")
    # The array reference and metadata belong to this immutable source/run.
    if p.product == "data":
        # Read the native section: retain the source unit, including Jy/beam.
        with fits.open(image.path, memmap=False) as hdul:
            hdu = hdul[getattr(source, "hdu", 0)]
            original_header = hdu.header.copy()
            key = (0,) * (len(hdu.shape) - 2) + (slice(y0, y1), slice(x0, x1))
            data = np.array(hdu.section[key], copy=True)
    else:
        data = np.asarray(source[y0:y1, x0:x1], dtype=np.float32)
    if p.product == "data":
        try:
            full_wcs = WCS(original_header, fix=False)
            wcs = full_wcs.celestial if full_wcs.has_celestial else full_wcs.sub([1, 2])
            header = wcs.slice((slice(y0, y1), slice(x0, x1))).to_header(relax=True)
        except (ValueError, TypeError):
            header = fits.Header()
        if not header:
            header = original_header.copy()
            for axis, offset in ((1, x0), (2, y0)):
                if f"CRPIX{axis}" in header:
                    header[f"CRPIX{axis}"] -= offset
        # Astropy sections are already physically scaled; never scale them twice.
        for key in ("BSCALE", "BZERO", "BLANK"):
            header.remove(key, ignore_missing=True)
        for key in ("BUNIT", "BMAJ", "BMIN", "BPA", "RESTFRQ", "RESTFREQ", "OBJECT", "TELESCOP", "INSTRUME"):
            if key in original_header:
                header[key] = original_header[key]
        frequency, _ = header_frequency(original_header)
        if frequency:
            header["HIERARCH DISCO FREQUENCY"] = (frequency, "Hz")
    else:
        if not metadata:
            raise HTTPException(409, "Product calibration is unavailable")
        header = fits.Header()
        header["BUNIT"] = metadata["unit"]
        names = ("RADIUS", "AZIMUTH") if metadata["frame"] == "polar" else ("DISKMIN", "DISKMAJ")
        for axis, (description, offset) in enumerate(zip(metadata["axes"], (x0, y0)), 1):
            header[f"CTYPE{axis}"] = names[axis - 1]
            header[f"CUNIT{axis}"] = description["unit"]
            header[f"CRPIX{axis}"] = description["reference_pixel"] + 1 - offset
            header[f"CRVAL{axis}"] = description["reference_value"]
            header[f"CDELT{axis}"] = description["increment"]
        header["DISCORUN"] = p.run_id
        for key in ("cx", "cy", "pa", "incl"):
            header["HIERARCH DISCO " + key.upper()] = metadata["disk"][key]
        for key in ("BMAJ", "BMIN", "BPA"):
            if key in original_header:
                header["HIERARCH DISCO ORIGINAL " + key] = original_header[key]
    header["DISCOPRD"] = p.product
    header["HIERARCH DISCO CROP X0"] = x0
    header["HIERARCH DISCO CROP Y0"] = y0
    header.add_history("DISCO source: " + filename)
    stream = io.BytesIO()
    fits.PrimaryHDU(data, header).writeto(stream)
    # Check again after I/O; an obsolete request never downloads another run.
    with _lock:
        validate_snapshot(p)
    output = Path(filename).stem + "_" + p.product + ("_visible" if p.scope == "visible" else "") + ".fits"
    return Response(
        stream.getvalue(),
        media_type="application/fits",
        headers={"Content-Disposition": f'attachment; filename="{output}"'},
    )
