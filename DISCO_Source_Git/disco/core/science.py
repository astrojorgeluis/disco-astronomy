"""Physical coordinate and unit contracts for the interactive disk workflow.

Disk x is the minor axis (positive towards west at PA=0); y is the major
axis. PA is east of north. All transforms use zero-based pixel centres.
"""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor

import astropy.units as u
import numpy as np
from astropy.wcs import WCS
from astropy.wcs.utils import pixel_to_skycoord, skycoord_to_pixel
from scipy import ndimage
from scipy.ndimage import map_coordinates

from disco.core.gaussians import MAX_COMPONENTS, fit_profile  # noqa: F401
from disco.core.units import header_frequency


def safe(values):
    return [float(x) if np.isfinite(x) else None for x in np.asarray(values)]


def smooth_map(transform, a, b, tolerance):
    """Evaluate a smooth coordinate transform on many points at once.

    Over a small field the projection is almost linear, so a cubic fitted to exact
    values follows it far below a pixel. Its error is checked at other points; when
    it exceeds the tolerance, every point is transformed exactly.
    """
    a, b = np.broadcast_arrays(np.asarray(a, float), np.asarray(b, float))
    if a.size < 20000:
        return transform(a, b)
    low, high = np.array([a.min(), b.min()]), np.array([a.max(), b.max()])
    middle, half = (low + high) / 2, (high - low) / 2
    if not np.isfinite(half).all() or not (half > 0).all():
        return transform(a, b)

    def exact(nodes):
        u, v = (grid.ravel() for grid in np.meshgrid(nodes, nodes))
        return u, v, np.array(transform(middle[0] + half[0] * u, middle[1] + half[1] * v))

    def evaluate(table, u, v):
        rows = [((row[3] * u + row[2]) * u + row[1]) * u + row[0] for row in table]
        return ((rows[3] * v + rows[2]) * v + rows[1]) * v + rows[0]

    u, v, values = exact(np.cos(np.pi * (np.arange(6) + 0.5) / 6))
    tu, tv, truth = exact(np.linspace(-1, 1, 7))
    if not np.isfinite(values).all() or not np.isfinite(truth).all():
        return transform(a, b)
    basis = np.stack([v**j * u**i for j in range(4) for i in range(4)], axis=1)
    tables = np.linalg.lstsq(basis, values.T, rcond=None)[0].T.reshape(2, 4, 4)
    if max(np.abs(evaluate(t, tu, tv) - y).max() for t, y in zip(tables, truth)) > tolerance:
        return transform(a, b)
    out = np.empty((2, a.size))
    flat_a, flat_b = a.ravel(), b.ravel()
    for start in range(0, a.size, 32768):
        part = slice(start, start + 32768)
        u, v = (flat_a[part] - middle[0]) / half[0], (flat_b[part] - middle[1]) / half[1]
        for k, table in enumerate(tables):
            out[k, part] = evaluate(table, u, v)
    return out[0].reshape(a.shape), out[1].reshape(a.shape)


