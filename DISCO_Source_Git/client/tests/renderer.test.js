import test from 'node:test';
import assert from 'node:assert/strict';
import { Renderer } from '../src/viewer/Renderer.js';
test('Repainting cached tiles and unchanged LUTs does not upload textures again', () => {
  let uploads = 0,
    deletes = 0;
  const renderer = Object.create(Renderer.prototype);
  renderer.gl = {
    createTexture: () => ({}),
    bindTexture: () => {},
    texParameteri: () => {},
    pixelStorei: () => {},
    texImage2D: () => uploads++,
    deleteTexture: () => deletes++,
  };
  renderer._tiles = new Map();
  renderer.lutTex = {};
  const tile = new Float32Array(256 * 256);
  renderer.uploadTile(0, 1, 2, tile);
  for (let i = 0; i < 20; i++) renderer.uploadTile(0, 1, 2, tile);
  assert.equal(uploads, 1);
  renderer.uploadTile(0, 1, 2, tile.slice());
  assert.equal(uploads, 2);
  renderer.setLut('inferno', false);
  for (let i = 0; i < 20; i++) renderer.setLut('inferno', false);
  assert.equal(uploads, 3);
  renderer.setLut('inferno', true);
  assert.equal(uploads, 4);
  renderer.removeTile('0/1/2');
  assert.equal(deletes, 1);
  assert.equal(renderer._tiles.size, 0);
});


test('Raster scheduling ignores LUT changes and uses all four viewport corners', async()=>{
  const {RasterEngine}=await import('../src/viewer/RasterEngine.js');
  const engine=Object.create(RasterEngine.prototype);let requests=0,draws=0;
  engine.renderer={setClearColor(){},resize(){},setLut(){},render(){draws++;}};
  let bounds;
  engine.cache={requestVisible(request){requests++;bounds=request;}};
  engine.ready=true;engine.generation=1;engine.meta={full_width:256,full_height:256,n_levels:4};
  engine.scene={plot:{width:200,height:200},view:{k:2,x:100,y:100,basis:[.707,.707,.707,-.707]},viz:{cmap:'inferno'},limits:{vmin:0,vmax:1},dark:true};
  engine.draw();assert.equal(requests,1);
  engine.scene={...engine.scene,viz:{cmap:'gray',contrast:2}};engine.draw();
  assert.equal(requests,1);assert.equal(draws,2);
  assert.ok(bounds.x0<-70 && bounds.x1>70 && bounds.y0<-70 && bounds.y1>70);
  engine.scene={...engine.scene,view:{...engine.scene.view,k:3}};engine.draw();assert.equal(requests,2);
});

test('Padded boundary textures crop both scientific footprint and UVs', () => {
  const renderer = Object.create(Renderer.prototype);
  renderer.imgW = 300; renderer.imgH = 270;
  let vertices, draws = 0;
  renderer.gl = {
    bindBuffer() {}, bufferData(_target, data) { vertices = data; },
    vertexAttribPointer() {}, activeTexture() {}, bindTexture() {},
    uniform1i() {}, drawArrays() { draws++; },
  };
  renderer._drawQuad({}, 256, 256, 512, 512, {k:1,x:0,y:0}, 600, 600);
  assert.equal(draws, 1);
  assert.ok(Math.abs(vertices[6] - 44/256) < 1e-7, 'edge UV must crop, not stretch');
  assert.ok(Math.abs(vertices[3] - 14/256) < 1e-7);
  for (let i=0;i<vertices.length;i+=4) {
    const nativeX = (vertices[i]+1)*300;
    assert.ok(nativeX <= 300 && nativeX >= 255);
  }
  renderer._drawQuad({}, 512, 256, 768, 512, {k:1,x:0,y:0}, 600, 600);
  assert.equal(draws, 1, 'fully outside textures must not draw');
});

test('Zoomed-out rendering excludes resident finer levels', () => {
  const renderer = Object.create(Renderer.prototype);
  renderer.options = {}; renderer.canvas = {width:100,height:100};
  renderer.resize = () => {}; renderer._cssW=100; renderer._cssH=100;
  renderer.gl = new Proxy({}, {get:() => () => {}});
  renderer._tiles = new Map([
    ['0/0/0',{tex:'fine',w:256,h:256}],
    ['2/0/0',{tex:'target',w:256,h:256}],
    ['3/0/0',{tex:'fallback',w:256,h:256}],
  ]);
  const drawn=[];renderer._drawQuad=(texture)=>drawn.push(texture);
  renderer.render({vmin:0,vmax:1,transform:{k:.25,x:0,y:0},level:2});
  assert.deepEqual(drawn,['fallback','target']);
});

test('Raster level respects display density and unequal native pixel magnification',async()=>{
  const {rasterLevel}=await import('../src/viewer/RasterEngine.js');
  assert.equal(rasterLevel({k:.125},8,1),3);
  assert.equal(rasterLevel({k:.125},8,2),2);
  assert.equal(rasterLevel({k:.125,basis:[2,0,0,-.5]},8,1),2);
  assert.equal(rasterLevel({k:2},8,2),0);
});
