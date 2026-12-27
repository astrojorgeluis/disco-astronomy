import React, { memo, useMemo } from 'react';
import Chart from '../viewer/Chart';
import RadialCursor from '../viewer/RadialCursor';
import GaussianPicker from '../viewer/GaussianPicker';
import { interaction } from '../viewer/InteractionEngine';
import { formatTick } from '../viewer/plot';
import { cssVar } from '../theme/colors';
import usePreferences from '../workspace/preferences';
function ScienceChart({ data, unit = '', model = false, components = null, residual = null, onPick = null, band = false, geometry = false, window = null, imageId = null, revision = null, disk = null, log = false, color = '--disco-chart-1', label = 'Radial profile' }) {
  const theme = usePreferences(s => s.theme), chartColor = usePreferences(s => s.chartColor), palette = usePreferences(s => s.palette);
  const spec = useMemo(() => {
    const x = data.map(row => row.radius), main = cssVar(color);
    return {
      identity: `${imageId}:${revision}:${unit}`, includeZero: true, logY: log,
      xLabel: 'Radius (arcsec)', yLabel: unit,
      series: [
        ...(components || []).map(y => ({ x, y, color: cssVar('--disco-chart-2'), width: 1.1, dash: [5, 3] })),
        ...(residual ? [{ x, y: residual, color: cssVar('--disco-chart-4'), width: 1 }] : []),
        ...(model ? [{ x, y: data.map(row => row.model), color: cssVar('--disco-chart-3'), width: 3.5 }] : []),
        // Measured data stay visible on top of a model that follows them.
        { x, y: data.map(row => row.value), color: main, width: 1.5 },
      ],
      bands: [
        ...(geometry ? [{ x, y: data.map(row => row.geometry), color: cssVar('--disco-chart-4'), alpha: 0.3 }] : []),
        ...(band ? [{ x, y: data.map(row => row.band), color: main }] : []),
      ],
      spans: window ? [{ from: window[0], to: window[1], color: cssVar('--disco-accent-soft') }] : [],
    };
    // Theme and accent changes only affect the resolved canvas colours.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, unit, model, components, residual, band, geometry, window?.[0], window?.[1], imageId, revision, log, color, theme, chartColor, palette]);
  const describe = i => {
    const row = data[i];
    if (!row) return '';
    const error = band && row.band ? ` ± ${formatTick((row.band[1] - row.band[0]) / 2)}` : '';
    return `Data: r ${formatTick(row.radius)}″, ${formatTick(row.value) || 'no data'}${error} ${unit}${geometry && row.geometry ? `, geometry ± ${formatTick((row.geometry[1] - row.geometry[0]) / 2)}` : ''}${model && row.model != null ? `, model ${formatTick(row.model)}` : ''}`;
  };
  // The images draw a ring at the radius under the pointer.
  const point = radius => interaction.publish('radius', radius >= 0 && radius !== null && disk ? { radius, disk, imageId } : null);
  return (
    <Chart className="science-chart" spec={spec} label={label} describe={describe} onHover={point}>
      {({ root, domain, range }) => <>
        <RadialCursor root={root} domain={domain} imageId={imageId} disk={disk} />
        {onPick && <GaussianPicker root={root} domain={domain} range={range} log={log} onPick={onPick} />}
      </>}
    </Chart>
  );
}
export default memo(ScienceChart);
