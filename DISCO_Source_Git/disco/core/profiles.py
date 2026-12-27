"""Radial profiles, model/residuals, Gaussian ring fit, and analysis pipeline."""
from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter1d, map_coordinates
from scipy.optimize import curve_fit

from disco.core.units import get_pixel_scale_arcsec, mjy_to_tb


def gaussian(x, a, x0, sigma, c):
    return a * np.exp(-(x - x0) ** 2 / (2 * sigma ** 2)) + c


def _nanmean_axis0(arr):
    """Mean over axis 0 ignoring NaN; all-NaN columns give NaN without warnings."""
    a = np.asarray(arr, dtype=np.float64)
    good = np.isfinite(a)
    count = good.sum(axis=0)
    total = np.where(good, a, 0.0).sum(axis=0)
    out = np.full(a.shape[1], np.nan)
    np.divide(total, count, out=out, where=count > 0)
    return out


def extract_profile(data, header, incl, pa, pixel_scale, cx, cy, limit_arcsec, noise=None):
    """Azimuthally-averaged brightness-temperature profile (CLI-compatible)."""
    from disco.core.science import independent_samples, ring_error

    pa_rad, incl_rad = np.radians(pa), np.radians(incl)
    # The grid has native pixels: a large disk needs a larger one to fit.
    dim = max(1000, 2 * int(np.ceil(limit_arcsec / pixel_scale)) + 4)
    X, Y = np.meshgrid(np.arange(dim) - dim / 2.0, np.arange(dim) - dim / 2.0)
    Xc = X * np.cos(incl_rad)
    Xrot = np.cos(pa_rad) * Xc + np.sin(pa_rad) * Y
    Yrot = -np.sin(pa_rad) * Xc + np.cos(pa_rad) * Y
    coords = [Yrot + cy, -Xrot + cx]
    # A cubic spline is fitted to all the pixels it is given: only those around the disk are needed.
    (y0, y1), (x0, x1) = (
        (max(0, int(axis.min()) - 40), min(size, int(axis.max()) + 41)) for axis, size in zip(coords, data.shape)
    )
    if y1 > y0 and x1 > x0:
        data, coords = data[y0:y1, x0:x1], [coords[0] - y0, coords[1] - x0]
    deproj = map_coordinates(np.asarray(data, dtype=np.float64), coords, order=3, mode="constant", cval=0.0)

    max_radius_pix = int(dim / 2.0)
    R, TH = np.meshgrid(
        radial_pixel_grid(max_radius_pix),
        np.linspace(-180, 180, 361),
    )
    # Mirroring an even grid takes the disk centre from dim/2 to dim/2 - 1.
    polar_coords = [R * np.sin(np.radians(TH)) + dim / 2.0, R * np.cos(np.radians(TH)) + dim / 2.0 - 1]
    polar_full = map_coordinates(np.fliplr(deproj), polar_coords, order=1, mode="constant", cval=0.0)
    polar_flipped = np.flipud(polar_full)
    prof_full = np.nanmean(polar_flipped, axis=0)
    std_full = np.nanstd(polar_flipped, axis=0)

    r_arcsec = radial_pixel_grid(max_radius_pix) * pixel_scale
    independent = independent_samples(r_arcsec, header, incl, pa, 360)
    err_full = ring_error(std_full**2, independent, noise)

    tb_prof = mjy_to_tb(prof_full, header)
    # Scalar factor so errors share TB units even where intensity ≈ 0
    factor = float(mjy_to_tb(np.array([1.0], dtype=float), header)[0])
    tb_err = err_full * factor

    limit_idx = min(np.searchsorted(r_arcsec, limit_arcsec), len(r_arcsec))
    return r_arcsec[:limit_idx], tb_prof[:limit_idx], tb_err[:limit_idx]


