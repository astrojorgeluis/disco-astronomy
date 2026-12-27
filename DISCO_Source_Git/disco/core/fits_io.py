"""FITS loading, WCS helpers, and center finding."""

from __future__ import annotations

import io
import os
import time
from contextlib import redirect_stdout
from importlib.util import find_spec

import astropy.units as u
import numpy as np
from astropy.coordinates import SkyCoord
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from astropy.wcs.utils import pixel_to_skycoord, skycoord_to_pixel
from scipy.ndimage import binary_fill_holes, center_of_mass, gaussian_filter, label

from disco.core.units import get_pixel_scale_arcsec

# Only looked for: importing it already talks to the Gaia archive.
_ASTROQUERY_AVAILABLE = find_spec("astroquery") is not None


class FitsSource:
    """Read-only continuum image. Only requested sections are converted/scaled.

    No persistent HDU handles: many open workspace images cost metadata, not RAM
    or descriptors. Compressed/scaled FITS use Astropy's section reader.
    """

    def __init__(self, path):
        self.path = os.path.abspath(path)
        stat = os.stat(self.path)
        self.file_revision = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)
        with fits.open(self.path, memmap=True, lazy_load_hdus=True) as hdul:
            candidates = [
                i
                for i, hdu in enumerate(hdul)
                if isinstance(hdu, (fits.PrimaryHDU, fits.ImageHDU, fits.CompImageHDU))
                and len(hdu.shape) >= 2
                and all(hdu.shape)
            ]
            if not candidates:
                raise ValueError("FITS contains no image HDU")
            self.hdu = candidates[0]
            hdu = hdul[self.hdu]
            self.native_shape = hdu.shape
            dimensions = self.native_shape[-2:]
            if any(n != 1 for n in self.native_shape[:-2]):
                raise ValueError("Select a 2D continuum image; spectral cubes are not supported in DISCO 2.0")
            self.shape = tuple(dimensions)
            self.header = hdu.header.copy()
        self.ndim = 2
        self.size = int(np.prod(self.shape))
        self.dtype = np.dtype("float32")
        self.factor = 1000.0 if str(self.header.get("BUNIT", "")).strip().upper() in ("JY/BEAM", "JY/B") else 1.0
        if self.factor != 1:
            self.header["BUNIT"] = "mJy/beam"

    def __getitem__(self, key):
        if not isinstance(key, tuple):
            key = (key, slice(None))
        expanded = (0,) * (len(self.native_shape) - 2) + key
        try:
            with fits.open(self.path, memmap=True) as hdul:
                hdu = hdul[self.hdu]
                direct = (
                    not isinstance(hdu, fits.CompImageHDU)
                    and hdu.header.get("BSCALE", 1) == 1
                    and hdu.header.get("BZERO", 0) == 0
                )
                out = np.array((hdu.data if direct else hdu.section)[expanded], dtype=np.float32, copy=True)
        except ValueError:
            # BSCALE/BZERO images cannot be memory mapped. Section still bounds I/O.
            with fits.open(self.path, memmap=False) as hdul:
                out = np.array(hdul[self.hdu].section[expanded], dtype=np.float32, copy=True)
        if self.factor != 1:
            out *= self.factor
        return out

    def gather(self, xs, ys):
        out = np.empty(len(xs), dtype=np.float32)
        with fits.open(self.path, memmap=True) as hdul:
            hdu = hdul[self.hdu]
            direct = (
                not isinstance(hdu, fits.CompImageHDU)
                and hdu.header.get("BSCALE", 1) == 1
                and hdu.header.get("BZERO", 0) == 0
            )
            if direct:
                plane = hdu.data[(0,) * (len(self.native_shape) - 2)]
                return np.asarray(plane[ys, xs], dtype=np.float32) * self.factor
        with fits.open(self.path, memmap=False) as hdul:
            for row in np.unique(ys):
                select = ys == row
                start, end = int(xs[select].min()), int(xs[select].max()) + 1
                key = (0,) * (len(self.native_shape) - 2) + (int(row), slice(start, end))
                values = np.asarray(hdul[self.hdu].section[key], dtype=np.float32)
                out[select] = values[xs[select] - start] * self.factor
        return out

    def __array__(self, dtype=None, copy=None):
        return np.asarray(self[:, :], dtype=dtype)


