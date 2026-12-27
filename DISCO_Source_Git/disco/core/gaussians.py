"""Gaussian rings of a radial profile: found automatically, or started from given values.

Every point counts by its own error plus a few per cent of its value. A plain
least-squares fit follows only the bright centre and misses the faint outer rings.
"""

from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import least_squares

MAX_COMPONENTS = 10
FWHM = 2 * np.sqrt(2 * np.log(2))
# A Gaussian never describes a real ring better than this fraction of its height.
TOLERANCE = 0.04
# The levels that decide what is a ring were set on real and simulated disks in units of
# this share of the error of the profile.
SENSITIVITY = 0.75
BASELINES = ("none", "constant", "linear")


def _gaussians(x, popt):
    """Sum of (amplitude, centre, sigma) triples over offset + slope * x."""
    x = np.asarray(x, float)
    total = popt[-2] + popt[-1] * x
    for a, center, sigma in np.reshape(popt[:-2], (-1, 3)):
        total = total + a * np.exp(-0.5 * ((x - center) / sigma) ** 2)
    return total


def _jacobian(x, popt):
    columns = []
    for a, center, sigma in np.reshape(popt[:-2], (-1, 3)):
        t = (x - center) / sigma
        shape = np.exp(-0.5 * t**2)
        columns += [shape, a * shape * t / sigma, a * shape * t**2 / sigma]
    return np.column_stack([*columns, np.ones(len(x)), x])


def _solve(x, y, weight, seeds, lower, upper, free, evaluations=400):
    """Bounded fit of the parameters marked in ``free``; the others keep their seed.

    Returns (parameters, which were free, chi squared).
    """
    p, free = np.array(seeds, float), np.asarray(free, bool)
    lo, hi = np.asarray(lower, float)[free], np.asarray(upper, float)[free]
    p[free] = np.clip(p[free], lo, hi)

    def full(q):
        out = p.copy()
        out[free] = q
        return out

    if free.any():
        fit = least_squares(
            lambda q: (_gaussians(x, full(q)) - y) * weight,
            p[free], jac=lambda q: _jacobian(x, full(q))[:, free] * weight[:, None],
            bounds=(lo, hi), x_scale="jac", max_nfev=evaluations,
        )  # fmt: skip
        if fit.status < 0:
            raise RuntimeError("no solution was found")
        p = full(fit.x)
    residual = (_gaussians(x, p) - y) * weight
    chi = float(residual @ residual)
    return p, free, chi


def _errors(x, y, weight, popt, free, resolution, noise=None):
    """Errors of the free parameters, and NaN for the others.

    Points closer than a beam repeat the same noise, so they count as few
    measurements. The errors follow the measured ``noise``, and grow when the
    profile departs from the model by more than it: a ring is seldom a Gaussian.
    """
    errors = np.full(len(popt), np.nan)
    if not free.any():
        return errors
    jac = _jacobian(x, popt)[:, free] * weight[:, None]
    scale = np.linalg.norm(jac, axis=0)
    scale[scale == 0] = 1
    jac = jac / scale
    solve = np.linalg.pinv(jac.T @ jac) @ jac.T
    known = np.zeros(len(x)) if noise is None else np.nan_to_num(noise, nan=0.0, posinf=0.0)
    measured = bool(known.any())
    known = known * weight if measured else np.ones(len(x))
    # Smoothing with a beam leaves noise that is correlated over sqrt(2) beams.
    width = max(resolution or 0, 1e-9) / FWHM
    shared = np.exp(-((x[:, None] - x) ** 2) / (4 * width**2)) * np.outer(known, known)
    spread = solve @ shared
    # What noise alone would leave around the model, against what is left.
    expected = np.sum(known**2) - np.trace(spread @ jac)
    residual = (_gaussians(x, popt) - y) * weight
    excess = float(residual @ residual) / max(expected, 0.1 * np.sum(known**2))
    variance = np.einsum("ij,ij->i", spread, solve) * (max(excess, 1.0) if measured else excess)
    errors[free] = np.sqrt(np.maximum(0, variance)) / scale
    return errors


