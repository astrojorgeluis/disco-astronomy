import React, { useState, useMemo } from 'react';
import { HTMLSelect, Button, NumericInput, Tooltip } from '@blueprintjs/core';
import { useWidgetSession } from '../workspace/context';
import ScienceChart from './ScienceChart';
import ScaleToggle from './ScaleToggle';
import RadiusStyle from './RadiusStyle';
import DustMass from './DustMass';
import { useDust } from '../state/dust';
import { fluxError, withError } from '../viewer/dust';
import { useLogScale } from '../workspace/preferences';
import { isOutdated } from '../viewer/analysisState';
export default function CumulativeFlux() {
  const profile = useWidgetSession((s) => s.profileData),
    analysis = useWidgetSession((s) => s.analysis),
    params = useWidgetSession((s) => s.params),
    metadata = useWidgetSession((s) => s.productMetadata),
    id = useWidgetSession((s) => s.activeImageId);
  const log = useLogScale('cumulative');
  const [unit, setUnit] = useState('mJy');
  const result = profile?.cumulative;
  const fluxcal = useDust(s => s.fluxcal);
  const flux = result?.flux_jy?.at(-1), noise = result?.flux_noise_jy?.at(-1), error = fluxError(flux, noise, fluxcal);
  const factor = unit === 'mJy' ? 1000 : 1;
  const data = useMemo(() => result?.available ? result.radius.map((radius,i) => ({radius,value:result.flux_jy[i]*(unit==='mJy'?1000:1)})) : [], [result,unit]);
  if (!profile)
    return (
      <p className="widget-message">
        Press Deproject to integrate the original image in elliptical apertures.
      </p>
    );
  if (!result?.available)
    return (
      <div className="widget-message">
        <strong>Physical flux unavailable</strong>
        <p>
          {result?.reason ||
            'Recompute this legacy analysis to obtain a calibrated aperture curve.'}
        </p>
        <p>The intensity profile remains available in its native units.</p>
      </div>
    );
  return (
    <div className="science-profile">
      <div className="profile-tools">
        <strong>Aperture flux</strong>
        <HTMLSelect
          aria-label="Aperture flux unit"
          value={unit}
          options={['mJy', 'Jy']}
          onChange={(e) => setUnit(e.target.value)}
        />
        <ScaleToggle chart="cumulative" />
        <RadiusStyle />
        <Tooltip content="Original-image elliptical apertures. Negative noise retained; blank pixels excluded.">
          <Button minimal small icon="info-sign" aria-label="Aperture flux method" />
        </Tooltip>
      </div>
      {Number.isFinite(flux) && <div className="dust-values flux-total">
        <span title="Flux inside the analysis radius. The error adds the noise of the image and the calibration.">Total: <strong>{withError(flux * factor, error && error * factor)} {unit}</strong></span>
        {error !== null && <label title="Uncertainty of the flux scale, usually 5–10% for ALMA">Calibration
          <NumericInput small buttonPosition="none" min={0} max={100} aria-label="Calibration uncertainty (%)" value={fluxcal} onValueChange={(v, text) => text.trim() && v >= 0 && v <= 100 && useDust.setState({ fluxcal: v })} /><span>%</span></label>}
      </div>}
      <DustMass flux={flux} fluxErr={error} />
      {isOutdated(analysis, params) && (
        <div className="analysis-badge outdated">
          Geometry changed — showing the last computed apertures
        </div>
      )}
      {result.coverage.some((v, i) => i > 5 && v < 0.8) && (
        <p className="field-error">
          Some apertures have incomplete image coverage.
        </p>
      )}
      <ScienceChart
        data={data}
        unit={unit}
        color="--disco-chart-2" label="Cumulative flux"
        log={log}
        imageId={id}
        revision={analysis?.id}
        disk={metadata?.deproj?.disk}
      />
    </div>
  );
}
