import React, { useEffect, useState } from 'react';
import { Button, HTMLTable, Spinner, HTMLSelect } from '@blueprintjs/core';
import useRegionsStore from '../state/regions';
import { useWidgetSession, useWidgetRegion } from '../workspace/context';
import { setProductViz } from '../state/viz';
import { useViewerFocus } from '../viewer/registry';
import useNoiseStore from '../state/noise';
import { measureRegion } from '../state/measureNoise';
import { widgetProduct } from '../workspace/bindings';
import { PRODUCT_LABELS } from '../workspace/model';
import { api } from '../api/client';
import { useDust } from '../state/dust';
import { fluxError, withError } from '../viewer/dust';
import { download } from '../workspace/download';
import { measurable, measuredProduct, regionOn, regionView } from '../viewer/sharedRegions';
export default function Statistics({ node, onConfig }) {
  const imageId = useWidgetSession((s) => s.activeImageId),
    header = useWidgetSession((s) => s.headerInfo),
    regionId = useWidgetRegion(),
    regions = useRegionsStore((s) => s.regions),
    select = useRegionsStore((s) => s.setSelectedRegionId);
  const selected = regions.find((r) => r.id === regionId),
    noise = useNoiseStore(),
    fluxcal = useDust((s) => s.fluxcal),
    products = useWidgetSession((s) => s.productMetadata),
    revision = useWidgetSession((s) => s.analysis?.id),
    focus = useViewerFocus();
  const config = node?.getConfig() || {},
    product = noise.measuringId === imageId ? 'data' : measuredProduct(config.product, selected, imageId, widgetProduct(config, imageId, focus.imageId, focus.product, products), products),
    region = measurable(regionOn(selected, regionView(imageId, product, header, products)));
  const [state, setState] = useState({ loading: true }),
    [expanded, setExpanded] = useState(false);
  const key = JSON.stringify([product, product === 'data' ? null : revision, region || null]),
    waiting = noise.measuringId === imageId && !selected;
  useEffect(() => {
    let live = true;
    if (!imageId || waiting || (selected && !region)) return;
    const ctrl = new AbortController();
    (async () => {
      setState({ loading: true });
      try {
        const result = await api.statistics(
          { image_id: imageId, product, region: region || null },
          ctrl.signal,
        );
        if (live) {
          setState({ ...result, queryKey: imageId + key });
          if (selected && useNoiseStore.getState().measuringId === imageId)
            useNoiseStore.getState().setMeasuring(null);
        }
      } catch (e) {
        if (live && e.name !== 'AbortError')
          setState({ error: e.detail || e.message });
      }
    })();
    return () => {
      live = false;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageId, key, waiting]);
  if (!imageId)
    return (
      <p className="widget-message">Open an image to measure statistics.</p>
    );
  if (waiting)
    return (
      <div className="widget-form">
        <strong>Measure background noise</strong>
        <p>
          Draw a region on empty sky, or select an existing one. The noise is
          measured on the original image.
        </p>
        <HTMLSelect
          aria-label="Background region"
          value=""
          onChange={(e) => select(e.target.value)}
        >
          <option value="">Choose region…</option>
          {regions
            .filter((r) => r.image_id === imageId)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
        </HTMLSelect>
        <Button
          minimal
          small
          text="Use entire image instead"
          onClick={() => noise.setMeasuring(null)}
        />
      </div>
    );
  const picker = (
    <div className="profile-tools">
      <label>Image<HTMLSelect aria-label="Statistics image" value={config.product || ''} onChange={(e) => onConfig?.({ product: e.target.value || null })}>
        <option value="">Active ({PRODUCT_LABELS[product]})</option>
        {Object.entries(PRODUCT_LABELS).map(([p, label]) => <option key={p} value={p} disabled={p !== 'data' && !products?.[p]}>{label}</option>)}
      </HTMLSelect></label>
    </div>
  );
  if (selected && !region)
    return (
      <div className="widget-form">
        {picker}
        <p className="widget-message">
          This region cannot be placed on the selected image.
        </p>
      </div>
    );
  if (state.loading || (!state.error && state.queryKey !== imageId + key))
    return (
      <div className="widget-form">
        <Spinner size={18} />
      </div>
    );
  if (state.error)
    return (
      <p role="alert" className="widget-message">
        {state.error}
      </p>
    );
  const stats = state.stats || {},
    unit = state.unit || 'unknown',
    fmt = (v) =>
      Number.isFinite(v)
        ? Math.abs(v) < 0.001 && v !== 0
          ? v.toExponential(3)
          : Number(v.toPrecision(5)).toString()
        : '—';
  const fluxErr = stats.flux == null ? null : fluxError(stats.flux, stats.flux_noise, fluxcal);
  const usable = !!selected && stats.npix >= 2 && stats.stddev > 0;
  const useSigma = () => {
    measureRegion(imageId, selected, header).catch((e) => useNoiseStore.getState().setError(imageId, e.detail || e.message));
    const focused = useViewerFocus.getState();
    const targets = new Set(['data', 'deproj', ...(focused.imageId === imageId ? [focused.product] : [])]);
    setProductViz(imageId, [...targets], {
      contours: true,
      contourMode: 'sigma',
      sigmaLevels: '3,5,10',
      contourImageId: null,
    });
  };
  return (
    <div className="widget-form">
      {picker}
      <div className="profile-tools">
        <strong>{selected?.name || 'Entire image'}</strong>
        <Button
          minimal
          small
          icon="export"
          title="Export statistics"
          onClick={() =>
            download(
              'statistics.csv',
              '# statistics_version=2; region=' +
                JSON.stringify(selected?.name || 'image') + `; image=${PRODUCT_LABELS[product]}` +
                '\nquantity,value,unit\n' +
                Object.entries(stats)
                  .map(
                    ([k, v]) =>
                      `${k},${v ?? ''},${k === 'npix' ? 'pixel' : k === 'flux' || k === 'flux_noise' ? 'Jy' : k === 'sumsq' ? `(${unit})^2` : unit}`,
                  )
                  .join('\n'),
              'text/csv',
            )
          }
        />
      </div>
      <div className="noise-summary">
        {[
          ['stddev', 'Noise σ'],
          ['rms', 'RMS'],
          ['mean', 'Mean'],
          ['npix', 'NumPixels'],
        ].map(([k, label]) => (
          <div key={k}>
            <small>
              {label}
              {k === 'stddev' ? ' (StdDev)' : ''}
            </small>
            <strong className="noise-value">
              {k === 'npix' ? (stats[k] ?? 0) : fmt(stats[k])}
            </strong>
            <small>{k === 'npix' ? 'finite pixels' : unit}</small>
          </div>
        ))}
      </div>
      {selected && fluxErr != null && (
        <p className="flux-total" title={`Noise of the image and ${fluxcal}% of calibration, set in Cumulative Flux`}>
          Flux: <strong>{withError(stats.flux * 1000, fluxErr * 1000)} mJy</strong>
        </p>
      )}
      <Button
        small
        fill
        intent="primary"
        disabled={!usable}
        title={
          !usable
            ? 'Select a region with at least two valid pixels and nonzero dispersion'
            : 'Contours at 3, 5 and 10 × RMS on the original and deprojected images'
        }
        text="Use RMS for contours"
        onClick={useSigma}
      />
      <details
        className="statistics-detail"
        open={expanded}
        onToggle={(e) => setExpanded(e.currentTarget.open)}
      >
        <summary>All statistics</summary>
        <HTMLTable compact striped style={{ width: '100%' }}>
          <tbody>
            {Object.entries(stats).map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="disco-numeric">{fmt(v)}</td>
              </tr>
            ))}
          </tbody>
        </HTMLTable>
        <p>
          RMS includes the background mean. Noise σ measures dispersion around
          it.
        </p>
        {product === 'polar' && <p>Pixels of a polar map cover less area near the centre, so its mean is not an area average.</p>}
        {stats.flux == null && <p>{state.flux_reason}</p>}
      </details>
    </div>
  );
}
