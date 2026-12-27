import React from 'react';
import { HTMLSelect } from '@blueprintjs/core';
import usePreferences, { useLogScale } from '../workspace/preferences';
export default function ScaleToggle({ chart }) {
  const log = useLogScale(chart), set = usePreferences((s) => s.set);
  return (
    <label title="Scale of the vertical axis. A logarithmic axis leaves out values at or below zero.">Scale<HTMLSelect aria-label="Vertical scale" value={log ? 'log' : 'linear'} options={[{ value: 'linear', label: 'Linear' }, { value: 'log', label: 'Log' }]}
      onChange={(e) => set({ logCharts: { ...usePreferences.getState().logCharts, [chart]: e.target.value === 'log' } })} /></label>
  );
}
