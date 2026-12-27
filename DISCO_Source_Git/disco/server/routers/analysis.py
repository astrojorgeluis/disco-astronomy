"""Analysis pipeline and region statistics."""

from __future__ import annotations

import io

import numpy as np
from astropy.io import fits
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response
from scipy.optimize import minimize

from disco.core.optimization import geometric_loss
from disco.core.profiles import run_measured_analysis
from disco.server.schemas import OptimizeParams, PipelineParams, RegionStatsParams
from disco.server.session import store

router = APIRouter(tags=["analysis"])


def _resolve(image_id=None):
    if image_id:
        if image_id not in store.images:
            raise HTTPException(404, "Image not found")
        return store.images[image_id]
    img = store.active()
    if not img:
        raise HTTPException(400, "No FITS data loaded.")
    return img


@router.post("/run_pipeline")
def run_pipeline(params: PipelineParams):
    """Run analysis. cx/cy are FITS array coords (origin bottom-left, y north)."""
    img = _resolve(params.image_id)
    fit_guesses = [g.model_dump() for g in params.fit_guesses] if params.fit_guesses else None
    out = run_measured_analysis(
        img.data,
        img.header,
        cx=params.cx,
        cy=params.cy,
        pa=params.pa,
        incl=params.incl,
        rout=params.rout,
        fit_rmin=params.fit_rmin,
        fit_rmax=params.fit_rmax,
        fov_arcsec=params.fov_arcsec,
        fit_components=params.fit_components,
        fit_guesses=fit_guesses,
        fit_baseline=params.fit_baseline,
        incl_err=params.incl_err,
        pa_err=params.pa_err,
        centre_err=params.centre_err,
    )
    img.results = out["results"]
    img.product_metadata = out["products"]
    img.extents = out["extents"]
    img.profile_data = out["profile"]
    img.geometry = out["geometry"]
    img.fit = out["fit"]
    img.params = {
        "cx": params.cx,
        "cy": params.cy,
        "pa": params.pa,
        "incl": params.incl,
        "rout": params.rout,
        "fit_rmin": params.fit_rmin,
        "fit_rmax": params.fit_rmax,
        "fit_components": params.fit_components,
        "fit_guesses": fit_guesses,
        "fit_baseline": params.fit_baseline,
    }
    # Drop stale tile pyramids so the next raster/tile fetch rebuilds from new results
    img.pyramid = None
    img.pyramid_stats = None
    store.log("run_pipeline", {"image_id": img.id, "params": img.params})

    # Lightweight PNG previews for backward-compatible clients
    from disco.server.render_utils import array_to_base64

    images = {
        "data": f"data:image/png;base64,{array_to_base64(out['results']['data'], cmap='inferno')}",
        "deproj": f"data:image/png;base64,{array_to_base64(out['results']['deproj'], cmap='inferno')}",
        "polar": f"data:image/png;base64,{array_to_base64(out['results']['polar'], cmap='inferno', stretch_val=0.1)}",
        "model": f"data:image/png;base64,{array_to_base64(out['results']['model'], cmap='inferno')}",
        "residuals": f"data:image/png;base64,{array_to_base64(out['results']['residuals'], cmap='magma', stretch_val=0.9)}",
    }
    return {
        "images": images,
        "profile": {
            "radius": out["profile"]["radius"],
            "intensity": out["profile"]["intensity"],
            "raw_intensity": out["profile"]["raw_intensity"],
        },
        "geometry": out["geometry"],
        "fit": out["fit"],
        "image_id": img.id,
    }


