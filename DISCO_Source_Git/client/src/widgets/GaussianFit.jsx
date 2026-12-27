import React, { useState, useMemo } from 'react';
import { Button, HTMLSelect, NumericInput } from '@blueprintjs/core';
import { useWidgetSession } from '../workspace/context';
import useSessionStore from '../state/session';
import { api } from '../api/client';
import ScienceChart from './ScienceChart';
import ScaleToggle from './ScaleToggle';
import RadiusStyle from './RadiusStyle';
import { useLogScale } from '../workspace/preferences';
import { download } from '../workspace/download';
import { VALUES, curves, guess, measured, table } from './gaussians';
import { isOutdated } from '../viewer/analysisState';
const COUNTS = [{ value: 0, label: 'Auto-detect' }, ...Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))];
const NAMES = { peak_radius: 'Radius', fwhm: 'FWHM', amplitude: 'Amplitude' };
const KINDS = {
  centre: ['Centre', 'Emission at the centre of the disk'],
  ring: ['Ring', 'A peak or shoulder of the profile'],
  extended: ['Extended', 'Smooth disk under the rings; it is not a ring'],
};
/** Accepts the number when it is finished, so half-typed values are never used. */
function Value({ row, name, label, onChange }) {
  const [typed, setTyped] = useState(null), error = row.errors?.[name], held = row.fixed?.includes(name);
  const finish = () => {
    const v = Number(typed);
    setTyped(null);
    if (typed !== null && typed.trim() && Number.isFinite(v) && (name === 'amplitude' || v > 0 || (name === 'peak_radius' && v === 0)) && v !== row[name]) onChange({ [name]: v });
  };
  return (
    <span className="fit-value">
      <input aria-label={label} value={typed ?? measured(row[name], error)} disabled={held} inputMode="decimal" onChange={(e) => setTyped(e.target.value)} onBlur={finish} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setTyped(null); }} />
      <small>{held ? 'held' : error > 0 && error <= Math.abs(row[name]) * 10 ? `±${measured(error, error)}` : ''}</small>
      <Button minimal small icon={held ? 'lock' : 'unlock'} active={held} aria-pressed={held} title={held ? 'Let the fit change it' : 'Hold this value in the fit'} onClick={() => onChange({ fixed: held ? row.fixed.filter((k) => k !== name) : [...(row.fixed || []), name] })} />
    </span>
  );
}
export default function GaussianFit() {
  const profile = useWidgetSession((s) => s.profileData),
    fit = useWidgetSession((s) => s.fitStats),
    params = useWidgetSession((s) => s.params),
    setParams = useWidgetSession((s) => s.setParams),
    analysis = useWidgetSession((s) => s.analysis),
    metadata = useWidgetSession((s) => s.productMetadata),
    id = useWidgetSession((s) => s.activeImageId);
  const log = useLogScale('gaussian');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [drawing, setDrawing] = useState(false),
    [leftover, setLeftover] = useState(false);
  const fitted = fit?.status === 'success';
  const edited = params.fit_guesses, sameRows = fitted && edited && JSON.stringify(edited) === JSON.stringify(fit.components?.map(guess));
  // Fits saved by earlier versions hold a single ring.
  const fittedRows = useMemo(() => (fit?.status === 'success' ? fit.components || [{ ...fit, kind: 'ring', errors: {} }] : []), [fit]);
  const rows = edited && !sameRows ? edited : fittedRows;
  const shown = useMemo(() => (profile && rows.length ? curves(rows, fit?.status === 'success' ? fit : null, profile.radius, profile.native) : null), [rows, profile, fit]);
  const data = useMemo(() => profile?.radius?.map((radius, i) => ({ radius, value: profile.native[i], model: shown ? shown.model[i] : null })) || [], [profile, shown]);
  if (!profile || !analysis)
    return (
      <p className="widget-message">
        Deproject the image to fit Gaussian rings plus a constant background to its radial profile.
      </p>
    );
  const last = profile.radius.at(-1), chosen = params.fit_rmax > 0;
  // Without an interval the whole measured profile is used.
  const rmin = chosen ? params.fit_rmin : 0, rmax = chosen ? params.fit_rmax : last, components = params.fit_components ?? 0, baseline = params.fit_baseline || 'constant';
  const valid = rmax > rmin && rmin >= 0;
  const refit = async (guesses = null) => {
    setBusy(true);
    setError('');
    try {
      const response = await api.refit(id, { run_id: analysis.id, rmin, rmax, components, guesses, baseline });
      setParams({ fit_rmin: rmin, fit_rmax: rmax, fit_components: components, fit_guesses: guesses && response.fit.status === 'success' ? response.fit.components.map(guess) : guesses });
      useSessionStore.getState().applyRefit(id, response);
    } catch (e) {
      setError(e.detail || e.message);
    } finally {
      setBusy(false);
    }
  };
  const pending = edited && !sameRows, changed = fitted && (rmin !== fit.rmin || rmax !== fit.rmax || (!edited && components !== (fit.requested_components ?? 1)) || baseline !== (fit.baseline || 'constant'));
  const edit = (next) => setParams({ fit_guesses: next.length ? next.map(guess) : null });
  const change = (i, patch) => edit(rows.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const add = ({ peak_radius, fwhm, peak }) => {
    setDrawing(false);
    const under = shown ? shown.model[Math.min(profile.radius.length - 1, profile.radius.findIndex((q) => q >= peak_radius))] : 0;
    edit([...rows, { peak_radius, fwhm, amplitude: Math.max(peak - (Number.isFinite(under) ? Math.min(under, peak * 0.9) : 0), 1e-12), kind: 'ring' }]);
  };
  return (
    <div className="science-profile">
      <div className="fit-controls">
        <label className="fit-radius">
          <span>Gaussians</span>
          <HTMLSelect aria-label="Number of Gaussians" value={components} options={COUNTS} onChange={(e) => setParams({ fit_components: Number(e.target.value) })} />
        </label>
        {[['fit_rmin', 'Min', rmin], ['fit_rmax', 'Max', rmax]].map(([key, label, value]) => (
          <label className="fit-radius" key={key} htmlFor={`fit-${id}-${key}`}>
            <span>{label} r (″)</span>
            <NumericInput
              id={`fit-${id}-${key}`}
              aria-label={`${label} radius (arcsec)`}
              small
              buttonPosition="none"
              min={0}
              stepSize={0.01}
              minorStepSize={0.000001}
              value={Number(Number(value).toPrecision(7))}
              onValueChange={(v) => {
                if (Number.isFinite(v) && v >= 0 && v !== Number(Number(value).toPrecision(7))) setParams({ fit_rmin: rmin, fit_rmax: rmax, [key]: v });
              }}
            />
          </label>
        ))}
        <label className="fit-radius">
          <span>Background</span>
          <HTMLSelect aria-label="Background" value={baseline} disabled={!edited && !rows.length} options={[{ value: 'none', label: 'None' }, { value: 'constant', label: 'Constant' }, { value: 'linear', label: 'Linear' }]} onChange={(e) => setParams({ fit_baseline: e.target.value, fit_guesses: edited || (rows.length ? rows.map(guess) : null) })} />
        </label>
        <span className="fit-scale"><ScaleToggle chart="gaussian" /><RadiusStyle /></span>
        <Button small text="Full range" title="Use the whole measured profile" onClick={() => setParams({ fit_rmin: 0, fit_rmax: last })} />
        <Button small intent={pending ? 'none' : 'primary'} text={components ? 'Fit profile' : 'Detect and fit'} disabled={!valid || busy} loading={busy && !edited} onClick={() => refit()} />
        {rows.length > 0 && <Button small intent={pending || changed ? 'primary' : 'none'} text="Fit from table" title="Start from the Gaussians of the table and keep the held values" disabled={!valid || busy} loading={busy && !!edited} onClick={() => refit(rows.map(guess))} />}
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {isOutdated(analysis, params) && (
        <div className="analysis-badge outdated">
          Fitting the last computed profile; geometry changes need Deproject
        </div>
      )}
      {!fitted ? (
        <p className="profile-note">{fit?.status === 'not_requested' || !fit?.reason ? 'Auto-detect finds how many Gaussians the profile needs.' : fit.reason}</p>
      ) : (
        <p className="profile-note" role="status">
          {`${rows.length} ${rows.length === 1 ? 'Gaussian' : 'Gaussians'}${fit.automatic && !pending ? ' detected' : ''}`}
          {` · Background ${fit.background.toPrecision(3)} ${profile.native_unit}`}
          {fit.rms_residual != null && ` · RMS residual ${fit.rms_residual.toPrecision(3)} ${profile.native_unit}`}
          {pending ? ' · Table edited, press Fit from table' : changed && ' · Settings changed, fit again to update'}
        </p>
      )}
      <div className="fit-result">
        <ScienceChart
          data={data}
          log={log}
          imageId={id}
          revision={analysis.id}
          unit={profile.native_unit}
          disk={metadata?.deproj?.disk}
          model={!!shown}
          residual={leftover && shown ? shown.residual : null}
          onPick={drawing ? add : null}
          components={shown && rows.length > 1 ? shown.parts : null}
          window={fitted && (fit.rmin > 0 || fit.rmax < last) ? [fit.rmin, fit.rmax] : null}
        />
        <div className="fit-table">
          <div className="fit-tools">
            <Button minimal small icon="add" text="Add" active={drawing} aria-pressed={drawing} title="Draw a box on the chart: its top is the peak, its width the FWHM" onClick={() => setDrawing(!drawing)} />
            <Button minimal small icon="pulse" text="Residual" active={leftover} aria-pressed={leftover} disabled={!shown} title="Draw the data minus the fit" onClick={() => setLeftover(!leftover)} />
            <Button minimal small icon="export" title="Export the table as CSV" disabled={!fitted || pending} onClick={() => download('gaussians.csv', table(rows, profile.native_unit), 'text/csv')} />
          </div>
          {drawing && <p className="profile-note">Drag a box over the ring on the chart.</p>}
          {rows.length > 0 && (
            <table aria-label="Fitted Gaussians">
              <thead><tr><th>#</th><th>Type</th><th>R peak (″)</th><th>FWHM (″)</th><th title={profile.native_unit}>Amplitude</th><th /></tr></thead>
              <tbody>
                {rows.map((g, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td title={KINDS[g.kind]?.[1]}>{KINDS[g.kind]?.[0] || 'Ring'}</td>
                    {VALUES.map((name) => <td key={name}><Value row={g} name={name} label={`${NAMES[name]} of Gaussian ${i + 1}`} onChange={(patch) => change(i, patch)} /></td>)}
                    <td><Button minimal small icon="cross" title="Remove this Gaussian" onClick={() => edit(rows.filter((_, j) => j !== i))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
