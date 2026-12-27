import { basisPoint, inverseBasis } from './presentation.js';
import { pixToIcrs, icrsToPix } from './wcs.js';
const RAD = Math.PI / 180;
export function skyOffsets(ra, dec, ra0, dec0) {
  const d = (ra - ra0) * RAD,
    b = dec * RAD,
    b0 = dec0 * RAD;
  const l = Math.cos(b) * Math.sin(d),
    m = Math.sin(b) * Math.cos(b0) - Math.cos(b) * Math.sin(b0) * Math.cos(d),
    n = Math.sin(b) * Math.sin(b0) + Math.cos(b) * Math.cos(b0) * Math.cos(d);
  return {
    east: (Math.atan2(l, n) / RAD) * 3600,
    north: (Math.asin(Math.max(-1, Math.min(1, m))) / RAD) * 3600,
  };
}
export function offsetsWorld(east, north, ra0, dec0) {
  const e = (east / 3600) * RAD,
    b = (north / 3600) * RAD,
    b0 = dec0 * RAD;
  const l = Math.cos(b) * Math.sin(e),
    m = Math.sin(b),
    n = Math.cos(b) * Math.cos(e);
  return {
    ra:
      (ra0 + Math.atan2(l, n * Math.cos(b0) - m * Math.sin(b0)) / RAD + 360) %
      360,
    dec: Math.asin(n * Math.sin(b0) + m * Math.cos(b0)) / RAD,
  };
}
export function diskToSky(minor, major, disk) {
  const p = disk.pa * RAD,
    c = Math.cos(disk.incl * RAD);
  return {
    east: -Math.cos(p) * c * minor + Math.sin(p) * major,
    north: Math.sin(p) * c * minor + Math.cos(p) * major,
  };
}
export function skyToDisk(east, north, disk) {
  const p = disk.pa * RAD,
    c = Math.cos(disk.incl * RAD);
  return {
    minor: (-Math.cos(p) * east + Math.sin(p) * north) / c,
    major: Math.sin(p) * east + Math.cos(p) * north,
  };
}
export function productToSky(x, y, meta, wcs) {
  const d = meta.disk;
  if (!d) return null;
  if (meta.frame === 'sky') {
    if (wcs && Number.isFinite(d.ra_deg)) {
      const world = pixToIcrs(wcs, x, y);
      return skyOffsets(world.ra, world.dec, d.ra_deg, d.dec_deg);
    }
    const m = d.matrix;
    return {
      east: m[0][0] * (x - d.cx) + m[0][1] * (y - d.cy),
      north: m[1][0] * (x - d.cx) + m[1][1] * (y - d.cy),
    };
  }
  const [a, b] = meta.axes;
  const u = (x - a.reference_pixel) * a.increment + a.reference_value,
    v = (y - b.reference_pixel) * b.increment + b.reference_value;
  return meta.frame === 'polar'
    ? diskToSky(u * Math.sin(v * RAD), u * Math.cos(v * RAD), d)
    : diskToSky(u, v, d);
}
export function skyToProduct(east, north, meta, wcs) {
  const d = meta.disk;
  if (!d) return null;
  if (meta.frame === 'sky') {
    if (wcs && Number.isFinite(d.ra_deg)) {
      const w = offsetsWorld(east, north, d.ra_deg, d.dec_deg);
      return icrsToPix(wcs, w.ra, w.dec);
    }
    const [[a, b], [c, f]] = d.matrix,
      det = a * f - b * c;
    return {
      x: d.cx + (f * east - b * north) / det,
      y: d.cy + (-c * east + a * north) / det,
    };
  }
  const disk = skyToDisk(east, north, d),
    [a, b] = meta.axes;
  const u =
    meta.frame === 'polar' ? Math.hypot(disk.minor, disk.major) : disk.minor;
  const v =
    meta.frame === 'polar'
      ? Math.atan2(disk.minor, disk.major) / RAD
      : disk.major;
  return {
    x: (u - a.reference_value) / a.increment + a.reference_pixel,
    y: (v - b.reference_value) / b.increment + b.reference_pixel,
  };
}
export function pixelScreen(x, y, t, height) {
  if (t.basis) { const p = basisPoint(x,y,t.basis); return {x:p.x*t.k+t.x,y:p.y*t.k+t.y}; }
  return { x: (x + 0.5) * t.k + t.x, y: (height - y - 0.5) * t.k + t.y };
}
export function screenPixel(x, y, t, height) {
  if (t.basis) return inverseBasis((x-t.x)/t.k,(y-t.y)/t.k,t.basis);
  return { x: (x - t.x) / t.k - 0.5, y: height - (y - t.y) / t.k - 0.5 };
}

/** A pointer position expressed in another view's native pixels, or null. */
export function followCursor(position, imageId, product, meta, wcs) {
  if (!position || !meta?.disk) return null;
  if (position.imageId === imageId && position.product === product) return { x: position.x, y: position.y };
  if (position.imageId !== imageId && !(Number.isFinite(position.disk?.ra_deg) && Number.isFinite(meta.disk.ra_deg))) return null;
  const sky = rebaseOffsets(position.east, position.north, position.disk, meta.disk);
  return skyToProduct(sky.east, sky.north, meta, wcs);
}
/** Every place at one deprojected radius of `disk`, as lines in the pixels of
 * another view: an ellipse on the sky, a circle once deprojected and one
 * radius at every azimuth on the polar map. */
export function radiusPath(radius, disk, meta, wcs, steps = 180) {
  if (!(radius >= 0) || !disk || !meta?.disk) return [];
  const lines = [[]];
  let last = null;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 * Math.PI, own = diskToSky(radius * Math.sin(t), radius * Math.cos(t), disk);
    const sky = rebaseOffsets(own.east, own.north, disk, meta.disk), p = skyToProduct(sky.east, sky.north, meta, wcs);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return [];
    // The polar map ends at ±180°: carry on from its other side.
    if (last && meta.frame === 'polar' && Math.abs(p.y - last.y) > meta.height / 2) lines.push([]);
    lines.at(-1).push(p);
    last = p;
  }
  return lines.filter((line) => line.length > 1);
}
export const insideImage = (p, meta) => !!p && p.x >= -.5 && p.y >= -.5 && p.x < meta.width - .5 && p.y < meta.height - .5;

// Change the reference centre without changing the sky point being followed.
export function rebaseOffsets(east, north, from, to) {
  if (Number.isFinite(from?.ra_deg) && Number.isFinite(to?.ra_deg)) {
    const w = offsetsWorld(east, north, from.ra_deg, from.dec_deg);
    return skyOffsets(w.ra, w.dec, to.ra_deg, to.dec_deg);
  }
  const m = to.matrix,
    dx = from.cx - to.cx,
    dy = from.cy - to.cy;
  return {
    east: east + m[0][0] * dx + m[0][1] * dy,
    north: north + m[1][0] * dx + m[1][1] * dy,
  };
}