@router.post("/optimize_geometry")
def optimize_geometry(params: OptimizeParams):
    """Optimize incl/PA (and refine cx/cy). Coordinates are FITS array (origin lower-left)."""
    img = _resolve(params.image_id)
    data = img.data
    # Array-bottom coords from the API (no further flip)
    eff_cy = float(params.cy)
    eff_cx = float(params.cx)
    pixel_scale = float(img.pixel_scale) or 0.03

    # Sensible radial window when the client has not set one yet
    rout = max(float(params.rout), 0.05)
    fit_rmin = float(params.fit_rmin)
    fit_rmax = float(params.fit_rmax)
    if not (fit_rmax > fit_rmin > 0):
        fit_rmin = rout * 0.15
        fit_rmax = rout * 0.85

    search_rad = max(rout, fit_rmax)
    from disco.core.science import DiskFrame, sample_source

    frame = DiskFrame(img.header, eff_cx, eff_cy, params.incl, params.pa)
    pixel_scale = max(frame.scale, search_rad * 2.5 / 768)
    crop_rad = max(16, int(np.ceil(search_rad * 1.25 / pixel_scale)) + 8)
    axis = (np.arange(2 * crop_rad) - crop_rad) * pixel_scale
    west, north = np.meshgrid(axis, axis)
    px, py = frame.sky_to_pixels(-west, north)
    sampled = sample_source(data, px, py)
    if not np.isfinite(sampled).any() or np.nanstd(sampled) == 0:
        raise HTTPException(422, "The selected geometry window has no usable intensity structure.")
    dc = np.nan_to_num(sampled, nan=0, posinf=0, neginf=0)
    local_c_x = local_c_y = float(crop_rad)
    rmin_pix = fit_rmin / pixel_scale
    rmax_pix = fit_rmax / pixel_scale

    loss_args = (dc, local_c_x, local_c_y, crop_rad, rmin_pix, rmax_pix)
    best_guess = [float(params.incl), float(params.pa) % 180, 0.0, 0.0]
    min_loss = geometric_loss(best_guess, *loss_args, dim=120, order=1)

    # Coarse grid over inclination × PA
    for ti in range(5, 80, 5):
        for tp in range(0, 180, 10):
            loss_val = geometric_loss([ti, tp, 0.0, 0.0], *loss_args, dim=120, order=1)
            if loss_val < min_loss:
                min_loss = loss_val
                best_guess = [float(ti), float(tp), 0.0, 0.0]

    # Nelder-Mead ignores bounds — use L-BFGS-B so incl/PA/center stay physical
    res = minimize(
        geometric_loss,
        best_guess,
        args=(*loss_args, 360, 3),
        method="L-BFGS-B",
        bounds=[(0.0, 85.0), (0.0, 180.0), (-12.0, 12.0), (-12.0, 12.0)],
    )
    best_incl, best_pa, best_dcx, best_dcy = (float(v) for v in res.x)
    best_pa = best_pa % 180.0
    if best_pa < 0:
        best_pa += 180.0
    best_incl = float(np.clip(best_incl, 0.0, 85.0))
    out_cx, out_cy = frame.sky_to_pixels(-best_dcx * pixel_scale, best_dcy * pixel_scale)
    out_cx, out_cy = float(out_cx), float(out_cy)
    store.log(
        "optimize_geometry",
        {"incl": best_incl, "pa": best_pa, "cx": out_cx, "cy": out_cy, "success": bool(res.success)},
    )
    return {
        "optimized_incl": best_incl,
        "optimized_pa": best_pa,
        "optimized_cx": float(out_cx),
        "optimized_cy": float(out_cy),
    }


@router.post("/regions/stats")
def regions_stats(params: RegionStatsParams):
    from disco.server.routers.workspace import StatisticsRequest, statistics

    return statistics(
        StatisticsRequest(image_id=_resolve(params.image_id).id, product=params.product, region=params.region)
    )


@router.get("/download_fits")
def download_fits(type: str = "deproj", image_id: str | None = None):
    img = _resolve(image_id)
    if type == "data":
        return FileResponse(img.path, media_type="application/fits", filename=img.filename)
    if type not in img.results or type not in img.product_metadata:
        raise HTTPException(404, "Derived product is unavailable; deproject the image first.")
    data_to_save = img.results[type]
    descriptor = img.product_metadata[type]
    hdr = fits.Header()
    hdr["BUNIT"] = descriptor["unit"]
    for i, axis in enumerate(descriptor["axes"], 1):
        hdr[f"CTYPE{i}"] = (
            ["RADIUS", "AZIMUTH"][i - 1] if descriptor["frame"] == "polar" else ["DISKMIN", "DISKMAJ"][i - 1]
        )
        hdr[f"CUNIT{i}"] = axis["unit"]
        hdr[f"CRPIX{i}"] = axis["reference_pixel"] + 1
        hdr[f"CRVAL{i}"] = axis["reference_value"]
        hdr[f"CDELT{i}"] = axis["increment"]
    hdr["DISCOPRD"] = type
    hdr["DISCORUN"] = descriptor.get("run_id", "legacy")
    hdr.add_history("DISCO source: " + img.filename)
    saved_params = descriptor.get("params") or (img.analysis or {}).get("params", {})
    if "rout" in saved_params:
        hdr["HIERARCH DISCO ROUT"] = (saved_params["rout"], "Analysis radius in arcsec")
    for key, value in descriptor["disk"].items():
        if key in ("cx", "cy", "incl", "pa"):
            hdr["HIERARCH DISCO " + key.upper()] = value
    for key in ("BMAJ", "BMIN", "BPA"):
        if key in img.header:
            hdr["HIERARCH DISCO ORIGINAL " + key] = img.header[key]
    hdr["HISTORY"] = "Disk axes in arcsec; PA east of north; original beam is not the deprojected PSF."
    hdu = fits.PrimaryHDU(data=np.asarray(data_to_save, dtype=np.float32), header=hdr)
    buf = io.BytesIO()
    hdu.writeto(buf)
    buf.seek(0)
    return Response(
        content=buf.read(),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f"attachment; filename=result_{type}.fits"},
    )
