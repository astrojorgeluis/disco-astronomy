import test from 'node:test';
import assert from 'node:assert/strict';
import { appearsOn, covers, drawnShape, handlesOf, movedOn, withHandle, gridOf, measurable, measuredProduct, regionOn, regionPaths, regionView } from '../src/viewer/sharedRegions.js';
import { radiusPath } from '../src/viewer/scienceCoords.js';
import { basisPoint, presentationBasis } from '../src/viewer/presentation.js';
import { describeCut } from '../src/viewer/cuts.js';
import { ChartViewport } from '../src/viewer/ChartViewport.js';
import { extents, logTicks } from '../src/viewer/plot.js';
import { parseRegions, serializeRegions } from '../src/workspace/regionIO.js';

const disk = { cx: 100, cy: 90, incl: 60, pa: 0, matrix: [[-0.01, 0], [0, 0.01]] };
const axis = (ref, value, step) => ({ reference_pixel: ref, reference_value: value, increment: step });
const flat = (dim, d = disk) => ({ frame: 'disk', width: dim, height: dim, pixel_scale: 0.01, disk: d, axes: [axis(dim / 2, 0, 0.01), axis(dim / 2, 0, 0.01)] });
const polar = { frame: 'polar', width: 61, height: 181, disk, axes: [axis(0, 0, 0.01), axis(0, -180, 2)] };
const products = { deproj: flat(200), model: flat(200), polar }, view = (p, all = products) => regionView('a', p, null, all);
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test('A circle on the deprojected disk is an ellipse on the original and a band on the polar map', () => {
  const ring = { id: 'r', type: 'ellipse', cx: 100, cy: 100, rx: 30, ry: 30, image_id: 'a', product: 'deproj', grid: gridOf(products.deproj) };
  assert.equal(regionOn(ring, view('model')), ring);
  const [path] = regionOn(ring, view('data')).rings, xs = path.map((p) => p.x), ys = path.map((p) => p.y);
  near(Math.max(...ys) - Math.min(...ys), 60, 0.05);
  near(Math.max(...xs) - Math.min(...xs), 30, 0.05); // cos 60°
  near((Math.max(...xs) + Math.min(...xs)) / 2, 100, 0.05);
  const map = regionOn(ring, view('polar'));
  for (const line of map.lines) for (const p of line) near(p.x, 30);
  // It surrounds the centre: every azimuth is covered, down to radius zero.
  const rows = map.rings.flat().map((p) => p.y);
  assert.ok(Math.min(...rows) <= 0 && Math.max(...rows) >= 180 && map.rings.flat().some((p) => p.x < 0));
});
test('A region across ±180° stays whole on the polar map and enters at both sides', () => {
  const box = { id: 'b', type: 'rectangle', x0: 90, y0: 60, x1: 110, y1: 70, image_id: 'a', product: 'deproj', grid: gridOf(products.deproj) };
  const map = regionOn(box, view('polar'));
  assert.equal(map.rings.length, 2);
  for (const ring of map.rings) { const y = ring.map((p) => p.y); assert.ok(Math.max(...y) - Math.min(...y) < 30); }
  // And back: a sector drawn on the map lands at its azimuth.
  const sector = { id: 's', type: 'rectangle', x0: 20, y0: 85, x1: 40, y1: 95, image_id: 'a', product: 'polar', grid: gridOf(polar) };
  const [path] = regionOn(sector, view('deproj')).rings;
  assert.ok(path.every((p) => p.y > 100 && p.y <= 140.001));
});
test('Regions of a result keep their place on the disk when its grid grows', () => {
  const r = { id: 'r', type: 'ellipse', cx: 120, cy: 100, rx: 5, ry: 5, image_id: 'a', product: 'deproj', grid: gridOf(products.deproj) };
  const bigger = { deproj: flat(300, { ...disk }) }, now = regionOn(r, view('deproj', bigger));
  assert.deepEqual([now.type, now.cx, now.cy], ['ellipse', 170, 150]);
  // Without results the original still shows it; nothing is invented elsewhere.
  assert.equal(regionOn(r, view('data', {})).type, 'path');
  assert.equal(regionOn(r, view('polar', {})), null);
});
test('Boxes are drawn level on screen although the array is turned', () => {
  const meta = flat(200, { ...disk, pa: 37 }), basis = presentationBasis(meta), r = drawnShape('rectangle', { x: 60, y: 80 }, { x: 90, y: 130 }, basis);
  const corners = regionPaths(r)[0].map((p) => basisPoint(p.x, p.y, basis)), at = (i, k) => corners[i][k];
  near(at(0, 'y'), at(1, 'y')); near(at(1, 'x'), at(2, 'x'));
  const drawn = [basisPoint(60, 80, basis), basisPoint(90, 130, basis)];
  near(Math.max(...corners.map((p) => p.x)), Math.max(...drawn.map((p) => p.x)));
});
test('Line profiles read arcsec along the cut, and radius or azimuth on the polar map', () => {
  near(describeCut({ x: 10, y: 10 }, { x: 40, y: 50 }, products.deproj, null).sky.arcsec, 0.5);
  const radial = describeCut({ x: 0, y: 90 }, { x: 60, y: 90 }, polar, null).sky;
  assert.deepEqual([radial.short, radial.from, radial.to], ['R', 0, 0.6]);
  const around = describeCut({ x: 50, y: 0 }, { x: 50, y: 180 }, polar, null).sky;
  assert.deepEqual([around.short, around.from, around.to], ['φ', -180, 180]);
  near(around.arcsec, Math.PI);
  const line = regionOn({ id: 'l', type: 'line', x0: 50, y0: 0, x1: 50, y1: 180, image_id: 'a', product: 'polar', grid: gridOf(polar) }, view('deproj'));
  assert.ok(line.points.length <= 65);
  for (const p of line.points) near(Math.hypot(p.x - 100, p.y - 100), 50);
});
test('Projected regions are measured and exported without drawing data', () => {
  const r = { id: 'r', name: 'x', color: '#fff', type: 'annulus', cx: 100, cy: 100, r_in: 10, r_out: 20, image_id: 'a', product: 'deproj', grid: gridOf(products.deproj) };
  assert.deepEqual(Object.keys(measurable(r)).sort(), ['cx', 'cy', 'r_in', 'r_out', 'type']);
  const out = regionOn(r, view('data'));
  assert.deepEqual(Object.keys(measurable(out)).sort(), ['open', 'rings', 'type']);
  assert.equal(parseRegions(serializeRegions([out])).length, 2);
  const spoke = regionOn({ ...r, type: 'line', x0: 10, y0: 40, x1: 50, y1: 40, product: 'polar', grid: gridOf(polar) }, view('data'));
  assert.equal(parseRegions(serializeRegions([spoke])).length, 1);
});
test('Profile buttons zoom on the cursor, stay inside the data and fit again', () => {
  const v = new ChartViewport({ x: [0, 1], y: [0, 2], frame: () => 0 });
  v.zoom(0.5, 0.6); assert.deepEqual(v.view.x.map((n) => +n.toFixed(6)), [0.35, 0.85]);
  v.zoom(0.5, 0.99); assert.deepEqual(v.view.x, [0.75, 1]);
  v.zoom(8); assert.deepEqual(v.view.x, [0, 1]); assert.equal(v.manualX, false);
});
test('Logarithmic axes keep the signal, the interval on display and readable ticks', () => {
  const s = [{ x: [0, 1, 2], y: [1e-12, -0.2, 0.8] }];
  const { y } = extents({ series: s, logY: true, includeZero: true });
  assert.ok(y[0] > 1e-5 && y[1] >= 0.8);
  assert.ok(extents({ series: s, includeZero: true }).y[0] < -0.2);
  assert.deepEqual(logTicks(1, 1e4, 12).labels, ['10⁰', '10¹', '10²', '10³', '10⁴']);
  assert.deepEqual(logTicks(0.03, 1, 8).labels, ['0.05', '0.1', '0.2', '0.5', '1']);
  assert.ok(logTicks(0.42, 0.48, 6).values.length >= 2);
  const v = new ChartViewport({ x: [0, 1], y: [0, 2], frame: () => 0 });
  v.zoom(0.5); v.setExtent({ x: [0, 1], y: [0.01, 3], logY: true });
  assert.deepEqual([v.view.x, v.view.y], [[0.25, 0.75], [0.01, 3]]);
});
test('A click inside a region finds it, holes and projections included', () => {
  const ring = { id: 'r', type: 'annulus', cx: 100, cy: 100, r_in: 10, r_out: 20, image_id: 'a', product: 'deproj', grid: gridOf(products.deproj) };
  assert.ok(covers(ring, { x: 115, y: 100 }) > 0);
  assert.equal(covers(ring, { x: 100, y: 100 }), 0);
  assert.equal(covers({ type: 'line', x0: 0, y0: 0, x1: 9, y1: 9 }, { x: 4, y: 4 }), 0);
  assert.ok(covers(regionOn(ring, view('polar')), { x: 15, y: 60 }) > 0);
  assert.equal(covers(regionOn(ring, view('polar')), { x: 5, y: 60 }), 0);
});
test('A region dragged on another image of the disk moves in its own', () => {
  const spot = { id: 's', type: 'ellipse', cx: 100, cy: 130, rx: 5, ry: 5, image_id: 'a', product: 'deproj', grid: gridOf(products.deproj) };
  // On the original the minor axis is foreshortened by cos 60°.
  const moved = movedOn(spot, view('data'), { x: 100, y: 120 }, { x: 105, y: 130 });
  near(Math.hypot(moved.cx - 100, moved.cy - 130), Math.hypot(10, 10), 1e-3);
  const sector = { id: 'p', type: 'rectangle', x0: 20, y0: 2, x1: 30, y1: 8, image_id: 'a', product: 'polar', grid: gridOf(polar) };
  const place = (azimuth) => ({ x: 25, y: azimuth }), on = (p) => { const q = regionOn({ id: 'q', type: 'point', cx: p.x, cy: p.y, image_id: 'a', product: 'polar', grid: gridOf(polar) }, view('deproj')); return { x: q.cx, y: q.cy }; };
  near(movedOn(sector, view('deproj'), on(place(5)), on(place(175))).y0, -8, 1e-3);
  assert.equal(movedOn({ ...spot, image_id: 'b' }, view('data'), { x: 1, y: 1 }, { x: 2, y: 2 }), null);
});
test('Handles reshape rings, sectors and lines without breaking them', () => {
  const ring = { type: 'annulus', cx: 0, cy: 0, r_in: 5, r_out: 10 };
  assert.equal(withHandle(ring, 0, { x: 1, y: 0 }).r_out, 5.1);
  assert.equal(withHandle(ring, 1, { x: -40, y: 0 }).r_in, 9.8);
  const wedge = { type: 'wedge', cx: 0, cy: 0, r_in: 0, r_out: 10, theta0: -45, theta1: 45 };
  near(handlesOf(wedge)[0].x, 10); near(withHandle(wedge, 2, { x: 0, y: 3 }).theta1, 90);
  assert.equal(withHandle({ type: 'line', x0: 0, y0: 0, x1: 1, y1: 1 }, 1, { x: 7, y: 8 }).x1, 7);
});
test('A radius of the profile is an ellipse, a circle and one polar column', () => {
  const span = (line, k) => Math.max(...line.map((p) => p[k])) - Math.min(...line.map((p) => p[k]));
  const [sky] = radiusPath(0.3, disk, { frame: 'sky', width: 200, height: 200, disk }, null);
  near(span(sky, 'y'), 60, 0.05); near(span(sky, 'x'), 30, 0.05);
  const [round] = radiusPath(0.3, disk, products.deproj, null);
  for (const p of round) near(Math.hypot(p.x - 100, p.y - 100), 30, 1e-6);
  const column = radiusPath(0.3, disk, polar, null);
  assert.equal(column.length, 2);
  for (const p of column.flat()) near(p.x, 30, 1e-6);
  assert.ok(column.every((line) => span(line, 'y') < 91));
  assert.deepEqual(radiusPath(NaN, disk, polar, null), []);
});

test('A region appears where it was drawn, and elsewhere only when asked', () => {
  const ring = { id: 'r', type: 'ellipse', image_id: 'a', product: 'deproj' };
  assert.ok(appearsOn(ring, 'a', 'deproj'));
  assert.ok(!appearsOn(ring, 'a', 'model') && !appearsOn(ring, 'a') && !appearsOn(ring, 'b', 'deproj'));
  assert.ok(appearsOn({ ...ring, everywhere: true }, 'b') && !appearsOn({ ...ring, everywhere: true, hidden: true }, 'b'));
  // Without a chosen image, a panel measures it on its own one.
  assert.equal(measuredProduct(undefined, ring, 'a', 'data', products), 'deproj');
  assert.equal(measuredProduct('polar', ring, 'a', 'data', products), 'polar');
  assert.equal(measuredProduct(undefined, { ...ring, everywhere: true }, 'a', 'data', products), 'data');
  assert.equal(measuredProduct(undefined, ring, 'b', 'data', products), 'data');
});
