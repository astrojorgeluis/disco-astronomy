/** The deprojection of disco/core/science.py for images that fit in a page.
 * tests/demo.test.js keeps its numbers next to those of DISCO. */
const RAD = Math.PI / 180;

export class Frame {
  constructor(image, { cx, cy, incl = 0, pa = 0 }) {
    Object.assign(this, { image, cx, cy, incl, pa });
    this.cos = Math.cos(incl * RAD);
    this.s = Math.sin(pa * RAD);
    this.c = Math.cos(pa * RAD);
    const [[a, b], [c, d]] = image.matrix, det = a * d - b * c;
    this.area = Math.abs(det);
    this.scale = Math.sqrt(this.area);
    this.inverse = [d / det, -b / det, -c / det, a / det];
  }
  toSky(minor, major) { return [-this.c * this.cos * minor + this.s * major, this.s * this.cos * minor + this.c * major]; }
  toPixels(east, north) {
    const [a, b, c, d] = this.inverse;
    return [a * east + b * north + this.cx, c * east + d * north + this.cy];
  }
  /** Distance to the centre on the plane of the disk, in arcsec. */
  radiusAt(x, y) {
    const [[a, b], [c, d]] = this.image.matrix, dx = x - this.cx, dy = y - this.cy, east = a * dx + b * dy, north = c * dx + d * dy;
    return Math.hypot((-this.c * east + this.s * north) / this.cos, this.s * east + this.c * north);
  }
  describe() {
    const { matrix, sky: [px, py, ra, dec] } = this.image, dx = this.cx - px, dy = this.cy - py;
    return {
      cx: this.cx, cy: this.cy, incl: this.incl, pa: this.pa, matrix, pixel_area_arcsec2: this.area,
      ra_deg: ra + (matrix[0][0] * dx + matrix[0][1] * dy) / 3600 / Math.cos(dec * RAD), dec_deg: dec + (matrix[1][0] * dx + matrix[1][1] * dy) / 3600,
    };
  }
}

/** Bilinear value; NaN outside the image. */
export function sample({ data, width, height }, x, y) {
  if (!(x >= 0 && y >= 0 && x <= width - 1 && y <= height - 1)) return NaN;
  const i = Math.min(width - 2, Math.floor(x)), j = Math.min(height - 2, Math.floor(y)), u = x - i, v = y - j, k = j * width + i;
  return (1 - v) * ((1 - u) * data[k] + u * data[k + 1]) + v * ((1 - u) * data[k + width] + u * data[k + width + 1]);
}

const grid = (width, height, value) => {
  const data = new Float32Array(width * height);
  for (let j = 0, k = 0; j < height; j++) for (let i = 0; i < width; i++) data[k++] = value(i, j);
  return { data, width, height };
};
const list = (values) => Array.from(values, (v) => (Number.isFinite(v) ? v : null));

const AZIMUTHS = 180;
/** Mean over the azimuth at each radius, with the spread and the share of valid pixels. */
function ring(image, frame, r, east = 0, north = 0) {
  let sum = 0, squares = 0, count = 0;
  for (let t = 0; t < AZIMUTHS; t++) {
    const angle = (2 * t - 180) * RAD, [e, n] = frame.toSky(r * Math.sin(angle), r * Math.cos(angle)), value = sample(image, ...frame.toPixels(e + east, n + north));
    if (value === value) { sum += value; squares += value * value; count++; }
  }
  const mean = count ? sum / count : NaN;
  return { mean, count, variance: count ? Math.max(0, squares / count - mean * mean) : 0 };
}

/** How many independent measurements each ring holds, as in disco/core/science.py. */
function independentSamples(image, { incl, pa }, radius) {
  const angle = Number(image.header.find((row) => row.key === 'BPA')?.value) || 0, turn = (pa - angle) * RAD, [major, minor] = image.beam;
  const points = Array.from({ length: AZIMUTHS }, (_, i) => {
    const t = (2 * Math.PI * i) / AZIMUTHS, along = Math.cos(t), across = Math.sin(t) * Math.cos(incl * RAD);
    return [(along * Math.cos(turn) - across * Math.sin(turn)) / major, (along * Math.sin(turn) + across * Math.cos(turn)) / (minor || major)];
  });
  const apart = points.flatMap(([a, b]) => points.map(([c, d]) => (a - c) ** 2 + (b - d) ** 2));
  return radius.map((r) => apart.length / apart.reduce((sum, d) => sum + Math.exp(-2 * Math.LN2 * r * r * d), 0));
}

