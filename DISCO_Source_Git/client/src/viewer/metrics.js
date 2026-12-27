const samples = new Map();
export function record(name, milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return;
  const list = samples.get(name) || []; list.push(milliseconds);
  if (list.length > 600) list.shift(); samples.set(name, list);
}
export function metrics() {
  return Object.fromEntries([...samples].map(([name, values]) => {
    const sorted = [...values].sort((a,b)=>a-b);
    return [name, { count: sorted.length, median_ms: sorted[Math.floor(sorted.length/2)], p95_ms: sorted[Math.min(sorted.length-1, Math.floor(sorted.length*.95))], max_ms: sorted.at(-1) }];
  }));
}
