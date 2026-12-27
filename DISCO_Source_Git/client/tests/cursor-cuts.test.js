import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWcs, pixToWorld, pixToIcrs, icrsToPix } from '../src/viewer/wcs.js';
import { cursorCut, cutFraction, describeCut } from '../src/viewer/cuts.js';
import { presentationBasis } from '../src/viewer/presentation.js';
import { followCursor, productToSky } from '../src/viewer/scienceCoords.js';
import { chartTicks, formatTick } from '../src/viewer/plot.js';
import { effectiveLimits } from '../src/viewer/analysisState.js';
import { liveDescriptor } from '../src/viewer/descriptor.js';
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const cards = (extra = {}) => Object.entries({
  CTYPE1: 'RA---SIN', CTYPE2: 'DEC--SIN', CRVAL1: 252.3137, CRVAL2: -14.3692, CRPIX1: 1501, CRPIX2: 1501,
  CDELT1: -8.333e-7, CDELT2: 8.333e-7, NAXIS1: 3000, NAXIS2: 3000, ...extra,
}).map(([key, value]) => ({ key, value }));

test('FK5 headers exchange ICRS positions with the server but keep native axes', () => {
  const wcs = parseWcs(cards({ RADESYS: 'FK5', EQUINOX: 2000 }));
  assert.equal(wcs.frame, 'FK5');
  const native = pixToWorld(wcs, 1500, 1500), icrs = pixToIcrs(wcs, 1500, 1500);
  near(native.ra, 252.3137); near(native.dec, -14.3692);
  // astropy: SkyCoord(252.3137, -14.3692, frame='fk5').icrs
  near(icrs.ra, 252.31369259, 2e-8); near(icrs.dec, -14.36920450, 2e-8);
  const p = icrsToPix(wcs, icrs.ra, icrs.dec);
  near(p.x, 1500, 1e-5); near(p.y, 1500, 1e-5);
  assert.equal(parseWcs(cards()).frame, 'ICRS');
  assert.equal(parseWcs(cards({ EQUINOX: 2000 })).frame, 'FK5');
  assert.equal(parseWcs(cards({ RADESYS: 'FK4', EQUINOX: 1950 })), null);
  assert.equal(parseWcs(cards({ CTYPE1: 'GLON-SIN', CTYPE2: 'GLAT-SIN' })), null);
});

const disk = { cx: 100, cy: 100, incl: 40, pa: 30, matrix: [[-0.01, 0], [0, 0.01]] };
const source = { frame: 'sky', width: 201, height: 201, pixel_scale: 0.01, disk };
const face = { frame: 'disk', width: 201, height: 201, pixel_scale: 0.01, disk, axes: [
  { reference_pixel: 100, reference_value: 0, increment: 0.01 }, { reference_pixel: 100, reference_value: 0, increment: 0.01 }] };

test('Source cuts are whole native rows and columns with matching sky labels', () => {
  const cut = cursorCut('x', { x: 40, y: 70 }, source, presentationBasis(source), null);
  assert.deepEqual(cut.request, { x0: 0, y0: 70, x1: 200, y1: 70, samples: 201 });
  assert.equal(cut.sky.short, 'E'); near(cut.sky.from, 1); near(cut.sky.to, -1);
  near(cutFraction(cut, { x: 40, y: 70 }), 0.2);
  assert.equal(cursorCut('x', { x: 40, y: 300 }, source, null, null), null);
});

test('Face-on cuts follow the screen, so East stays to the left as in the source', () => {
  const basis = presentationBasis(face), cut = cursorCut('x', { x: 100, y: 100 }, face, basis, null);
  assert.equal(cut.sky.short, 'E');
  assert.ok(cut.sky.from > 0 && cut.sky.to < 0);
  const vertical = cursorCut('y', { x: 100, y: 100 }, face, basis, null);
  assert.equal(vertical.sky.short, 'N');
  assert.ok(vertical.sky.from < 0 && vertical.sky.to > 0);
});

test('A mirrored pointer marks the same physical sky position', () => {
  const at = { x: 63, y: 118 }, sky = productToSky(at.x, at.y, source, null);
  const position = { imageId: 'a', product: 'data', ...at, ...sky, disk };
  assert.deepEqual(followCursor(position, 'a', 'data', source, null), at);
  const p = followCursor(position, 'a', 'deproj', face, null), back = productToSky(p.x, p.y, face, null);
  near(back.east, sky.east); near(back.north, sky.north);
  assert.equal(followCursor(position, 'other', 'data', source, null), null);
});

test('Free cuts report physical length and bounded native sampling', () => {
  const cut = describeCut({ x: 0, y: 0 }, { x: 30, y: 40 }, source, null);
  assert.equal(cut.samples, 51); near(cut.sky.arcsec, 0.5); assert.equal(cut.pixel, null);
});

test('Chart ticks are legible and percentile presets clip both tails', () => {
  const { values, step } = chartTicks(4, -4, 4);
  assert.ok(values.includes(0)); assert.equal(formatTick(2, step), '2');
  assert.equal(formatTick(-1e-17, 0.2), '0'); assert.equal(formatTick(0.0002, 0.0001), '2.0e-4');
  const stats = { min: -9, max: 9, percentiles: { 95: [-1, 2] } };
  assert.deepEqual(effectiveLimits({ limitMode: 'p95' }, stats), { vmin: -1, vmax: 2 });
  assert.deepEqual(effectiveLimits({ limitMode: 'p9999' }, stats), { vmin: -9, vmax: 9 });
});

test('Draft geometry moves the source centre and never a computed product', () => {
  const products = { data: { ...source, disk: { ...disk, ra_deg: 1, dec_deg: 2 } }, deproj: face };
  const header = cards({ RADESYS: 'ICRS' }), live = liveDescriptor('data', products, null, header, { cx: 1500, cy: 1500, incl: 10, pa: 5, rout: 1 });
  near(live.disk.ra_deg, 252.3137); assert.equal(live.disk.incl, 10);
  assert.equal(liveDescriptor('deproj', products, null, header, { cx: 1 }), face);
});
