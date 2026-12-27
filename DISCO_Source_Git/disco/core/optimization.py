import numpy as np
from scipy.ndimage import map_coordinates
from scipy.optimize import minimize

# Relative ΔL/L_min for parabolic σ on incl/PA.
UNCERTAINTY_REL_DL = 5e-3


def geometric_loss(params, image, base_cx, base_cy, crop_rad, rmin_pix, rmax_pix, dim=150, order=1):
    incl, pa, dcx, dcy = params

    local_cx = base_cx + dcx
    local_cy = base_cy + dcy

    x    = np.arange(dim) - dim / 2
    X, Y = np.meshgrid(x, x)

    Xc   = X * np.cos(np.radians(incl))
    Xrot = np.cos(np.radians(pa)) * Xc + np.sin(np.radians(pa)) * Y
    Yrot = -np.sin(np.radians(pa)) * Xc + np.cos(np.radians(pa)) * Y

    scale  = (crop_rad * 2) / dim
    coords = [Yrot * scale + local_cy, -Xrot * scale + local_cx]

    out_of_bounds = (
        (coords[0] < 0) | (coords[0] >= image.shape[0]) |
        (coords[1] < 0) | (coords[1] >= image.shape[1])
    )
    if np.sum(out_of_bounds) > 0.1 * (dim * dim):
        return 1e12

    deproj  = map_coordinates(image, coords, order=order, mode='constant', cval=0.0)
    r_steps = int(dim / 2)
    r_pix = np.arange(r_steps, dtype=float)  # 1 px steps in the deproj grid
    R, TH   = np.meshgrid(r_pix, np.linspace(-np.pi, np.pi, 180))
    polar   = map_coordinates(deproj, [R * np.sin(TH) + dim / 2, R * np.cos(TH) + dim / 2],
                              order=1, mode='constant', cval=0.0)

    scale_polar = r_steps / crop_rad
    idx_min     = max(0, int(rmin_pix * scale_polar))
    idx_max     = min(r_steps, int(rmax_pix * scale_polar))
    if idx_max <= idx_min + 2:
        idx_min, idx_max = 0, r_steps

    polar_crop = np.clip(polar[:, idx_min:idx_max], 0, None)
    profile = np.mean(polar_crop, axis=0)
    if np.max(profile) < 1e-8:
        return 1e12

    norm_factor = profile + (np.max(profile) * 0.01)
    diff = (polar_crop - np.tile(profile, (180, 1))) / np.tile(norm_factor, (180, 1))

    if np.max(profile) > 0:
        norm_prof = profile / np.max(profile)
        mask = norm_prof > 0.03
        rad = np.linspace(0.25, 1.0, len(profile))
        r_weights = np.sqrt(norm_prof) * mask * rad
    else:
        r_weights = np.ones_like(profile)

    delta = 0.5
    huber = np.where(np.abs(diff) <= delta,
                     0.5 * diff**2,
                     delta * (np.abs(diff) - 0.5 * delta))

    return np.sum(huber * r_weights)


def _local_refine(x0, bounds, largs, maxiter=320):
    """Bounded local refinement with L-BFGS-B."""
    return minimize(
        geometric_loss,
        x0=np.asarray(x0, dtype=float),
        args=largs,
        method="L-BFGS-B",
        bounds=bounds,
        options={"maxiter": maxiter, "ftol": 1e-9},
    )


def _pa_offset(center_pa, delta):
    """PA at center+delta with continuous unwrapping for the loss scan."""
    return float((center_pa + delta) % 180.0)


