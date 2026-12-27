"""Versioned continuum API. Source files are always treated as read-only."""

from __future__ import annotations

import base64
import os
import threading
from pathlib import Path
from typing import Literal, Optional

import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from disco.core.fits_io import header_to_list, open_continuum, pixel_to_world_strings
from disco.core.science import analysis_state, source_descriptor
from disco.core.units import beam_info_from_header
from disco.server.pyramid import pyramid_meta, resolve_array
from disco.server.schemas import Guesses
from disco.server.session import ImageEntry, new_image_id, store

router = APIRouter(prefix="/api/v2", tags=["workspace"])


def resolve(image_id):
    image = store.images.get(image_id)
    if image is None:
        raise HTTPException(404, "Image not found")
    return image


class OpenImage(BaseModel):
    path: str
    image_id: str | None = None


@router.get("/files")
def files(path: str = "~"):
    folder = Path(path).expanduser().resolve()
    if not folder.is_dir():
        raise HTTPException(404, "Directory not found")
    try:
        entries = sorted(folder.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        return {
            "path": str(folder),
            "parent": str(folder.parent),
            "entries": [
                {
                    "name": p.name,
                    "path": str(p),
                    "directory": p.is_dir(),
                    "size": p.stat().st_size if p.is_file() else None,
                }
                for p in entries
                if not p.name.startswith(".")
                and (p.is_dir() or p.name.lower().endswith((".fits", ".fit", ".fts", ".fits.gz", ".fz")))
            ],
        }
    except OSError as exc:
        raise HTTPException(403, str(exc)) from exc


def _warm_network():
    from disco.core.cnn_inference import load_model

    try:
        load_model()
    except Exception:
        pass  # Find disk will report it when it is used.


@router.post("/images/open")
def open_image(params: OpenImage):
    try:
        loaded = open_continuum(os.path.expanduser(params.path))
    except (OSError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    image_id = params.image_id or new_image_id()
    ny, nx = loaded["shape"]
    entry = ImageEntry(
        id=image_id,
        filename=loaded["filename"],
        path=loaded["path"],
        data=loaded["data"],
        header=loaded["header"],
        pixel_scale=loaded["pixel_scale"],
        params=dict(
            cx=nx / 2, cy=ny / 2, incl=0, pa=0, rout=max(0.3, min(5, min(nx, ny) * loaded["pixel_scale"] * 0.175))
        ),
    )
    store.add_image(entry)
    # The first use of Find disk should not wait for the network to load.
    threading.Thread(target=_warm_network, daemon=True).start()
    return dict(
        id=image_id,
        filename=entry.filename,
        path=entry.path,
        shape=list(entry.data.shape),
        pixel_scale=entry.pixel_scale,
        params=entry.params,
    )


@router.get("/images/{image_id}/state")
def image_state(image_id: str):
    img = resolve(image_id)
    ny, nx = img.data.shape
    return dict(
        activeImageId=img.id,
        filename=img.filename,
        imgDimensions=dict(width=nx, height=ny),
        headerInfo=header_to_list(img.header),
        pixelScale=img.pixel_scale,
        params={"cx": nx / 2, "cy": ny / 2, "incl": 0, "pa": 0, "rout": 1, "fit_rmin": 0, "fit_rmax": 0, **img.params},
        rasterMeta=pyramid_meta(img),
        profileData=img.profile_data,
        fitStats=img.fit,
        geometry=img.geometry,
        hasRunPipeline=bool(img.results),
        analysis=analysis_state(img),
        productMetadata={**img.product_metadata, "data": source_descriptor(img)},
        products=list(img.results),
    )


class HistogramRequest(BaseModel):
    image_id: str
    product: str = "data"
    region: dict | None = None
    bins: int = Field(80, ge=8, le=4096)


def _region_values(arr, region=None):
    from disco.core.regions import region_mask_cropped

    for y in range(0, arr.shape[0], 128):
        rows = min(128, arr.shape[0] - y)
        if not region:
            values = np.asarray(arr[y : y + rows, :]).ravel()
        else:
            local = dict(region)
            for key in ("cy", "y0", "y1"):
                if key in local:
                    local[key] -= y
            if local.get("points"):
                local["points"] = [{**p, "y": p["y"] - y} for p in local["points"]]
            for key in ("rings", "lines"):
                if local.get(key):
                    local[key] = [[{**p, "y": p["y"] - y} for p in part] for part in local[key]]
            mask, bbox = region_mask_cropped((rows, arr.shape[1]), local)
            if bbox is None:
                continue
            ys, ye, xs, xe = bbox
            values = np.asarray(arr[y + ys : y + ye, xs:xe])[mask]
        yield values[np.isfinite(values)].astype(np.float64, copy=False)


@router.post("/histogram")
def histogram(params: HistogramRequest):
    img = resolve(params.image_id)
    arr = resolve_array(img, params.product)
    if not params.region:
        step = max(1, int(np.ceil(np.sqrt(arr.size / 4194304))))
        values = np.asarray(arr[::step, ::step]).ravel()
        counts, edges = np.histogram(values[np.isfinite(values)], bins=params.bins)
        return dict(counts=counts.tolist(), edges=edges.tolist(), sampled=step > 1)
    try:
        low, high = np.inf, -np.inf
        for values in _region_values(arr, params.region):
            if values.size:
                low = min(low, float(values.min()))
                high = max(high, float(values.max()))
        if not np.isfinite(low):
            return dict(counts=[], edges=[], sampled=False)
        if low == high:
            low, high = low - 0.5, high + 0.5
        edges = np.linspace(low, high, params.bins + 1)
        counts = np.zeros(params.bins, dtype=np.int64)
        for values in _region_values(arr, params.region):
            counts += np.histogram(values, bins=edges)[0]
        return dict(counts=counts.tolist(), edges=edges.tolist(), sampled=False)
    except (ValueError, KeyError) as exc:
        raise HTTPException(422, str(exc)) from exc


class CutRequest(BaseModel):
    x0: float = Field(allow_inf_nan=False)
    y0: float = Field(allow_inf_nan=False)
    x1: float = Field(allow_inf_nan=False)
    y1: float = Field(allow_inf_nan=False)
    samples: int = Field(ge=2, le=16384)


class CursorItem(BaseModel):
    image_id: str
    product: str = "data"
    x: float | None = Field(None, allow_inf_nan=False)
    y: float | None = Field(None, allow_inf_nan=False)
    cuts: list[CutRequest] = Field(default_factory=list, max_length=64)


class CursorRequest(BaseModel):
    items: list[CursorItem] = Field(min_length=1, max_length=16)


def _gather(arr, xs, ys):
    """Nearest native samples; positions outside the array stay NaN."""
    # Bound before the integer cast: distant finite coordinates would overflow.
    xs = np.clip(np.rint(xs), -1, arr.shape[1]).astype(np.int64)
    ys = np.clip(np.rint(ys), -1, arr.shape[0]).astype(np.int64)
    valid = (xs >= 0) & (ys >= 0) & (xs < arr.shape[1]) & (ys < arr.shape[0])
    values = np.full(xs.shape, np.nan, dtype=np.float32)
    if np.any(valid):
        xi, yi = xs[valid], ys[valid]
        values[valid] = arr.gather(xi, yi) if hasattr(arr, "gather") else arr[yi, xi]
    return values


@router.post("/cursor")
def cursor_sample(params: CursorRequest):
    """Values and straight cuts for every open view in one round trip.

    The client resolves coordinates. Cuts are little-endian float32, base64
    encoded, so a full native image row stays cheap to send and to parse.
    """
    out = []
    for item in params.items:
        arr = resolve_array(resolve(item.image_id), item.product)
        value = np.nan
        if item.x is not None and item.y is not None:
            value = float(_gather(arr, np.array([item.x]), np.array([item.y]))[0])
        cuts = [
            _gather(arr, np.linspace(c.x0, c.x1, c.samples), np.linspace(c.y0, c.y1, c.samples)) for c in item.cuts
        ]
        out.append(
            dict(
                value=value if np.isfinite(value) else None,
                cuts=[base64.b64encode(c.astype("<f4").tobytes()).decode("ascii") for c in cuts],
            )
        )
    return {"items": out}


class ProfileRequest(BaseModel):
    image_id: str
    product: str = "data"
    x0: float
    y0: float
    x1: float
    y1: float
    samples: int = Field(256, ge=2, le=4096)


@router.post("/spatial-profile")
def spatial_profile(params: ProfileRequest):
    img = resolve(params.image_id)
    arr = resolve_array(img, params.product)
    xs = np.linspace(params.x0, params.x1, params.samples)
    ys = np.linspace(params.y0, params.y1, params.samples)
    xi, yi = np.rint(xs).astype(int), np.rint(ys).astype(int)
    valid = (xi >= 0) & (yi >= 0) & (xi < arr.shape[1]) & (yi < arr.shape[0])
    # Read only the cut's bounding box, not the complete source.
    values = np.full(params.samples, np.nan)
    if np.any(valid):
        if hasattr(arr, "gather"):
            values[valid] = arr.gather(xi[valid], yi[valid])
        else:
            values[valid] = arr[yi[valid], xi[valid]]
    offsets = np.hypot(xs - params.x0, ys - params.y0) * img.pixel_scale
    try:
        from astropy.wcs import WCS

        if params.product == "data":
            sky = WCS(img.header, fix=False).celestial.pixel_to_world(xs, ys)
            offsets = np.r_[0.0, np.cumsum(sky[:-1].separation(sky[1:]).arcsec)]
        else:
            descriptor = img.product_metadata.get(params.product, {})
            if descriptor.get("frame") == "polar":
                raise HTTPException(422, "Polar cuts require radius and azimuth axes separately.")
            ax, ay = descriptor["axes"]
            offsets = np.hypot((xs - xs[0]) * ax["increment"], (ys - ys[0]) * ay["increment"])
    except (ValueError, AttributeError, TypeError):
        pass
    return {
        "unit": img.product_metadata.get(params.product, {}).get("unit", img.header.get("BUNIT", "unknown")),
        "offset_unit": "arcsec",
        "samples": [
            dict(
                offset=float(offset),
                I=float(v) if np.isfinite(v) else None,
            )
            for offset, v in zip(offsets, values)
        ],
    }


@router.get("/images/{image_id}/overlays")
def overlays(image_id: str):
    img = resolve(image_id)
    return {
        "beam": beam_info_from_header(img.header),
        "unit": img.header.get("BUNIT", ""),
        "center": pixel_to_world_strings(img.header, img.data.shape[1] / 2, img.data.shape[0] / 2),
    }


class WorkspaceRequest(BaseModel):
    state: dict


@router.post("/workspace/restore")
def restore_workspace(params: WorkspaceRequest):
    state = params.state
    version = state.get("version", 3)
    if version not in (3, 4, 5, 6):
        raise HTTPException(422, "Unsupported workspace version")
    images = state.get("images", [])
    if not isinstance(images, list) or len(images) > 512:
        raise HTTPException(422, "Invalid image list")
    prepared, missing = [], []
    # Validate and open before replacing a live workspace.
    for item in images:
        path = item.get("path") or item.get("filename") or ""
        candidates = [Path(path).expanduser(), Path(store.upload_dir) / Path(path).name]
        candidates += sorted(Path(store.upload_dir).glob("*_" + Path(path).name)) if path else []
        source = next((p for p in candidates if p.is_file()), None)
        if source is None:
            missing.append(item)
            continue
        try:
            loaded = open_continuum(str(source))
        except (OSError, ValueError) as exc:
            missing.append({**item, "error": str(exc)})
            continue
        prepared.append(
            ImageEntry(
                id=item.get("id") or new_image_id(),
                filename=loaded["filename"],
                path=loaded["path"],
                data=loaded["data"],
                header=loaded["header"],
                pixel_scale=loaded["pixel_scale"],
                params=item.get("params") or {},
                analysis=item.get("analysis"),
            )
        )
    store.clear(wipe_disk=False)
    for img in prepared:
        store.add_image(img, set_active=False)
    wanted = state.get("active_id", state.get("activeImageId"))
    store.active_id = wanted if wanted in store.images else next(iter(store.images), None)
    store.regions = state.get("regions", [])
    store.layout = state.get("layout")
    store.cameras = state.get("cameras", {})
    store.noise = state.get("noise", {})
    store.viz = state.get("viz", {})
    return {**store.export_state(), "missing": missing}


class StatisticsRequest(BaseModel):
    image_id: str
    region: dict | None = None
    product: str = "data"


def _sky_noise(img):
    """Noise around the disk of an image, measured again only when its outline changes."""
    from disco.core.science import background_noise

    ny, nx = img.data.shape
    place = tuple(
        float(img.params.get(key) or default)
        for key, default in (("cx", nx / 2), ("cy", ny / 2), ("incl", 0), ("pa", 0), ("rout", 1))
    )
    key = (place, getattr(img.data, "file_revision", None))
    if img.__dict__.get("_sky_noise", (None,))[0] != key:
        img.__dict__["_sky_noise"] = (key, background_noise(img.data, img.header, *place))
    return img.__dict__["_sky_noise"][1]


@router.post("/statistics")
def statistics(params: StatisticsRequest):
    img = resolve(params.image_id)
    arr = resolve_array(img, params.product)
    from disco.core.science import DiskFrame, aperture_noise, unit_contract

    try:
        pixel_area = DiskFrame(img.header, 0, 0).area
    except ValueError:
        pixel_area = float("nan")
    contract = unit_contract(img.header, pixel_area)
    if not np.isfinite(pixel_area):
        contract.update(flux_factor=None, flux_reason="Angular pixel area is unavailable")
    flux_factor = contract["flux_factor"] if params.product == "data" else None
    count, total, mean, m2 = 0, 0.0, 0.0, 0.0
    lo, hi = np.inf, -np.inf
    for values in _region_values(arr, params.region):
        if not values.size:
            continue
        n, average = values.size, float(values.mean())
        delta = average - mean
        m2 += float(np.sum((values - average) ** 2)) + delta * delta * count * n / (count + n)
        mean += delta * n / (count + n)
        count += n
        total += float(values.sum())
        lo, hi = min(lo, float(values.min())), max(hi, float(values.max()))
    variance = max(0.0, m2 / count) if count else None
    flux_noise = None
    if flux_factor is not None and count:
        sky = _sky_noise(img)
        if sky:
            flux_noise = float(aperture_noise(count, img.header, pixel_area, sky, flux_factor))
    return {
        "statistics_version": 2,
        "source_revision": img.created_at,
        "source_file_revision": ":".join(map(str, getattr(img.data, "file_revision", ()))) or None,
        "region": params.region,
        "stats": dict(
            npix=int(count),
            sum=total,
            mean=mean if count else None,
            stddev=float(np.sqrt(variance)) if count else None,
            rms=float(np.sqrt(variance + mean * mean)) if count else None,
            sumsq=float(m2 + count * mean * mean) if count else 0.0,
            peak=float(hi) if count else None,
            min=float(lo) if count else None,
            flux=total * flux_factor if flux_factor is not None else None,
            flux_noise=flux_noise,
        ),
        "unit": contract["native"],
        "product": params.product,
        "flux_unit": "Jy",
        "flux_reason": contract["flux_reason"]
        if params.product == "data"
        else "Physical aperture flux is measured on the original image only",
    }


class NoiseRequest(BaseModel):
    image_id: str
    cx: float = Field(allow_inf_nan=False)
    cy: float = Field(allow_inf_nan=False)
    incl: float = Field(default=0, ge=0, lt=90)
    pa: float = Field(default=0, allow_inf_nan=False)
    rout: float = Field(gt=0, allow_inf_nan=False)


@router.post("/noise")
def noise(params: NoiseRequest):
    """Noise of the original image, measured outside the disk."""
    from disco.core.science import background_noise

    img = resolve(params.image_id)
    found = background_noise(img.data, img.header, params.cx, params.cy, params.incl, params.pa, params.rout)
    if not found:
        raise HTTPException(422, "The noise could not be measured outside the disk. Choose a background region.")
    return dict(
        found,
        unit=str(img.header.get("BUNIT", "")).strip() or "unknown",
        source_revision=img.created_at,
        source_file_revision=":".join(map(str, getattr(img.data, "file_revision", ()))) or None,
    )


class FindDisk(BaseModel):
    image_id: str


@router.post("/find-disk")
def find_disk(params: FindDisk):
    """Automatic geometry of the disk, for the user to adjust."""
    from disco.core.disk_measure import load_model, measure_disk

    img = resolve(params.image_id)
    try:
        found = measure_disk(img.data, img.header, load_model())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if not found:
        raise HTTPException(422, "No emission stands out from the noise. Draw the disk by hand.")
    return found


class SkyPosition(BaseModel):
    image_id: str
    x: float
    y: float


@router.post("/gaia")
def gaia_star(params: SkyPosition):
    """Distance of the star at a pixel. Only asked for by the user: it sends the position to Gaia."""
    from disco.core.fits_io import pixel_to_icrs, query_gaia_source

    img = resolve(params.image_id)
    try:
        ra, dec = pixel_to_icrs(img.header, params.x, params.y)
    except Exception as exc:
        raise HTTPException(422, "This image has no usable sky coordinates.") from exc
    if not (np.isfinite(ra) and np.isfinite(dec)):
        raise HTTPException(422, "This image has no usable sky coordinates.")
    try:
        star = query_gaia_source(ra, dec)
    except ConnectionError as exc:
        raise HTTPException(503, f"{exc}. Enter the distance by hand.".replace("astroquery", "The astroquery package", 1)) from exc
    if not star:
        return dict(distance=None, reason="Gaia has no star within 3″ of the centre. Enter the distance by hand.")
    if not star["distance"]:
        return dict(star, reason="The Gaia parallax of this star is not reliable. Enter the distance by hand.")
    return star


class ImageParams(BaseModel):
    params: dict


@router.post("/images/{image_id}/params")
def image_params(image_id: str, request: ImageParams):
    from disco.server.schemas import PipelineParams

    try:
        params = PipelineParams(**{**request.params, "image_id": image_id}).model_dump(exclude={"image_id"})
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    resolve(image_id).params = params
    return {"params": params}


class RefitRequest(BaseModel):
    run_id: str
    rmin: float = Field(ge=0, allow_inf_nan=False)
    rmax: float = Field(gt=0, allow_inf_nan=False)
    components: int = Field(default=1, ge=0, le=10, description="0 finds the number of Gaussians")
    guesses: Optional[Guesses] = Field(default=None, description="Start from these Gaussians instead")
    baseline: Literal["none", "constant", "linear"] = "constant"


@router.post("/images/{image_id}/refit")
def refit(image_id: str, params: RefitRequest):
    from disco.core.science import fit_profile
    from disco.server.jobs import _lock

    with _lock:
        img = resolve(image_id)
        if not img.analysis or params.run_id != img.analysis["id"] or not img.profile_data:
            raise HTTPException(409, "The analysis changed. Refresh the profile before refitting.")
        if params.rmax <= params.rmin:
            raise HTTPException(422, "Fitting maximum must be greater than minimum.")
        guesses = [g.model_dump() for g in params.guesses] if params.guesses else None
        img.fit = fit_profile(
            img.profile_data["radius"],
            img.profile_data["native"],
            params.rmin,
            params.rmax,
            params.components,
            float(img.header.get("BMAJ", 0) or 0) * 3600,
            np.array(img.profile_data["native_error"], float),
            guesses,
            params.baseline,
        )
        img.fit["unit"] = img.profile_data["native_unit"]
        window = dict(fit_rmin=params.rmin, fit_rmax=params.rmax, fit_components=params.components)
        window.update(fit_guesses=guesses, fit_baseline=params.baseline)
        img.analysis["params"].update(window)
        img.params.update(window)
        store.log("refit", dict(image_id=image_id, **params.model_dump()))
        return dict(fit=img.fit, analysis=analysis_state(img))


@router.get("/images/{image_id}/profile.csv")
def export_profile(image_id: str):
    import csv
    import io
    import json

    from fastapi.responses import Response

    img = resolve(image_id)
    if not img.profile_data:
        raise HTTPException(409, "Deproject the image before exporting its profile.")
    p = img.profile_data
    out = io.StringIO()
    out.write(
        "# "
        + json.dumps(
            dict(
                source=img.filename,
                analysis=analysis_state(img),
                native_unit=p["native_unit"],
                flux_method=p["cumulative"].get("method"),
                brightness_temperature="Rayleigh-Jeans" if p["tb_available"] else None,
                conversion=p["units"],
                fit={k: v for k, v in (img.fit or {}).items() if k != "model"},
            )
        )
        + "\n"
    )
    writer = csv.writer(out)
    writer.writerow(
        [
            "radius_arcsec",
            f"intensity_{p['native_unit']}",
            f"stderr_{p['native_unit']}",
            f"geometry_error_{p['native_unit']}",
            "brightness_temperature_K",
            "flux_Jy",
            "flux_noise_Jy",
            "azimuth_coverage",
            "aperture_npix",
            "aperture_coverage",
            f"gaussian_{p['native_unit']}",
        ]
    )
    for i, r in enumerate(p["radius"]):
        writer.writerow(
            [
                r,
                p["native"][i],
                p["native_error"][i],
                p["geometry_error"][i] if p.get("geometry_error") else "",
                p["tb"][i],
                p["cumulative"]["flux_jy"][i] if p["cumulative"]["available"] else "",
                p["cumulative"]["flux_noise_jy"][i] if p["cumulative"].get("flux_noise_jy") else "",
                p["coverage"][i],
                p["cumulative"]["npix"][i] if p["cumulative"]["available"] else "",
                p["cumulative"]["coverage"][i] if p["cumulative"]["available"] else "",
                img.fit["model"][i] if img.fit and img.fit.get("status") == "success" else "",
            ]
        )
    return Response(
        out.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="disco-profile.csv"'},
    )
