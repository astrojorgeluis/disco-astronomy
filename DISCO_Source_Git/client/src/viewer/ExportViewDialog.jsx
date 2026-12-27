import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button, ButtonGroup, Checkbox, Dialog, DialogBody, DialogFooter, FormGroup, HTMLSelect, InputGroup, NumericInput, ProgressBar, Spinner,
} from '@blueprintjs/core';
import { readyViewers } from './registry';
import { captureFigure, wireSnapshot } from './exportView';
import { customViews, figureGrid, FIGURE_DEFAULTS } from './figure';
import { parseWcs } from './wcs';
import { PRODUCT_LABELS } from '../workspace/model';
import { api } from '../api/client';
const context = document.createElement('canvas').getContext('2d');
const measure = (text, size) => {
  context.font = `${size}px "Inter Variable", Inter, sans-serif`;
  return context.measureText(text).width;
};
const save = (blob, name) => {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
};
const stem = (view) => `${view.snapshot.filename.replace(/\.fits?(\.gz)?$/i, '')}_${view.snapshot.product === 'data' ? 'original' : view.snapshot.product}`;
/** The last figure style is reused while the application stays open. */
let remembered = { mode: 'simple', options: FIGURE_DEFAULTS };
export default function ExportViewDialog({ isOpen, onClose, onAdvanced }) {
  const [views, setViews] = useState([]),
    [selected, setSelected] = useState([]),
    [mode, setMode] = useState(remembered.mode),
    [options, setOptions] = useState(remembered.options),
    [labels, setLabels] = useState({}),
    [editing, setEditing] = useState(''),
    [arrange, setArrange] = useState('figure'),
    [scope, setScope] = useState('visible'),
    [format, setFormat] = useState('png'),
    [scale, setScale] = useState('1'),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [warning, setWarning] = useState(''),
    [preview, setPreview] = useState({ url: '', busy: false, error: '' });
  const abort = useRef(null);
  const custom = mode === 'custom', set = (patch) => setOptions((o) => ({ ...o, ...patch }));
  useEffect(() => {
    if (!isOpen) return;
    let timer;
    const load = () => {
      const next = [];
      for (const { id, controller, focused } of readyViewers())
        try {
          next.push({ id, focused, snapshot: controller.snapshot() });
        } catch {
          /* A view still loading cannot be exported yet. */
        }
      setViews(next);
      setSelected(next.length ? [(next.find((v) => v.focused) || next[0]).id] : []);
      setMessage(next.length ? '' : 'Waiting for an image to finish loading…');
      if (!next.length) timer = setTimeout(load, 300);
    };
    queueMicrotask(() => {
      setError('');
      setWarning('');
      setLabels({});
      // Style is remembered; text and field belong to the previous image.
      setOptions((o) => ({ ...o, title: '', field: null }));
      setScope('visible');
      load();
    });
    return () => clearTimeout(timer);
  }, [isOpen]);
  useEffect(() => { remembered = { mode, options }; }, [mode, options]);
  useEffect(() => () => abort.current?.abort(), []);
  const chosen = useMemo(() => views.filter((v) => selected.includes(v.id)), [views, selected]);
  const png = custom || format === 'png', many = chosen.length > 1, single = png && many && arrange === 'figure';
  const target = chosen.find((v) => v.id === editing) || chosen[0];
  const scenes = useMemo(
    () => custom ? customViews(
      chosen.map((v) => ({ snapshot: v.snapshot, labels: labels[v.id], wcs: parseWcs(v.snapshot.header) })),
      { ...options, scope, reserveTitle: arrange === 'figure' && chosen.some((c) => labels[c.id]?.title) },
      measure,
    ) : chosen.map((v) => v.snapshot),
    [chosen, custom, options, labels, arrange, scope],
  );
  const figure = useMemo(
    () => ({ columns: (custom && options.columns) || undefined, title: custom ? options.title.trim() : '', titleSize: options.titleSize, scope }),
    [custom, options.columns, options.title, options.titleSize, scope],
  );
  // The preview is the exporter itself at reduced scale, never an imitation.
  useEffect(() => {
    if (!isOpen || !custom || !scenes.length) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setPreview((p) => ({ ...p, busy: true, error: '' }));
      try {
        const shown = arrange === 'figure' ? scenes : scenes.slice(0, 1), grid = figureGrid(shown.map((s) => s.size), figure);
        const { blob } = await captureFigure(shown, { ...figure, scale: Math.min(1, 1000 / grid.width), signal: ctrl.signal });
        if (!ctrl.signal.aborted) setPreview((p) => { URL.revokeObjectURL(p.url); return { url: URL.createObjectURL(blob), busy: false, error: '' }; });
      } catch (e) {
        if (!ctrl.signal.aborted) setPreview((p) => ({ ...p, busy: false, error: e.detail || e.message }));
      }
    }, 300);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [isOpen, custom, scenes, figure, arrange]);
  const close = () => {
    abort.current?.abort();
    setPreview((p) => { URL.revokeObjectURL(p.url); return { url: '', busy: false, error: '' }; });
    onClose();
  };
  const run = async () => {
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    setError('');
    setWarning('');
    try {
      const settings = { ...figure, scale: Number(scale), signal: ctrl.signal, onProgress: setMessage };
      if (png && (single || !many)) {
        const result = await captureFigure(scenes, settings);
        if (ctrl.signal.aborted) return;
        save(result.blob, many ? 'disco_figure.png' : `${stem(chosen[0])}.png`);
        setWarning(result.warning || '');
        setMessage(`Export ready · ${result.width} × ${result.height} px`);
        return;
      }
      const names = new Map();
      for (const [i, view] of chosen.entries()) {
        const n = names.get(stem(view)) || 0, name = stem(view) + (n ? `_${n + 1}` : '');
        names.set(stem(view), n + 1);
        if (png) {
          const result = await captureFigure([scenes[i]], settings);
          if (ctrl.signal.aborted) return;
          save(result.blob, `${name}.png`);
          if (result.warning) setWarning(result.warning);
          setMessage(`Export ready · ${result.width} × ${result.height} px`);
        } else {
          setMessage(`Preparing native-resolution FITS · ${PRODUCT_LABELS[view.snapshot.product]}`);
          const blob = await (await api.exportFits(wireSnapshot(view.snapshot, scope), ctrl.signal)).blob();
          if (ctrl.signal.aborted) return;
          save(blob, `${name}_${scope}.fits`);
        }
      }
      if (many || !png) setMessage(`Export ready · ${chosen.length} ${chosen.length > 1 ? 'files' : 'file'}`);
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.detail || e.message);
      else setMessage('Export cancelled');
    } finally {
      setBusy(false);
    }
  };
  const select = (label, value, choices, onChange) => (
    <FormGroup label={label}>
      <HTMLSelect fill aria-label={label} disabled={busy} value={value} options={choices} onChange={(e) => onChange(e.target.value)} />
    </FormGroup>
  );
  const number = (label, key, min, max, props) => (
    <FormGroup label={label}>
      <NumericInput fill aria-label={label} disabled={busy} min={min} max={max} minorStepSize={null} majorStepSize={null} clampValueOnBlur buttonPosition="none"
        value={options[key] ?? ''} onValueChange={(v, text) => {
          if (!text.trim()) props?.empty !== undefined && set({ [key]: props.empty });
          else if (Number.isFinite(v) && v >= min && v <= max) set({ [key]: v });
        }} {...props?.input} />
    </FormGroup>
  );
  const text = (label, key, placeholder) => target && (
    <FormGroup label={label}>
      <InputGroup aria-label={label} disabled={busy} placeholder={placeholder} value={labels[target.id]?.[key] || ''}
        onChange={(e) => { const value = e.target.value; setLabels((l) => ({ ...l, [target.id]: { ...l[target.id], [key]: value } })); }} />
    </FormGroup>
  );
  const toggle = (label, key, disabled = false) => <Checkbox label={label} disabled={busy || disabled} checked={options[key] && !disabled} onChange={(e) => set({ [key]: e.target.checked })} />;
  const name = (view) => `${PRODUCT_LABELS[view.snapshot.product]} · ${view.snapshot.filename}`;
  const setupViews = (
    <fieldset className="export-views">
      <legend>Views</legend>
      {views.map((v) => (
        <Checkbox key={v.id} disabled={busy} checked={selected.includes(v.id)} label={name(v)}
          onChange={(e) => { const on = e.target.checked; setSelected((ids) => on ? [...ids, v.id] : ids.filter((id) => id !== v.id)); }} />
      ))}
      {views.length > 1 && <Button small minimal disabled={busy} text={selected.length === views.length ? 'Select only the active view' : 'Select all'}
        onClick={() => setSelected(selected.length === views.length ? [(views.find((v) => v.focused) || views[0]).id] : views.map((v) => v.id))} />}
      <small>Views on screen. Bring a hidden tab to the front to include it.</small>
    </fieldset>
  );
  const output = (
    <div className="export-options">
      {!custom && select('Format', format, [{ value: 'png', label: 'PNG' }, { value: 'fits', label: 'FITS' }], setFormat)}
      {select('Area', scope, [{ value: 'visible', label: 'Visible field' }, { value: 'full', label: 'Complete product' }], setScope)}
      {png && select('Resolution', scale, ['1', '2', '3', '4'].map((value) => ({ value, label: `${value}×` })), setScale)}
      {png && many && select('Save as', arrange, [{ value: 'figure', label: 'One figure' }, { value: 'files', label: 'Separate files' }], setArrange)}
    </div>
  );
  const has = (key) => chosen.some((v) => key(v.snapshot));
  return (
    <Dialog isOpen={isOpen} onClose={close} title="Export Image" style={{ width: custom ? 1060 : 540, maxWidth: '96vw' }}>
      <DialogBody>
        <ButtonGroup fill className="export-mode">
          <Button active={!custom} intent={custom ? 'none' : 'primary'} disabled={busy} text="Simple" title="Exactly what the viewer shows" onClick={() => setMode('simple')} />
          <Button active={custom} intent={custom ? 'primary' : 'none'} disabled={busy} text="Custom" title="Titles, axes, size and layers of your choice" onClick={() => setMode('custom')} />
        </ButtonGroup>
        {!custom ? (
          <>
            {setupViews}
            {output}
            <p>{png ? 'Image, axes, colourbar and visible overlays, as shown in the viewer.'
              : 'Native scientific values, units and coordinates of the displayed crop. No colour or contrast scaling is applied. One file per view.'}</p>
          </>
        ) : (
          <div className="export-custom">
            <div className="export-controls">
              {setupViews}
              {output}
              <h6>Titles and axis labels</h6>
              {arrange === 'figure' && <FormGroup label="Figure title"><InputGroup aria-label="Figure title" disabled={busy} placeholder="None" value={options.title} onChange={(e) => set({ title: e.target.value })} /></FormGroup>}
              {many && target && select('Edit labels of', target.id, chosen.map((v) => ({ value: v.id, label: name(v) })), setEditing)}
              {text('View title', 'title', 'None')}
              <div className="form-pair">
                {text('X axis label', 'x', 'Automatic')}
                {text('Y axis label', 'y', 'Automatic')}
              </div>
              {text('Colorbar label', 'colorbar', target?.snapshot.meta.unit)}
              <h6>Axes</h6>
              <div className="form-pair">
                {select('Coordinates', options.coordinates, [{ value: 'offsets', label: 'Offsets (arcsec)' }, { value: 'sky', label: 'RA / Dec' }, { value: 'pixels', label: 'Pixels' }], (coordinates) => set({ coordinates }))}
                {select('RA / Dec format', options.format, [{ value: 'sexagesimal', label: 'Sexagesimal' }, { value: 'decimal', label: 'Degrees' }], (format) => set({ format }))}
                {number('Field width (arcsec)', 'field', 1e-6, 1e6, { empty: null, input: { placeholder: 'As displayed' } })}
                {number('Maximum ticks', 'tickCount', 2, 12)}
                {select('Tick decimals', String(options.precision), [{ value: '-1', label: 'Automatic' }, ...[0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))], (v) => set({ precision: Number(v) }))}
                {select('Colorbar', options.colorbar, [{ value: 'right', label: 'Right' }, { value: 'bottom', label: 'Bottom' }, { value: 'none', label: 'Hidden' }], (colorbar) => set({ colorbar }))}
              </div>
              {toggle('Fill the frame with data', 'fill', options.field > 0)}
              <h6>Size and style</h6>
              <div className="form-pair">
                {number('View width (px)', 'width', 160, 4000)}
                {number('View height (px)', 'height', 160, 4000)}
                {number('Tick text (px)', 'fontSize', 8, 40)}
                {number('Label text (px)', 'labelSize', 8, 48)}
                {number('View title (px)', 'viewTitleSize', 8, 60)}
                {number('Figure title (px)', 'titleSize', 8, 80)}
                {many && arrange === 'figure' && number('Columns', 'columns', 1, 8, { empty: null, input: { placeholder: 'Automatic' } })}
                {select('Background', options.background, [{ value: 'white', label: 'White' }, { value: 'black', label: 'Black' }, { value: 'transparent', label: 'Transparent' }, { value: 'theme', label: 'DISCO theme' }], (background) => set({ background, color: '' }))}
                <FormGroup label="Text and axis color">
                  <div className="export-color">
                    <input type="color" aria-label="Text and axis color" disabled={busy} value={options.color || scenes[0]?.settings.color || '#1d1a26'} onChange={(e) => set({ color: e.target.value })} />
                    {options.color && <Button small minimal text="Automatic" onClick={() => set({ color: '' })} />}
                  </div>
                </FormGroup>
              </div>
              <h6>Show</h6>
              <div className="form-pair export-layers">
                {toggle('Axes', 'axes')}
                {toggle('Frame', 'border')}
                {toggle('Coordinate grid', 'grid')}
                {toggle('Contours', 'contours', !has((s) => s.viz.contours && s.contourPaths.length))}
                {toggle('Disk ellipse', 'geometry', !has((s) => s.geometry))}
                {toggle('Regions', 'regions', !has((s) => s.regions.length))}
                {toggle('Beam', 'beam', !has((s) => s.product === 'data'))}
                {toggle('Scale bar', 'scale', !has((s) => s.product === 'data'))}
              </div>
              <Button small minimal icon="reset" text="Reset options" disabled={busy} onClick={() => { setOptions(FIGURE_DEFAULTS); setLabels({}); }} />
            </div>
            <div className="export-preview" data-transparent={options.background === 'transparent'}>
              {preview.url && chosen.length > 0 && <img src={preview.url} alt="Preview of the exported figure" />}
              {preview.busy && <Spinner size={20} />}
              {preview.error && <p role="alert" className="field-error">{preview.error}</p>}
              {!chosen.length && <p className="widget-message">Select at least one view.</p>}
            </div>
          </div>
        )}
        {busy && <ProgressBar />}
        {message && <p role="status">{message}</p>}
        {warning && <p role="status">{warning}</p>}
        {error && <p role="alert" className="field-error">{error}</p>}
      </DialogBody>
      <DialogFooter
        actions={
          <>
            <Button minimal text="Scientific figure…" disabled={busy} onClick={onAdvanced} />
            <Button text={busy ? 'Cancel' : 'Close'} onClick={busy ? () => abort.current?.abort() : close} />
            <Button intent="primary" icon="download" text={many && !single ? `Export ${chosen.length} files` : 'Export'} disabled={!chosen.length || busy} onClick={run} />
          </>
        }
      />
    </Dialog>
  );
}