/** Error of the mean around a ring: its scatter, or the noise of the image where the ring is one measurement. */
function ringError({ variance, count }, held, noise) {
  const independent = Math.min(Math.max(held, 1), Math.max(count, 1));
  return Math.sqrt(Math.max((variance * independent) / Math.max(independent - 1, 1), noise ** 2) / independent);
}

/** How much the profile moves when the geometry moves within its errors. */
function geometryError(image, params, radius, mean) {
  const { incl, pa, incl_err: tilt, pa_err: turn, centre_err: centre } = params;
  if (!tilt || !turn) return null;
  const shift = (centre || 0) / Math.SQRT2, base = new Frame(image, params);
  const moves = [[tilt, 0, 0, 0], [0, turn, 0, 0], [0, 0, shift, 0], [0, 0, 0, shift]].map((move) => [1, -1].map((sign) => {
    const [di, dp, east, north] = move.map((v) => v * sign), frame = new Frame(image, { ...params, incl: Math.min(89, Math.abs(incl + di)), pa: pa + dp });
    frame.toPixels = base.toPixels.bind(base);
    return { frame, east, north };
  }));
  return list(radius.map((r, i) => Math.sqrt(moves.reduce((total, pair) => total + pair.reduce((sum, { frame, east, north }) => sum + (ring(image, frame, r, east, north).mean - mean[i]) ** 2, 0) / 2, 0))));
}

/** Median and spread of the pixels outside the disk. */
export function noise(image, params) {
  const frame = new Frame(image, params), { width, height, data } = image, all = [], beyond = [];
  for (let y = 0, k = 0; y < height; y++) for (let x = 0; x < width; x++, k++) {
    all.push(data[k]);
    if (frame.radiusAt(x, y) > 1.2 * params.rout) beyond.push(data[k]);
  }
  let values = Float64Array.from(beyond.length >= Math.max(100, 0.02 * all.length) ? beyond : all).sort();
  const middleOf = (sorted) => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
  for (let pass = 0; pass < 12; pass++) {
    const middle = middleOf(values), spread = 1.4826 * middleOf(values.map((v) => Math.abs(v - middle)).sort()), kept = values.filter((v) => Math.abs(v - middle) <= 3 * spread);
    if (spread <= 0 || kept.length === values.length) break;
    values = kept;
  }
  const mean = values.reduce((a, b) => a + b, 0) / values.length, stddev = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length) / 0.9866;
  return { mean, stddev, rms: Math.hypot(mean, stddev), npix: values.length, window: [0, height, 0, width], step: 1 };
}

function apertures(image, frame, params, radius) {
  const { width, height, data, beam, units } = image, factor = units.flux_factor, step = radius[1], flux = new Float64Array(radius.length), npix = new Float64Array(radius.length);
  for (let y = 0, k = 0; y < height; y++) for (let x = 0; x < width; x++, k++) {
    const bin = Math.ceil(frame.radiusAt(x, y) / step - 1e-9);
    if (bin < radius.length) { flux[bin] += data[k] * factor; npix[bin]++; }
  }
  for (let i = 1; i < radius.length; i++) { flux[i] += flux[i - 1]; npix[i] += npix[i - 1]; }
  const shared = Math.max(1, (Math.PI / (2 * Math.LN2)) * beam[0] * beam[1] / frame.area), { stddev } = noise(image, params);
  return {
    available: true, reason: null, unit: 'Jy', radius, flux_jy: list(flux), npix: [...npix],
    coverage: radius.map((r, i) => Math.min(1, npix[i] / Math.max(1, (Math.PI * r * r * frame.cos) / frame.area))),
    method: 'Native-image elliptical apertures; finite pixels; negative intensities retained',
    flux_noise_jy: Array.from(npix, (n) => stddev * factor * Math.sqrt(n * shared)),
  };
}

