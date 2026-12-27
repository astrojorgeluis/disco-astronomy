import { parseWcs, pixToIcrs, icrsToPix } from './wcs.js';
import { offsetsWorld, productToSky, rebaseOffsets, skyOffsets, skyToProduct } from './scienceCoords.js';
import { inverseBasis } from './presentation.js';
const RAD = Math.PI / 180;
/** Images on one grid share a region exactly; the others show its projection. */
export const familyOf = (product = 'data') => (product === 'data' ? 'data' : product === 'polar' ? 'polar' : 'disk');
const familyOfRegion = (r) => familyOf(r.product);
/** A region belongs to the image it was drawn on, unless it is shown on all of them. */
export const appearsOn = (r, imageId, product = 'data') => !r.hidden && (!!r.everywhere || ((r.image_id || imageId) === imageId && (r.product || 'data') === product));
/** What a panel measures: its own choice, or the image that shows the region. */
export const measuredProduct = (chosen, region, imageId, focused, products) => {
  const home = region?.product || 'data';
  return chosen || (region && !region.everywhere && (region.image_id || imageId) === imageId && (home === 'data' || products?.[home]) ? home : focused);
};
export const isOpen = (r) => ['point', 'line', 'polyline'].includes(r.kind || r.type);
/** Where a result was drawn on: enough to place its pixels on the sky later. */
export const gridOf = (meta) => (meta && meta.frame !== 'sky' ? { frame: meta.frame, width: meta.width, height: meta.height, axes: meta.axes, disk: meta.disk, pixel_scale: meta.pixel_scale } : undefined);
/** An image a region can be shown on or measured in. */
export const regionView = (imageId, product, header, products) => ({ imageId, product, wcs: parseWcs(header), products, meta: product === 'data' ? null : products?.[product] || null });

const move = (r, dx, dy) => {
  const next = { ...r };
  for (const k of ['cx', 'x0', 'x1']) if (Number.isFinite(r[k])) next[k] = r[k] + dx;
  for (const k of ['cy', 'y0', 'y1']) if (Number.isFinite(r[k])) next[k] = r[k] + dy;
  if (r.points) next.points = r.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
  return next;
};
export { move as moveRegion };
/** A region of a result keeps its place on the disk when the result is
 * computed again on a larger or smaller grid. */
function onCurrentGrid(r, view) {
  const family = familyOfRegion(r);
  if (family === 'data' || r.image_id !== view.imageId) return r;
  const now = Object.entries(view.products || {}).find(([p, m]) => familyOf(p) === family && m?.axes)?.[1];
  if (!now || !r.grid) return now && !r.grid ? { ...r, grid: gridOf(now) } : r;
  if (now.disk === r.grid.disk) return r;
  const [a, b] = r.grid.axes, [c, d] = now.axes;
  if (Math.abs(a.increment / c.increment - 1) > 1e-6 || Math.abs(b.increment / d.increment - 1) > 1e-6) return r;
  const shift = (from, to) => to.reference_pixel - from.reference_pixel + (from.reference_value - to.reference_value) / to.increment;
  return { ...move(r, shift(a, c), shift(b, d)), grid: gridOf(now) };
}

const split = (points, closed, parts) => {
  const out = [], n = closed ? points.length : points.length - 1;
  for (let i = 0; i < n; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    for (let j = 0; j < parts; j++) out.push({ x: p.x + ((q.x - p.x) * j) / parts, y: p.y + ((q.y - p.y) * j) / parts });
  }
  if (!closed) out.push(points.at(-1));
  return out;
};
const arc = (r, radius, from, to, n) => Array.from({ length: n + 1 }, (_, i) => {
  const t = from + ((to - from) * i) / n;
  return { x: r.cx + radius * Math.cos(t), y: r.cy + radius * Math.sin(t) };
});
/** Outline in the pixels it was drawn on: one path, or two for an annulus. */
export function regionPaths(r, fine = 1) {
  const turn = (x, y, cx, cy) => { const a = -(r.rotation || 0) * RAD; return { x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) }; };
  if (r.type === 'point') return [[{ x: r.cx, y: r.cy }]];
  if (r.type === 'line' || r.type === 'polyline') {
    const points = r.points || [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 }];
    // One request holds at most 64 straight cuts.
    return [split(points, false, fine > 1 ? Math.max(1, Math.floor(64 / (points.length - 1))) : 1)];
  }
  if (r.type === 'ellipse') return [arc({ cx: 0, cy: 0 }, 1, 0, 2 * Math.PI, 128).slice(0, -1).map((p) => turn(p.x * r.rx, p.y * r.ry, r.cx, r.cy))];
  if (r.type === 'annulus') return [r.r_out, r.r_in].filter((v) => v > 0).map((v) => arc(r, v, 0, 2 * Math.PI, 128).slice(0, -1));
  if (r.type === 'wedge') {
    const a = r.theta0 * RAD, b = a + (((r.theta1 - r.theta0) % 360 + 360) % 360) * RAD;
    return [split([...arc(r, r.r_out, a, b, 48), ...(r.r_in > 0 ? arc(r, r.r_in, b, a, 48) : [{ x: r.cx, y: r.cy }])], true, fine > 1 ? 4 : 1)];
  }
  if (r.type === 'rectangle') {
    const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2, w = (r.x1 - r.x0) / 2, h = (r.y1 - r.y0) / 2;
    return [split([[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => turn(x, y, cx, cy)), true, fine)];
  }
  return r.points?.length > 2 ? [split(r.points, true, fine)] : [];
}

