import React from 'react';
import { Button, FormGroup, HTMLSelect, Popover } from '@blueprintjs/core';
import usePreferences, { RADIUS_LINE, RADIUS_LINES, useRadiusLine } from '../workspace/preferences';
import { useWidgetPage } from '../workspace/context';
/** Look of the line that marks on the images the radius under the pointer.
 * One setting, reached from every radial chart. */
export default function RadiusStyle() {
  const line = useRadiusLine(), page = useWidgetPage(), set = usePreferences((s) => s.set);
  const change = (patch) => set({ radiusLine: { ...line, ...patch } });
  const changed = Object.keys(RADIUS_LINE).some((k) => line[k] !== RADIUS_LINE[k]);
  return (
    <Popover minimal portalContainer={page} placement="bottom-end" content={
      <div className="radius-style">
        <strong>Radius marked on the images</strong>
        <FormGroup inline label="Line">
          <HTMLSelect aria-label="Radius line" value={line.style} onChange={(e) => change({ style: e.target.value })}
            options={[...Object.entries(RADIUS_LINES).map(([value, { label }]) => ({ value, label })), { value: 'hidden', label: 'Hidden' }]} />
        </FormGroup>
        <FormGroup inline label="Color"><input aria-label="Radius color" type="color" value={line.color} onChange={(e) => change({ color: e.target.value })} /></FormGroup>
        <FormGroup inline label="Width">
          <HTMLSelect aria-label="Radius line width" value={line.width} options={[1, 1.5, 2, 3].map((value) => ({ value, label: `${value} px` }))} onChange={(e) => change({ width: Number(e.target.value) })} />
        </FormGroup>
        <svg aria-hidden="true">{line.style !== 'hidden' && <line x1="8" x2="100%" y1="9" y2="9" stroke={line.color} strokeWidth={line.width} strokeDasharray={RADIUS_LINES[line.style].dash} />}</svg>
        <Button small minimal text="Default" title="Use the default line" disabled={!changed} onClick={() => set({ radiusLine: RADIUS_LINE })} />
      </div>
    }>
      <Button minimal small icon="ring" aria-label="Radius on the images" title="Radius marked on the images: color and line" />
    </Popover>
  );
}