/** Everything that Deproject gives. */
export function analyze(image, params) {
  const { cx, cy, incl, pa, rout } = params, frame = new Frame(image, params), { scale } = frame, { units, matrix } = image;
  if (!(rout > scale)) throw new Error('Analysis radius must span at least two pixels');
  const turn = pa * RAD - Math.atan2(matrix[0][0], matrix[1][0]), corner = Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn));
  const ample = Math.min(5 * rout, (Math.max(image.width, image.height) * scale) / frame.cos) * corner;
  let fov = params.fov_arcsec || Math.max(2.3 * rout, 128 * scale, Math.min(2.53 * rout * corner, 4094 * scale), Math.min(ample, 1536 * scale));
  let dim = Math.ceil(fov / scale - 1e-9);
  dim += dim % 2;
  fov = dim * scale;
  const at = (i) => (i - dim / 2) * scale;

  const radius = Array.from({ length: Math.floor(rout / scale) + 1 }, (_, i) => i * scale), rings = radius.map((r) => ring(image, frame, r)), mean = rings.map((r) => r.mean);
  const deproj = grid(dim, dim, (i, j) => sample(image, ...frame.toPixels(...frame.toSky(at(i), at(j)))));
  const polar = grid(radius.length, 181, (i, j) => { const angle = (2 * j - 180) * RAD, r = radius[i]; return sample(image, ...frame.toPixels(...frame.toSky(r * Math.sin(angle), r * Math.cos(angle)))); });
  const last = radius.length - 1;
  const model = grid(dim, dim, (i, j) => {
    if (Number.isNaN(deproj.data[j * dim + i])) return NaN;
    const place = Math.hypot(at(i), at(j)) / scale;
    if (place > last) return NaN;
    const k = Math.min(last - 1, Math.floor(place));
    return mean[k] + (place - k) * (mean[k + 1] - mean[k]);
  });
  const residuals = grid(dim, dim, (i, j) => deproj.data[j * dim + i] - model.data[j * dim + i]);
  const results = { deproj, polar, model, residuals };

  const disk = frame.describe(), unit = units.native, axis = (label, ref, step, from = 0, of = 'arcsec') => ({ label, unit: of, reference_pixel: ref, reference_value: from, increment: step });
  const products = { data: { product: 'data', width: image.width, height: image.height, frame: 'sky', unit, disk, center: [cx, cy], pixel_scale: scale, axes: [axis('East offset', cx, matrix[0][0]), axis('North offset', cy, matrix[1][1])], regions_supported: true } };
  for (const [name, { width, height }] of Object.entries(results)) products[name] = {
    product: name, width, height, frame: name === 'polar' ? 'polar' : 'disk', unit, disk, pixel_scale: scale, center: [dim / 2, dim / 2], source_size: [image.width, image.height],
    axes: name === 'polar' ? [axis('Radius', 0, scale), axis('Azimuth', 0, 2, -180, 'deg')] : [axis('Disk minor-axis offset', dim / 2, scale), axis('Disk major-axis offset', dim / 2, scale)],
    azimuth_convention: '0 = positive major axis; positive towards positive minor axis', regions_supported: false,
  };
  const held = independentSamples(image, params, radius), { stddev: sky } = noise(image, params);
  const native = list(mean), tb = list(mean.map((v) => v * units.tb_factor));
  const profile = {
    radius, native, native_unit: unit, intensity: tb, intensity_unit: 'K', tb, tb_available: true, tb_reason: null, raw: native, raw_intensity: native, units,
    native_error: list(rings.map((r, i) => ringError(r, held[i], sky))),
    coverage: rings.map(({ count }) => count / AZIMUTHS), cumulative: apertures(image, frame, params, radius), geometry_error: geometryError(image, params, radius, mean),
  };
  return { results, products, profile, geometry: { fov_cartesian: fov, fov_polar: rout, pixel_scale: scale, center: [cx, cy], incl, pa } };
}

/** `count` bins between two values, like numpy.histogram. */
export function histogram(values, count, low, high) {
  const counts = new Array(count).fill(0), width = (high - low) / count;
  for (const v of values) if (v >= low && v <= high) counts[Math.min(count - 1, Math.floor((v - low) / width))]++;
  return { counts, edges: Array.from({ length: count + 1 }, (_, i) => low + i * width) };
}

export function statistics({ data, width, height }) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 512)), found = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) { const v = data[y * width + x]; if (v === v) found.push(v); }
  const sorted = Float32Array.from(found).sort(), at = (p) => sorted[Math.min(sorted.length - 1, Math.trunc((p / 100) * sorted.length))];
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length, high = at(99.9) > sorted[0] ? at(99.9) : sorted[0] + 1;
  return {
    min: sorted[0], max: sorted.at(-1), p001: at(0.1), p005: at(0.5), p995: at(99.5), p999: at(99.9), median: at(50), mean,
    stddev: Math.sqrt(sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / sorted.length),
    percentiles: Object.fromEntries([90, 95, 99, 99.5, 99.9, 99.95, 99.99].map((p) => [p, [at(100 - p), at(p)]])),
    histogram: histogram(sorted, 40, sorted[0], high),
  };
}

/** Means of f × f blocks, starting at the block (x0, y0). */
export function blocks({ data, width, height }, f, x0, y0, columns, rows) {
  return grid(columns, rows, (i, j) => {
    let sum = 0, count = 0;
    for (let y = (y0 + j) * f; y < Math.min(height, (y0 + j + 1) * f); y++) for (let x = (x0 + i) * f; x < Math.min(width, (x0 + i + 1) * f); x++) { const v = data[y * width + x]; if (v === v) { sum += v; count++; } }
    return count ? sum / count : NaN;
  });
}