class DiskFrame:
    def __init__(self, header, cx, cy, incl=0, pa=0):
        self.cx, self.cy, self.incl, self.pa = map(float, (cx, cy, incl, pa))
        if not all(np.isfinite([cx, cy, incl, pa])) or not 0 <= incl < 90:
            raise ValueError("Geometry must be finite; inclination must be between 0 and 90 degrees")
        self.cos_i = np.cos(np.deg2rad(incl))
        self.s, self.c = np.sin(np.deg2rad(pa)), np.cos(np.deg2rad(pa))
        self.wcs = None
        try:
            wcs = WCS(header, fix=False).celestial
            if wcs.has_celestial:
                self.wcs = wcs
                self.center = pixel_to_skycoord(cx, cy, wcs, origin=0).icrs
                self.matrix = wcs.pixel_scale_matrix * 3600
        except (ValueError, TypeError):
            pass
        if self.wcs is None:
            if "CD1_1" in header and "CD2_2" in header:
                self.matrix = (
                    np.array(
                        [[header["CD1_1"], header.get("CD1_2", 0)], [header.get("CD2_1", 0), header["CD2_2"]]], float
                    )
                    * 3600
                )
            elif "CDELT1" in header and "CDELT2" in header:
                self.matrix = (
                    np.diag([header["CDELT1"], header["CDELT2"]])
                    * 3600
                    @ np.array(
                        [
                            [header.get("PC1_1", 1), header.get("PC1_2", 0)],
                            [header.get("PC2_1", 0), header.get("PC2_2", 1)],
                        ]
                    )
                )
            else:
                raise ValueError(
                    "Angular pixel scale is missing. Deprojection requires a celestial WCS or a valid CD/CDELT matrix."
                )
        self.area = abs(float(np.linalg.det(self.matrix)))
        if not np.isfinite(self.area) or self.area <= 0:
            raise ValueError("Invalid angular pixel scale")
        self.scale = np.sqrt(self.area)
        self.inverse = np.linalg.inv(self.matrix)

    def _sky_to_pixels(self, east, north):
        sky = self.center.spherical_offsets_by(np.asarray(east) * u.arcsec, np.asarray(north) * u.arcsec)
        return skycoord_to_pixel(sky, self.wcs, origin=0)

    def _pixels_to_sky(self, x, y):
        sky = pixel_to_skycoord(x, y, self.wcs, origin=0).icrs
        east, north = self.center.spherical_offsets_to(sky)
        return east.arcsec, north.arcsec

    def sky_to_pixels(self, east, north):
        if self.wcs is not None:
            return smooth_map(self._sky_to_pixels, east, north, 1e-5)
        x = self.inverse[0, 0] * east + self.inverse[0, 1] * north + self.cx
        y = self.inverse[1, 0] * east + self.inverse[1, 1] * north + self.cy
        return x, y

    def pixels_to_sky(self, x, y):
        if self.wcs is not None:
            return smooth_map(self._pixels_to_sky, x, y, 1e-5 * self.scale)
        return (
            self.matrix[0, 0] * (x - self.cx) + self.matrix[0, 1] * (y - self.cy),
            self.matrix[1, 0] * (x - self.cx) + self.matrix[1, 1] * (y - self.cy),
        )

    def disk_to_sky(self, minor, major):
        return -self.c * self.cos_i * minor + self.s * major, self.s * self.cos_i * minor + self.c * major

    def sky_to_disk(self, east, north):
        return (-self.c * east + self.s * north) / self.cos_i, self.s * east + self.c * north

    def disk_grid(self, x0, y0, shape):
        """Disk coordinates of every pixel of a window, on the plane tangent at the centre."""
        to_disk = np.array([[-self.c / self.cos_i, self.s / self.cos_i], [self.s, self.c]]) @ self.matrix
        dx = (np.arange(shape[1]) + x0 - self.cx)[None]
        dy = (np.arange(shape[0]) + y0 - self.cy)[:, None]
        return tuple(a * dx + b * dy for a, b in to_disk)

    def describe(self):
        out = dict(
            cx=self.cx,
            cy=self.cy,
            incl=self.incl,
            pa=self.pa,
            matrix=self.matrix.tolist(),
            pixel_area_arcsec2=self.area,
        )
        if self.wcs is not None:
            out.update(ra_deg=float(self.center.ra.deg), dec_deg=float(self.center.dec.deg))
        return out


def sample_source(source, x, y):
    """Sample a bounded source section; unknown coverage remains NaN."""
    x, y = np.asarray(x), np.asarray(y)
    finite = np.isfinite(x) & np.isfinite(y)
    out = np.full(x.shape, np.nan, dtype=np.float32)
    if not finite.any():
        return out
    x0, y0 = max(0, int(np.floor(x[finite].min())) - 3), max(0, int(np.floor(y[finite].min())) - 3)
    x1, y1 = (
        min(source.shape[1], int(np.ceil(x[finite].max())) + 4),
        min(source.shape[0], int(np.ceil(y[finite].max())) + 4),
    )
    if x1 <= x0 or y1 <= y0:
        return out
    crop = np.asarray(source[y0:y1, x0:x1], dtype=np.float32)
    valid = np.isfinite(crop)
    filled = np.where(valid, crop, 0)
    mask = valid.astype(np.float32)

    def sample(rows):
        coords = [y[rows] - y0, x[rows] - x0]
        values = map_coordinates(filled, coords, order=1, mode="constant", cval=0)
        weights = map_coordinates(mask, coords, order=1, mode="constant", cval=0)
        np.divide(values, weights, out=out[rows], where=finite[rows] & (weights > 0.999))

    if x.ndim < 2 or x.size < 200000:
        sample(...)
        return out
    # SciPy releases the interpreter while it interpolates, so the rows share the cores.
    workers = min(4, os.cpu_count() or 1)
    step = -(-len(x) // (2 * workers))
    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(sample, [slice(k, k + step) for k in range(0, len(x), step)]))
    return out


