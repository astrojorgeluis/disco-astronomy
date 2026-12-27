import { resizeBox } from '../src/workspace/floats.js';
import { returnHome } from '../src/workspace/returnHome.js';
import { outline, pullMajor, pullMinor } from '../src/viewer/diskHandles.js';
import { isMatched } from '../src/state/matching.js';
import { PRESETS } from '../src/workspace/model.js';
import { outdatedSky, geometrySignature } from '../src/state/noise.js';
import { clipMode, effectiveLimits, sharedColours } from '../src/viewer/analysisState.js';
import { dropTarget } from '../src/workspace/resultDrag.js';
import { contourLines, pathOf, placePath, screenMatrix, traceWindow } from '../src/viewer/contourPaths.js';
import { uprightClip, presentationBasis as upright } from '../src/viewer/presentation.js';
import { pixelScreen as toScreen } from '../src/viewer/scienceCoords.js';
import { validNoise as noiseOk } from '../src/state/noise.js';
import { contours as d3Contours } from 'd3-contour';
import { Actions, DockLocation, Model } from 'flexlayout-react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { movePath, customView, customViews, figureGrid, figureScale } from '../src/viewer/figure.js';
import { AXES_DEFAULTS, plotLayout } from '../src/viewer/axes.js';
import { cameraTransform } from '../src/viewer/camera.js';
import { sigmaLevels } from '../src/state/noise.js';
import useVizStore, { setProductViz } from '../src/state/viz.js';
import { imageColumn, keepImageShare, tab, validateLayout, migrateLayout, preset } from '../src/workspace/model.js';
import { disco } from '../accent.postcss.js';
import { PALETTES, SURPRISES, paletteTones, themeOf } from '../src/theme/palettes.js';
import { pixelScreen, screenPixel } from '../src/viewer/scienceCoords.js';

const disk = { cx: 100, cy: 100, incl: 40, pa: 30, matrix: [[-0.01, 0], [0, 0.01]] };
const meta = { frame: 'sky', width: 201, height: 201, pixel_scale: 0.01, unit: 'mJy/beam', disk };
const size = { width: 400, height: 380 }, settings = { ...AXES_DEFAULTS };
const plot = plotLayout(size, settings, true, true), camera = { cx: 90, cy: 110, k: 2 };
const snapshot = { product: 'data', meta, settings, size, plot, camera, view: cameraTransform(camera, plot, 201), viz: { contours: true, showAxes: true, showColorbar: true },
  regions: [{ id: 'r' }], geometry: true, prefs: { beam: true }, marker: { x: 1, y: 1 }, background: '#272331', dark: true, textColor: '#b983ff', limits: { vmin: 0, vmax: 1 } };

test('A figure grid places every view once and respects graphics limits', () => {
  const grid = figureGrid([size, { width: 300, height: 390 }, size], { columns: 2, gap: 10, header: 30 });
  assert.deepEqual([grid.width, grid.height], [810, 820]);
  assert.deepEqual(grid.cells, [{ x: 0, y: 30 }, { x: 410, y: 30 }, { x: 0, y: 430 }]);
  assert.equal(figureGrid([size], { columns: 8 }).width, 400);
  assert.equal(figureScale(grid, 2), 2);
  const limited = figureScale({ width: 9000, height: 9000 }, 4);
  assert.ok(9000 * limited <= 8192 && (9000 * limited) ** 2 <= 32000001);
});

test('Custom figures change the frame and text, never data limits or centre', () => {
  const s = customView(snapshot, { width: 800, height: 700, background: 'white' }, { title: 'T', x: 'X', y: 'Y', colorbar: 'I' });
  assert.deepEqual([s.settings.title, s.settings.xLabel, s.settings.yLabel, s.colorbarLabel], ['T', 'X', 'Y', 'I']);
  assert.deepEqual(s.limits, snapshot.limits);
  assert.deepEqual([s.camera.cx, s.camera.cy], [90, 110]);
  assert.ok(s.plot.width / s.camera.k >= plot.width / 2 - 1e-9 && s.plot.height / s.camera.k >= plot.height / 2 - 1e-9, 'the displayed field stays inside');
  assert.deepEqual([s.background, s.settings.color, s.marker, s.regions.length, s.geometry], ['#ffffff', '#1d1a26', null, 0, false]);
  assert.equal(snapshot.settings.title, '', 'the frozen view is not modified');
});