def _structures(x, y, resolution, errors=None, scale=0.25):
    """Radii where the profile bends downwards: peaks and unresolved shoulders.

    Returns (height above its surroundings, radius, width) triples. The profile
    is mirrored through the centre so a central source is found at radius zero.
    """
    step = float(np.median(np.diff(x)))
    inner = int(round(x[0] / step))
    mirrored = inner == 0
    full = np.concatenate([y[:0:-1], y]) if mirrored else y
    offset = len(y) - 1 if mirrored else 0
    size = max(resolution or 0, 3 * step) / step
    smooth = gaussian_filter1d(full, size * scale, mode="nearest")
    bend = np.gradient(np.gradient(smooth))
    edge = 0 if mirrored else 1
    noise = np.zeros(len(y)) if errors is None else np.nan_to_num(np.asarray(errors, float), nan=0.0, posinf=0.0)
    extent = float(np.ptp(y))
    found = []
    for i in range(offset + edge, len(full) - 1):
        if not (bend[i] < 0 and bend[i] <= bend[i - 1] and bend[i] < bend[i + 1]):
            continue
        left = right = i
        while left > 0 and bend[left - 1] > bend[left]:
            left -= 1
        while right < len(full) - 1 and bend[right + 1] > bend[right]:
            right += 1
        if right >= len(full) - 2 and right - i < size * 0.5:
            continue  # cut by the end of the window
        chord = smooth[left] + (smooth[right] - smooth[left]) * (i - left) / max(1, right - left)
        height = float(smooth[i] - chord)
        error = float(noise[i - offset])
        # Bends under 1% of the range must stand out more clearly from the noise.
        if height < 0.004 * extent or height < (3 if height >= 0.01 * extent else 5) * error:
            continue
        inflection = [j for j in range(left, right) if bend[j] * bend[j + 1] <= 0]
        width = (inflection[-1] - inflection[0]) / 2 if len(inflection) > 1 else (right - left) / 4
        structure = [height, float(x[i - offset]), max(width, size / 2.3548 * 0.6) * step]
        # Two crests closer than a beam and a half, without a real gap between
        # them, are ripples on one ring.
        if found and structure[1] - found[-1][1] < 1.5 * size * step:
            a, b = int(round((found[-1][1] - x[0]) / step)), i - offset
            part = smooth[a + offset : b + offset + 1]
            low, crest = float(np.min(part)), min(float(part[0]), float(part[-1]))
            if crest - low < max(0.02 * extent, 3 * error):
                first, weight = found[-1], found[-1][0] + height
                center = (first[0] * first[1] + height * structure[1]) / weight
                found[-1] = [weight, center, max(first[2], structure[2]) + (structure[1] - first[1]) / 2]
                continue
        found.append(structure)
    return found


def _noise_level(x, y, resolution):
    """Scatter between points a beam apart, when no errors were measured."""
    lag = max(1, int(round((resolution or 0) / float(np.median(np.diff(x))))))
    if len(y) < 4 * lag:
        return 0.0
    bend = y[2 * lag :] - 2 * y[lag:-lag] + y[: -2 * lag]
    return 1.4826 * float(np.median(np.abs(bend - np.median(bend)))) / np.sqrt(6)


def _multiscale(x, y, resolution, errors):
    """Structures from sharp to broad: noise breaks a wide ring at one scale."""
    step = float(np.median(np.diff(x)))
    size = max(resolution or 0, 3 * step)
    if errors is None:
        errors = np.full(len(y), _noise_level(x, y, resolution))
    found = []
    for scale in (0.25, 0.5, 1.0, 2.0):
        # Averaging over more beams lowers the error of a broad structure.
        less = np.asarray(errors, float) / max(1.0, np.sqrt(2 * scale))
        for item in _structures(x, y, resolution, less, scale):
            if all(abs(item[1] - f[1]) > max(1.5 * size, 1.5 * f[2], item[2]) for f in found):
                found.append(item)
    return found


def _seed(x, residual, narrowest):
    """Strongest remaining bump: its height, position and half-maximum width."""
    step = float(np.median(np.diff(x)))
    smooth = gaussian_filter1d(residual, max(narrowest / step, 1), mode="nearest")
    top = int(np.argmax(smooth))
    left = right = top
    while left > 0 and smooth[left - 1] > smooth[top] / 2:
        left -= 1
    while right < len(x) - 1 and smooth[right + 1] > smooth[top] / 2:
        right += 1
    sides = [w for w in (top - left, right - top) if w > 0]
    half = min(sides) if sides else 1
    return [max(float(smooth[top]), 1e-12), float(x[top]), max(half * step / 1.1774, narrowest)]