def unit_contract(header, pixel_area):
    """No assumed frequency/beam: missing physical metadata disables conversions."""
    native = str(header.get("BUNIT", "")).strip()
    beam = None
    try:
        major, minor = float(header.get("BMAJ", 0)), float(header.get("BMIN", 0))
        if major > 0 and minor > 0:
            beam = np.pi * major * minor / (4 * np.log(2)) * (np.pi / 180) ** 2 * u.sr
    except (ValueError, TypeError):
        pass
    hz, _ = header_frequency(header)
    freq = hz * u.Hz if hz else None
    factor = None
    tb_factor = None
    reason = None
    try:
        unit = u.Unit(native) if native else None
        area_sr = (pixel_area * (u.arcsec**2)).to(u.sr)
        if unit is None:
            reason = "BUNIT is missing; intensity units are unknown."
        elif unit.is_equivalent(u.Jy / u.beam):
            if beam is None:
                reason = "A valid BMAJ and BMIN are required for Jy/beam flux integration."
            else:
                factor = (1 * unit).to_value(u.Jy / u.beam) * area_sr.value / beam.value
                if freq is not None:
                    tb_factor = (1 * unit).to_value(u.K, equivalencies=u.brightness_temperature(freq, beam_area=beam))
        elif unit.is_equivalent(u.Jy / u.sr):
            factor = (1 * unit).to_value(u.Jy / u.sr) * area_sr.value
            if freq is not None:
                tb_factor = (1 * unit).to_value(u.K, equivalencies=u.brightness_temperature(freq))
        elif unit.is_equivalent(u.Jy / u.pixel):
            factor = (1 * unit).to_value(u.Jy / u.pixel)
            if freq is not None:
                tb_factor = (
                    (1 * unit).to_value(u.Jy / u.pixel)
                    / area_sr.value
                    * (1 * u.Jy / u.sr).to_value(u.K, equivalencies=u.brightness_temperature(freq))
                )
        elif unit.is_equivalent(u.K):
            tb_factor = (1 * unit).to_value(u.K)
            if freq is not None:
                factor = (1 * unit).to_value(u.Jy / u.sr, equivalencies=u.brightness_temperature(freq)) * area_sr.value
            else:
                reason = "Observing frequency is required to convert temperature to integrated flux."
        else:
            reason = f"Integrated flux conversion is unavailable for {native}."
    except (ValueError, TypeError, u.UnitConversionError):
        reason = f"Unsupported intensity unit: {native or 'missing BUNIT'}."
    return dict(
        native=native or "unknown",
        flux_factor=factor,
        tb_factor=tb_factor,
        flux_reason=reason,
        tb_reason=None
        if tb_factor is not None
        else "Brightness temperature requires compatible units, observing frequency and, for Jy/beam, a valid beam.",
        brightness_temperature_convention="Rayleigh-Jeans" if tb_factor is not None else None,
    )


def geometry_error(source, header, cx, cy, incl, pa, radius, mean, incl_err=None, pa_err=None, centre_err=None):
    """Change of the azimuthal mean when the geometry moves within its errors.

    Inclination, position angle and both axes of the centre move one at a time by one
    error in each direction. The root mean square of the two changes is kept, because
    at the top of a ring both lower the profile, and the four are added in quadrature.
    ``None`` without errors: a geometry set by hand declares none.
    """
    if not incl_err or not pa_err:
        return None
    radius = np.asarray(radius, float)
    theta = np.deg2rad(np.arange(-180, 180, 2))
    r, angle = np.meshgrid(radius, theta)
    minor, major = r * np.sin(angle), r * np.cos(angle)
    base = DiskFrame(header, cx, cy, incl, pa)
    shift = (centre_err or 0) / np.sqrt(2)
    moves = [(incl_err, 0, 0, 0), (0, pa_err, 0, 0), (0, 0, shift, 0), (0, 0, 0, shift)]
    points = []
    for tilt, turn, east, north in moves:
        for sign in (1, -1):
            frame = DiskFrame(header, cx, cy, np.clip(abs(incl + sign * tilt), 0, 89), pa + sign * turn)
            e, n = frame.disk_to_sky(minor, major)
            points.append(np.stack(base.sky_to_pixels(e + sign * east, n + sign * north)))
    x, y = np.concatenate(points, axis=1)
    samples = sample_source(source, x, y).reshape(4, 2, len(theta), len(radius))
    good = np.isfinite(samples)
    count = good.sum(axis=2)
    moved = np.full(count.shape, np.nan)
    np.divide(np.where(good, samples, 0).sum(axis=2), count, out=moved, where=count > 0)
    return np.sqrt((((moved - np.asarray(mean, float)) ** 2).mean(axis=1)).sum(axis=0))


