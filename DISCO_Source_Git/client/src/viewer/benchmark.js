import { record } from './metrics.js';
import { inverseBasis } from './presentation.js';
import { viewerResources } from './registry.js';
/** Exercises production cameras/renderers. RAF cadence is not presentation timing. */
export async function benchmarkNavigation(viewer, signal, {durationMs=3000, frame=fn=>requestAnimationFrame(fn), now=()=>performance.now(), resources=viewerResources}={}) {
  if (!viewer?.ready) throw new Error('Select a loaded viewer first.');
  const imageId=viewer.imageId, product=viewer.product, revision=viewer.revision;
  const original={...viewer.getCamera()}, scene=viewer.getScene();
  const amplitude=Math.min(scene.plot.width,scene.plot.height)*.12;
  const started=now(), intervals=[], memory=[];
  let previous, lastSample=-Infinity;
  const valid=()=>viewer.imageId===imageId && viewer.product===product && viewer.revision===revision;
  const sample=elapsed=>memory.push({elapsed_ms:elapsed,heap_bytes:performance.memory?.usedJSHeapSize || null,viewers:resources()});
  sample(0);
  try {
    await new Promise((resolve,reject)=>{
      const step=time=>{
        if(signal.aborted || !valid() || !viewer.ready) {
          reject(new DOMException('Benchmark cancelled','AbortError'));return;
        }
        const elapsed=time-started;
        if(elapsed>=durationMs){resolve();return;}
        if(previous && elapsed>500)intervals.push(time-previous);
        previous=time;
        if(elapsed-lastSample>=500){sample(elapsed);lastSample=elapsed;}
        // A fixed on-screen trajectory is meaningful at any scientific zoom.
        const delta=inverseBasis(Math.sin(elapsed/450)*amplitude/original.k,Math.cos(elapsed/450)*amplitude/original.k,scene.view.basis);
        viewer.setCamera({cx:original.cx+delta.x,cy:original.cy+delta.y});
        frame(step);
      };
      frame(step);
    });
    sample(now()-started);
    for(const interval of intervals)record('benchmark_navigation_frame',interval);
    const sorted=[...intervals].sort((a,b)=>a-b), heaps=memory.map(s=>s.heap_bytes).filter(Number.isFinite);
    return {
      image_id:imageId,product,revision,duration_ms:durationMs,frames:intervals.length,
      median_ms:sorted[Math.floor(sorted.length/2)] || null,
      p95_ms:sorted[Math.floor(sorted.length*.95)] || null,
      fps:intervals.length?1000*intervals.length/intervals.reduce((a,b)=>a+b,0):null,
      memory:{samples:memory,heap_start_bytes:heaps[0] ?? null,heap_end_bytes:heaps.at(-1) ?? null,heap_peak_bytes:heaps.length?Math.max(...heaps):null},
    };
  } finally {
    // A replaced run may use a different native grid: never restore its old camera.
    if(valid())viewer.setCamera(original);
  }
}
