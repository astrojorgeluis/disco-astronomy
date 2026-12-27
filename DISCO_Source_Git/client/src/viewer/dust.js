const H = 6.62607015e-34, K = 1.380649e-23, C = 299792458, PARSEC = 3.085677581491367e16, EARTH = 5.972167867791379e24;
/** Same defaults as the command line: 20 K, and 2.3 cm² per gram of dust at 230 GHz. */
export const DUST = { temperature: 20, kappa: 2.3, fluxcal: 10 };

/** Dust mass in Earth masses for optically thin emission, or null without all the data. */
export function dustMass(fluxJy, distancePc, freqHz, temperature = DUST.temperature, kappa = DUST.kappa) {
  if (![fluxJy, distancePc, freqHz, temperature, kappa].every(v => Number.isFinite(v) && v > 0)) return null;
  const planck = 2 * H * freqHz ** 3 / C ** 2 / Math.expm1(H * freqHz / (K * temperature));
  const opacity = kappa * 0.1 * freqHz / 230e9; // m² per kg; grows linearly with frequency
  return fluxJy * 1e-26 * (distancePc * PARSEC) ** 2 / (opacity * planck) / EARTH;
}

/** Error of the flux: the noise of the image and the calibration of its scale, in percent. */
export const fluxError = (flux, noise, fluxcal) => (Number.isFinite(noise) ? Math.hypot(noise, flux * fluxcal / 100) : null);

/** Error of the mass from the flux and the distance alone: temperature and opacity are assumed. */
export function dustMassError(mass, flux, fluxErr, distance, distanceErr) {
  return mass && fluxErr ? mass * Math.hypot(fluxErr / flux, 2 * (distanceErr || 0) / distance) : null;
}

/** A value and its error, both with the digits the error supports. */
export function withError(value, error) {
  if (!(error > 0)) return value.toPrecision(3);
  const digits = Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(error))));
  return `${value.toFixed(digits)} ± ${error.toFixed(digits)}`;
}

/**
 * Frequency of the image in Hz, never assumed. The frequency axis goes first: RESTFRQ is
 * often that of a line in the same data. Same order as header_frequency in the server.
 */
export function headerFrequency(header) {
  const value = key => header?.find(row => row.key === key)?.value;
  const axes = [1, 2, 3, 4, 5].filter(i => /FREQ/i.test(value(`CTYPE${i}`) || '')).map(i => `CRVAL${i}`);
  const scale = { KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 };
  for (const key of ['DISCO FREQUENCY', ...axes, 'RESTFRQ', 'RESTFREQ']) {
    const unit = key.startsWith('CRVAL') ? String(value(key.replace('CRVAL', 'CUNIT')) || '').trim().toUpperCase() : '';
    const hz = Number(value(key)) * (scale[unit] || 1);
    if (hz > 0 && Number.isFinite(hz)) return hz;
  }
  return null;
}