def estimate_geometry_errors(data, pixel_scale, cx, cy, incl, pa, rmin, rmax):
    """Parabolic curvature σ on incl/PA around a solution (degrees)."""
    pad         = 500
    d_pad       = np.pad(data, pad, mode='constant', constant_values=0)
    real_cy_int = int(cy) + pad
    real_cx_int = int(cx) + pad
    offset_y    = (cy + pad) - real_cy_int
    offset_x    = (cx + pad) - real_cx_int
    crop_rad    = int(rmax / pixel_scale * 1.5) + 10

    dc = d_pad[
        real_cy_int - crop_rad : real_cy_int + crop_rad,
        real_cx_int - crop_rad : real_cx_int + crop_rad
    ]

    base_cx = crop_rad + offset_x
    base_cy = crop_rad + offset_y
    rmin_pix = rmin / pixel_scale
    rmax_pix = rmax / pixel_scale

    largs = (dc, base_cx, base_cy, crop_rad, rmin_pix, rmax_pix, 320, 3)

    bnds = [
        (max(0.0, incl - 30.0), min(85.0, incl + 30.0)),
        (None, None),
        (0.0, 0.0),
        (0.0, 0.0),
    ]

    res = _local_refine([incl, pa, 0.0, 0.0], bnds, largs, maxiter=600)

    opt_incl = float(np.clip(res.x[0], 0.0, 85.0))
    opt_pa   = float(res.x[1] % 180.0)

    loss_min = geometric_loss([opt_incl, opt_pa, 0.0, 0.0], *largs)
    if not np.isfinite(loss_min) or loss_min >= 1e11:
        return 2.0, 2.0

    deltas = np.arange(0.25, 12.0, 0.25)

    def _parabolic_error(center, fixed, scan_incl):
        pts = np.concatenate([-deltas[::-1], [0.0], deltas])
        losses = []
        for d in pts:
            if scan_incl:
                params = [np.clip(center + d, 0, 85), fixed, 0.0, 0.0]
            else:
                params = [fixed, _pa_offset(center, d), 0.0, 0.0]
            losses.append(geometric_loss(params, *largs))
        losses = np.asarray(losses, dtype=float)

        valid = np.isfinite(losses) & (losses < loss_min * 2.5)
        if valid.sum() < 5:
            return 5.0
        coeffs = np.polyfit(pts[valid], losses[valid], 2)
        a = coeffs[0]
        if a <= 0:
            return 5.0
        return float(np.clip(np.sqrt(loss_min * UNCERTAINTY_REL_DL / a), 0.3, 10.0))

    return _parabolic_error(opt_incl, opt_pa, True), _parabolic_error(opt_pa, opt_incl, False)


def refine_center_geometry(data, header, pixel_scale, cx, cy, incl, pa, rmin, rmax):
    pad = 300
    d_pad = np.pad(data, pad, mode='constant', constant_values=0)
    real_cy_int = int(cy) + pad
    real_cx_int = int(cx) + pad
    offset_y = (cy + pad) - real_cy_int
    offset_x = (cx + pad) - real_cx_int

    crop_rad = int(rmax / pixel_scale * 1.5) + 10
    crop_rad = max(crop_rad, 20)

    if (real_cy_int - crop_rad < 0 or real_cy_int + crop_rad > d_pad.shape[0] or
            real_cx_int - crop_rad < 0 or real_cx_int + crop_rad > d_pad.shape[1]):
        return cx, cy

    dc = d_pad[real_cy_int - crop_rad:real_cy_int + crop_rad,
               real_cx_int - crop_rad:real_cx_int + crop_rad]

    if dc.shape[0] < 10 or dc.shape[1] < 10:
        return cx, cy

    base_cx = float(crop_rad + offset_x)
    base_cy = float(crop_rad + offset_y)
    rmin_pix = max(rmin, 0.0) / pixel_scale
    rmax_pix = rmax / pixel_scale

    bmaj_pix = max((header.get('BMAJ', 0) * 3600) / pixel_scale, 2.0)
    center_lim = max(bmaj_pix * 2.0, 0.15 / pixel_scale)

    largs = (dc, base_cx, base_cy, crop_rad, rmin_pix, rmax_pix, 120, 1)

    loss_ref = geometric_loss([incl, pa, 0.0, 0.0], *largs)
    if not np.isfinite(loss_ref) or loss_ref >= 1e11:
        return cx, cy

    res = minimize(
        lambda p: geometric_loss([incl, pa, p[0], p[1]], *largs),
        x0=[0.0, 0.0],
        method='L-BFGS-B',
        bounds=[(-center_lim, center_lim), (-center_lim, center_lim)],
        options={'maxiter': 300, 'ftol': 1e-9},
    )

    dcx, dcy = float(res.x[0]), float(res.x[1])

    if not np.isfinite(dcx) or not np.isfinite(dcy):
        return cx, cy
    if abs(dcx) > center_lim or abs(dcy) > center_lim:
        return cx, cy
    if res.fun >= loss_ref:
        return cx, cy

    return float(cx + dcx), float(cy + dcy)
