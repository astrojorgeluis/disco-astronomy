import test from 'node:test';
import assert from 'node:assert/strict';
import { LatestTask } from '../src/viewer/LatestTask.js';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('A failed spatial query still drains the newest cut and reports its error',async()=>{
  const starts=[], values=[],errors=[];let fail;
  const queue=new LatestTask({interval:0,run:input=>{
    starts.push(input);return input===1?new Promise((_,reject)=>{fail=reject;}):Promise.resolve(input*2);
  },accept:value=>values.push(value),onError:error=>errors.push(error.message)});
  queue.submit(1);await sleep(5);
  queue.submit(2);queue.submit(3);fail(new Error('Backend unavailable'));
  await sleep(15);
  assert.deepEqual(starts,[1,3]);assert.deepEqual(values,[6]);assert.deepEqual(errors,['Backend unavailable']);queue.dispose();
});
test('Disposing a spatial context suppresses errors, completion and pending cut requests',async()=>{
  let fail,signal;const values=[],errors=[],starts=[];
  const queue=new LatestTask({interval:0,run:(input,s)=>{starts.push(input);signal=s;return new Promise((_,reject)=>{fail=reject;});},accept:value=>values.push(value),onError:error=>errors.push(error)});
  queue.submit('old');await sleep(5);queue.submit('pending');queue.dispose();queue.submit('after dispose');
  assert.equal(signal.aborted,true);fail(new Error('Late failure'));await sleep(10);
  assert.deepEqual(starts,['old']);assert.deepEqual(values,[]);assert.deepEqual(errors,[]);
});