test('A requested field width is exact in arcseconds', () => {
  const s = customView(snapshot, { field: 0.8 });
  assert.ok(Math.abs((s.plot.width / s.camera.k) * meta.pixel_scale - 0.8) < 1e-9);
});

test('A titled view and its neighbours keep the same frame', () => {
  const a = customView(snapshot, { reserveTitle: true }, { title: 'A' }), b = customView(snapshot, { reserveTitle: true });
  assert.equal(a.plot.top, b.plot.top);
  assert.ok(customView(snapshot, {}).plot.top < b.plot.top);
});

test('Sigma levels hold on deprojected brightness and centre on zero for residuals', () => {
  assert.deepEqual(sigmaLevels({ rms: 2 }, '3,5'), [6, 10]);
  assert.deepEqual(sigmaLevels({ rms: 2 }, '-3,3'), [-6, 6]);
});

test('Contour settings reach the chosen products and leave the others alone', () => {
  setProductViz('img', ['polar'], { cmap: 'viridis' });
  setProductViz('img', ['data', 'deproj'], { contours: true, contourMode: 'sigma' });
  const s = useVizStore.getState().productSettings;
  assert.equal(s['img:data'].contourMode, 'sigma');
  assert.equal(s['img:deproj'].contours, true);
  assert.deepEqual(s['img:polar'], { cmap: 'viridis' });
});

test('A result in its own panel survives saving and restoring the layout', () => {
  const layout = preset('Explore', false), polar = tab('viewer', { product: 'polar' });
  assert.equal(polar.name, 'Polar');
  assert.equal(tab('viewer').name, 'Image Viewer');
  layout.layout.children[1].children[2].children.push(polar);
  const restored = migrateLayout(JSON.parse(JSON.stringify(validateLayout(layout))));
  assert.deepEqual(restored.layout.children[1].children[2].children.at(-1).config, { product: 'polar' });
});

test('The build turns Blueprint blue into palette tones and nothing else', () => {
  assert.equal(disco('1px solid #2D72D2'), '1px solid var(--tone-a3)');
  assert.equal(disco('rgba(45, 114, 210, 0.3)'), 'rgba(var(--tone-a3-rgb), 0.3)');
  assert.equal(disco('#cd4246'), '#cd4246');
});