def open_continuum(path):
    source = FitsSource(path)
    return dict(
        data=source,
        header=source.header,
        filename=os.path.basename(path),
        path=source.path,
        pixel_scale=get_pixel_scale_arcsec(source.header),
        shape=source.shape,
    )


def load_fits(path: str) -> dict:
    """Eager compatibility loader for the science core. Preserve missing pixels."""
    loaded = open_continuum(path)
    loaded["data"] = np.asarray(loaded["data"])
    return loaded


def find_center_robust(data, pixel_scale, header):
    cy_cen, cx_cen = data.shape[0] // 2, data.shape[1] // 2
    search_rad_pix = int(3.0 / pixel_scale)
    y_min = max(0, cy_cen - search_rad_pix)
    y_max = min(data.shape[0], cy_cen + search_rad_pix)
    x_min = max(0, cx_cen - search_rad_pix)
    x_max = min(data.shape[1], cx_cen + search_rad_pix)
    crop = data[y_min:y_max, x_min:x_max]

    bmaj_arcsec = header.get("BMAJ", 0) * 3600
    sigma_as = max(bmaj_arcsec / 2.355, 0.08)
    sigma_pix = sigma_as / pixel_scale
    smoothed = gaussian_filter(crop, sigma=sigma_pix)
    peak = np.nanmax(smoothed)
    mask = smoothed > (peak * 0.20)
    labeled, num_features = label(mask)
    if num_features > 0:
        sizes = np.bincount(labeled.ravel())
        sizes[0] = 0
        main_comp = np.argmax(sizes)
        main_mask = labeled == main_comp
    else:
        main_mask = mask

    filled = binary_fill_holes(main_mask)
    pixels_orig = np.sum(main_mask)
    pixels_fill = np.sum(filled)
    if pixels_orig > 0 and (pixels_fill > pixels_orig * 1.03):
        y_idx, x_idx = np.where(filled)
        cy_local = (np.min(y_idx) + np.max(y_idx)) / 2.0
        cx_local = (np.min(x_idx) + np.max(x_idx)) / 2.0
    else:
        if np.any(main_mask):
            cy_local, cx_local = center_of_mass(main_mask)
        else:
            cy_local, cx_local = np.unravel_index(np.argmax(smoothed), smoothed.shape)
    return float(cx_local + x_min), float(cy_local + y_min)


def default_rmin(header):
    """Inner radius that leaves out the centre blurred by the beam (arcsec)."""
    bmaj = header.get("BMAJ", 0) * 3600
    return float(max(bmaj * 1.2, 0.15) if bmaj > 0 else 0.2)


def auto_detect_parameters(data, header, pixel_scale, cx, cy):
    from scipy.ndimage import gaussian_filter1d

    bmaj = header.get("BMAJ", 0) * 3600
    rmin = default_rmin(header)
    y, x = np.indices(data.shape)
    r = np.hypot(x - cx, y - cy) * pixel_scale
    bins = np.arange(0, 10.0, pixel_scale)
    prof, _ = np.histogram(r, bins=bins, weights=data)
    counts, _ = np.histogram(r, bins=bins)
    prof_mean = prof / np.maximum(counts, 1)
    prof_smooth = gaussian_filter1d(prof_mean, sigma=2)
    edge = np.concatenate(
        [
            data[:10, :].ravel(),
            data[-10:, :].ravel(),
            data[:, :10].ravel(),
            data[:, -10:].ravel(),
        ]
    )
    rms = np.nanstd(edge)
    if rms <= 0:
        rms = 1e-9
    above_snr = prof_smooth > (3.0 * rms)
    max_gap_bins = int(0.3 / pixel_scale)
    rout_idx = 0
    gap_counter = 0
    for i in range(len(above_snr)):
        if above_snr[i]:
            rout_idx = i
            gap_counter = 0
        else:
            gap_counter += 1
            if gap_counter > max_gap_bins:
                break
    rout = bins[rout_idx] + (pixel_scale * 2.0) + 0.05
    rout = float(np.clip(rout, 0.15, 8.0))
    return float(rmin), rout, float(bmaj)


