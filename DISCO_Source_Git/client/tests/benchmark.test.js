import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkNavigation } from '../src/viewer/benchmark.js';
function fixture(change) {
  let time=0;
  const calls=[];
  const viewer={ready:true,imageId:'source',product:'data',revision:'one',
    getCamera:()=>({cx:10,cy:20,k:2}),
    getScene:()=>({plot:{width:400,height:300},view:{basis:[1,0,0,1]}}),
    setCamera:camera=>{calls.push(camera);change?.(viewer,calls.length);}};
  return {viewer,calls,options:{durationMs:1000,now:()=>time,
    frame:fn=>queueMicrotask(()=>fn(time+=20)),resources:()=>[]}};
}
test('Benchmark stops on replacement without restoring a camera from the previous grid', async()=>{
  const f=fixture((viewer,count)=>{if(count===1)viewer.revision='two';});
  await assert.rejects(benchmarkNavigation(f.viewer,new AbortController().signal,f.options),{name:'AbortError'});
  assert.equal(f.calls.length,1);
});
test('Cancellation restores the original camera when the same product remains active',async()=>{
  const controller=new AbortController();
  const f=fixture(()=>controller.abort());
  await assert.rejects(benchmarkNavigation(f.viewer,controller.signal,f.options),{name:'AbortError'});
  assert.deepEqual(f.calls.at(-1),{cx:10,cy:20,k:2});
});
test('Benchmark records timed samples and restores camera after visible navigation',async()=>{
  const f=fixture();
  const result=await benchmarkNavigation(f.viewer,new AbortController().signal,f.options);
  assert.equal(result.fps,50);
  assert.ok(result.memory.samples.length>=3);
  assert.ok(f.calls.some(camera=>Math.abs(camera.cy-20)>10));
  assert.deepEqual(f.calls.at(-1),{cx:10,cy:20,k:2});
});
