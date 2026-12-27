import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionEngine } from '../src/viewer/InteractionEngine.js';
import { presentationBasis } from '../src/viewer/presentation.js';
import { pixelScreen, screenPixel, diskToSky, skyToProduct } from '../src/viewer/scienceCoords.js';
import { cameraTransform, transformCamera, visibleBounds, fitImageCamera } from '../src/viewer/camera.js';
import { migrateLayout, preset } from '../src/workspace/model.js';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
test('Mirrored position paints before a 500 ms sample; another pane invalidates old samples', async () => {
  const frames = [],
    engine = new InteractionEngine({
      frame: fn => {
        frames.push(fn);
        return frames.length;
      },
      cancel: () => {}
    });
  const positions = [],
    samples = [];
  engine.subscribe('cursor', p => positions.push(p));
  let resolveFirst;
  engine.cursor({
    instanceId: 'a',
    imageId: 'one',
    x: 10
  }, () => new Promise(resolve => {
    resolveFirst = resolve;
  }), s => samples.push(s));
  await sleep(5);
  frames.shift()();
  assert.equal(positions[0].x, 10);
  assert.equal(samples.length, 0);
  engine.cursor({
    instanceId: 'b',
    imageId: 'two',
    x: 20
  }, () => Promise.resolve('new'), s => samples.push(s));
  frames.shift()();
  await sleep(500);
  resolveFirst('old');
  await sleep(5);
  assert.deepEqual(samples, ['new']);
  assert.equal(positions.at(-1).imageId, 'two');
  engine.invalidate('b');
  frames.shift()();
  assert.equal(positions.at(-1), null);
  engine.dispose();
});
test('Cursor coalesces motion into one frame independently from samples', () => {
  const frames = [],
    engine = new InteractionEngine({
      frame: fn => {
        frames.push(fn);
        return frames.length;
      },
      cancel: () => {}
    });
  const positions = [];
  engine.subscribe('cursor', p => positions.push(p));
  for (let x = 0; x < 100; x++) engine.publish('cursor', {
    x
  });
  assert.equal(frames.length, 1);
  frames[0]();
  assert.deepEqual(positions, [{
    x: 99
  }]);
  engine.dispose();
});
test('Face-on landmarks preserve source handedness/PA with rotated, unequal WCS pixels', () => {
  for (const theta of [0, 31, 90]) for (const pa of [0, 45, 90]) {
    const r = theta * Math.PI / 180,
      matrix = [[-.1 * Math.cos(r), -.2 * Math.sin(r)], [-.1 * Math.sin(r), .2 * Math.cos(r)]];
    const scale = Math.sqrt(.02),
      disk = {
        matrix,
        pa,
        incl: 52,
        cx: 103.25,
        cy: 99.75
      };
    const source = {
      frame: 'sky',
      disk,
      pixel_scale: scale,
      width: 256,
      height: 256
    };
    const meta = {
      frame: 'disk',
      disk,
      pixel_scale: scale,
      width: 128,
      height: 128,
      axes: [{
        reference_pixel: 64,
        increment: scale,
        reference_value: 0
      }, {
        reference_pixel: 64,
        increment: scale,
        reference_value: 0
      }]
    };
    const basis = presentationBasis(meta),
      plot = {
        width: 600,
        height: 400
      };
    const view = cameraTransform({
      cx: 64,
      cy: 64,
      k: 3
    }, plot, 128, basis);
    const srcView = cameraTransform({
      cx: disk.cx,
      cy: disk.cy,
      k: 3
    }, plot, 256, presentationBasis(source));
    for (const [u, v] of [[1, 0], [0, 1], [-1, .4], [.25, -1]]) {
      const face = diskToSky(u, v, {
          ...disk,
          incl: 0
        }),
        expected = skyToProduct(face.east, face.north, source, null);
      const a = pixelScreen(64 + u / scale, 64 + v / scale, view, 128),
        b = pixelScreen(expected.x, expected.y, srcView, 256);
      near(a.x, b.x);
      near(a.y, b.y);
      const p = screenPixel(a.x, a.y, view, 128);
      near(p.x, 64 + u / scale);
      near(p.y, 64 + v / scale);
    }
    const restored = transformCamera(view, plot, 128);
    near(restored.cx, 64);
    near(restored.cy, 64);
    near(restored.k, 3);
  }
});
test('Native crop contains all viewport corners; full fit contains rotated image', () => {
  const basis = [Math.SQRT1_2, Math.SQRT1_2, Math.SQRT1_2, -Math.SQRT1_2],
    plot = {
      width: 600,
      height: 320
    };
  const camera = {
      cx: 127.25,
      cy: 125.75,
      k: 5
    },
    view = cameraTransform(camera, plot, 256, basis);
  const bounds = visibleBounds(camera, plot, 256, 256, basis);
  for (const [x, y] of [[0, 0], [600, 0], [0, 320], [600, 320]]) {
    const p = screenPixel(x, y, view, 256);
    assert.ok(p.x >= bounds[0] - .5 && p.x <= bounds[2] - .5 && p.y >= bounds[1] - .5 && p.y <= bounds[3] - .5);
  }
  const fit = fitImageCamera(256, 256, plot, basis),
    t = cameraTransform(fit, plot, 256, basis);
  for (const [x, y] of [[-.5, -.5], [255.5, -.5], [-.5, 255.5], [255.5, 255.5]]) {
    const p = pixelScreen(x, y, t, 256);
    assert.ok(p.x >= 0 && p.x <= 600 && p.y >= 0 && p.y <= 320);
  }
});
test('Older layouts leave mirrored minor/major axes behind; a current choice is kept', () => {
  const old = preset();
  const viewer = old.layout.children[0].children[0].children[0];
  viewer.config.presentation = { orientation: 'native', showGrid: true };
  viewer.config.panes = { deproj: { presentation: { orientation: 'native' } } };
  old.science_revision = 2;
  const migrated = migrateLayout(old),
    pane = migrated.layout.children[0].children[0].children[0];
  assert.deepEqual(pane.config.presentation, { orientation: 'original', showGrid: true });
  assert.equal(pane.config.panes.deproj.presentation.orientation, 'original');
  const chosen = structuredClone(migrated);
  chosen.layout.children[0].children[0].children[0].config.presentation.orientation = 'native';
  assert.equal(migrateLayout(chosen).layout.children[0].children[0].children[0].config.presentation.orientation, 'native');
  assert.equal(old.science_revision, 2);
  assert.equal(preset().layout.children[0].children[0].children[0].config.orientation, 'original');
});
test('Sheared WCS is rendered with a true circular face-on metric', () => {
  const meta = {
    frame: 'disk',
    pixel_scale: Math.sqrt(.0192),
    disk: {
      pa: 37,
      incl: 60,
      matrix: [[-.1, .04], [.02, .184]]
    }
  };
  const [a, b, c, d] = presentationBasis(meta);
  near(Math.hypot(a, b), 1);
  near(Math.hypot(c, d), 1);
  near(a * c + b * d, 0);
});
test('Replacement products retain physical camera centre when output dimensions change', async () => {
  const {
    captureCamera,
    restoreCamera
  } = await import('../src/viewer/camera.js');
  const disk = {
    pa: 31,
    incl: 47,
    cx: 100,
    cy: 100,
    matrix: [[-.1, 0], [0, .1]]
  };
  const descriptor = (reference, increment) => ({
    frame: 'disk',
    disk,
    pixel_scale: increment,
    axes: [{
      reference_pixel: reference,
      reference_value: 0,
      increment
    }, {
      reference_pixel: reference,
      reference_value: 0,
      increment
    }]
  });
  const old = descriptor(64, .1),
    next = descriptor(160, .05);
  const saved = captureCamera({
    cx: 67.5,
    cy: 60.25,
    k: 4
  }, old, null, 'run-1');
  const restored = restoreCamera(saved, next, null, 'run-2');
  near(restored.cx, 167);
  near(restored.cy, 152.5);
  near(restored.k, 2);
  assert.equal(saved.cx, 67.5);
});
test('Legacy workspace cameras migrate to stable pane keys without changing their values', async () => {
  const {
    migrateCameras
  } = await import('../src/state/viewport.js');
  const cameras = {
    'science:viewer1:image1:data': {
      cx: 20.25,
      cy: 31.75,
      k: 4
    }
  };
  const migrated = migrateCameras(cameras, 5);
  assert.deepEqual(migrated['science:viewer1:data:image1:data'], cameras['science:viewer1:image1:data']);
  assert.ok(Object.hasOwn(cameras, 'science:viewer1:image1:data'));
  assert.equal(migrateCameras(migrated, 6), migrated);
});

