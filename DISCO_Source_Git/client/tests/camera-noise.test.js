import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cameraTransform,
  transformCamera,
  visibleBounds,
  zoomCamera,
  validCamera,
} from '../src/viewer/camera.js';
import {
  regionSignature,
  validNoise,
  sigmaLevels,
} from '../src/state/noise.js';
import {
  AXES_DEFAULTS,
  axisValues,
  formatAxis,
  plotLayout,
} from '../src/viewer/axes.js';
import { preset, validateLayout } from '../src/workspace/model.js';
test('Classic workspace opens X/Y profiles and compares inside the same viewer', () => {
  const layout=preset('Explore',false),found=[];
  const walk=n=>{if(n.type==='tab')found.push(n);else n.children.forEach(walk);};
  walk(layout.layout);
  assert.equal(found.filter(n=>n.component==='viewer').length,1);
  assert.deepEqual(found.filter(n=>n.component==='spatial').map(n=>n.config.axis),['x','y']);
  assert.equal(layout.borders.length,0);
  assert.equal(layout.layout.children[0].children[0].children[0].config.mode,'single');
  const compare=preset('Compare');
  assert.equal(compare.layout.children[0].children[0].children[0].config.mode,'compare');
  assert.throws(()=>validateLayout({...layout,borders:[{type:'border',children:[{type:'tab',component:'bad'}]}]}),/Unknown/);
});
test('Camera survives resize and zoom preserves pointer position', () => {
  const camera = { cx: 40.25, cy: 60.75, k: 2.5 },
    plot = { width: 400, height: 300 };
  assert.deepEqual(
    transformCamera(cameraTransform(camera, plot, 200), plot, 200),
    camera,
  );
  const larger = { width: 800, height: 600 };
  assert.deepEqual(
    transformCamera(cameraTransform(camera, larger, 200), larger, 200),
    camera,
  );
  const x = 123,
    y = 210,
    zoom = zoomCamera(camera, 2, x, y, plot);
  const pixel = (c) => {
    const t = cameraTransform(c, plot, 200);
    return [(x - t.x) / t.k, (y - t.y) / t.k];
  };
  const a = pixel(camera),
    b = pixel(zoom);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-10));
  assert.deepEqual(
    visibleBounds(
      { cx: 49.5, cy: 49.5, k: 2 },
      { width: 40, height: 20 },
      100,
      100,
    ),
    [40, 45, 60, 55],
  );
});
test('Noise invalidates on edited region, replaced source, insufficient or flat data', () => {
  const region = {
    id: 'r',
    type: 'wedge',
    cx: 2,
    cy: 3,
    r_out: 5,
    theta0: 0,
    theta1: 90,
  };
  const ref = {
    regionId: 'r',
    signature: regionSignature(region),
    source_revision: 1,
    npix: 100,
    mean: 10,
    stddev: 2,
  };
  assert.equal(validNoise(ref, [region], 1), true);
  assert.deepEqual(sigmaLevels({ ...ref, rms: 2 }), [6, 10, 20]);
  assert.ok(Math.abs(sigmaLevels(ref)[0] - 3 * Math.hypot(ref.mean, ref.stddev)) < 1e-12);
  assert.equal(validNoise(ref, [{ ...region, theta0: 20 }], 1), false);
  assert.equal(validNoise(ref, [region], 2), false);
  assert.equal(validNoise({ ...ref, npix: 1 }, [region], 1), false);
  assert.equal(validNoise({ ...ref, stddev: 0 }, [region], 1), false);
});
test('Axes honour sexagesimal precision and real measured margins', () => {
  assert.equal(
    formatAxis(359.99999999, 'ra', { ...AXES_DEFAULTS, precision: 1 }),
    '00:00:00.0',
  );
  assert.equal(
    formatAxis(-32.25, 'dec', { ...AXES_DEFAULTS, precision: 0 }),
    '-32:15:00',
  );
  const settings = { ...AXES_DEFAULTS, coordinates: 'pixels' };
  const scene = axisValues({
    meta: { frame: 'sky' },
    wcs: null,
    view: { k: 1, x: 0, y: 0 },
    height: 100,
    plot: { left: 50, top: 10, width: 80, height: 60 },
    settings,
  });
  assert.equal(scene.labels[0], 'X (pixel)');
  assert.equal(scene.ranges[0][0], -0.5);
  const basic = plotLayout(
    { width: 800, height: 600 },
    settings,
    true,
    true,
    (t) => t.length * 7,
    { y: ['1'] },
  );
  const wide = plotLayout(
    { width: 800, height: 600 },
    settings,
    true,
    true,
    (t) => t.length * 7,
    { y: ['-32:15:00.000'] },
  );
  // Rotated tick labels: long coordinates never take width from the image.
  assert.equal(wide.left, basic.left);
  assert.ok(basic.width / 800 > 0.88 && basic.height / 600 > 0.9);
});