def independent_samples(radius, header, incl, pa, count):
    """How many independent measurements the mean of ``count`` points around each ring holds.

    Noise is shared between points that lie within about a beam on the sky, where an
    inclined ring is an ellipse and the beam may be another. ``count`` without a beam.
    """
    radius = np.asarray(radius, float)
    major, minor = (abs(float(header.get(key, 0) or 0)) * 3600 for key in ("BMAJ", "BMIN"))
    if not major or not len(radius):
        return np.full(len(radius), float(count))
    theta = 2 * np.pi * np.arange(count) / count
    turn = np.deg2rad(pa - float(header.get("BPA", 0) or 0))
    along, across = np.cos(theta), np.sin(theta) * np.cos(np.deg2rad(incl))
    # In beams, along the axes of the beam.
    u = (along * np.cos(turn) - across * np.sin(turn)) / major
    v = (along * np.sin(turn) + across * np.cos(turn)) / (minor or major)
    apart = (u[:, None] - u) ** 2 + (v[:, None] - v) ** 2
    # It changes slowly with the radius.
    nodes = np.unique(np.concatenate([np.linspace(0, 1, 24), np.linspace(0, 1, 24) ** 3])) * radius.max()
    held = [1 / np.mean(np.exp(-2 * np.log(2) * r**2 * apart)) for r in nodes]
    return np.interp(radius, nodes, held)


def ring_error(variance, independent, noise=None):
    """Error of the mean around a ring from the scatter of its points.

    Near the centre all the points are the same measurement and do not scatter: there the
    noise of the image is what counts.
    """
    scatter = np.asarray(variance, float) * independent / np.maximum(independent - 1, 1)
    return np.sqrt(np.maximum(scatter, noise["stddev"] ** 2 if noise else 0) / independent)


def background_noise(source, header, cx, cy, incl, pa, rout):
    """Noise around the disk: median and spread of the pixels outside it.

    Three-sigma clipping about the median drops emission beyond the radius.
    """
    ny, nx = source.shape
    try:
        frame = DiskFrame(header, cx, cy, incl, pa)
        # A starting radius may be far smaller than the disk: a window that only
        # follows it would measure the disk itself instead of the sky.
        reach = max(4 * rout / frame.scale, 512, 0.15 * max(ny, nx))
    except ValueError:
        frame, reach = None, max(ny, nx)
    window = [
        max(0, int(cy - reach)),
        min(ny, int(cy + reach) + 1),
        max(0, int(cx - reach)),
        min(nx, int(cx + reach) + 1),
    ]
    if window[1] - window[0] < 16 or window[3] - window[2] < 16:
        window = [0, ny, 0, nx]
    y0, y1, x0, x1 = window
    step = max(1, int(np.ceil(max(y1 - y0, x1 - x0) / 1024)))
    values = np.asarray(source[y0:y1:step, x0:x1:step], dtype=np.float64)
    outside = np.isfinite(values)
    if frame is not None:
        px, py = np.meshgrid(np.arange(x0, x1, step), np.arange(y0, y1, step))
        minor, major = frame.sky_to_disk(*frame.pixels_to_sky(px, py))
        beyond = outside & (np.hypot(minor, major) > 1.2 * rout)
        # A disk that fills the image leaves too little sky: clip all of it.
        if beyond.sum() >= max(100, 0.02 * outside.sum()):
            outside = beyond
    sample = values[outside]
    if sample.size < 16:
        return None
    for _ in range(12):
        middle = float(np.median(sample))
        spread = 1.4826 * float(np.median(np.abs(sample - middle)))
        kept = sample[np.abs(sample - middle) <= 3 * spread]
        if spread <= 0 or kept.size == sample.size:
            break
        sample = kept
    # Clipping at three sigma removes 1.3% of the spread of a normal noise.
    deviation = float(np.std(sample)) / 0.9866
    if not deviation > 0:
        return None
    mean = float(np.mean(sample))
    return dict(
        mean=mean,
        stddev=deviation,
        rms=float(np.hypot(mean, deviation)),
        npix=int(sample.size),
        window=window,
        step=step,
    )