test('Repeated wheel zoom keeps the cursor anchor with rotated/mirrored non-square pixels', async () => {
  const {zoomTransform}=await import('../src/viewer/camera.js');
  const plot={width:473,height:319};
  for(const basis of [[1,0,0,-1],[-1,0,0,-1],[.8,.6,.3,-.4]]) {
    const original={cx:1497.25,cy:1502.75,k:.4};
    let camera=original;
    const anchor={x:127.5,y:201.25};
    const before=screenPixel(anchor.x,anchor.y,cameraTransform(camera,plot,3000,basis),3000);
    for(const factor of [...Array(25).fill(1/1.12),...Array(25).fill(1.12)]) {
      const next=zoomTransform(cameraTransform(camera,plot,3000,basis),factor,anchor.x,anchor.y);
      camera=transformCamera(next,plot,3000);
      const point=screenPixel(anchor.x,anchor.y,cameraTransform(camera,plot,3000,basis),3000);
      near(point.x,before.x);near(point.y,before.y);
    }
    near(camera.cx,original.cx);near(camera.cy,original.cy);near(camera.k,original.k);
  }
});

test('Comparison uses available products and never reserves an empty main pane',async()=>{
  const {paneProducts}=await import('../src/workspace/model.js');
  const config={mode:'compare',analysisProduct:'deproj'};
  assert.deepEqual(paneProducts(config,{}),['data']);
  assert.deepEqual(paneProducts(config,{deproj:{revision:'one'}}),['data','deproj']);
  assert.deepEqual(paneProducts({...config,mode:'single'},{deproj:{}}),['data']);
  assert.deepEqual(paneProducts({product:'residuals'},{}),['residuals']);
  assert.equal(config.mode,'compare','image switching must preserve the preferred mode');
});