def refine_center_local(data, header, pixel_scale, cx_init, cy_init):
    bmaj_arcsec = header.get("BMAJ", 0) * 3600
    search_rad_arcsec = max(bmaj_arcsec * 0.6, 0.15) if bmaj_arcsec > 0 else 0.25
    search_rad_pix = max(int(np.ceil(search_rad_arcsec / pixel_scale)), 3)
    y_min = max(0, int(round(cy_init)) - search_rad_pix)
    y_max = min(data.shape[0], int(round(cy_init)) + search_rad_pix + 1)
    x_min = max(0, int(round(cx_init)) - search_rad_pix)
    x_max = min(data.shape[1], int(round(cx_init)) + search_rad_pix + 1)
    if y_max - y_min < 3 or x_max - x_min < 3:
        return cx_init, cy_init
    crop = data[y_min:y_max, x_min:x_max].copy()
    sigma_pix = max((bmaj_arcsec / 2.355) / pixel_scale, 1.0) if bmaj_arcsec > 0 else 1.5
    smoothed = gaussian_filter(crop, sigma=sigma_pix)
    peak = np.nanmax(smoothed)
    if peak <= 0:
        return cx_init, cy_init
    mask = smoothed > (peak * 0.25)
    if not np.any(mask):
        return cx_init, cy_init
    cy_local, cx_local = center_of_mass(smoothed * mask)
    cx_ref = cx_init - x_min
    cy_ref = cy_init - y_min
    if abs(cx_local - cx_ref) > search_rad_pix or abs(cy_local - cy_ref) > search_rad_pix:
        return cx_init, cy_init
    return float(cx_local + x_min), float(cy_local + y_min)


def deg_to_sex(deg):
    sign = "+" if deg >= 0 else "-"
    deg = abs(deg)
    d = int(deg)
    m = int((deg - d) * 60)
    s = (deg - d - m / 60.0) * 3600.0
    return f"{sign}{d:03d}:{m:02d}:{s:06.3f}"


def pixel_to_icrs(header, cx, cy):
    wcs = WCS(header, fix=False).celestial
    coord = pixel_to_skycoord(cx, cy, wcs, origin=0)
    icrs = coord.icrs
    return float(icrs.ra.deg), float(icrs.dec.deg)


def icrs_to_pixel(header, ra_deg, dec_deg):
    wcs = WCS(header, fix=False).celestial
    coord = SkyCoord(ra=ra_deg * u.deg, dec=dec_deg * u.deg, frame="icrs")
    x, y = skycoord_to_pixel(coord, wcs, origin=0)
    return float(x), float(y)


def pixel_to_world_strings(header, x, y):
    """Return sexagesimal RA/Dec strings for a pixel (origin=0)."""
    try:
        wcs = WCS(header, fix=False).celestial
        coord = pixel_to_skycoord(x, y, wcs, origin=0).icrs
        ra = coord.ra.to_string(unit=u.hour, sep=":", precision=3, pad=True)
        dec = coord.dec.to_string(sep=":", precision=2, pad=True, alwayssign=True)
        return str(ra), str(dec), float(coord.ra.deg), float(coord.dec.deg)
    except Exception:
        return None, None, None, None


def get_obs_epoch(header):
    date_obs = header.get("DATE-OBS", None)
    if date_obs:
        try:
            return Time(str(date_obs).strip(), format="isot", scale="utc")
        except Exception:
            try:
                return Time(str(date_obs).strip(), scale="utc")
            except Exception:
                pass
    mjd_obs = header.get("MJD-OBS", None)
    if mjd_obs is not None:
        try:
            return Time(float(mjd_obs), format="mjd", scale="utc")
        except Exception:
            pass
    return None


