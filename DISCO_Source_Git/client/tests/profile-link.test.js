import test from 'node:test';
import assert from 'node:assert/strict';
import { ProfileLink } from '../src/viewer/profileLink.js';
import { ChartViewport } from '../src/viewer/ChartViewport.js';

function profile(link, length, field, cursor = 0.5) {
  const viewport = new ChartViewport({ x: field, y: [0, 1], identity: 'a', frame: fn => { fn(); return 1; }, cancel() {} });
  const self = {
    viewport, at: cursor, looks: 0,
    range: () => viewport.getSnapshot().x, busy: () => !!viewport.drag, reset: () => viewport.reset(),
    look: (range, manual) => { self.looks++; viewport.look(range, manual); }, length: () => length, centre: () => self.at,
    // What a new sample or a zoom of the image does.
    update: x => viewport.setExtent({ x, y: [0, 1], identity: 'a', full: [0, 1] }),
    width: () => (self.range()[1] - self.range()[0]) * length,
  };
  link.join(self);
  viewport.subscribe(() => link.settle(self));
  return self;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('Profiles are independent until they are linked', () => {
  const link = new ProfileLink(), x = profile(link, 10, [0.4, 0.6]), y = profile(link, 20, [0.4, 0.5]);
  x.viewport.zoom(0.5);
  near(x.width(), 1); near(y.width(), 2);
  assert.equal(x.looks + y.looks, 0);
});

test('Linked profiles share one width on the sky, set by the one that was pressed', () => {
  const link = new ProfileLink(), x = profile(link, 10, [0.4, 0.6]), y = profile(link, 20, [0.4, 0.6]);
  link.setModes({ zoom: true, centre: false }, y);
  near(x.width(), 4); near(y.width(), 4);
  x.viewport.zoom(0.5);
  near(x.width(), 2); near(y.width(), 2);
  y.viewport.wheel(50, { left: 0, right: 100, width: 100, top: 0, height: 10 }, -100);
  near(x.width(), y.width()); near(y.width(), 1.8);
});

test('Linked profiles follow the image without correcting each other', () => {
  const link = new ProfileLink(), x = profile(link, 10, [0.4, 0.6]), y = profile(link, 10, [0.45, 0.55]);
  link.setModes({ zoom: true, centre: false }, x);
  const looks = x.looks + y.looks;
  for (let i = 0; i < 5; i++) { x.update([0.4, 0.6]); y.update([0.45, 0.55]); }
  assert.equal(x.looks + y.looks, looks);
  near(y.width(), 2);
  x.update([0.3, 0.7]); y.update([0.35, 0.65]);
  near(x.width(), 4); near(y.width(), 4);
});

test('The cursor stays in the middle, also at the edge, and keeps the zoom', () => {
  const link = new ProfileLink(), x = profile(link, 10, [0.4, 0.6]), y = profile(link, 10, [0.4, 0.6]);
  link.setModes({ zoom: false, centre: true });
  x.at = 0.02; y.at = 0.9;
  link.settle(x); link.settle(y);
  near(x.range()[0], -0.08); near(x.range()[1], 0.12); near(y.range()[0], 0.8);
  x.update([0.4, 0.6]);
  near(x.range()[0], -0.08);
  x.at = null; link.settle(x);
  near(x.range()[0], -0.08);
});

test('Unlinking gives back the field of each image', () => {
  const link = new ProfileLink(), x = profile(link, 10, [0.4, 0.6], 0.1), y = profile(link, 20, [0.45, 0.55], 0.2);
  link.setModes({ zoom: true, centre: true }, x);
  near(y.width(), 2);
  link.setModes({ zoom: false, centre: false });
  assert.deepEqual([x.range(), y.range()], [[0.4, 0.6], [0.45, 0.55]]);
  y.update([0.2, 0.8]);
  assert.deepEqual(y.range(), [0.2, 0.8]);
});

test('A chart being dragged is left alone', () => {
  const link = new ProfileLink(), x = profile(link, 10, [0.4, 0.6], 0.1);
  x.viewport.pointerDown(50, 5, { left: 0, right: 100, width: 100, top: 0, bottom: 10, height: 10 });
  link.setModes({ zoom: false, centre: true });
  assert.deepEqual(x.range(), [0.4, 0.6]);
  x.viewport.cancelDrag();
  near(x.range()[0], 0);
});
