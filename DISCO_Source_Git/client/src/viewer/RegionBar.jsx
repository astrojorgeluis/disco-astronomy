import React from 'react';
import { Button } from '@blueprintjs/core';
import useRegionsStore from '../state/regions';
import { PRODUCT_LABELS } from '../workspace/model';
const HINTS = {
  point: 'Click to place the point',
  polygon: 'Click each corner; click the first one or press Enter to finish',
  polyline: 'Click each point; double click or press Enter to finish',
  annulus: 'Drag from the centre outwards',
  wedge: 'Drag from the centre outwards',
  line: 'Drag from one end to the other',
};
/** What to do next while drawing, and what can be done with the selection. */
export default function RegionBar({ tool, region, shared }) {
  const { updateRegion, removeRegion, duplicateRegion } = useRegionsStore();
  if (tool) return <div className="disk-hint region-hint" role="status">{HINTS[tool] || 'Drag to draw; hold Shift for equal sides'}<small>Esc cancels</small></div>;
  if (!region) return null;
  return (
    <div className="disk-hint region-hint region-bar" onPointerDown={(e) => e.stopPropagation()}>
      <span style={{ color: region.color }}>{region.name}</span>
      {region.locked ? <small>Locked</small> : shared && region.type !== 'point' && <small>Reshape it on {PRODUCT_LABELS[region.product || 'data']}</small>}
      <Button minimal small icon="duplicate" title="Duplicate region" onClick={() => duplicateRegion(region)} />
      <Button minimal small icon={region.locked ? 'lock' : 'unlock'} title={region.locked ? 'Unlock region (L)' : 'Lock region (L)'} onClick={() => updateRegion(region.id, { locked: !region.locked })} />
      <Button minimal small icon="trash" title="Delete region (Delete)" onClick={() => removeRegion(region.id)} />
    </div>
  );
}
