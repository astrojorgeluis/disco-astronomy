import React, { useMemo, useEffect, useState } from 'react';
import {
  useWidgetSession as useSessionStore,
  useWidgetRegion,
} from '../workspace/context';
import useRegionsStore from '../state/regions';
import Chart from '../viewer/Chart';
import ScaleToggle from './ScaleToggle';
import { useLogScale } from '../workspace/preferences';
import { cssVar } from '../theme/colors';
import usePreferences from '../workspace/preferences';
import ClipHandles from '../viewer/ClipHandles';
import { api } from '../api/client';
import { measurable, regionOn, regionView } from '../viewer/sharedRegions';
import useWidgetViz from '../workspace/useWidgetViz';
import { intensityFraction } from '../viewer/analysisState';

function fmt(v) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-2 || a >= 1e4)) return v.toExponential(2);
  return v.toPrecision(4);
}

/**
 * Pixel-value histogram for the active image.
 * Shows how many pixels fall in each intensity bin, plus stretch markers.
 */
export default function Histogram({
  product = 'data',
  metadata = null,
  compact = false,
}) {
  const rasterMeta = useSessionStore((s) => s.rasterMeta);
  const epoch = useSessionStore((s) => s.viewerEpoch);
  const viz = useWidgetViz(product);
  const imageId = useSessionStore((s) => s.activeImageId);
  const header = useSessionStore((s) => s.headerInfo);
  const selectedRegionId = useWidgetRegion();
  const regionId = compact ? null : selectedRegionId;
  const regions = useRegionsStore((s) => s.regions);
  const products = useSessionStore((s) => s.productMetadata);
  const projectedRegion = measurable(regionOn(regions.find((r) => r.id === regionId), regionView(imageId, 'data', header, products)));
  const region = product === 'data' ? projectedRegion : null;
  const [histogramRecord, setHistogram] = useState(null);
  const regionKey = JSON.stringify(region || null);
  const histogramKey = `${imageId}:${product}:${epoch}:${regionKey}`;
  const histogram = histogramRecord?.key === histogramKey ? histogramRecord.data : null;
  useEffect(() => {
    let live = true;
    if (imageId)
      api
        .histogram({ image_id: imageId, product, region: region || null, bins: 512 })
        .then((h) => {
          if (live) setHistogram({key:histogramKey,data:h});
        })
        .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageId, regionKey, product, epoch, histogramKey]);
  const currentMeta = metadata || (product === 'data' ? rasterMeta : null);
  const stats = useMemo(
    () =>
      currentMeta?.stats
        ? {
            ...currentMeta.stats,
            histogram: histogram || currentMeta.stats.histogram,
          }
        : null,
    [currentMeta, histogram],
  );
  const limits = viz.limitsFromStats(stats);

  const log = useLogScale('histogram') || compact;
  const theme = usePreferences((s) => s.theme), chartColor = usePreferences((s) => s.chartColor), palette = usePreferences((s) => s.palette);
  const unit = (metadata || rasterMeta)?.descriptor?.unit || 'unknown units';
  const spec = useMemo(() => {
    const hist = stats?.histogram;
    if (!hist?.counts?.length) return null;
    const { counts, edges } = hist, n = counts.length;
    // Steps, not bars: hundreds of narrow bins stay legible.
    const x = new Float64Array(2 * n), y = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) {
      x[2 * i] = edges[i]; x[2 * i + 1] = edges[i + 1];
      y[2 * i] = y[2 * i + 1] = counts[i] > 0 || !log ? counts[i] : 0.5;
    }
    const series = [{ x, y, color: cssVar('--disco-chart-1'), width: 1.25 }];
    if (compact && Number.isFinite(limits.vmin)) {
      const tx = Array.from({ length: 129 }, (_, i) => limits.vmin + (limits.vmax - limits.vmin) * i / 128);
      series.push({ x: tx, y: tx.map((_, i) => intensityFraction(i / 128, viz)), normalised: true, color: cssVar('--disco-axis-text'), width: 1 });
    }
    const spread = !region && Number.isFinite(stats.mean) && stats.stddev > 0;
    return {
      identity: histogramKey, logY: log, counts: true, includeZero: true, series, xRange: [edges[0], edges[n]],
      xLabel: `Value (${unit})`, yLabel: 'Count',
      spans: spread ? [{ from: stats.mean - stats.stddev, to: stats.mean + stats.stddev, color: cssVar('--disco-mean-band') }] : [],
      lines: spread ? [{ at: stats.mean, color: cssVar('--disco-success'), dash: [4, 3] }] : [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, histogramKey, compact, log, limits.vmin, limits.vmax, viz.stretch, viz.bias, viz.contrast, unit, theme, chartColor, palette]);

  if (regions.find((r) => r.id === regionId) && !region)
    return (
      <p className="widget-message">
        This region cannot be projected onto this image.
      </p>
    );
  if (!stats) return <p className="widget-message">Open an image to see its intensity distribution.</p>;
  if (!spec) return <p className="widget-message">This image has no finite pixels to count.</p>;
  const describe = (i) => {
    const { counts, edges } = stats.histogram, bin = Math.min(counts.length - 1, i >> 1);
    return `Data: ${fmt(edges[bin])} to ${fmt(edges[bin + 1])} ${unit}, ${counts[bin]} pixels${histogram?.sampled ? ' (sampled)' : ''}`;
  };
  return (
    <div className="histogram-surface">
      {!compact && (
        <div className="histogram-summary disco-numeric">
          <span>Min {fmt(stats.min)}</span><span>Max {fmt(stats.max)}</span><span>Median {fmt(stats.median)}</span>
          <span>Clip {fmt(limits.vmin)} to {fmt(limits.vmax)}</span>
          <span className="profile-tools"><ScaleToggle chart="histogram" /></span>
        </div>
      )}
      <Chart spec={spec} label="Pixel intensity histogram" describe={describe}>
        {({ root, domain }) => <ClipHandles key={histogramKey} root={root} domain={domain} limits={limits} onChange={viz.setCustomLimits} />}
      </Chart>
    </div>
  );
}
