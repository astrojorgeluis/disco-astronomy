import test from 'node:test';
import assert from 'node:assert/strict';
import { TileCache } from '../src/viewer/TileCache.js';
import { parseWcs, pixToWorld, worldToPix } from '../src/viewer/wcs.js';
import { parseRegions, serializeRegions } from '../src/workspace/regionIO.js';
import { preset, validateLayout } from '../src/workspace/model.js';

test('WCS TAN/SIN roundtrip: rotated non-square pixels and RA wrap', () => {
  for (const projection of ['TAN', 'SIN']) {
    const header = Object.entries({
      CRVAL1: 359.999,
      CRVAL2: -67,
      CRPIX1: 513,
      CRPIX2: 256,
      CD1_1: -0.00001,
      CD1_2: 0.00002,
      CD2_1: 0.00003,
      CD2_2: 0.00001,
      CTYPE1: `RA---${projection}`,
    }).map(([key, value]) => ({ key, value }));
    const wcs = parseWcs(header);
    for (const [x, y] of [
      [0, 0],
      [512, 255],
      [1000, 600],
    ]) {
      const world = pixToWorld(wcs, x, y),
        pixel = worldToPix(wcs, world.ra, world.dec);
      assert.ok(Math.abs(pixel.x - x) < 1e-6);
      assert.ok(Math.abs(pixel.y - y) < 1e-6);
    }
    assert.ok(wcs.pixelScale > 0);
  }
});
test('Unsupported WCS is not silently treated as TAN', () => {
  assert.equal(
    parseWcs(
      Object.entries({
        CRVAL1: 0,
        CRVAL2: 0,
        CDELT1: 1,
        CDELT2: 1,
        CTYPE1: 'RA---AIT',
      }).map(([key, value]) => ({ key, value })),
    ),
    null,
  );
});
test('DS9 region roundtrip preserves origin and angle', () => {
  const regions = parseRegions(
    'image\nellipse(11,21,4,2,35) # text={disk} color=#00ff00\nbox(31,41,8,6,-12)\npolygon(1,1,5,1,5,5)\nline(1,2,5,8)\npoint(9,9)\nannulus(10,10,2,5)',
  );
  assert.equal(regions[0].cx, 10);
  assert.equal(regions[0].rotation, -35);
  const again = parseRegions(serializeRegions(regions));
  for (let i = 0; i < regions.length; i++)
    for (const key of [
      'type',
      'cx',
      'cy',
      'rx',
      'ry',
      'x0',
      'y0',
      'x1',
      'y1',
      'rotation',
      'points',
      'r_in',
      'r_out',
    ])
      assert.deepEqual(again[i][key], regions[i][key]);
});
test('DS9 sky and malformed coordinates fail visibly', () => {
  assert.throws(() => parseRegions('fk5\ncircle(1,2,3)'), /image coordinates/);
  assert.throws(() => parseRegions('image\nellipse(1,nope,3,4)'), /Invalid/);
  assert.throws(() => parseRegions('image\npolygon(1,2,3)'), /Incomplete/);
});
test('Layout presets validate; unknown components and oversized imports fail', () => {
  assert.ok(validateLayout(preset('Continuum')));
  assert.ok(validateLayout(preset('DISCO')));
  assert.throws(
    () => validateLayout({ layout: { type: 'tab', component: 'unknown' } }),
    /Unknown/,
  );
  assert.throws(
    () =>
      validateLayout({
        layout: {
          type: 'row',
          children: Array.from({ length: 130 }, () => ({
            type: 'tab',
            component: 'viewer',
          })),
        },
      }),
    /Invalid/,
  );
});
test('Tile scheduler bounds concurrency and releases GPU resources on LRU eviction', async () => {
  let running = 0,
    peak = 0;
  const removed = [];
  const cache = new TileCache({
    maxBytes: 256 * 256 * 4 * 2,
    concurrency: 2,
    onEvict: (key) => removed.push(key),
    fetchTile: async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 4));
      running--;
      return new Float32Array(256 * 256);
    },
  });
  await cache.requestVisible({
    z: 0,
    imgW: 1024,
    imgH: 1024,
    x0: 0,
    y0: 0,
    x1: 1023,
    y1: 1023,
  });
  assert.equal(peak, 2);
  assert.ok(cache.bytes <= cache.maxBytes);
  assert.equal(cache._map.size, 2);
  assert.equal(removed.length, 14);
  cache.clear();
  assert.equal(cache.bytes, 0);
  assert.equal(removed.length, 16);
});
test('Changing the viewport cancels stale tiles and suppresses old callbacks', async () => {
  const received = [];
  let aborts = 0;
  const cache = new TileCache({
    fetchTile: (z, x, y, signal) =>
      new Promise((resolve, reject) => {
        const id = setTimeout(() => resolve(new Float32Array(4)), 30);
        signal.addEventListener('abort', () => {
          aborts++;
          clearTimeout(id);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
  });
  const old = cache.requestVisible({
    z: 0,
    imgW: 1024,
    imgH: 256,
    x0: 0,
    y0: 0,
    x1: 255,
    y1: 255,
    onTile: () => received.push('old'),
  });
  const next = cache.requestVisible({
    z: 0,
    imgW: 1024,
    imgH: 256,
    x0: 512,
    y0: 0,
    x1: 767,
    y1: 255,
    onTile: () => received.push('new'),
  });
  await Promise.all([old, next]);
  assert.ok(aborts > 0);
  assert.deepEqual(received, ['new']);
  cache.clear();
});

test('Chart wheel zoom and shift drag preserve the chosen focus', async () => {
  const { zoomDomain, dragDomain } = await import(
    '../src/viewer/chartDomain.js'
  );
  assert.deepEqual(zoomDomain([0, 10], 5, 0.5), [2.5, 7.5]);
  assert.deepEqual(dragDomain([0, 10], 8, 2), [2, 8]);
  assert.deepEqual(dragDomain([0, 10], 8, 2, true), [6, 16]);
});

test('Scientific pixels use pixel centres and roundtrip view transforms', async () => {
  const { pixelScreen, screenPixel } = await import(
    '../src/viewer/scienceCoords.js'
  );
  const t = { k: 2.3, x: -50.2, y: 11.8 };
  for (const [x, y] of [
    [0, 0],
    [100.25, 200.75],
  ]) {
    const p = pixelScreen(x, y, t, 512),
      q = screenPixel(p.x, p.y, t, 512);
    assert.ok(Math.abs(q.x - x) < 1e-10 && Math.abs(q.y - y) < 1e-10);
  }
});
test('Linked disk products roundtrip physical offsets and polar azimuth', async () => {
  const { productToSky, skyToProduct, diskToSky } = await import(
    '../src/viewer/scienceCoords.js'
  );
  const disk = { incl: 47, pa: 123 };
  const axes = [
    { reference_pixel: 128, reference_value: 0, increment: 0.02 },
    { reference_pixel: 128, reference_value: 0, increment: 0.02 },
  ];
  const m = { frame: 'disk', disk, axes };
  for (const [x, y] of [
    [128, 128],
    [200.25, 73.1],
  ]) {
    const s = productToSky(x, y, m),
      q = skyToProduct(s.east, s.north, m);
    assert.ok(Math.abs(q.x - x) < 1e-10 && Math.abs(q.y - y) < 1e-10);
  }
  const polar = {
    frame: 'polar',
    disk,
    axes: [
      { reference_pixel: 0, reference_value: 0, increment: 0.02 },
      { reference_pixel: 0, reference_value: -180, increment: 2 },
    ],
  };
  const sky = productToSky(50, 135, polar),
    expected = diskToSky(1, 0, disk);
  assert.ok(
    Math.abs(sky.east - expected.east) < 1e-10 &&
      Math.abs(sky.north - expected.north) < 1e-10,
  );
});
test('Result freshness ignores refitting and preserves null auto field', async () => {
  const { isOutdated, effectiveLimits, intensityFraction } = await import(
    '../src/viewer/analysisState.js'
  );
  const params = {
    cx: 1,
    cy: 2,
    incl: 30,
    pa: 90,
    rout: 2,
    fit_rmin: 0.1,
    fov_arcsec: null,
  };
  const analysis = { params };
  assert.equal(isOutdated(analysis, { ...params, fit_rmin: 0.2 }), false);
  assert.equal(isOutdated(analysis, { ...params, incl: 31 }), true);
  assert.deepEqual(effectiveLimits({ symmetric: true }, { min: -3, max: 1 }), {
    vmin: -3,
    vmax: 3,
  });
  assert.equal(
    intensityFraction(0.5, { stretch: 'linear', bias: 0.5, contrast: 1 }),
    0.5,
  );
  assert.equal(
    intensityFraction(0.5, { stretch: 'linear', bias: 0.75, contrast: 2 }),
    0,
  );
});
test('Classic layout keeps geometry accessible alongside spatial profiles',()=>{
  const layout=preset('Explore',false), found=[];
  const walk=n=>{if(n.type==='tab')found.push(n);else n.children?.forEach(walk);};walk(layout.layout);
  assert.equal(layout.science_revision,4);
  assert.equal(found.filter(n=>n.component==='geometry').length,1);
  assert.equal(found.filter(n=>n.component==='viewer').length,1);
  // Geometry has its own visible panel; narrow screens keep it as a tab.
  const beside=layout.layout.children[0].children[1].children[1];
  assert.deepEqual([beside.id,beside.children[0].component],['geometry-area','geometry']);
  assert.equal(preset('Explore',true).layout.children[0].children[1].children[0].component,'geometry');
});
test('Linked views retain sky position when draft centre differs from the saved run', async () => {
  const { rebaseOffsets, offsetsWorld, skyOffsets } = await import(
    '../src/viewer/scienceCoords.js'
  );
  const from = { ra_deg: 359.9999, dec_deg: -45 },
    to = { ra_deg: 0.0001, dec_deg: -45.0001 };
  const point = offsetsWorld(0.4, -0.2, from.ra_deg, from.dec_deg),
    expected = skyOffsets(point.ra, point.dec, to.ra_deg, to.dec_deg);
  const actual = rebaseOffsets(0.4, -0.2, from, to);
  assert.ok(
    Math.abs(actual.east - expected.east) < 1e-9 &&
      Math.abs(actual.north - expected.north) < 1e-9,
  );
  assert.deepEqual(
    rebaseOffsets(
      1,
      2,
      { cx: 5, cy: 8 },
      {
        cx: 6,
        cy: 10,
        matrix: [
          [-0.1, 0],
          [0, 0.2],
        ],
      },
    ),
    { east: 1.1, north: 1.6 },
  );
});

test('Chart gestures retain signed data, uncertainty bands and log scales', async () => {
  const {chartExtent,scaleValue,zoomScaleDomain,dragAxes}=await import('../src/viewer/chartDomain.js');
  const extent=chartExtent([{value:-2,band:[-3,1]},{value:5,band:[4,7]},{value:null}],['value','band']);
  assert.ok(extent[0]<-3 && extent[1]>7);
  assert.equal(scaleValue([1,100],.5,true),10.000000000000002);
  const zoom=zoomScaleDomain([1,100],.5,.5,true);
  assert.ok(Math.abs(zoom[0]-Math.sqrt(10))<1e-10);
  assert.ok(Math.abs(zoom[1]-Math.sqrt(1000))<1e-10);
  assert.deepEqual(chartExtent([{count:0},{count:NaN}],['count'],true),[1,10]);
  assert.equal(dragAxes(100,3),'x');assert.equal(dragAxes(2,100),'y');
  assert.equal(dragAxes(100,80),'xy');assert.equal(dragAxes(2,2),null);
});
