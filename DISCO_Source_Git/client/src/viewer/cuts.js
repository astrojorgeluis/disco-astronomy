import { inverseBasis } from './presentation.js';
import { productToSky, diskToSky } from './scienceCoords.js';
const MAX_SAMPLES = 16384;

/** Clip the infinite line p + t·d to the pixel-centre rectangle of an image. */
function clip(p, d, width, height) {
  let lo = -Infinity, hi = Infinity;
  for (const [value, step, size] of [[p.x, d.x, width], [p.y, d.y, height]]) {
    if (Math.abs(step) < 1e-12) {
      if (value < -0.5 || value > size - 0.5) return null;
      continue;
    }
    const a = -value / step, b = (size - 1 - value) / step;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  return hi > lo ? [lo, hi] : null;
}

/** Offsets on the sky (source) or on the face-on disk plane (derived products). */
export function planeOffset(point, meta, wcs) {
  if (!meta?.disk) return null;
  if (meta.frame === 'sky') return productToSky(point.x, point.y, meta, wcs);
  if (meta.frame === 'polar') return productToSky(point.x, point.y, { ...meta, disk: { ...meta.disk, incl: 0 } }, wcs);
  const [a, b] = meta.axes;
  return diskToSky(
    (point.x - a.reference_pixel) * a.increment + a.reference_value,
    (point.y - b.reference_pixel) * b.increment + b.reference_value,
    { ...meta.disk, incl: 0 },
  );
}

/** A cut that is horizontal ('x') or vertical ('y') on screen, at native sampling.
 * The source keeps whole rows/columns; rotated face-on grids follow the screen. */
export function cursorCut(axis, point, meta, basis, wcs) {
  const { width, height } = meta;
  let direction = axis === 'x' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  if (basis && meta.frame !== 'sky') {
    const d = axis === 'x' ? inverseBasis(1, 0, basis) : inverseBasis(0, -1, basis);
    const norm = Math.hypot(d.x, d.y);
    direction = { x: d.x / norm, y: d.y / norm };
  }
  const range = clip(point, direction, width, height);
  if (!range) return null;
  const at = t => ({ x: point.x + direction.x * t, y: point.y + direction.y * t });
  return describeCut(at(range[0]), at(range[1]), meta, wcs, axis);
}

export function describeCut(a, b, meta, wcs, axis = 'line') {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const samples = Math.max(2, Math.min(MAX_SAMPLES, Math.round(length) + 1));
  const from = planeOffset(a, meta, wcs), to = planeOffset(b, meta, wcs);
  let sky = null;
  if (meta.frame === 'polar' && meta.disk) {
    // On the map a straight line runs in radius and azimuth, not across the disk.
    const [r, t] = meta.axes.map((axis, i) => [a, b].map((p) => ((i ? p.y : p.x) - axis.reference_pixel) * axis.increment + axis.reference_value));
    const radial = Math.abs(b.x - a.x) / meta.width >= Math.abs(b.y - a.y) / meta.height, [first, last] = radial ? r : t;
    sky = { polar: true, label: radial ? 'Radius (arcsec)' : 'Azimuth (deg)', short: radial ? 'R' : 'φ', unit: radial ? '″' : '°', from: first, to: last, arcsec: Math.hypot(r[1] - r[0], ((r[0] + r[1]) / 2) * (t[1] - t[0]) * Math.PI / 180) };
  } else if (from && to) {
    const east = Math.abs(to.east - from.east) >= Math.abs(to.north - from.north);
    const key = east ? 'east' : 'north';
    sky = {
      label: `${meta.frame === 'sky' ? '' : 'Disk-plane '}${east ? 'East' : 'North'} offset (arcsec)`.replace(/^./, c => c.toUpperCase()),
      short: east ? 'E' : 'N', from: from[key], to: to[key],
      arcsec: Math.hypot(to.east - from.east, to.north - from.north),
    };
  }
  const pixel = axis !== 'line' && meta.frame === 'sky'
    ? { label: `${axis.toUpperCase()} coordinate (pixel)`, short: axis.toUpperCase(), from: a[axis], to: b[axis] }
    : null;
  return { a, b, length, samples, sky, pixel, request: { x0: a.x, y0: a.y, x1: b.x, y1: b.y, samples } };
}

/** Fraction of the cut nearest to an arbitrary native pixel. */
export function cutFraction(cut, p) {
  const dx = cut.b.x - cut.a.x, dy = cut.b.y - cut.a.y;
  return ((p.x - cut.a.x) * dx + (p.y - cut.a.y) * dy) / (dx * dx + dy * dy || 1);
}

/** Part of a horizontal or vertical cut inside a view, as fractions of it. */
export function visibleSpan(a, b, size, horizontal) {
  const [from, to, length] = horizontal ? [a.x, b.x, size.width] : [a.y, b.y, size.height];
  if (!(Math.abs(to - from) > 1e-9)) return [0, 1];
  const ends = [-from / (to - from), (length - from) / (to - from)].sort((m, n) => m - n), low = Math.max(0, ends[0]), high = Math.min(1, ends[1]);
  // Off the image, or practically all of it: the whole cut.
  return high - low > 1e-6 && high - low < 0.98 ? [low, high] : [0, 1];
}
/** Pixel of a cut at a fraction of its length or, along several segments, at a
 * distance in the unit of the chart. */
export function cutPoint(segments, u, live) {
  if (!Number.isFinite(u)) return null;
  let t = u, cut = segments[0];
  if (!live) for (const s of segments) {
    const length = s.sky?.arcsec ?? s.length;
    cut = s;
    if (t <= length || s === segments.at(-1)) { t = length > 0 ? t / length : 0; break; }
    t -= length;
  }
  if (!cut || t < 0 || t > 1.0001) return null;
  return { x: cut.a.x + (cut.b.x - cut.a.x) * t, y: cut.a.y + (cut.b.y - cut.a.y) * t };
}
