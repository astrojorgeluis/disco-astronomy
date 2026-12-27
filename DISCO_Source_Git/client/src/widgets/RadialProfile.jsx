import React, { useState, useMemo } from 'react';
import { HTMLSelect, Switch, Button, Tooltip } from '@blueprintjs/core';
import { useWidgetSession } from '../workspace/context';
import ScienceChart from './ScienceChart';
import ScaleToggle from './ScaleToggle';
import RadiusStyle from './RadiusStyle';
import { useLogScale } from '../workspace/preferences';
import { isOutdated } from '../viewer/analysisState';
export default function RadialProfile() {
  const profile = useWidgetSession((s) => s.profileData),
    analysis = useWidgetSession((s) => s.analysis),
    params = useWidgetSession((s) => s.params),
    metadata = useWidgetSession((s) => s.productMetadata),
    id = useWidgetSession((s) => s.activeImageId);
  const log = useLogScale('radial');
  const [selection, setSelection] = useState('native'),
    [band, setBand] = useState(true),
    [turned, setTurned] = useState(true);
  const tb = selection === 'tb' && profile?.tb_available;
  const unit = tb ? 'K (RJ)' : profile?.native_unit;
  const data = useMemo(() => {
    if (!profile?.radius?.length) return [];
    const values = tb ? profile.tb : profile.native;
    const factor = tb ? profile.units.tb_factor : 1;
    return profile.radius.map((radius, i) => {
      const value = values[i], error = profile.native_error[i] * factor;
      const around = (delta) => value == null || !Number.isFinite(delta) ? null : [value - delta, value + delta];
      const moved = profile.geometry_error?.[i];
      return { radius, value, band: around(error), geometry: moved == null ? null : around(moved * factor) };
    });
  }, [profile,tb]);
  if (!data.length) return <p className="widget-message">Press Deproject to measure the radial intensity profile.</p>;
  return (
    <div className="science-profile">
      <div className="profile-tools">
        <strong>Radial intensity</strong>
        <HTMLSelect
          aria-label="Radial intensity unit"
          value={tb ? 'tb' : 'native'}
          onChange={(e) => setSelection(e.target.value)}
        >
          <option value="native">{profile.native_unit}</option>
          <option value="tb" disabled={!profile.tb_available}>
            Brightness temperature (K, RJ)
          </option>
        </HTMLSelect>
        <ScaleToggle chart="radial" />
        <RadiusStyle />
        {!profile.tb_available && <Tooltip content={profile.tb_reason}>
          <Button minimal small icon="info-sign" aria-label="Brightness temperature availability" />
        </Tooltip>}
        <Switch inline label="Error estimate" checked={band} title="Azimuthal scatter / independent-beam approximation" onChange={e=>setBand(e.target.checked)} />
        <Switch inline label="Geometry error" checked={turned && !!profile.geometry_error} disabled={!profile.geometry_error} title={profile.geometry_error ? 'Change of the profile when inclination, PA and centre move within their expected errors' : 'Needs the expected errors of Find disk: a geometry set by hand has none'} onChange={e=>setTurned(e.target.checked)} />
      </div>
      {isOutdated(analysis, params) && (
        <div className="analysis-badge outdated">
          Geometry changed — showing the last computed profile
        </div>
      )}
      <ScienceChart
        data={data}
        unit={unit}
        band={band}
        geometry={turned && !!profile.geometry_error}
        log={log}
        imageId={id}
        revision={analysis?.id}
        disk={metadata?.deproj?.disk}
      />
    </div>
  );
}