test('Malformed saved cameras fall back to Fit', () => {
  assert.equal(validCamera({ cx: 0, cy: 0, k: 1 }), true);
  for (const camera of [
    null,
    { cx: 0, cy: 0, k: 0 },
    { cx: NaN, cy: 0, k: 1 },
    { cx: 0, cy: Infinity, k: 1 },
  ])
    assert.equal(validCamera(camera), false);
});

test('Percentile clipping applies both tails; min/max and explicit clipping are retained', async () => {
  const { effectiveLimits } = await import('../src/viewer/analysisState.js');
  const stats = { min: -10, max: 100, p001: -3, p005: -2, p995: 20, p999: 30 };
  assert.deepEqual(effectiveLimits({ limitMode: 'p999' }, stats), {
    vmin: -3,
    vmax: 30,
  });
  assert.deepEqual(effectiveLimits({ limitMode: 'p995' }, stats), {
    vmin: -2,
    vmax: 20,
  });
  assert.deepEqual(effectiveLimits({ limitMode: 'minmax' }, stats), {
    vmin: -10,
    vmax: 100,
  });
  assert.deepEqual(
    effectiveLimits({ limitMode: 'custom', vmin: 1, vmax: 2 }, stats),
    { vmin: 1, vmax: 2 },
  );
});

test('Saved noise survives reopening the same immutable source file', () => {
  const region = { id: 'r', type: 'rectangle', x0: 1, y0: 2, x1: 5, y1: 6 };
  const ref = {
    regionId: 'r',
    signature: regionSignature(region),
    source_revision: 1,
    source_file_revision: 'device:inode:size:mtime',
    npix: 10,
    mean: 2,
    stddev: 1,
  };
  assert.equal(validNoise(ref, [region], 2, 'device:inode:size:mtime'), true);
  assert.equal(validNoise(ref, [region], 2, 'other:revision'), false);
  assert.equal(validNoise(ref, [region], 1, 'other:revision'), false);
  assert.equal(
    validNoise(ref, [{ ...region, x0: 2 }], 2, 'device:inode:size:mtime'),
    false,
  );
});

test('Automatic precision distinguishes celestial ticks at high zoom and faint intensities', () => {
  const settings = { ...AXES_DEFAULTS, format: 'decimal', autoStep: 1e-5 };
  assert.notEqual(
    formatAxis(359.99901, 'ra', settings),
    formatAxis(359.99902, 'ra', settings),
  );
  assert.notEqual(
    formatAxis(-14.23451, 'dec', settings),
    formatAxis(-14.23452, 'dec', settings),
  );
  assert.notEqual(
    formatAxis(1e-12, 'value', { ...settings, autoStep: 1e-13 }),
    '0',
  );
});

test('Axis ticks suppress floating roundoff around zero without hiding faint intensities', () => {
  assert.equal(
    formatAxis(-5.6e-17, 'value', { ...AXES_DEFAULTS, autoStep: 0.2 }),
    '0',
  );
  assert.notEqual(
    formatAxis(1e-12, 'value', { ...AXES_DEFAULTS, autoStep: 1e-13 }),
    '0',
  );
});

test('Scientific margins retain complete colorbar units and explicit disk labels in portrait panels',()=>{
  const measure=text=>text.length*7;
  const layout=plotLayout({width:328,height:216},AXES_DEFAULTS,true,true,measure,{y:['-1','0','1'],intensity:['0','248','991'],unit:'mJy/beam',axes:['Disk-plane East offset (arcsec)','Disk-plane North offset (arcsec)']});
  assert.ok(layout.right>=AXES_DEFAULTS.colorbarWidth+AXES_DEFAULTS.fontSize+AXES_DEFAULTS.labelSize, 'bar, rotated ticks and rotated unit all fit');
  assert.equal(layout.titles[1],'Disk N offset (arcsec)');
  const middle=layout.top+layout.height/2, half=measure(layout.titles[1])/2;
  assert.ok(middle-half>=0 && middle+half<=216, 'the rotated title must remain inside the viewport');
});