def find_disk(source, header):
    """Outline of the brightest extended source: centre, tilt, PA and radius.

    Moments of the area above the noise, with its holes filled, so rings and
    bright spots weigh the same as faint emission. A uniform ellipse has
    semi-axes of twice the square root of those moments.
    """
    ny, nx = source.shape
    noise = background_noise(
        source, header, nx / 2, ny / 2, 0, 0, 0.1 * min(ny, nx) * DiskFrame(header, 0, 0, 0, 0).scale
    )
    if not noise:
        return None

    others = []

    def area(x0, y0, x1, y1):
        step = max(1, int(np.ceil(max(x1 - x0, y1 - y0) / 768)))
        rows, cols = (y1 - y0) // step, (x1 - x0) // step
        blocks = np.empty((rows, cols))
        # Several rows per read: every section of a FITS reopens the file.
        batch = max(1, 4_000_000 // (cols * step**2))
        for row in range(0, rows, batch):
            end = min(rows, row + batch)
            strip = np.asarray(source[y0 + row * step : y0 + end * step, x0 : x0 + cols * step], dtype=np.float64)
            strip = np.nan_to_num(strip, nan=noise["mean"], copy=False)
            blocks[row:end] = strip.reshape(end - row, step, cols, step).mean(axis=(1, 3))
        frame = DiskFrame(header, (x0 + x1) / 2, (y0 + y1) / 2, 0, 0)
        pixels = max(1.0, float(header.get("BMAJ", 0) or 0) * 3600 / frame.scale / step)
        # Block means lower the noise only once a block is larger than the beam.
        smooth = ndimage.gaussian_filter(blocks, 0.5 * pixels)
        spread = 1.4826 * np.median(np.abs(smooth - np.median(smooth)))
        limit = noise["mean"] + max(4 * min(noise["stddev"], max(spread, 1e-30)), 0.03 * (smooth.max() - noise["mean"]))
        mask = ndimage.binary_closing(smooth > limit, iterations=max(1, int(round(pixels))))
        labels, count = ndimage.label(mask)
        if not count:
            return None
        flux = ndimage.sum(smooth - noise["mean"], labels, np.arange(1, count + 1))
        shape = ndimage.binary_fill_holes(labels == 1 + int(np.argmax(flux)))
        yy, xx = np.nonzero(shape)
        # In a wide field a compact disk is only a few blocks: it is measured at full
        # detail next, if it is too bright to be a peak of the noise.
        if len(xx) < 12 and (step == 1 or smooth[shape].max() - noise["mean"] < 1.5 * (limit - noise["mean"])):
            return None
        # Other sources, well above the level that isolated noise peaks reach.
        peaks = ndimage.maximum(smooth, labels, np.arange(1, count + 1)) - noise["mean"]
        clear = noise["mean"] + 2 * (limit - noise["mean"])
        for index in np.argsort(peaks)[::-1][:12] + 1:
            if peaks[index - 1] > clear - noise["mean"] and not shape[labels == index].any():
                row, col = np.nonzero(labels == index)
                others.append((x0 + (col + 0.5) * step - 0.5, y0 + (row + 0.5) * step - 0.5))
        return x0 + (xx + 0.5) * step - 0.5, y0 + (yy + 0.5) * step - 0.5, step

    found = area(0, 0, nx, ny)
    if found and found[2] > 1:
        # A small disk in a large image: measure it again at full detail.
        x, y, _ = found
        pad = int(0.6 * max(np.ptp(x), np.ptp(y))) + 32
        found = (
            area(
                max(0, int(x.min()) - pad),
                max(0, int(y.min()) - pad),
                min(nx, int(x.max()) + pad),
                min(ny, int(y.max()) + pad),
            )
            or (found if len(x) >= 12 else None)
        )
    if not found:
        return None
    x, y, step = found
    cx, cy = float(x.mean()), float(y.mean())
    frame = DiskFrame(header, cx, cy, 0, 0)
    east, north = frame.matrix @ np.vstack([x - cx, y - cy])
    values, vectors = np.linalg.eigh(np.cov(np.vstack([east, north])))
    beam = float(header.get("BMAJ", 0) or 0) * 3600
    minor, major = 2 * np.sqrt(np.maximum(values, 0))
    # Two disks that touch are not an ellipse: they leave part of it empty.
    filled = len(x) * step**2 * frame.area / max(np.pi * minor * major, 1e-30)
    # The outline is widened by about half a beam on every side.
    minor, major = (max(v - 0.5 * beam, 0.5 * v) for v in (minor, major))
    outline = float(major + 0.5 * beam)
    incl = float(np.rad2deg(np.arccos(np.clip(minor / major, 0.05, 1))))
    pa = float(np.rad2deg(np.arctan2(vectors[0, 1], vectors[1, 1])) % 180)
    # Faint outer rings show in the azimuthal mean before they do in the image.
    reach = int(np.ceil(2.6 * outline / frame.scale))
    x0, y0 = max(0, int(cx) - reach), max(0, int(cy) - reach)
    window = np.asarray(source[y0 : int(cy) + reach + 1, x0 : int(cx) + reach + 1], dtype=np.float64)
    tilted = DiskFrame(header, cx, cy, incl, pa)
    across, along = tilted.disk_grid(x0, y0, window.shape)
    distance = np.sqrt(across**2 + along**2)
    width = max(beam, 2 * frame.scale)
    good = np.isfinite(window) & (distance < 2.5 * outline)
    bins = (distance[good] / width).astype(int)
    counts = np.maximum(np.bincount(bins), 1)
    profile = np.bincount(bins, weights=window[good] - noise["mean"]) / counts
    beams = np.maximum(1, counts * frame.area / max(np.pi / 4 * beam**2, frame.area))
    seen = np.flatnonzero(profile > np.maximum(5 * noise["stddev"] / np.sqrt(beams), 0.01 * profile.max()))
    # Gaps may be as wide as a third of the radius; beyond that the disk ends.
    edge = 0
    for index in seen:
        if index - edge > max(3, 0.3 * index) and index * width > outline:
            break
        edge = int(index)
    # Shapes these moments cannot describe: say so instead of guessing better.
    light = np.where(np.isfinite(window) & (distance < outline), np.maximum(window - noise["mean"], 0), 0)
    total = float(light.sum()) or 1.0
    shift = np.hypot((light * across).sum(), (light * along).sum())
    # Emission beyond the outline is a ring of this disk when it goes around it.
    sectors = set()
    for ox, oy in others:
        across, along = tilted.sky_to_disk(*(frame.matrix @ np.vstack([ox - cx, oy - cy])))
        beyond = np.hypot(across, along) > outline
        sectors.update(np.unique((np.arctan2(across, along)[beyond] / np.pi * 12).astype(int) % 24).tolist())
    apart = 0 < len(sectors) < 12
    warning, margin = None, step + 2 * beam / frame.scale
    if min(x.min(), y.min(), nx - 1 - x.max(), ny - 1 - y.max()) < margin:
        warning = "The disk reaches the edge of the image."
    elif apart:
        warning = "There is another source in the image; this is the brightest one."
    elif 2 * minor < 3 * beam:
        warning = "The disk is barely wider than the beam."
    elif filled < 0.9 or shift / total > 0.08 * outline:
        warning = "The emission is lopsided, or two disks overlap."
    return dict(cx=cx, cy=cy, incl=incl, pa=pa, rout=float(max(outline, (edge + 1) * width)), warning=warning)


def add_flux_noise(cumulative, header, frame, noise):
    """Error of every aperture from the ``noise`` around the disk, as ``flux_noise_jy``.

    Neighbouring pixels share the beam, so they are not independent: smoothed noise is
    correlated over twice the area of its beam. The calibration of the flux scale,
    usually 5-10%, is not included.
    """
    if cumulative["available"] and noise:
        factor = unit_contract(header, frame.area)["flux_factor"]
        cumulative["flux_noise_jy"] = safe(aperture_noise(cumulative["npix"], header, frame.area, noise, factor))
    return cumulative


def aperture_noise(npix, header, pixel_area, noise, flux_factor):
    """Noise of the flux in an aperture of ``npix`` pixels, in Jy."""
    major, minor = (abs(float(header.get(key, 0) or 0)) * 3600 for key in ("BMAJ", "BMIN"))
    shared = max(1.0, np.pi / (2 * np.log(2)) * major * (minor or major) / pixel_area)
    return noise["stddev"] * flux_factor * np.sqrt(np.asarray(npix, float) * shared)


def cumulative_apertures(source, frame, radius, contract):
    if contract["flux_factor"] is None:
        return dict(available=False, reason=contract["flux_reason"], unit="Jy", radius=safe(radius), flux_jy=[])
    theta = np.linspace(0, 2 * np.pi, 361)
    east, north = frame.disk_to_sky(radius[-1] * np.cos(theta), radius[-1] * np.sin(theta))
    px, py = frame.sky_to_pixels(east, north)
    x0, x1 = max(0, int(np.floor(np.min(px))) - 1), min(source.shape[1], int(np.ceil(np.max(px))) + 2)
    y0, y1 = max(0, int(np.floor(np.min(py))) - 1), min(source.shape[0], int(np.ceil(np.max(py))) + 2)
    bins = np.zeros(len(radius))
    counts = np.zeros(len(radius), dtype=np.int64)
    for y in range(y0, y1, 64):
        end = min(y1, y + 64)
        yy, xx = np.mgrid[y:end, x0:x1]
        east, north = frame.pixels_to_sky(xx, yy)
        minor, major = frame.sky_to_disk(east, north)
        rr = np.hypot(minor, major)
        values = np.asarray(source[y:end, x0:x1], float)
        indices = np.searchsorted(radius, rr, side="left")
        valid = (indices < len(radius)) & np.isfinite(values)
        bins += np.bincount(indices[valid], weights=values[valid] * contract["flux_factor"], minlength=len(radius))
        counts += np.bincount(indices[valid], minlength=len(radius))
    npix = np.cumsum(counts)
    expected = np.pi * np.asarray(radius) ** 2 * frame.cos_i / frame.area
    coverage = np.minimum(1, npix / np.maximum(1, expected))
    return dict(
        available=True,
        reason=None,
        unit="Jy",
        radius=safe(radius),
        flux_jy=safe(np.cumsum(bins)),
        npix=npix.tolist(),
        coverage=safe(coverage),
        method="Native-image elliptical apertures; finite pixels; negative intensities retained",
    )


def analyze(
    source,
    header,
    cx,
    cy,
    incl,
    pa,
    rout,
    fit_rmin=0,
    fit_rmax=0,
    fov_arcsec=None,
    display_dim=None,
    fov_margin=1.15,
    fit_components=1,
    fit_guesses=None,
    fit_baseline="constant",
    noise=None,
):
    frame = DiskFrame(header, cx, cy, incl, pa)
    if not np.isfinite(rout) or rout <= 0:
        raise ValueError("Analysis radius must be positive and finite")
    scale = frame.scale
    fov = float(fov_arcsec) if fov_arcsec else max(2 * rout * fov_margin, 128 * scale)
    if not np.isfinite(fov) or fov < 2 * rout:
        raise ValueError("Field of view must cover twice the analysis radius")
    if not fov_arcsec and not display_dim:
        # The product is stored in disk axes and shown in the image's own axes.
        # The upright view needs a field larger by |cos|+|sin| to have no empty
        # corners, and room around the disk to fill panels that are not square.
        east, north = frame.matrix @ [1, 0]
        turn = np.deg2rad(pa) - np.arctan2(east, north)
        corner = abs(np.cos(turn)) + abs(np.sin(turn))
        covered = max(source.shape) * scale / np.cos(np.deg2rad(incl))
        ample = min(5 * rout, covered) * corner
        fov = max(fov, min(2 * rout * fov_margin * 1.1 * corner, 4094 * scale), min(ample, 1536 * scale))
    dim = int(display_dim) if display_dim else int(np.ceil(fov / scale))
    dim += dim % 2
    if dim > 4096:
        raise ValueError("Requested field exceeds 4096 output pixels per axis; reduce the field of view.")
    if dim < 2:
        raise ValueError("Output image is too small")
    scale = fov / dim if display_dim else scale
    fov = dim * scale
    coords = (np.arange(dim) - dim / 2) * scale
    minor, major = np.meshgrid(coords, coords)
    east, north = frame.disk_to_sky(minor, major)
    x, y = frame.sky_to_pixels(east, north)
    deproj = sample_source(source, x, y)
    if not np.isfinite(deproj).any():
        raise ValueError("The selected field has no valid image coverage. Check the centre and field of view.")
    skyx, skyy = frame.sky_to_pixels(-minor, major)
    original_crop = sample_source(source, skyx, skyy)
    radius = np.arange(int(np.floor(rout / scale)) + 1) * scale
    if len(radius) < 2:
        raise ValueError("Analysis radius must span at least two pixels")
    angles = np.linspace(-180, 180, 181)
    r, theta = np.meshgrid(radius, np.deg2rad(angles))
    east, north = frame.disk_to_sky(r * np.sin(theta), r * np.cos(theta))
    x, y = frame.sky_to_pixels(east, north)
    polar = sample_source(source, x, y)
    # The exported map closes at +180; that repeated azimuth is not a second measurement.
    samples = polar[:-1]
    good = np.isfinite(samples)
    count = good.sum(axis=0)
    mean = np.full(len(radius), np.nan)
    np.divide(np.where(good, samples, 0).sum(axis=0), count, out=mean, where=count > 0)
    variance = np.where(good, (samples - mean) ** 2, 0).sum(axis=0) / np.maximum(count, 1)
    beam_major = float(header.get("BMAJ", 0) or 0) * 3600
    independent = np.clip(independent_samples(radius, header, incl, pa, len(samples)), 1, np.maximum(count, 1))
    stderr = ring_error(variance, independent, noise)
    contract = unit_contract(header, frame.area)
    tb = mean * contract["tb_factor"] if contract["tb_factor"] is not None else np.full(len(radius), np.nan)
    if (fit_components == 0 or fit_guesses) and fit_rmax <= 0:
        fit_rmin, fit_rmax = 0.0, float(radius[-1])
    curve = fit_profile(radius, mean, fit_rmin, fit_rmax, fit_components, beam_major, stderr, fit_guesses, fit_baseline)
    model = np.full(deproj.shape, np.nan, dtype=np.float32)
    finite = np.isfinite(mean)
    if finite.any():
        sampled = np.interp(np.hypot(minor, major), radius[finite], mean[finite], left=np.nan, right=np.nan)
        model = np.where(np.isfinite(deproj), sampled, np.nan).astype(np.float32)
    results = dict(data=original_crop, deproj=deproj, polar=polar, model=model, residuals=deproj - model)

    def axis(label, unit, ref, step):
        return dict(label=label, unit=unit, reference_pixel=ref, reference_value=0, increment=step)

    disk_axes = [
        axis("Disk minor-axis offset", "arcsec", dim / 2, scale),
        axis("Disk major-axis offset", "arcsec", dim / 2, scale),
    ]
    descriptors = {}
    for name, array in results.items():
        axes = (
            [
                dict(label="Radius", unit="arcsec", reference_pixel=0, reference_value=0, increment=scale),
                dict(label="Azimuth", unit="deg", reference_pixel=0, reference_value=-180, increment=2),
            ]
            if name == "polar"
            else disk_axes
        )
        descriptors[name] = dict(
            product=name,
            width=array.shape[1],
            height=array.shape[0],
            axes=axes,
            frame="polar" if name == "polar" else "disk",
            unit=contract["native"],
            disk=frame.describe(),
            pixel_scale=scale,
            center=[dim / 2, dim / 2],
            # Beyond the image there is no data: the view is cut to what exists.
            source_size=[source.shape[1], source.shape[0]],
            azimuth_convention="0 = positive major axis; positive towards positive minor axis",
            regions_supported=False,
        )
    descriptors["data"] = dict(
        product="data",
        width=source.shape[1],
        height=source.shape[0],
        frame="sky",
        unit=contract["native"],
        disk=frame.describe(),
        center=[cx, cy],
        pixel_scale=frame.scale,
        axes=[
            axis("East offset", "arcsec", cx, frame.matrix[0, 0]),
            axis("North offset", "arcsec", cy, frame.matrix[1, 1]),
        ],
        regions_supported=True,
    )
    extents = {name: [-fov / 2, fov / 2, -fov / 2, fov / 2] for name in results}
    extents["polar"] = [0, float(radius[-1]), -180, 180]
    profile = dict(
        radius=safe(radius),
        native=safe(mean),
        native_error=safe(stderr),
        native_unit=contract["native"],
        intensity=safe(tb if contract["tb_factor"] is not None else mean),
        intensity_unit="K" if contract["tb_factor"] is not None else contract["native"],
        tb=safe(tb),
        tb_available=contract["tb_factor"] is not None,
        tb_reason=contract["tb_reason"],
        raw=safe(mean),
        raw_intensity=safe(mean),
        coverage=safe(count / len(samples)),
        cumulative=cumulative_apertures(source, frame, radius, contract),
        units=contract,
    )
    geometry = dict(fov_cartesian=fov, fov_polar=rout, pixel_scale=scale, center=[cx, cy], incl=incl, pa=pa)
    return dict(results=results, extents=extents, profile=profile, fit=curve, geometry=geometry, products=descriptors)


def source_descriptor(image):
    params = image.params
    try:
        frame = DiskFrame(
            image.header,
            params.get("cx", image.data.shape[1] / 2),
            params.get("cy", image.data.shape[0] / 2),
            params.get("incl", 0),
            params.get("pa", 0),
        )
        disk = frame.describe()
        scale = frame.scale
    except ValueError:
        disk = None
        scale = None
    return dict(
        product="data",
        frame="sky",
        width=image.data.shape[1],
        height=image.data.shape[0],
        unit=str(image.header.get("BUNIT", "")).strip() or "unknown",
        center=[params.get("cx", image.data.shape[1] / 2), params.get("cy", image.data.shape[0] / 2)],
        disk=disk,
        pixel_scale=scale,
        regions_supported=True,
        fov_arcsec=params.get("fov_arcsec") or max(128 * (scale or image.pixel_scale), 2.3 * params.get("rout", 1)),
    )


def analysis_state(image):
    record = image.analysis
    if not record:
        return None
    keys = ("cx", "cy", "pa", "incl", "rout", "fov_arcsec")
    dirty = any(image.params.get(k) != record["params"].get(k) for k in keys)
    fit_keys = dict(fit_rmin=0, fit_rmax=0, fit_components=1, fit_guesses=None, fit_baseline="constant")
    fit_dirty = any(image.params.get(k, v) != record["params"].get(k, v) for k, v in fit_keys.items())
    return {
        **record,
        "status": "unavailable" if not image.results else "outdated" if dirty else "current",
        "fit_outdated": fit_dirty,
    }