test('Every palette defines the same tones with readable buttons and text', () => {
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const keys = Object.keys(paletteTones('violet'));
  for (const id of Object.keys({ ...PALETTES, ...SURPRISES })) {
    const t = paletteTones(id);
    assert.deepEqual(Object.keys(t), keys);
    assert.ok(Object.values(t).every((hex) => /^#[0-9a-f]{6}$/.test(hex)), id);
    assert.ok(contrast(t.a3, '#ffffff') >= 4.5, `${id} button`);
    assert.ok(contrast(t.a6, t.n2) >= 4.5, `${id} axes on dark`);
    assert.ok(contrast(t.n9, t.n4) >= 4.5, `${id} muted text`);
  }
  assert.ok(['phosphor', 'fever', 'alma', 'record'].every((id) => themeOf('light', id) === 'dark'));
  assert.deepEqual([themeOf('dark', 'retro'), themeOf('light', 'holiday'), themeOf('light', 'violet')], ['light', 'dark', 'light']);
  assert.equal(paletteTones('missing').a3, paletteTones('violet').a3);
});

/** Product stored in disk axes, turned by `pa` when shown upright. */
const turned = (pa, width) => {
  const a = pa * Math.PI / 180, basis = [Math.cos(a), Math.sin(a), Math.sin(a), -Math.cos(a)];
  const m = { ...meta, frame: 'disk', width, height: width, axes: [{ reference_pixel: width / 2, reference_value: 0, increment: 0.01 }, { reference_pixel: width / 2, reference_value: 0, increment: 0.01 }] };
  const c = { cx: (width - 1) / 2, cy: (width - 1) / 2, k: 2 };
  return { ...snapshot, product: 'deproj', meta: m, params: { rout: 0.6 }, camera: c, view: cameraTransform(c, plot, width, basis) };
};
const corners = (s) => [[0, 0], [s.plot.width, 0], [0, s.plot.height], [s.plot.width, s.plot.height]].map(([x, y]) => screenPixel(x, y, s.view, s.meta.height));
const onlyData = (s) => corners(s).every((p) => p.x >= -0.51 && p.y >= -0.51 && p.x <= s.meta.width - 0.49 && p.y <= s.meta.height - 0.49);

test('A rotated product fills its frame without empty corners', () => {
  for (const pa of [4, 30, 45, 86]) {
    const s = customView(turned(pa, 190), {});
    assert.ok(onlyData(s), `PA ${pa}`);
    assert.ok(Math.min(s.plot.width, s.plot.height) / s.camera.k * 0.01 >= 1.2, 'the whole disk stays visible');
    assert.ok(onlyData(customView(turned(pa, 190), { scope: 'full' })));
  }
  assert.ok(!onlyData(customView(turned(45, 190), { fill: false })));
  const asked = customView(turned(45, 190), { field: 3 });
  assert.ok(Math.abs(asked.plot.width / asked.camera.k * 0.01 - 3) < 1e-9, 'a requested field is never altered');
});

test('Contours stay on the pixels they were traced from', () => {
  const polar = { ...meta, frame: 'polar', width: 300, height: 180, axes: turned(0, 10).meta.axes };
  const c = { cx: 149.5, cy: 89.5, k: 1 };
  const map = { ...snapshot, meta: polar, camera: c, view: cameraTransform(c, plot, 180, [1, 0, 0, -1.7]) };
  for (const [source, height] of [[snapshot, 201], [turned(30, 190), 190], [map, 180]]) {
    const a = pixelScreen(70, 95, source.view, height), out = customView(source, {}), b = pixelScreen(70, 95, out.view, height);
    const [x, y] = movePath(`M${a.x},${a.y}`, out.pathView, out.view).slice(1).split(',').map(Number);
    assert.ok(Math.hypot(x - b.x, y - b.y) < 0.01);
  }
});

test('Views sharing a field on screen share it in the figure', () => {
  const flat = { ...snapshot, image_id: 'a', params: { rout: 0.6 }, camera: { cx: 100, cy: 100, k: 2 } }, disk = { ...turned(45, 190), image_id: 'a' };
  const [a, b] = customViews([{ snapshot: flat }, { snapshot: disk }], {});
  assert.ok(Math.abs(a.camera.k - b.camera.k) < 1e-9);
  assert.deepEqual([a.plot.width, a.plot.height], [b.plot.width, b.plot.height]);
  assert.ok(onlyData(b));
});

test('Polar figures end at the map, without impossible angles', () => {
  const polar = { frame: 'polar', width: 300, height: 180, axes: [
    { label: 'Radius', unit: 'arcsec', reference_pixel: 0, reference_value: 0, increment: 0.004 }, { label: 'Azimuth', unit: 'deg', reference_pixel: 0, reference_value: -180, increment: 2 }] };
  const s = customView({ ...snapshot, product: 'polar', meta: polar, camera: { cx: 149.5, cy: 89.5, k: 1 }, view: cameraTransform({ cx: 149.5, cy: 89.5, k: 1 }, plot, 180) }, {});
  const [topLeft, , , bottomRight] = corners(s);
  assert.ok(Math.abs(topLeft.y - 179.5) < 1e-6 && Math.abs(bottomRight.y + 0.5) < 1e-6);
  assert.ok(Math.abs(topLeft.x + 0.5) < 1e-6 && Math.abs(bottomRight.x - 299.5) < 1e-6);
  assert.deepEqual([s.plot.width, s.plot.height], [customView(snapshot, {}).plot.width, customView(snapshot, {}).plot.height], 'aligned with the other panels');
  assert.deepEqual(s.empty, [1, 1, 1, 1]);
});

test('Moving results around never shrinks the image area', () => {
  const m = Model.fromJson(preset('Explore', false)), place = (action) => {
    const node = m.doAction(action);
    for (const { id, weight } of keepImageShare(m.toJson().layout, 0.62)) m.doAction(Actions.updateNodeAttributes(id, { weight }));
    return node;
  };
  const share = () => imageColumn(m.toJson().layout).share;
  const polar = place(Actions.addNode(tab('viewer', { product: 'polar' }), 'main-view', DockLocation.BOTTOM, -1, true)).getId();
  assert.ok(Math.abs(share() - 0.72) < 0.01, 'two rows of images get more room');
  for (let i = 0; i < 4; i++) {
    place(Actions.moveNode(polar, 'main-view', DockLocation.RIGHT, -1, true));
    assert.ok(Math.abs(share() - 0.62) < 0.01);
    place(Actions.moveNode(polar, 'main-view', DockLocation.BOTTOM, -1, true));
  }
  place(Actions.deleteTab(polar));
  assert.ok(Math.abs(share() - 0.62) < 0.01);
});

test('A dragged result always has a place to land, whatever the pointer does', () => {
  const sets = [
    { id: 'main', name: 'Image Viewer', x: 0, y: 40, width: 1000, height: 500, images: true },
    { id: 'low', name: 'Geometry', x: 0, y: 545, width: 1000, height: 250 },
    { id: 'mine', name: 'Polar', x: 1005, y: 40, width: 400, height: 755, images: true, own: true, only: true },
  ];
  for (let x = -50; x <= 1500; x += 25) for (let y = -50; y <= 900; y += 25) {
    const t = dropTarget(sets, x, y);
    assert.ok(t.rect.width >= 200 && t.rect.height >= 170 && t.label);
    if (t.id === 'mine') assert.equal(t.place, null);
    // No image is ever dropped on top of another one.
    if (t.id === 'main') assert.notEqual(t.place, 'center');
  }
  assert.equal(dropTarget(sets, 500, 300).place, 'left');
  assert.equal(dropTarget(sets, 520, 520).place, 'bottom');
  assert.equal(dropTarget(sets, 500, 670).place, 'center');
  // Too low to be divided, so the image joins it as a tab or goes to a side.
  assert.notEqual(dropTarget(sets, 500, 790).place, 'bottom');
});

test('Contours follow the pixels of the traced window, whatever its reduction', () => {
  const n = 64, ring = (f) => Array.from({ length: (n / f) ** 2 }, (_, i) => {
    const x = (i % (n / f)) * f + (f - 1) / 2, y = Math.floor(i / (n / f)) * f + (f - 1) / 2;
    return 20 - Math.hypot(x - 30, y - 34);
  });
  for (const f of [1, 2, 4]) {
    const size = n / f, [shape] = d3Contours().size([size, size]).thresholds([10])(ring(f));
    const lines = contourLines(shape.coordinates, { width: size, height: size, factor: f, x0: 100, y0: 200 });
    for (const [x, y] of lines.flat()) assert.ok(Math.abs(Math.hypot(x - 130, y - 234) - 10) < 0.35 * f, `factor ${f}`);
    assert.equal(contourLines(shape.coordinates, { width: size, height: size, factor: f, smallest: 400 / f ** 2 }).length, 0);
  }
  // A region cut by the window ends there: its border is not a contour.
  const [half] = d3Contours().size([8, 8]).thresholds([0.5])(Array.from({ length: 64 }, (_, i) => +(i % 8 < 4)));
  assert.ok(contourLines(half.coordinates, { width: 8, height: 8 }).flat().every(([x]) => x > 2));
  const view = { k: 2, x: 5, y: 7, basis: [0.8, 0.6, 0.6, -0.8] }, p = toScreen(3, 4, view, 10);
  assert.equal(placePath(pathOf([[[3, 4], [3, 4]]]), screenMatrix(view, 10)).slice(1).split('L')[0], `${p.x.toFixed(2)},${p.y.toFixed(2)}`);
  const area = traceWindow(null, [400, 400, 600, 600], 4000, 4000);
  assert.equal(traceWindow(area, [410, 390, 610, 590], 4000, 4000), area);
  assert.notEqual(traceWindow(area, [900, 400, 1100, 600], 4000, 4000), area);
});

test('Turned products are shown inside a straight frame that keeps the disk', () => {
  for (const pa of [0, 30, 45, 86, 130]) {
    const meta = { frame: 'disk', width: 400, height: 400, pixel_scale: 0.01, disk: { pa, incl: 40, matrix: [[-0.01, 0], [0, 0.01]] } };
    const basis = upright(meta), clip = uprightClip(meta, { k: 1.5, x: 0, y: 0, basis }, 1.2);
    if (pa === 0) { assert.equal(clip === null || Math.abs(clip.width - 600) < 1e-6, true); continue; }
    const det = basis[0] * basis[3] - basis[1] * basis[2];
    for (const [x, y] of [[clip.x, clip.y], [clip.x + clip.width, clip.y + clip.height], [clip.x, clip.y + clip.height]]) {
      const [u, v] = [x / 1.5, y / 1.5], px = (basis[3] * u - basis[2] * v) / det, py = (basis[0] * v - basis[1] * u) / det;
      assert.ok(px > -0.51 && py > -0.51 && px < 399.51 && py < 399.51, `PA ${pa}`);
    }
    assert.ok(clip.width / 1.5 / 2 * 0.01 >= 1.2);
    assert.equal(uprightClip(meta, { k: 1, x: 0, y: 0, basis }, 5), null, 'the disk is never cut');
  }
});

test('Automatic noise needs no region and expires with the file', () => {
  const ref = { automatic: true, mean: 0, stddev: 0.02, npix: 500, source_revision: 1, source_file_revision: 'a' };
  assert.equal(noiseOk(ref, [], 1, 'a'), true);
  assert.equal(noiseOk(ref, [], 1, 'b'), false);
});

test('Automatic clipping shows a small disk in a large field, and a chosen cut is kept', () => {
  const stats = { min: -0.05, max: 0.24, p999: 0.033, percentiles: { 99.9: [-0.04, 0.033], 99.95: [-0.045, 0.05], 99.99: [-0.05, 0.17] } };
  assert.equal(clipMode({ limitMode: 'auto' }, stats), 'p9999');
  assert.equal(effectiveLimits({ limitMode: 'auto' }, stats).vmax, 0.17);
  assert.equal(effectiveLimits({ limitMode: 'p999' }, stats).vmax, 0.033);
  assert.equal(clipMode({ limitMode: 'auto' }, { min: 0, max: 1.66, p999: 0.54 }), 'p999');
});

test('A disk near the edges of a small image still gets a straight, full frame', () => {
  // 512 px image, disk at PA 27, incl 48: the image edges cross the product.
  const n = 760, step = 0.003, disk = { pa: 27.2, incl: 48.1, cx: 257.5, cy: 251.5, matrix: [[-step, 0], [0, step]] };
  const axis = { reference_pixel: n / 2, reference_value: 0, increment: step };
  const meta = { frame: 'disk', width: n, height: n, pixel_scale: step, center: [n / 2, n / 2], axes: [axis, axis], disk, source_size: [512, 512] };
  const basis = upright(meta), clip = uprightClip(meta, { k: 1, x: 0, y: 0, basis }, 0.583), det = basis[0] * basis[3] - basis[1] * basis[2];
  for (const [x, y] of [[clip.x, clip.y], [clip.x + clip.width, clip.y], [clip.x, clip.y + clip.height], [clip.x + clip.width, clip.y + clip.height]]) {
    const minor = ((basis[3] * x - basis[2] * y) / det - n / 2) * step, major = ((basis[0] * y - basis[1] * x) / det - n / 2) * step;
    const p = disk.pa * Math.PI / 180, c = Math.cos(disk.incl * Math.PI / 180);
    const px = disk.cx - (-Math.cos(p) * c * minor + Math.sin(p) * major) / step, py = disk.cy + (Math.sin(p) * c * minor + Math.cos(p) * major) / step;
    assert.ok(px >= 0 && py >= 0 && px <= 511 && py <= 511, `corner on ${px.toFixed(1)}, ${py.toFixed(1)}`);
  }
  assert.ok(Math.min(clip.width, clip.height) * step >= 2 * 0.583);
});

test('Ellipse handles set the axis they are named after', () => {
  const start = { pa: 30, incl: 50, rout: 2 }, { major, minor } = outline(start);
  for (const end of major) { const got = pullMajor(end.east, end.north); assert.ok(Math.abs(got.pa - 30) < 1e-9 && Math.abs(got.rout - 2) < 1e-9); }
  for (const end of minor) assert.ok(Math.abs(pullMinor(end.east, end.north, start).incl - 50) < 1e-9);
  assert.equal(pullMinor(5, -5, start).incl, 0, 'wider than long is a face-on disk');
  assert.ok(pullMinor(0, 0, start).incl <= 89);
});

test('A result can be released from matching, and every preset is a valid layout', () => {
  assert.equal(isMatched({}, 'a', 'deproj'), true);
  assert.equal(isMatched({ 'a:deproj': true }, 'a', 'deproj'), false);
  assert.equal(isMatched({ 'a:deproj': true }, 'a', 'data'), true);
  for (const name of Object.keys(PRESETS)) for (const compact of [true, false]) {
    const layout = preset(name, compact), ids = [], parts = [];
    const visit = (n) => { if (n.id) ids.push(n.id); if (n.component) parts.push(`${n.component}:${n.config?.product || ''}`); n.children?.forEach(visit); };
    visit(validateLayout(layout).layout);
    assert.equal(new Set(ids).size, ids.length, name);
    for (const part of ['viewer:', 'geometry:', 'render:', 'contours:', 'images:', 'gaussianFit:']) assert.equal(parts.filter((p) => p === part).length, 1, `${name} ${part}`);
  }
});

test('Automatic noise belongs to the outline it was measured around', () => {
  const params = { cx: 1, cy: 2, incl: 3, pa: 4, rout: 5 }, ref = { automatic: true, geometry: geometrySignature(params) };
  assert.equal(outdatedSky(ref, params), false);
  assert.equal(outdatedSky(ref, { ...params, rout: 6 }), true);
  assert.equal(outdatedSky({ regionId: 'r' }, params), false);
});

test('Floating panels stay reachable and are saved with the layout', () => {
  const room = { width: 1000, height: 600 }, box = { x: 100, y: 100, width: 400, height: 300 };
  assert.deepEqual(resizeBox(box, '', 5000, 5000, room), { ...box, x: 910, y: 574 });
  assert.deepEqual(resizeBox(box, 'nw', 5000, 5000, room), { x: 240, y: 240, width: 260, height: 160 });
  assert.deepEqual(resizeBox(box, 'se', 5000, 5000, room), { x: 100, y: 100, width: 900, height: 500 });
  const layout = { ...preset('Explore'), floats: [{ tab: { type: 'tab', id: 'f', component: 'histogram', name: 'Histogram' }, ...box, z: 1 }] };
  assert.equal(migrateLayout(layout).floats[0].tab.id, 'f');
  assert.throws(() => validateLayout({ ...layout, floats: [{ ...layout.floats[0], x: null }] }));
  const viewers = [];
  const visit = (n) => { if (n.type === 'tab') viewers.push([n.component === 'viewer', !!n.enableFloat]); n.children?.forEach(visit); };
  visit(migrateLayout(preset('Products')).layout);
  assert.ok(viewers.every(([viewer, window]) => viewer === window), 'only images open in a browser window');
});

test('Floating panels go back exactly where they were, in any order', () => {
  const model = Model.fromJson(preset('Explore')), start = model.toJson(), ids = [];
  model.visitNodes((n) => { if (n.getType() === 'tab' && ['viewer', 'geometry'].includes(n.getComponent())) ids.push(n.getId()); });
  const lift = (id) => { const before = model.toJson(), tab = model.getNodeById(id).toJson(); model.doAction(Actions.deleteTab(id)); return { before, tab }; };
  const shape = (n) => (n.type === 'tab' ? n.id : [n.type, ...n.children.map(shape)]);
  const [a, b] = ids.map(lift), both = model.toJson();
  for (const [first, second] of [[a, b], [b, a]]) {
    const one = returnHome(first.before, both, first.tab), two = returnHome(second.before, one, second.tab) || null;
    assert.ok(one);
    if (first === b) assert.deepEqual(shape(two.layout), shape(start.layout));
  }
  model.doAction(Actions.deleteTab([...JSON.stringify(both).matchAll(/"id":"([^"]+)","name":"X Profile"/g)][0]?.[1] || 'none'));
  assert.ok(returnHome(b.before, model.toJson(), b.tab));
});

test('All results keeps the original beside Geometry and four results in the mosaic', () => {
  const { layout } = preset('Products', false), [left, right, side] = layout.children;
  assert.deepEqual([left, right].map((c) => c.children.map((s) => s.children.map((t) => t.config.product))), [[['deproj'], ['polar']], [['model'], ['residuals']]]);
  assert.deepEqual(side.children[0].children.map((t) => t.component), ['viewer', 'geometry', 'render']);
  // Rearranging panels must not enlarge that side column's image.
  assert.equal(imageColumn(layout), null);
  assert.ok(imageColumn(preset('Explore', false).layout));
});

test('Results take the colours of the original until they have their own', () => {
  const original = { cmap: 'magma', stretch: 'asinh', contours: true, limitMode: 'custom', vmin: 0, vmax: 2 };
  const { settings, range } = sharedColours('deproj', original);
  assert.deepEqual(settings, { cmap: 'magma', stretch: 'asinh', limitMode: 'custom', vmin: 0, vmax: 2 });
  assert.equal(range, true);
  assert.deepEqual(sharedColours('model', original, { limitMode: 'p99' }), { settings: { cmap: 'magma', stretch: 'asinh' }, range: false });
  assert.deepEqual(sharedColours('residuals', original), { settings: {}, range: false });
});