test('Continuous cursor motion cannot starve a slow sample and queues only its latest position', async () => {
  const frames=[], accepted=[], requested=[], resolvers=[], signals=[];
  const engine=new InteractionEngine({frame:fn=>{frames.push(fn);return frames.length;},cancel:()=>{}});
  const move=x=>engine.cursor({instanceId:'pane',imageId:'image',product:'data',epoch:1,x},signal=>{
    requested.push(x);signals.push(signal);
    return new Promise(resolve=>resolvers.push(()=>resolve(x)));
  },value=>accepted.push(value));
  move(0);await sleep(5);
  for(let x=1;x<=100;x++)move(x);
  assert.deepEqual(requested,[0]);
  assert.equal(signals[0].aborted,false,'same-context motion must not abort useful sampling');
  frames.shift()();
  assert.equal(engine.latest.get('cursor').x,100,'local position must advance before the sample');
  resolvers.shift()();await sleep(60);
  assert.deepEqual(accepted,[0]);
  assert.deepEqual(requested,[0,100],'intermediate positions must not create a request backlog');
  resolvers.shift()();await sleep(5);
  assert.deepEqual(accepted,[0,100]);engine.dispose();
});

test('Replacing a revision in the same pane aborts old sampling and cannot receive its result',async()=>{
  const accepted=[];let resolveOld,oldSignal;
  const engine=new InteractionEngine({frame:()=>1,cancel:()=>{}});
  engine.cursor({instanceId:'pane',imageId:'image',product:'deproj',epoch:1},signal=>{
    oldSignal=signal;return new Promise(resolve=>{resolveOld=resolve;});
  },value=>accepted.push(value));
  await sleep(5);
  engine.cursor({instanceId:'pane',imageId:'image',product:'deproj',epoch:2},()=>Promise.resolve('new'),value=>accepted.push(value));
  assert.equal(oldSignal.aborted,true);
  resolveOld('old');await sleep(65);
  assert.deepEqual(accepted,['new']);engine.dispose();
});

test('Invalidation discards the trailing sample as well as the in-flight request',async()=>{
  const accepted=[];let resolveFirst,signal;
  const engine=new InteractionEngine({frame:()=>1,cancel:()=>{}});
  const position={instanceId:'pane',imageId:'image',product:'data',epoch:1};
  engine.cursor(position,s=>{signal=s;return new Promise(resolve=>{resolveFirst=resolve;});},value=>accepted.push(value));
  await sleep(5);
  engine.cursor({...position,x:2},()=>{throw new Error('trailing query must not run');},value=>accepted.push(value));
  engine.invalidate('pane');assert.equal(signal.aborted,true);
  resolveFirst('old');await sleep(65);
  assert.deepEqual(accepted,[]);assert.equal(engine.sampleQueue,null);engine.dispose();
});


test('Cursor and profile revisions use source identity for original and run identity for derived grids',async()=>{
  const {productRevision}=await import('../src/viewer/analysisState.js');
  const raster={source_revision:'source:one'};
  assert.equal(productRevision('data',raster,{id:'run:one'},5),'source:one');
  assert.equal(productRevision('data',raster,{id:'run:two'},6),'source:one');
  assert.equal(productRevision('deproj',raster,{id:'run:one'},5),'run:one');
  assert.equal(productRevision('deproj',raster,{id:'run:two'},6),'run:two');
  assert.equal(productRevision('data',{source_revision:0},null,5),0);
});