class _Detector:
    """One Gaussian for each visible structure, plus the smooth disk under them."""

    def __init__(self, x, y, resolution, limit, errors):
        self.x, self.y, self.limit = x, y, limit
        self.step = float(np.median(np.diff(x)))
        self.size = max(resolution or 0, 2 * self.step)
        self.narrowest = self.size / FWHM * 0.5
        self.span, self.extent = float(x[-1] - x[0]), float(np.ptp(y))
        noise = _noise_level(x, y, resolution) if errors is None else SENSITIVITY * np.nan_to_num(errors, nan=0.0, posinf=0.0)
        self.noise = np.broadcast_to(np.asarray(noise, float), y.shape)
        # Nothing below this level can be told from the background.
        self.quiet = max(float(np.median(self.noise)), 0.002 * self.extent)
        self.error = np.sqrt(self.noise**2 + (TOLERANCE * y) ** 2 + self.quiet**2)
        self.weight = 1 / self.error
        # Points within one beam repeat the same measurement.
        self.beams = max(1.0, len(x) * self.step / self.size)
        margin = 0.01 * self.extent + 3 * float(np.median(self.noise))
        self.floor, self.background = min(0.0, float(np.min(y))) - margin, float(np.min(y))

    def level(self, chi):
        """Chi squared for each beam."""
        return chi / len(self.x)

    def fit(self, parts):
        """``parts``: (height, centre, sigma, room, widest, kind). Kept with their best values."""
        seeds, lower, upper = [], [], []
        for height, center, sigma, room, widest, _ in parts:
            seeds += [max(height, 1e-12), center, float(np.clip(sigma, self.narrowest, widest))]
            lower += [0, max(self.x[0], center - room), self.narrowest]
            upper += [np.inf, min(self.x[-1], center + room) + 1e-9, widest]
        # The background never rises above the faintest point: the slope of the
        # outer disk belongs to the disk.
        top = max(self.background + 2 * self.quiet, self.floor + 1e-12)
        seeds += [min(self.background, top), 0]
        lower += [self.floor, -np.inf]
        upper += [top, np.inf]
        free = [True] * (len(seeds) - 1) + [False]
        p, fitted, chi = _solve(self.x, self.y, self.weight, seeds, lower, upper, free)
        found = np.reshape(p[:-2], (-1, 3))
        return p, fitted, chi, [(*row, *part[3:]) for row, part in zip(found.tolist(), parts)]

    def structures(self, resolution):
        """Peaks and shoulders of the profile, and those of its compressed scale."""
        soft = max(5 * self.quiet, 0.01 * self.extent)
        base = self.y - min(0.0, float(np.min(self.y)))
        squeezed = np.arcsinh(base / soft)
        spread = self.noise / np.hypot(base, soft)
        found = _multiscale(self.x, self.y, resolution, self.noise)
        for item in _multiscale(self.x, squeezed, resolution, np.maximum(spread, 1e-4)):
            # A faint ring stands out here as much as a bright one.
            if item[0] >= 0.03 and all(abs(item[1] - f[1]) > max(1.2 * self.size, f[2], 0.7 * item[2]) for f in found):
                value = float(np.interp(item[1], self.x, self.y))
                found.append([max(item[0] * max(value, soft), self.quiet), item[1], item[2]])
        return sorted(found, key=lambda f: f[1])

    def run(self, resolution):
        found = self.structures(resolution)
        if not found:
            top = int(np.argmax(self.y))
            found = [[float(self.y[top]) - self.background, float(self.x[top]), self.span / 4]]
        parts = []
        for n, (_, center, sigma) in enumerate(found):
            near = min((abs(center - o[1]) for m, o in enumerate(found) if m != n), default=self.span)
            # Each Gaussian stays on the structure that called for it.
            room = max(self.size / 2, min(near / 2, 1.5 * sigma))
            height = float(np.interp(center, self.x, self.y)) - self.background
            kind = "centre" if center < self.size / 2 else "ring"
            parts.append((height, center, sigma, room, max(near, 2 * self.size) if len(found) > 1 else self.span, kind))
        best = self.fit(parts)
        best = self.prune(self.complete(best))
        while len(best[3]) > self.limit:
            best = min((self.fit(best[3][:i] + best[3][i + 1 :]) for i in range(len(best[3]))), key=lambda f: f[2])
        return (*best[:3], [(*part[:5], self.name(part)) for part in best[3]])

    def name(self, part):
        """What the fitted Gaussian is, by its place and width."""
        _, center, sigma, _, _, kind = part
        if kind == "ring" and center < self.size / 2:
            return "centre"
        # A bell wider than its own radius covers the centre: it is not a ring.
        return "extended" if FWHM * sigma > max(6 * self.size, 2 * center) else kind

    def complete(self, best):
        """What the structures leave: a shoulder too broad for them, or a smooth disk."""
        for _ in range(4):
            level = self.level(best[2])
            if level < 0.25 or len(best[3]) >= self.limit + 2:
                break
            trials, parts = [], best[3]
            left = self.y - _gaussians(self.x, best[0])
            height, center, sigma = _seed(self.x, left * self.weight, max(self.narrowest, self.size / 2))
            height = max(float(np.interp(center, self.x, left)), 1e-12)
            apart = all(abs(center - p[1]) > max(1.5 * self.size, 1.2 * min(p[2], p[3] * 2)) for p in parts if p[5] != "extended")
            if apart and self.size <= center <= self.x[-1] - self.size:
                near = min(abs(center - p[1]) for p in parts)
                trial = self.fit([*parts, (height, center, sigma, max(self.size, near / 2), max(near, 2 * self.size), "ring")])
                trials.append((self.level(trial[2]) * 1.15, trial))
            if sum(p[5] == "extended" for p in parts) < 2 and self.x[0] < self.size:
                for width in (0.15, 0.5):
                    disk = (max(self.extent * 0.1, self.quiet), float(self.x[0]), width * self.span, self.step, 2 * self.span, "extended")
                    trial = self.fit([*parts, disk])
                    trials.append((self.level(trial[2]), trial))
            if not trials:
                break
            value, trial = min(trials, key=lambda t: t[0])
            if value > 0.7 * level:
                break
            best = trial
        return best

    def prune(self, best):
        """Drop what changes nothing that can be seen."""
        while len(best[3]) > 1:
            trials = []
            for i, part in enumerate(best[3]):
                local = float(np.interp(part[1], self.x, self.error))
                trial = self.fit(best[3][:i] + best[3][i + 1 :])
                lost = self.level(trial[2]) - self.level(best[2])
                # Counted where the component is, not over the whole profile.
                share = lost * len(self.x) * self.step / max(2 * part[2], self.size)
                trials.append((share if part[0] > local else 0.0, trial))
            share, trial = min(trials, key=lambda t: t[0])
            if share > 0.5:
                break
            best = trial
        return best


