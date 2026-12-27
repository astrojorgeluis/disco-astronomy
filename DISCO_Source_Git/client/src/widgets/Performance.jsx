import React, { useEffect, useRef, useState } from 'react';
import { Button, HTMLTable, HTMLSelect } from '@blueprintjs/core';
import { benchmarkNavigation } from '../viewer/benchmark';
import { activeViewer } from '../viewer/registry';
import { metrics } from '../viewer/metrics';
import { download } from '../workspace/download';
export default function Performance() {
  const [data, setData] = useState(metrics),
    [running, setRunning] = useState(false),
    [benchmark, setBenchmark] = useState(null),
    [error, setError] = useState(''),
    [duration, setDuration] = useState('3000');
  const abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);
  const run = async () => {
    abort.current = new AbortController();
    setRunning(true);
    setError('');
    try {
      setBenchmark(await benchmarkNavigation(activeViewer(), abort.current.signal, {durationMs:Number(duration)}));
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };
  useEffect(() => {
    const id = setInterval(() => setData(metrics()), 1000);
    return () => clearInterval(id);
  }, []);
  const fonts = [...document.fonts].filter(f => f.family.replaceAll(/['"]/g, '') === 'Inter Variable' && f.status === 'loaded');
  return <div className="widget-form">
    <p>UI font: {fonts.length ? 'Inter' : 'system fallback'}</p>
    <HTMLTable compact style={{
      width: '100%'
    }}><thead><tr><th>Metric</th><th>p50 ms</th><th>p95 ms</th><th>n</th></tr></thead>
      <tbody>{Object.entries(data).map(([key, m]) => <tr key={key}><td>{key}</td><td>{m.median_ms.toFixed(2)}</td><td>{m.p95_ms.toFixed(2)}</td><td>{m.count}</td></tr>)}</tbody>
    </HTMLTable>
    <p className="widget-message">Cursor DOM latency measures pointer input to crosshair update. Frame scheduling and render CPU measure browser scheduling and WebGL submission, not GPU completion or screen presentation. Pointer-camera intervals reflect delivered input events; use the navigation benchmark for continuous RAF cadence. Neither measurement proves GPU presentation rate.</p>
    <HTMLSelect aria-label="Benchmark duration" disabled={running} value={duration} options={[{value:'3000',label:'3 seconds'},{value:'30000',label:'30 seconds'},{value:'120000',label:'2 minutes'}]} onChange={e=>setDuration(e.target.value)} />
    <Button small disabled={running} icon="play" text={running ? 'Benchmarking…' : 'Benchmark warm navigation'} onClick={run} />
    {running && <Button small text="Cancel benchmark" onClick={() => abort.current?.abort()} />}
    {benchmark && <p role="status">{benchmark.fps?.toFixed(1)} RAF frames/s · p95 {benchmark.p95_ms?.toFixed(1)} ms · {benchmark.frames} frames</p>}
    {benchmark?.memory && <p>JS heap start / end / peak: {[benchmark.memory.heap_start_bytes,benchmark.memory.heap_end_bytes,benchmark.memory.heap_peak_bytes].map(value=>value==null?'unavailable':`${(value/1048576).toFixed(1)} MiB`).join(' / ')}. Tile payloads and per-viewer cache budgets are recorded in the measurements export; driver/GPU allocation overhead is not included.</p>}
    {error && <p role="alert">{error}</p>}
    <Button small icon="export" text="Export measurements" onClick={() => download('disco-performance.json', {
      collected_at: new Date().toISOString(),
      user_agent: navigator.userAgent,
      font_weights: fonts,
      benchmark,
      metrics: data
    })} />
  </div>;
}
