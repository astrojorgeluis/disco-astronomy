"""Unit conversions and FITS header scalar helpers (no matplotlib / FastAPI)."""

from __future__ import annotations

import numpy as np
from astropy.wcs import WCS


def get_pixel_scale_arcsec(header) -> float:
    """Return pixel scale in arcsec from CDELT, CD, or PC matrices."""
    try:
        wcs = WCS(header, fix=False).celestial
        scales = wcs.proj_plane_pixel_scales()
        if scales is not None and len(scales) >= 2:
            return float(np.sqrt(np.prod([abs(s.to_value("arcsec")) for s in scales])))
    except Exception:
        pass

    if "CDELT2" in header:
        return abs(float(header["CDELT2"])) * 3600.0
    if "CDELT1" in header:
        return abs(float(header["CDELT1"])) * 3600.0

    if "CD1_1" in header and "CD2_2" in header:
        cd11 = float(header.get("CD1_1", 0.0))
        cd12 = float(header.get("CD1_2", 0.0))
        cd21 = float(header.get("CD2_1", 0.0))
        cd22 = float(header.get("CD2_2", 0.0))
        sx = np.hypot(cd11, cd21) * 3600.0
        sy = np.hypot(cd12, cd22) * 3600.0
        scale = np.sqrt(abs(sx * sy))
        if scale > 0:
            return float(scale)

    return 0.03


def header_frequency(header) -> tuple[float | None, str | None]:
    """Frequency of the image in Hz and the key that gives it, or ``(None, None)``.

    The frequency axis goes first: it says where a continuum image was observed, while
    ``RESTFRQ`` is often that of a line in the same data. ``DISCO FREQUENCY`` is
    written in the images that DISCO saves without that axis.
    """
    def number(key, default=0.0):
        try:
            value = float(header.get(key, default))
        except (TypeError, ValueError):
            return default
        return value if np.isfinite(value) else default

    units = {"KHZ": 1e3, "MHZ": 1e6, "GHZ": 1e9}
    axes = [i for i in range(1, 6) if "FREQ" in str(header.get(f"CTYPE{i}", "") or "").upper()]
    found = [("DISCO FREQUENCY", number("DISCO FREQUENCY"))]
    for i in axes:
        scale = units.get(str(header.get(f"CUNIT{i}", "") or "").strip().upper(), 1.0)
        found.append((f"CRVAL{i}", number(f"CRVAL{i}") * scale))
    found += [(key, number(key)) for key in ("RESTFRQ", "RESTFREQ")]
    return next(((hz, key) for key, hz in found if hz > 0), (None, None))


def get_rest_frequency_hz(header) -> float:
    """Frequency of the image in Hz, or 230 GHz when the header has none."""
    return header_frequency(header)[0] or DEFAULT_RESTFRQ_HZ


def normalize_bunit_to_mjy(data: np.ndarray, header) -> tuple[np.ndarray, object]:
    """
    Convert Jy/beam data to mJy/beam when needed.
    Returns (data, updated_header_copy-like header).
    """
    bunit = str(header.get("BUNIT", "")).strip().upper()
    out = np.asarray(data, dtype=np.float32)
    if bunit == "JY/BEAM":
        out = out * 1000.0
        try:
            header = header.copy()
            header["BUNIT"] = "mJy/beam"
        except Exception:
            pass
    elif bunit == "" and np.nanmax(out) < 5.0:
        # Ambiguous units: historical heuristic used by CLI/GUI
        out = out * 1000.0
        try:
            header = header.copy()
            header["BUNIT"] = "mJy/beam"
        except Exception:
            pass
    return out, header


def mjy_to_tb(intensity_mjy: np.ndarray, header) -> np.ndarray:
    """Convert mJy/beam intensity to brightness temperature [K]."""
    restfrq = get_rest_frequency_hz(header)
    bmaj = float(header.get("BMAJ", 0) or 0) * 3600.0
    bmin = float(header.get("BMIN", 0) or 0) * 3600.0
    if bmaj > 0 and bmin > 0 and restfrq > 0:
        beam_sr = (np.pi * bmaj * bmin / (4 * np.log(2))) / 206265.0**2
        factor = ((3e10) ** 2 * 1e-23) / (2 * 1.38e-16 * restfrq**2 * beam_sr * 1000.0)
        return intensity_mjy * factor
    return intensity_mjy


def beam_info_from_header(header) -> dict | None:
    if "BMAJ" not in header:
        return None
    try:
        return {
            "major": float(header["BMAJ"]) * 3600.0,
            "minor": float(header.get("BMIN", header["BMAJ"])) * 3600.0,
            "pa": float(header.get("BPA", 0.0)),
        }
    except Exception:
        return None


DEFAULT_RESTFRQ_HZ = 230e9
BUNIT_HEURISTIC_MAX = 5.0


def resolve_restfrq(header):
    """Frequency of the image in Hz, whether 230 GHz was assumed, and where it came from.

    See :func:`header_frequency` for the order in which the header is read.
    """
    hz, source = header_frequency(header)
    return (hz, False, source) if hz else (DEFAULT_RESTFRQ_HZ, True, "default_230GHz")


def normalize_flux_units(data, header, heuristic_max=BUNIT_HEURISTIC_MAX):
    """Normalize image flux toward mJy/beam using ``BUNIT``.

    * ``JY/BEAM`` → ×1000 and set ``BUNIT`` to ``mJy/beam``.
    * Empty ``BUNIT`` and ``max(data) < heuristic_max`` → ×1000 heuristic + warn.
    * Empty ``BUNIT`` otherwise → warn only.

    Returns
    -------
    data : ndarray
    header : header-like (mutated in place when BUNIT is updated)
    warnings : list[str]
    """
    warnings = []
    # Single precision stays single: large images would need twice the memory.
    data = np.asarray(data, dtype=np.float32 if getattr(data, "dtype", None) == np.float32 else np.float64)
    bunit = str(header.get("BUNIT", "") or "").strip().upper()

    if bunit in ("JY/BEAM", "JY/B"):
        data = data * 1000.0
        header["BUNIT"] = "mJy/beam"
    elif bunit == "":
        peak = float(np.nanmax(data)) if data.size else 0.0
        if np.isfinite(peak) and peak < heuristic_max:
            warnings.append(f"empty BUNIT and max<{heuristic_max:g} — applying ×1000 heuristic (verify units).")
            data = data * 1000.0
        else:
            warnings.append("BUNIT missing; flux units may be incorrect.")

    return data, header, warnings
