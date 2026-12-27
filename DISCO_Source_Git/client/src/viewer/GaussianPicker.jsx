import React, { useState } from 'react';
import usePlotBounds from './usePlotBounds';
import { scaleValue } from './chartDomain';
const clamp = (v) => Math.max(0, Math.min(1, v));
/** Draw a box on the chart: its top is the peak and its width is the FWHM. */
export default function GaussianPicker({ root, domain, range, log, onPick }) {
  const bounds = usePlotBounds(root), [box, setBox] = useState(null);
  if (!bounds) return null;
  const at = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const down = (e) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    setBox({ a: p, b: p });
  };
  const up = (e) => {
    if (!box) return;
    const { a } = box, b = at(e), [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    setBox(null);
    if ((right - left) * bounds.width < 4) return;
    const radius = (t) => domain[0] + t * (domain[1] - domain[0]);
    onPick({ peak_radius: Math.max(0, radius((left + right) / 2)), fwhm: radius(right) - radius(left), peak: scaleValue(range, 1 - Math.min(a.y, b.y), log) });
  };
  return (
    <div className="gaussian-picker" data-chart-control style={{ left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }}
      onPointerDown={down} onPointerMove={(e) => box && setBox({ ...box, b: at(e) })} onPointerUp={up} onPointerCancel={() => setBox(null)}>
      {box && <i style={{ left: `${Math.min(box.a.x, box.b.x) * 100}%`, top: `${Math.min(box.a.y, box.b.y) * 100}%`, width: `${Math.abs(box.a.x - box.b.x) * 100}%`, height: `${Math.abs(box.a.y - box.b.y) * 100}%` }} />}
    </div>
  );
}
