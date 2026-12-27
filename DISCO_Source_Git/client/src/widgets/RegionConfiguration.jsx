import React from 'react';
import { FormGroup, InputGroup, NumericInput, Switch } from '@blueprintjs/core';
import useRegionsStore from '../state/regions';
const FIELDS = { ellipse: ['cx', 'cy', 'rx', 'ry', 'rotation'], rectangle: ['x0', 'y0', 'x1', 'y1', 'rotation'], annulus: ['cx', 'cy', 'r_in', 'r_out'], point: ['cx', 'cy'], line: ['x0', 'y0', 'x1', 'y1'], wedge: ['cx', 'cy', 'r_in', 'r_out', 'theta0', 'theta1'] };
export default function RegionConfiguration() {
  const s = useRegionsStore(); const r = s.regions.find(r => r.id === s.selectedRegionId);
  if (!r) return <p className="widget-message">Select a region to edit its coordinates and style.</p>;
  return <div className="widget-form"><FormGroup label="Name"><InputGroup value={r.name} onChange={e => s.updateRegion(r.id, { name: e.target.value })} /></FormGroup>
    <label>Color <input type="color" aria-label="Region color" value={r.color} onChange={e => s.updateRegion(r.id, { color: e.target.value })} /></label>
    <Switch label="Locked" checked={r.locked} onChange={e => s.updateRegion(r.id, { locked: e.target.checked })} />
    <Switch label="Show on all images" checked={!!r.everywhere} onChange={e => s.updateRegion(r.id, { everywhere: e.target.checked })} />
    <div className="form-pair">{(FIELDS[r.type] || []).map(k => <FormGroup key={k} label={k}><NumericInput fill small disabled={r.locked} value={r[k] || 0} onValueChange={v => { if (Number.isFinite(v)) s.updateRegion(r.id, { [k]: ['rx', 'ry', 'r_in', 'r_out'].includes(k) ? Math.max(0, v) : v }); }} /></FormGroup>)}</div>
    {r.points?.map((p, i) => <div className="form-pair" key={i}>{['x', 'y'].map(k => <FormGroup key={k} label={`Vertex ${i+1} ${k}`}><NumericInput fill small disabled={r.locked} value={p[k]} onValueChange={v => { if (Number.isFinite(v)) s.updateRegion(r.id, { points: r.points.map((q, j) => j === i ? { ...q, [k]: v } : q) }); }} /></FormGroup>)}</div>)}
    <p className="widget-message">Coordinates are zero-based array pixels of the {r.product && r.product !== 'data' ? 'result it was drawn on' : 'FITS image'}. Angles are in degrees.</p>
  </div>;
}