def measure_rout_deproj(data, header, pixel_scale, cx, cy, incl, pa, rmin=0.0):
    SNR_THR = 2.0
    gap_tol = 0.50
    pa_rad = np.radians(pa)
    incl_rad = np.radians(incl)
    cos_i = max(np.cos(incl_rad), 0.05)
    bmaj_as = header.get("BMAJ", 0) * 3600.0
    ny, nx = data.shape
    r_max_pix = min(ny // 2, nx // 2, 800)
    y_idx = np.arange(-r_max_pix, r_max_pix + 1)
    x_idx = np.arange(-r_max_pix, r_max_pix + 1)
    Xf, Yf = np.meshgrid(x_idx, y_idx)
    R_maj = -Xf * np.sin(pa_rad) + Yf * np.cos(pa_rad)
    R_min = Xf * np.cos(pa_rad) + Yf * np.sin(pa_rad)
    R_min_dep = R_min / cos_i
    R_pix_fits = np.sqrt(R_maj ** 2 + R_min_dep ** 2)
    R_arcsec = R_pix_fits * pixel_scale
    samp_y = R_maj * np.cos(pa_rad) + R_min * np.sin(pa_rad) + cy
    samp_x = -R_maj * np.sin(pa_rad) + R_min * np.cos(pa_rad) + cx
    deproj = map_coordinates(data, [samp_y, samp_x], order=1, mode="constant", cval=0.0)
    r_arr = R_arcsec.ravel()
    d_arr = deproj.ravel()
    r_max_as = r_max_pix * pixel_scale
    bin_size = pixel_scale
    bins = np.arange(0, r_max_as + bin_size, bin_size)
    prof = np.zeros(len(bins) - 1)
    for k in range(len(bins) - 1):
        m = (r_arr >= bins[k]) & (r_arr < bins[k + 1])
        if m.sum() > 3:
            prof[k] = np.nanmean(d_arr[m])
    r_centers = (bins[:-1] + bins[1:]) / 2.0
    r_85 = r_max_as * 0.85
    edge_mask = r_arr > r_85
    if edge_mask.sum() > 50:
        rms = max(float(np.nanstd(d_arr[edge_mask])), 1e-10)
    else:
        edge = np.concatenate([
            data[:8, :].ravel(), data[-8:, :].ravel(),
            data[:, :8].ravel(), data[:, -8:].ravel(),
        ])
        rms = max(float(np.nanstd(edge)), 1e-10)
    prof_s = gaussian_filter1d(prof, sigma=2)
    gap_bins = max(1, int(gap_tol / bin_size))
    rout_idx = 0
    gap_count = 0
    for k, (r, v) in enumerate(zip(r_centers, prof_s)):
        if r < rmin:
            continue
        if v > SNR_THR * rms:
            rout_idx = k
            gap_count = 0
        else:
            gap_count += 1
            if gap_count > gap_bins:
                break
    margin = max(bmaj_as * 1.0, pixel_scale * 3, 0.03)
    return float(np.clip(r_centers[rout_idx] + margin, 0.10, 8.0))


def fit_gaussian_ring(radius, intensity, fit_rmin, fit_rmax):
    if fit_rmax <= fit_rmin or (fit_rmax - fit_rmin) <= 0.05:
        return None
    radius = np.asarray(radius, dtype=float)
    intensity = np.asarray(intensity, dtype=float)
    mask = (radius >= fit_rmin) & (radius <= fit_rmax) & np.isfinite(intensity)
    x_region = radius[mask]
    y_region = intensity[mask]
    if len(y_region) <= 5:
        return None
    try:
        idx_max = int(np.argmax(y_region))
        amp_guess = float(y_region[idx_max])
        if amp_guess <= 0:
            return None
        mean_guess = float(x_region[idx_max])
        sigma_guess = (fit_rmax - fit_rmin) / 4
        p0 = [amp_guess, mean_guess, sigma_guess, 0.0]
        popt, _ = curve_fit(gaussian, x_region, y_region, p0=p0, maxfev=2000)
        return {
            "peak_radius": float(popt[1]),
            "fwhm": float(2.355 * abs(popt[2])),
            "peak_intensity": float(popt[0]),
        }
    except Exception:
        return None


def _json_safe(values):
    """NaN/Inf are not valid JSON — emit null so the client can show gaps."""
    return [None if not np.isfinite(v) else float(v) for v in np.asarray(values, dtype=float)]


def run_analysis_pipeline(data, header, cx, cy, pa, incl, rout, fit_rmin=0.0, fit_rmax=0.0,
                          display_dim=None, fov_margin=1.15, fov_arcsec=None, fit_components=1,
                          fit_guesses=None, fit_baseline="constant", noise=None):
    """Shared interactive science pipeline with explicit physical coordinates."""
    from disco.core.science import analyze
    return analyze(data, header, cx, cy, incl, pa, rout, fit_rmin, fit_rmax,
                   fov_arcsec=fov_arcsec, display_dim=display_dim, fov_margin=fov_margin,
                   fit_components=fit_components, fit_guesses=fit_guesses, fit_baseline=fit_baseline, noise=noise)


def run_measured_analysis(data, header, incl_err=None, pa_err=None, centre_err=None, **params):
    """The interactive analysis, with the error of the flux from the sky around the disk.

    Given the errors of the geometry, the profile also says how much it depends on them.

    The noise needs pixels beyond the crop that the analysis reads.
    """
    from disco.core.science import DiskFrame, add_flux_noise, background_noise, geometry_error, safe

    place = [params[key] for key in ("cx", "cy", "incl", "pa")]
    noise = background_noise(data, header, *place, params["rout"])
    result = run_analysis_pipeline(data, header, noise=noise, **params)
    add_flux_noise(result["profile"]["cumulative"], header, DiskFrame(header, *place), noise)
    profile = result["profile"]
    mean = np.array(profile["native"], float)
    moved = geometry_error(data, header, *place, profile["radius"], mean, incl_err, pa_err, centre_err)
    profile["geometry_error"] = None if moved is None else safe(moved)
    return result


def make_result_header(base_header, array_2d, product: str, extent=None, pixel_scale=None):
    """Build a FITS header suitable for a derived 2D product (avoids invalid WCS)."""
    from astropy.io import fits as afits

    hdr = afits.Header()
    for key in ("OBJECT", "TELESCOP", "INSTRUME", "OBSERVER", "DATE-OBS", "BUNIT", "BMAJ", "BMIN", "BPA", "RESTFRQ"):
        if key in base_header:
            hdr[key] = base_header[key]
    hdr["NAXIS"] = 2
    hdr["NAXIS1"] = array_2d.shape[1]
    hdr["NAXIS2"] = array_2d.shape[0]
    hdr["DISCOPRD"] = product
    if pixel_scale is None:
        pixel_scale = get_pixel_scale_arcsec(base_header)
    if product == "polar":
        # X = radius [arcsec], Y = azimuth [deg]
        hdr["CTYPE1"] = "RADIUS"
        hdr["CTYPE2"] = "AZIMUTH"
        hdr["CUNIT1"] = "arcsec"
        hdr["CUNIT2"] = "deg"
        if extent:
            r0, r1, a0, a1 = extent
            hdr["CRPIX1"] = 1.0
            hdr["CRVAL1"] = float(r0)
            hdr["CDELT1"] = float((r1 - r0) / max(array_2d.shape[1] - 1, 1))
            hdr["CRPIX2"] = 1.0
            hdr["CRVAL2"] = float(a0)
            hdr["CDELT2"] = float((a1 - a0) / max(array_2d.shape[0] - 1, 1))
    else:
        hdr["CTYPE1"] = "OFFSETX"
        hdr["CTYPE2"] = "OFFSETY"
        hdr["CUNIT1"] = "arcsec"
        hdr["CUNIT2"] = "arcsec"
        hdr["CRPIX1"] = array_2d.shape[1] / 2.0
        hdr["CRPIX2"] = array_2d.shape[0] / 2.0
        hdr["CRVAL1"] = 0.0
        hdr["CRVAL2"] = 0.0
        hdr["CDELT1"] = -float(pixel_scale)
        hdr["CDELT2"] = float(pixel_scale)
    return hdr


def radial_pixel_grid(max_radius_pix):
    """Integer-pixel radial sample grid ``0, 1, …, N-1`` (1 px spacing).

    Avoids ``linspace(0, N, N)``, whose step is ``N/(N-1) ≈ 1.002``.
    """
    n = int(max_radius_pix)
    if n <= 0:
        return np.zeros(0, dtype=float)
    return np.arange(n, dtype=float)