/** Pixels of the region's own image → pixels of `view`, or null. */
function projector(r, view) {
  const from = familyOfRegion(r), same = r.image_id === view.imageId || !r.image_id;
  const grid = from === 'data' ? null : r.grid, target = view.meta;
  if ((from !== 'data' && !grid?.disk) || (view.product !== 'data' && !target?.disk)) return null;
  // Negative radii have no place on the map.
  const inside = (p) => (from === 'polar' ? { x: Math.max(0, p.x), y: p.y } : p);
  if (same) {
    const disk = grid?.disk || target?.disk;
    if (!disk) return null;
    const source = grid || { frame: 'sky', disk }, goal = view.product === 'data' ? { frame: 'sky', disk } : target;
    return (p) => {
      const q = inside(p), sky = productToSky(q.x, q.y, source, view.wcs);
      const at = sky && goal.disk !== disk ? rebaseOffsets(sky.east, sky.north, disk, goal.disk) : sky;
      return at && skyToProduct(at.east, at.north, goal, view.wcs);
    };
  }
  // Another image: only the sky is common to both.
  if (from === 'data' ? !r.wcs : !Number.isFinite(grid.disk.ra_deg)) return null;
  if (view.product === 'data' ? !view.wcs : !Number.isFinite(target.disk.ra_deg)) return null;
  return (p) => {
    let world;
    if (from === 'data') world = pixToIcrs(r.wcs, p.x, p.y);
    else { const q = inside(p), sky = productToSky(q.x, q.y, grid, null); world = offsetsWorld(sky.east, sky.north, grid.disk.ra_deg, grid.disk.dec_deg); }
    if (!world) return null;
    if (view.product === 'data') return icrsToPix(view.wcs, world.ra, world.dec);
    const sky = skyOffsets(world.ra, world.dec, target.disk.ra_deg, target.disk.dec_deg);
    return skyToProduct(sky.east, sky.north, target, null);
  };
}
/** A closed azimuth: follow the outline across ±180° and repeat it one turn
 * above and below, so what leaves the map at one side enters at the other. */
function wrap(path, meta, open) {
  const turn = 360 / meta.axes[1].increment, points = [path[0]];
  const near = (y, last) => y + Math.round((last - y) / turn) * turn;
  for (const p of open ? path.slice(1) : [...path.slice(1), path[0]]) points.push({ x: p.x, y: near(p.y, points.at(-1).y) });
  const around = !open && Math.abs(points.at(-1).y - points[0].y) > turn / 2;
  // Around the centre the area reaches down to radius zero.
  const ring = around ? [...points, { x: -0.5, y: points.at(-1).y }, { x: -0.5, y: points[0].y }] : points;
  const ys = points.map((p) => p.y), low = Math.min(...ys), high = Math.max(...ys);
  const first = Math.ceil((-0.5 - high) / turn), last = Math.floor((meta.height - 0.5 - low) / turn);
  const copies = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => (first + i) * turn);
  const shift = (list) => copies.map((dy) => list.map((p) => ({ x: p.x, y: p.y + dy })));
  return { rings: open ? [] : shift(ring), lines: shift(points) };
}
/** The region in the pixels of another view. On its own image it stays the
 * editable shape; elsewhere it is a `path`: rings to measure, lines to draw. */