def _guided(x, y, weight, guesses, baseline, background, slope, rmin, rmax):
    """Fit from starting values given by the user, some of them held."""
    seeds, lower, upper, free = [], [], [], []
    for g in guesses:
        held = g.get("fixed") or ()
        seeds += [g["amplitude"], g["peak_radius"], g["fwhm"] / FWHM]
        lower += [-np.inf, rmin, 1e-9]
        upper += [np.inf, rmax, np.inf]
        free += [name not in held for name in ("amplitude", "peak_radius", "fwhm")]
        for i in (-3, -2, -1):
            if not free[i]:
                lower[i], upper[i] = -np.inf, np.inf
    seeds += [background if baseline != "none" else 0, slope if baseline == "linear" else 0]
    lower += [-np.inf, -np.inf]
    upper += [np.inf, np.inf]
    free += [baseline != "none", baseline == "linear"]
    if len(x) <= sum(free):
        raise RuntimeError(f"{sum(free)} free values need more points than the {len(x)} of this interval")
    return _solve(x, y, weight, seeds, lower, upper, free, 2000)


def _equal(x, y, count, rmin, rmax, narrowest):
    """Exactly ``count`` Gaussians, placed one after another on what is left."""
    weight, span = np.ones(len(x)), float(x[-1] - x[0])
    background = float(np.min(y))
    seeds = [max(float(np.max(y)) - background, 1e-12), float(x[np.argmax(y)]), (rmax - rmin) / 4]
    fit = None
    for n in range(1, count + 1):
        if n > 1:
            seeds = [*fit[0][:-2], *_seed(x, y - _gaussians(x, fit[0]), narrowest)]
            background = fit[0][-2]
        lower = [0, rmin, narrowest if count > 1 else 1e-10] * n + [-np.inf, -np.inf]
        upper = [np.inf, rmax, 2 * span if count > 1 else np.inf] * n + [np.inf, np.inf]
        fit = _solve(x, y, weight, [*seeds, background, 0], lower, upper, [True] * (3 * n + 1) + [False], 2000)
    return fit