GAIA_RETRIES = (2, 4, 8)  # seconds between attempts
# Above it the astrometric fit is poor, often for a binary. Disks alone raise RUWE beyond
# the usual 1.4, so stars with one are allowed 2.5 (Fitton et al. 2022).
MAX_RUWE = 2.5


def _gaia_rows(centre, radius):
    with redirect_stdout(io.StringIO()):  # The archive prints its news on import.
        from astroquery.gaia import GaiaClass

    columns = ["ra", "dec", "pmra", "pmdec", "parallax", "parallax_error", "ruwe"]
    query = (
        f"SELECT TOP 50 {', '.join(columns)} FROM gaiadr3.gaia_source WHERE 1 = CONTAINS(POINT(ra, dec), "
        f"CIRCLE({centre.ra.deg:.8f}, {centre.dec.deg:.8f}, {radius.to_value(u.deg):.8f}))"
    )
    found = GaiaClass(show_server_messages=False).launch_job(query).get_results()
    return [[row[name] for name in columns] for row in found]


def query_gaia_source(ra_deg, dec_deg, search_radius_arcsec=3.0):
    """The nearest Gaia DR3 star with proper motion: ``pmra`` and ``pmdec`` in mas/yr,
    ``separation`` in arcsec, and ``distance`` and ``distance_err`` in pc.

    The distance is the inverse of the parallax, only given when the parallax is
    ten times its error or better and the astrometric fit is good. ``None`` means that Gaia has no such star there.
    A query that could not be made raises ``ConnectionError``: that is another answer.
    """
    if not _ASTROQUERY_AVAILABLE:
        raise ConnectionError("astroquery is not installed")
    centre, radius = SkyCoord(ra_deg * u.deg, dec_deg * u.deg), search_radius_arcsec * u.arcsec
    for wait in (*GAIA_RETRIES, None):
        try:
            rows = _gaia_rows(centre, radius)
            break
        except Exception as exc:
            # A busy archive refuses one request and accepts the next.
            if wait is None:
                raise ConnectionError(f"Gaia did not answer ({type(exc).__name__})") from exc
            time.sleep(wait)
    rows = np.array([[float(np.ma.filled(v, np.nan)) for v in row] for row in rows], dtype=float).reshape(-1, 7)
    rows = rows[np.isfinite(rows[:, :4]).all(axis=1)]
    if not len(rows):
        return None
    separation = centre.separation(SkyCoord(rows[:, 0] * u.deg, rows[:, 1] * u.deg)).arcsec
    nearest = int(np.argmin(separation))
    pmra, pmdec, parallax, error, ruwe = (float(v) for v in rows[nearest, 2:])
    reliable = parallax > 0 and parallax > 10 * error and ruwe < MAX_RUWE
    return dict(
        pmra=pmra,
        pmdec=pmdec,
        separation=float(separation[nearest]),
        distance=1000 / parallax if reliable else None,
        distance_err=1000 * error / parallax**2 if reliable else None,
    )


def query_gaia_proper_motion(ra_deg, dec_deg, search_radius_arcsec=3.0):
    """Proper motion (mas/yr) of the nearest Gaia star and its separation, or three ``None``."""
    star = query_gaia_source(ra_deg, dec_deg, search_radius_arcsec)
    return (star["pmra"], star["pmdec"], star["separation"]) if star else (None, None, None)


def apply_proper_motion_correction(ra_deg, dec_deg, pmra_masyr, pmdec_masyr, dt_yr):
    cos_dec = np.cos(np.radians(dec_deg))
    delta_ra = (pmra_masyr * dt_yr) / (cos_dec * 3.6e6)
    delta_dec = (pmdec_masyr * dt_yr) / 3.6e6
    return float(ra_deg + delta_ra), float(dec_deg + delta_dec)


def header_to_list(header) -> list[dict]:
    rows = []
    for key, value in header.items():
        if key in ("COMMENT", "HISTORY"):
            continue
        rows.append({"key": key, "value": str(value), "comment": header.comments[key]})
    return rows