export function regionOn(region, view) {
  if (!region || !view) return null;
  const r = onCurrentGrid(region, view), family = familyOf(view.product);
  const matches = !r.grid || !view.meta?.axes || r.grid.axes.every((a, i) => Math.abs(a.increment / view.meta.axes[i].increment - 1) < 1e-6);
  if ((!r.image_id || r.image_id === view.imageId) && familyOfRegion(r) === family && matches) return r;
  const project = projector(r, view);
  if (!project) return null;
  const polar = family === 'polar', open = isOpen(r), fine = polar || familyOfRegion(r) === 'polar' ? 16 : 1;
  const paths = regionPaths(r, fine).map((path) => path.map(project));
  if (!paths.length || paths.some((path) => path.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)))) return null;
  const base = { id: r.id, name: r.name, color: r.color, hidden: r.hidden, image_id: view.imageId, product: view.product, locked: true, shared: true, kind: r.type };
  if (r.type === 'point') return { ...base, type: 'point', cx: paths[0][0].x, cy: paths[0][0].y };
  const parts = polar ? paths.map((path) => wrap(path, view.meta, open)) : paths.map((path) => ({ rings: open ? [] : [path], lines: [open ? path : [...path, path[0]]] }));
  return { ...base, type: 'path', open, rings: parts.flatMap((p) => p.rings), lines: parts.flatMap((p) => p.lines), ...(open ? { points: paths[0] } : {}) };
}
/** Fields the server needs; nothing about colours, names or grids. */
export function measurable(r) {
  if (!r) return null;
  const { type, cx, cy, rx, ry, r_in, r_out, theta0, theta1, x0, y0, x1, y1, rotation, points, open, rings, lines } = r;
  return JSON.parse(JSON.stringify(type === 'path' ? { type, open, rings, ...(open ? { lines } : {}) } : { type, cx, cy, rx, ry, r_in, r_out, theta0, theta1, x0, y0, x1, y1, rotation, points }));
}
/** Shape from a drag, straight on screen however the image is turned. */
export function drawnShape(type, a, b, basis) {
  const middle = { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  // Rotation of the display axes, which run down, that lies level on screen.
  const angle = basis && Math.abs(basis[1]) > 1e-9 ? Math.atan(basis[1] / basis[3]) : 0;
  const p = { x: Math.cos(angle), y: -Math.sin(angle) }, q = { x: Math.sin(angle), y: Math.cos(angle) }, dx = b.x - a.x, dy = b.y - a.y;
  const w = Math.abs(dx * p.x + dy * p.y) / 2, h = Math.abs(dx * q.x + dy * q.y) / 2, rotation = angle / RAD;
  return type === 'ellipse' ? { type, ...middle, rx: w, ry: h, rotation } : { type: 'rectangle', x0: middle.cx - w, y0: middle.cy - h, x1: middle.cx + w, y1: middle.cy + h, rotation };
}
/** Same shape size along both screen axes (Shift). */
export function squareDrag(a, b, basis) {
  const at = (p) => (basis ? { x: basis[0] * p.x + basis[2] * p.y, y: basis[1] * p.x + basis[3] * p.y } : { x: p.x, y: -p.y });
  const s = at(a), e = at(b), size = Math.max(Math.abs(e.x - s.x), Math.abs(e.y - s.y));
  return inverseBasis(s.x + Math.sign(e.x - s.x) * size, s.y + Math.sign(e.y - s.y) * size, basis);
}
/** Area of a drawn shape when it holds the point, 0 when it does not. */
export function covers(r, p) {
  const rings = r.type === 'path' ? r.rings : isOpen(r) ? [] : regionPaths(r);
  let inside = false, area = 0;
  for (const ring of rings) {
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      sum += b.x * a.y - a.x * b.y;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    area = Math.max(area, Math.abs(sum) / 2);
  }
  return inside ? Math.max(area, 1e-9) : 0;
}
/** A region dragged on any image of its disk, moved in its own pixels. */
export function movedOn(region, view, from, to) {
  if (region.image_id !== view.imageId) return null;
  const product = region.product || 'data', home = { ...view, product, meta: product === 'data' ? null : view.products?.[product] || null };
  const r = regionOn(region, home), project = projector({ product: view.product, image_id: view.imageId, wcs: view.wcs, grid: gridOf(view.meta) }, home);
  const a = r && r.type !== 'path' && project?.(from), b = a && project(to);
  if (!b || ![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
  const turn = home.meta?.frame === 'polar' ? 360 / home.meta.axes[1].increment : 0, dy = b.y - a.y;
  return { ...move(r, b.x - a.x, turn ? dy - Math.round(dy / turn) * turn : dy), ...(home.meta ? { grid: gridOf(home.meta) } : {}) };
}
/** Points that reshape a region: vertices, radii and the sides of a sector. */
export function handlesOf(r) {
  const on = (radius, degrees) => ({ x: r.cx + radius * Math.cos(degrees * RAD), y: r.cy + radius * Math.sin(degrees * RAD) });
  if (r.type === 'line') return [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 }];
  if (r.type === 'polygon' || r.type === 'polyline') return r.points;
  if (r.type === 'annulus') return [on(r.r_out, 0), ...(r.r_in > 0 ? [on(r.r_in, 180)] : [])];
  if (r.type === 'wedge') return [on(r.r_out, r.theta0 + (((r.theta1 - r.theta0) % 360 + 360) % 360) / 2), on(r.r_out, r.theta0), on(r.r_out, r.theta1)];
  return [];
}
export function withHandle(r, i, p) {
  if (r.type === 'line') return i ? { ...r, x1: p.x, y1: p.y } : { ...r, x0: p.x, y0: p.y };
  if (r.points) return { ...r, points: r.points.map((q, j) => (j === i ? { x: p.x, y: p.y } : q)) };
  const radius = Math.hypot(p.x - r.cx, p.y - r.cy), angle = Math.atan2(p.y - r.cy, p.x - r.cx) / RAD;
  if (r.type === 'annulus') return i ? { ...r, r_in: Math.min(radius, r.r_out * 0.98) } : { ...r, r_out: Math.max(radius, r.r_in * 1.02, 0.5) };
  return i ? { ...r, [i === 1 ? 'theta0' : 'theta1']: angle } : { ...r, r_out: Math.max(radius, (r.r_in || 0) * 1.02, 0.5) };
}
