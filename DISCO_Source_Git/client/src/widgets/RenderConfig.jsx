import React, { useState } from 'react';
import { create } from 'zustand';
import {
  Checkbox,
  Button,
  Icon,
  FormGroup,
  NumericInput,
  Slider,
  Switch,
} from '@blueprintjs/core';
import { useWidgetSession } from '../workspace/context';
import useRegionsStore from '../state/regions';
import useSessionStore from '../state/session';
import { fitWhenReady } from '../viewer/registry';
import { api } from '../api/client';
import usePreferences from '../workspace/preferences';
import { withError } from '../viewer/dust';
// What Find disk measured on each image, shown while its geometry is still in use.
const useMeasured = create(() => ({}));
const GEOMETRY = ['cx', 'cy', 'incl', 'pa'];

export default function RenderConfig({ onRun, running }) {
  const id = useWidgetSession((s) => s.activeImageId),
    params = useWidgetSession((s) => s.params),
    setParams = useWidgetSession((s) => s.setParams);
  const dimensions = useWidgetSession((s) => s.imgDimensions),
    scale = useWidgetSession((s) => s.pixelScale),
    optimization = useWidgetSession((s) => s.optimization);
  const measured = useMeasured((s) => s[id]);
  const current = measured && GEOMETRY.every((key) => Math.abs(measured[key] - params[key]) < 1e-6);
  const drawing = useRegionsStore((s) => s.regionTool === 'disk'),
    pref = usePreferences();
  const [validation, setValidation] = useState(''), [finding, setFinding] = useState(false);
  const busy = !!running && running.image_id === id,
    optimizing = busy && running.kind === 'geometry';
  const field = params.fov_arcsec || Math.max(2.3 * params.rout, 128 * scale);
  const update = (key, v) => {
    // Blueprint also calls onValueChange when image bounds change. Formatting
    // the new controlled value must not round a saved subpixel centre.
    const shown =
      key === 'fov_arcsec'
        ? Number(field.toPrecision(8))
        : Number(Number(params[key]).toFixed(key === 'rout' ? 6 : 4));
    // It also cuts them to the digits of its finest step.
    const cut = key === 'fov_arcsec' ? shown : Number(Number(params[key]).toFixed(key === 'rout' ? 4 : 3));
    if (v === shown || v === cut) return;
    if (Number.isFinite(v)) {
      setParams({ [key]: v });
      if (!pref.geometry && key !== 'fov_arcsec') pref.set({ geometry: true });
      setValidation('');
    }
  };
  const reveal = () => {
    pref.set({ geometry: true });
    window.dispatchEvent(new CustomEvent('disco:show-original', { detail: { imageId: id } }));
  };
  const find = async () => {
    setFinding(true);
    setValidation('');
    try {
      const { warning, ...found } = await api.findDisk(id);
      setParams(Object.fromEntries([...GEOMETRY, 'rout'].map((key) => [key, found[key]])));
      useMeasured.setState({ [id]: found });
      if (warning) setValidation(`${warning} Check the ellipse before deprojecting.`);
      reveal();
      fitWhenReady(id);
    } catch (e) {
      setValidation(e.detail || e.message);
    } finally {
      setFinding(false);
    }
  };
  const run = (kind) => {
    if (!id || busy) return;
    if (field < 2 * params.rout) {
      setValidation(
        'Field of view must cover at least twice the analysis radius.',
      );
      return;
    }
    // A geometry changed by hand has no expected error.
    const errors = current && kind === 'pipeline' ? Object.fromEntries(['incl_err', 'pa_err', 'centre_err'].map((key) => [key, measured[key]])) : {};
    onRun(kind, { imageId: id, params: { ...params, ...errors } });
  };
  if (!id)
    return (
      <p className="widget-message">Open an image to define its disk geometry.</p>
    );
  const number = (key, label, min, max, step, props = {}) => (
    <NumericInput
      id={`geometry-${id}-${key}`}
      aria-label={label}
      fill
      small
      min={min}
      max={max}
      stepSize={step}
      minorStepSize={step / 100}
      majorStepSize={step * 10}
      value={Number(Number(params[key]).toFixed(key === 'rout' ? 6 : 4))}
      disabled={optimizing}
      onValueChange={(v) => {
        if (v >= min && v <= max) update(key, v);
      }}
      {...props}
    />
  );
  const stretch = 1 / Math.cos((params.incl * Math.PI) / 180);
  const fields = [
    ['pa', 'PA (°)', 'Position angle of the major axis (degrees east of north)', 0, 180, 0.1, 'major'],
    ['rout', 'Radius (″)', 'Analysis radius along the major axis (arcsec)', 0.001, Math.max(10, params.rout * 1.2), 0.01, 'major'],
    ['incl', 'Inclination (°)', 'Inclination: how much the minor axis is shortened (degrees)', 0, 89.5, 0.1, 'minor'],
  ];
  return (
    <div className="geometry-panel">
      <div className="geometry-controls">
        <div className="geometry-tools">
          <Button small icon="search-around" text="Find disk" title="Find the disk and measure its centre, orientation and radius" loading={finding} disabled={optimizing} onClick={find} />
          <Button small icon="draw" text={drawing ? 'Drawing…' : 'Draw'} title="Drag along the major axis on the image, then set the width" active={drawing} disabled={optimizing}
            onClick={() => { if (!drawing) reveal(); useRegionsStore.getState()[drawing ? 'setActiveTool' : 'setRegionTool'](drawing ? 'pan' : 'disk'); }} />
          <Switch label="Show ellipse" checked={pref.geometry} onChange={(e) => (e.target.checked ? reveal() : pref.set({ geometry: false }))} />
          <Checkbox label="Axes" title="Major and minor axes, with the handles that shape the ellipse" checked={pref.diskAxes !== false} disabled={!pref.geometry} onChange={(e) => pref.set({ diskAxes: e.target.checked })} />
        </div>
        {(pref.geometry || drawing) && <p className="geometry-help">{drawing ? 'Follow the steps on the image.' : pref.diskAxes === false ? 'Turn on Axes to adjust the disk on the image.' : 'Drag the handles on the image to adjust the disk.'}</p>}
        {fields.map(([key, label, title, min, max, step, axis]) => (
          <div className="geometry-row" key={key} title={title}>
            <label className={`axis-${axis}`} htmlFor={`geometry-${id}-${key}`}>{label}</label>
            <Slider
              min={min}
              max={max}
              stepSize={step}
              labelRenderer={false}
              value={Math.min(max, Math.max(min, params[key]))}
              disabled={optimizing}
              onChange={(v) => update(key, v)}
            />
            {number(key, title, min, max, step)}
          </div>
        ))}
        <div className="geometry-row" title="Disk centre in zero-based image pixels">
          <label htmlFor={`geometry-${id}-cx`}>Centre (px)</label>
          <div className="geometry-pair">
            {number('cx', 'Centre X (pixel)', 0, dimensions?.width || 1, 0.1, { buttonPosition: 'none' })}
            {number('cy', 'Centre Y (pixel)', 0, dimensions?.height || 1, 0.1, { buttonPosition: 'none' })}
          </div>
        </div>
        {validation && (
          <p role="alert" className="field-error">
            {validation}
          </p>
        )}
        {current && (
          <dl className="geometry-measured">
            {measured.incl_err != null && <><dt title="Expected errors of the automatic geometry">Expected error</dt>
              <dd>inclination ±{measured.incl_err.toFixed(1)}°, PA ±{measured.pa_err.toFixed(1)}°{measured.centre_err != null && `, centre ±${measured.centre_err.toFixed(3)}″`}</dd></>}
            <dt title="Radii that enclose 68% and 90% of the flux, along the major axis and with the beam removed">Disk size</dt>
            <dd>{measured.r90 != null
              ? <>R<sub>68</sub> {withError(measured.r68, measured.r68_err)}″, R<sub>90</sub> {withError(measured.r90, measured.r90_err)}″, beam removed</>
              : 'not measured: the disk is under three beams across'}</dd>
          </dl>
        )}
        <details><summary>Output grid</summary>
        <FormGroup label="Output field width (arcsec)" labelFor={`geometry-${id}-fov`}>
          <NumericInput
            id={`geometry-${id}-fov`}
            fill
            small
            min={0.001}
            stepSize={0.01}
            minorStepSize={0.0001}
            value={Number(field.toPrecision(8))}
            disabled={!id || optimizing}
            onValueChange={(v) => v > 0 && update('fov_arcsec', v)}
          />
        </FormGroup>
        <Button
          small
          minimal
          text="Auto field from analysis radius"
          disabled={!id}
          onClick={() => setParams({ fov_arcsec: null })}
        />
        <p className="widget-message">
          Sets the native derived array extent. Adjust the visible field in Image Viewer Settings without recomputing.
        </p>
        </details>
        {optimization && (
          <div className="optimization-summary">
            <strong>
              {optimization.applied
                ? 'Geometry updated'
                : 'Optimization available'}
            </strong>
            {['incl', 'pa', 'cx', 'cy'].map((key) => (
              <div key={key}>
                {key}: {Number(optimization.previous[key]).toFixed(2)} →{' '}
                {Number(optimization.proposed[key]).toFixed(2)}
              </div>
            ))}
            {!optimization.applied && (
              <Button
                small
                text="Apply optimized geometry"
                onClick={() => {
                  setParams(optimization.proposed);
                  useSessionStore
                    .getState()
                    .setOptimization(id, { ...optimization, applied: true });
                }}
              />
            )}
          </div>
        )}
      </div>
      <details className={`deprojection-note${params.incl > 60 ? ' strong' : ''}`}>
        <summary title="What deprojection assumes and what it loses"><Icon icon="warning-sign" size={12} /><span>Flat disk, stretched {stretch.toFixed(stretch < 10 ? 2 : 0)}×</span><Icon icon="chevron-down" size={14} /></summary>
        <p>Deprojection assumes a flat disk and adds no detail. It stretches the image along the minor axis, with its beam and noise: rings look wider and fainter there. Values between pixels are interpolated. Check narrow or faint features in the original.</p>
      </details>
      <div className="geometry-actions">
        <Button small icon="predictive-analysis" text="Optimize" title="Fit inclination, PA and centre to the image" disabled={busy} loading={optimizing} onClick={() => run('geometry')} />
        <Button small intent="primary" icon="play" text={busy && !optimizing ? 'Deprojecting…' : 'Deproject'} disabled={busy} onClick={() => run('pipeline')} />
      </div>
    </div>
  );
}
