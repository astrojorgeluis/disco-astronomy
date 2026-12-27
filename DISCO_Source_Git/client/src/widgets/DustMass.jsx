import React, { useState } from 'react';
import { Button, NumericInput } from '@blueprintjs/core';
import { useWidgetSession } from '../workspace/context';
import { dustMass, dustMassError, headerFrequency, withError } from '../viewer/dust';
import { useDust } from '../state/dust';
import { api } from '../api/client';

function Value({ label, title, value, onChange, unit, disabled }) {
  return (
    <label title={title}>{label}
      <NumericInput small buttonPosition="none" min={0} disabled={disabled} aria-label={`${label} (${unit})`} value={value ?? ''}
        onValueChange={(v, text) => onChange(text.trim() && v > 0 ? v : null)} />
      <span>{unit}</span>
    </label>
  );
}

export default function DustMass({ flux, fluxErr }) {
  const name = useWidgetSession(s => s.filename), id = useWidgetSession(s => s.activeImageId);
  const header = useWidgetSession(s => s.headerInfo), params = useWidgetSession(s => s.params);
  const { temperature, kappa, files } = useDust(), file = files[name] || {};
  const [state, setState] = useState({ id: null });
  const known = headerFrequency(header), freq = known || (file.ghz ? file.ghz * 1e9 : null);
  const save = patch => useDust.setState(s => ({ files: { ...s.files, [name]: { ...s.files[name], ...patch } } }));
  const mass = dustMass(flux, file.distance, freq, temperature, kappa);
  const error = dustMassError(mass, flux, fluxErr, file.distance, file.distanceErr);
  const other = factor => dustMass(flux, file.distance, freq, temperature * factor, kappa)?.toPrecision(3);
  const missing = !(flux > 0) ? 'the flux is not positive' : !file.distance ? 'enter the distance' : !freq ? 'enter the frequency' : 'complete the values';
  const ask = async () => {
    setState({ id, busy: true });
    try {
      const star = await api.gaia(id, params.cx, params.cy);
      if (star.distance) save({ distance: Number(star.distance.toFixed(1)), distanceErr: star.distance_err });
      setState({ id, note: star.distance ? `Gaia DR3: ${star.distance.toFixed(1)} ± ${star.distance_err.toFixed(1)} pc, star ${star.separation.toFixed(2)}″ from the centre.` : star.reason });
    } catch (e) { setState({ id, note: e.detail || e.message }); }
  };
  const mine = state.id === id ? state : {};
  return (
    <details className="dust-mass">
      <summary>Dust mass: <strong>{mass ? `${withError(mass, error)} M⊕` : missing}</strong></summary>
      <div className="dust-values">
        <Value label="Distance" unit="pc" value={file.distance} onChange={distance => distance !== file.distance && save({ distance, distanceErr: null })} />
        <Button small icon="search" text="From Gaia" loading={mine.busy} title="Sends the coordinates of the disk centre to the Gaia archive" onClick={ask} />
        <Value label="Frequency" unit="GHz" title={known ? 'From the FITS header' : 'The FITS header has no frequency'} disabled={!!known} value={known ? Number((known / 1e9).toFixed(3)) : file.ghz} onChange={ghz => save({ ghz })} />
        <Value label="Temperature" unit="K" value={temperature} onChange={v => v && useDust.setState({ temperature: v })} />
        <Value label="Opacity" unit="cm²/g" title="Per gram of dust at 230 GHz; it grows linearly with frequency" value={kappa} onChange={v => v && useDust.setState({ kappa: v })} />
      </div>
      {mine.note && <p>{mine.note}</p>}
      {mass && <p>The error counts the flux{file.distanceErr ? ' and the distance' : ' only'}. The assumed temperature matters more: {other(0.75)} M⊕ at {temperature * 0.75} K, {other(1.5)} M⊕ at {temperature * 1.5} K.</p>}
      <p>For the flux inside the analysis radius, if the emission is optically thin. Where it is not, the mass is a lower limit.</p>
    </details>
  );
}