def _safe(values):
    return [float(v) if np.isfinite(v) else None for v in values]


def fit_profile(radius, intensity, rmin, rmax, components=1, resolution=0.0, errors=None, guesses=None, baseline="constant"):
    """Fit rings plus a background to the part of a profile between two radii.

    ``components=0`` finds how many are needed. ``guesses`` starts from given
    rings instead: dictionaries with ``amplitude``, ``peak_radius``, ``fwhm`` and,
    in ``fixed``, the names of the values that must not change.
    """
    result = dict(status="not_requested", reason="Choose a radial fitting window.", model=[])
    if not (np.isfinite(rmin) and np.isfinite(rmax)) or rmax <= rmin:
        return result
    r, values = np.asarray(radius, float), np.asarray(intensity, float)
    good = (r >= rmin) & (r <= rmax) & np.isfinite(values)
    needed = 6 if guesses else max(6, 3 * components + 2)
    if good.sum() < needed:
        count = "six" if needed == 6 else str(needed)
        return dict(result, status="insufficient_data", reason=f"At least {count} valid radial samples are required.")
    x, y = r[good], values[good]
    spread = None if errors is None else np.asarray(errors, float)[good]
    detector = _Detector(x, y, resolution, components or MAX_COMPONENTS, spread)
    slope = 0.0
    try:
        if guesses:
            kinds = [g.get("kind") or "ring" for g in guesses]
            popt, free, _ = _guided(
                x, y, detector.weight, guesses, baseline, detector.background, slope, rmin, rmax
            )
        elif components:
            kinds = ["ring"] * components
            popt, free, _ = _equal(x, y, components, rmin, rmax, detector.narrowest)
        else:
            popt, free, _, parts = detector.run(resolution)
            kinds = [p[5] for p in parts]
        weight = np.ones(len(x)) if components and not guesses else detector.weight
        deviation = _errors(x, y, weight, popt, free, resolution, spread)
    except (RuntimeError, ValueError, FloatingPointError, np.linalg.LinAlgError) as exc:
        return dict(result, status="failed", reason=f"Gaussian fit did not converge: {exc}")
    rings = []
    for n, kind in enumerate(kinds):
        a, center, sigma = popt[3 * n : 3 * n + 3]
        ea, ec, es = deviation[3 * n : 3 * n + 3]
        rings.append(
            dict(
                kind=kind,
                amplitude=float(a),
                peak_radius=float(center),
                sigma=float(sigma),
                fwhm=float(FWHM * sigma),
                errors=dict(zip(("amplitude", "peak_radius", "fwhm"), _safe([ea, ec, FWHM * es]))),
                fixed=list(guesses[n].get("fixed") or ()) if guesses else [],
            )
        )
    # The strongest ring keeps the single-component fields used elsewhere.
    main = max(rings, key=lambda c: c["amplitude"])
    rings.sort(key=lambda c: c["peak_radius"])
    return dict(
        status="success",
        reason=None,
        amplitude=main["amplitude"],
        peak_intensity=main["amplitude"],
        peak_radius=main["peak_radius"],
        sigma=main["sigma"],
        fwhm=main["fwhm"],
        background=float(popt[-2]),
        slope=float(popt[-1]),
        baseline=baseline if guesses else "constant",
        model=_safe(_gaussians(r, popt)),
        errors=_safe(deviation[:-1]),
        components=rings,
        automatic=components == 0 and not guesses,
        edited=bool(guesses),
        requested_components=components,
        rms_residual=float(np.sqrt(np.mean((y - _gaussians(x, popt)) ** 2))),
        rmin=rmin,
        rmax=rmax,
    )
