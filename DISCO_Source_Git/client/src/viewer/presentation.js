/** Native pixel-centres → presentation basis. Scientific arrays are unchanged. */
export function presentationBasis(meta, orientation = 'original') {
  if (!meta?.disk || meta.frame === 'polar' || orientation === 'native') return null;
  const [[a, b], [c, d]] = meta.disk.matrix,
    scale = meta.pixel_scale;
  const determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-16 || !(scale > 0)) return null;
  // Polar decomposition M=Q*S: retain the source's orientation Q while correcting
  // pixel aspect and shear S. This makes the face-on disk physically circular.
  const rootDet = Math.abs(determinant),
    denominator = Math.sqrt(a * a + b * b + c * c + d * d + 2 * rootDet);
  const sx = (a * a + c * c + rootDet) / denominator / scale;
  const sy = (b * b + d * d + rootDet) / denominator / scale;
  const shear = (a * b + c * d) / denominator / scale;
  if (meta.frame === 'sky') return [sx, -shear, shear, -sy];
  const pa = meta.disk.pa * Math.PI / 180;
  const project = (east, north) => {
    const x = (d * east - b * north) / determinant,
      y = (a * north - c * east) / determinant;
    return [sx * x + shear * y, -shear * x - sy * y];
  };
  const u = project(-Math.cos(pa) * scale, Math.sin(pa) * scale);
  const v = project(Math.sin(pa) * scale, Math.cos(pa) * scale);
  return [...u, ...v];
}
/** Corners of the pixels that hold data, in the view's own unscaled frame: the
 * array, cut by the edges of the image it was computed from. A deprojected
 * image turns those edges into a slanted parallelogram. */
function coverage(meta, basis) {
  const place = (x, y) => basisPoint(x, y, basis), { width, height } = meta;
  let shape = [place(-0.5, -0.5), place(width - 0.5, -0.5), place(width - 0.5, height - 0.5), place(-0.5, height - 0.5)];
  const [nx, ny] = meta.source_size || [], d = meta.disk, [u, v] = meta.axes || [];
  if (!(nx > 2) || !d?.matrix || !u || !v) return shape;
  const [[a, b], [c, e]] = d.matrix, p = d.pa * Math.PI / 180, cos = Math.cos(d.incl * Math.PI / 180);
  const edge = [[1, 1], [nx - 2, 1], [nx - 2, ny - 2], [1, ny - 2]].map(([x, y]) => {
    const east = a * (x - d.cx) + b * (y - d.cy), north = c * (x - d.cx) + e * (y - d.cy);
    const minor = (Math.sin(p) * north - Math.cos(p) * east) / cos, major = Math.sin(p) * east + Math.cos(p) * north;
    return place((minor - u.reference_value) / u.increment + u.reference_pixel, (major - v.reference_value) / v.increment + v.reference_pixel);
  });
  const turn = Math.sign(edge.reduce((sum, q, i) => { const n = edge[(i + 1) % 4]; return sum + q.x * n.y - n.x * q.y; }, 0));
  edge.forEach((q, i) => {
    const n = edge[(i + 1) % 4], side = (r) => turn * ((n.x - q.x) * (r.y - q.y) - (n.y - q.y) * (r.x - q.x));
    shape = shape.flatMap((r, j) => {
      const s = shape[(j + 1) % shape.length], f = side(r), g = side(s);
      const cut = f * g < 0 ? [{ x: r.x + (s.x - r.x) * f / (f - g), y: r.y + (s.y - r.y) * f / (f - g) }] : [];
      return [...(f >= 0 ? [r] : []), ...cut];
    });
  });
  return shape;
}
/** Largest straight rectangle inside a convex shape that contains `core`. */
function largestRectangle(shape, core, steps = 72) {
  const xs = shape.map((p) => p.x), left = Math.min(...xs), right = Math.max(...xs);
  const span = (x) => {
    let low = Infinity, high = -Infinity;
    shape.forEach((p, i) => {
      const q = shape[(i + 1) % shape.length];
      if (Math.min(p.x, q.x) > x || Math.max(p.x, q.x) < x) return;
      const ys = p.x === q.x ? [p.y, q.y] : [p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x)];
      low = Math.min(low, ...ys); high = Math.max(high, ...ys);
    });
    return [x, low, high];
  };
  const grid = (from, to) => Array.from({ length: steps + 1 }, (_, i) => span(from + (to - from) * i / steps));
  let best = null;
  const search = (as, bs) => {
    for (const [x0, l0, h0] of as) for (const [x1, l1, h1] of bs) {
      const y0 = Math.max(l0, l1), y1 = Math.min(h0, h1), area = (x1 - x0) * (y1 - y0);
      if (x1 > x0 && y1 > y0 && x0 <= core.x0 && x1 >= core.x1 && y0 <= core.y0 && y1 >= core.y1 && area > (best?.area || 0)) best = { x0, y0, x1, y1, area };
    }
  };
  const all = grid(left, right), fine = (right - left) / steps;
  search(all, all);
  if (best) search(grid(Math.max(left, best.x0 - fine), best.x0 + fine), grid(best.x1 - fine, Math.min(right, best.x1 + fine)));
  return best;
}
const uprights = new WeakMap();
/** Screen rectangle of a product shown upright: the array is turned with the
 * disk and its data end on slanted edges, but the view always has a straight
 * frame. Null when nothing has to be trimmed or the disk is not all inside. */
export function uprightClip(meta, view, radius = 0) {
  const b = view?.basis;
  if (meta?.frame !== 'disk' || !b) return null;
  const key = `${b}:${radius}`, kept = uprights.get(meta);
  let box = kept?.key === key ? kept.box : undefined;
  if (box === undefined) {
    const { width, height } = meta, centre = basisPoint(...(meta.center || [(width - 1) / 2, (height - 1) / 2]), b), r = radius / meta.pixel_scale;
    const core = { x0: centre.x - r, x1: centre.x + r, y0: centre.y - r, y1: centre.y + r }, shape = coverage(meta, b);
    const inside = shape.length > 2 && [[core.x0, core.y0], [core.x1, core.y0], [core.x1, core.y1], [core.x0, core.y1]].every(([x, y]) => {
      const p = inverseBasis(x, y, b);
      return p.x >= 0 && p.y >= 0 && p.x <= width - 1 && p.y <= height - 1;
    });
    // Where the image ends before the disk does, frame the disk itself.
    box = shape.length > 2 && largestRectangle(shape, core) || (inside && r > 0 ? core : null);
    uprights.set(meta, { key, box });
  }
  return box && { x: box.x0 * view.k + view.x, y: box.y0 * view.k + view.y, width: (box.x1 - box.x0) * view.k, height: (box.y1 - box.y0) * view.k };
}
export function basisPoint(x, y, basis) {
  return basis ? {
    x: basis[0] * x + basis[2] * y,
    y: basis[1] * x + basis[3] * y
  } : {
    x,
    y: -y
  };
}
export function inverseBasis(x, y, basis) {
  if (!basis) return {
    x,
    y: -y
  };
  const [a, b, c, d] = basis,
    det = a * d - b * c;
  return {
    x: (d * x - c * y) / det,
    y: (a * y - b * x) / det
  };
}
