import React, { useEffect, useState } from 'react';
import {
  Button,
  FormGroup,
  HTMLSelect,
  Menu,
  MenuItem,
  Popover,
  NumericInput,
  Slider,
  Switch,
} from '@blueprintjs/core';
import { useViewerFocus } from '../viewer/registry';
import useWidgetViz from '../workspace/useWidgetViz';
import { useWidgetPage, useWidgetSession } from '../workspace/context';
import Histogram from './Histogram';
import { widgetProduct } from '../workspace/bindings';
import { api } from '../api/client';
import { clipMode } from '../viewer/analysisState';
import NanColor from './NanColor';
import { COLORMAP_NAMES, getColormapLUT } from '../viewer/colormaps';
export default function ContinuumRender({ node, onConfig }) {
  const activeProduct=useViewerFocus(s=>s.product);
  const focusedId=useViewerFocus(s=>s.imageId);
  const filename=useWidgetSession(s=>s.filename);
  const id=useWidgetSession(s=>s.activeImageId),epoch=useWidgetSession(s=>s.viewerEpoch),products=useWidgetSession(s=>s.productMetadata);
  const product=widgetProduct(node?.getConfig() || {},id,focusedId,activeProduct,products);
  const viz=useWidgetViz(product);
  const [metaRecord, setMeta] = useState(null);
  const metaKey = `${id}:${product}:${epoch}`;
  const meta = metaRecord?.key === metaKey ? metaRecord.data : null;
  useEffect(() => {
    let live = true;
    if (id)
      api
        .rasterMeta(product, id)
        .then((r) => {
          if (live) setMeta({key:metaKey,data:r});
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, product, epoch, metaKey]);
  const limits = viz.limitsFromStats(meta?.stats);
  const clip = (key) => (
    <FormGroup inline label={key === 'vmin' ? 'Clip min' : 'Clip max'} labelFor={`${node.getId()}-${key}`}>
      <NumericInput
        id={`${node.getId()}-${key}`}
        fill
        small
        buttonPosition="none"
        stepSize={Math.max(1e-12, (limits.vmax - limits.vmin) / 100)}
        minorStepSize={null}
        allowNumericCharactersOnly={false}
        value={Number.isFinite(limits[key]) ? Number(limits[key].toPrecision(7)) : 0}
        onValueChange={(v) =>
          Number.isFinite(v) && v !== Number(limits[key].toPrecision(7)) &&
          viz.setCustomLimits(key === 'vmin' ? v : limits.vmin, key === 'vmax' ? v : limits.vmax)
        }
      />
    </FormGroup>
  );
  const slider = (key, label, min, max, step) => (
    <FormGroup inline label={label}>
      <Slider min={min} max={max} stepSize={step} labelRenderer={false} value={viz[key]} onChange={(v) => viz.setViz({ [key]: v })} />
      <output className="disco-numeric">{viz[key].toFixed(2)}</output>
    </FormGroup>
  );
  return (
    <div className="rendering-surface">
      <div className="render-main">
        <div className="percentile-row" role="group" aria-label="Clipping percentile">
          {[['p90', '90%'], ['p95', '95%'], ['p99', '99%'], ['p995', '99.5%'], ['p999', '99.9%'], ['p9995', '99.95%'], ['p9999', '99.99%'], ['minmax', '100%']].map(([mode, label]) => (
            <Button key={mode} small text={label} active={clipMode(viz, viz.statsFor(meta?.stats)) === mode} disabled={!meta} onClick={() => viz.applyStats(null, mode)} />
          ))}
          <Button small text="Custom" active={viz.limitMode === 'custom'} disabled={!meta} onClick={() => viz.setCustomLimits(limits.vmin, limits.vmax)} />
        </div>
        <Histogram compact product={product} metadata={meta} />
      </div>
      <div className="rendering-controls">
        <FormGroup inline label="Image" title={filename}>
          <HTMLSelect fill aria-label="Rendered product" value={node.getConfig()?.product || ''} onChange={(e) => onConfig?.({ product: e.target.value || null })}>
            <option value="">Active ({LABELS[product]})</option>
            {Object.entries(LABELS).map(([p, label]) => <option key={p} value={p} disabled={p !== 'data' && !products?.[p]}>{label}</option>)}
          </HTMLSelect>
        </FormGroup>
        {clip('vmin')}
        {clip('vmax')}
        <FormGroup inline label="Scaling">
          <HTMLSelect fill aria-label="Scaling" value={viz.stretch} options={['linear', 'log', 'sqrt', 'square', 'power', 'gamma', 'asinh']} onChange={(e) => viz.setViz({ stretch: e.target.value })} />
        </FormGroup>
        <FormGroup inline label="Colormap">
          <ColormapSelect value={viz.cmap} invert={viz.invert} onChange={(cmap) => viz.setViz({ cmap })} />
        </FormGroup>
        <Switch alignIndicator="right" label="Invert colormap" checked={viz.invert} onChange={(e) => viz.setViz({ invert: e.target.checked })} />
        {product === 'residuals' && (
          <Switch alignIndicator="right" label="Symmetric around zero" checked={!!viz.symmetric} onChange={(e) => viz.setViz({ symmetric: e.target.checked, limitMode: 'minmax' })} />
        )}
        {slider('bias', 'Bias', 0, 1, 0.01)}
        {slider('contrast', 'Contrast', 0.1, 5, 0.05)}
        <Button small minimal text="Reset bias and contrast" disabled={viz.bias === 0.5 && viz.contrast === 1} onClick={() => viz.setViz({ bias: 0.5, contrast: 1 })} />
        <NanColor />
      </div>
    </div>
  );
}
const LABELS = { data: 'Original', deproj: 'Deprojected', polar: 'Polar', model: 'Model', residuals: 'Residuals' };
const swatch = (name, invert) => {
  const lut = getColormapLUT(name, invert);
  return `linear-gradient(to right,${Array.from({ length: 17 }, (_, i) => { const j = Math.round(i * 255 / 16) * 4; return `rgb(${lut[j]},${lut[j + 1]},${lut[j + 2]})`; }).join(',')})`;
};
function ColormapSelect({ value, invert, onChange }) {
  const page = useWidgetPage();
  return (
    <Popover minimal portalContainer={page} placement="bottom-end" content={
      <Menu className="colormap-menu">
        {COLORMAP_NAMES.filter((n) => n !== 'grey').map((name) => (
          <MenuItem key={name} active={name === value} onClick={() => onChange(name)} text={<span className="colormap-option"><i style={{ background: swatch(name, invert) }} />{name}</span>} />
        ))}
      </Menu>
    }>
      <Button small fill className="colormap-button" title={`Colormap: ${value}`} aria-label={`Colormap: ${value}`} endIcon="caret-down">
        <i style={{ background: swatch(value, invert) }} />
      </Button>
    </Popover>
  );
}
