/** Curves and rows of the Gaussian fit. */
const FWHM = 2 * Math.sqrt(2 * Math.LN2);
export const VALUES = ['peak_radius', 'fwhm', 'amplitude'];
export const bell = (g, r) => g.amplitude * Math.exp(-0.5 * ((r - g.peak_radius) / (g.fwhm / FWHM)) ** 2);
export const backgroundAt = (fit, r) => (fit?.background || 0) + (fit?.slope || 0) * r;
/** What the server needs to start from a row. */
export const guess = ({ peak_radius, fwhm, amplitude, kind = 'ring', fixed = [] }) => ({ peak_radius, fwhm, amplitude, kind, fixed });
/** The rings on their background, their sum and what they leave. */
export function curves(rows, background, radius, values) {
  const base = radius.map((r) => backgroundAt(background, r));
  const parts = rows.map((g) => radius.map((r, i) => base[i] + bell(g, r)));
  const model = radius.map((r, i) => rows.reduce((sum, g) => sum + bell(g, r), base[i]));
  return { parts, model, residual: values.map((v, i) => (Number.isFinite(v) ? v - model[i] : null)) };
}
/** Value with the digits its uncertainty supports. */
export function measured(value, error) {
  if (Math.abs(value) < 1e-7) return '0';
  if (!(error > 0) || error > Math.abs(value) * 10) return String(Number(value.toPrecision(4)));
  return value.toFixed(Math.max(0, Math.min(8, 1 - Math.floor(Math.log10(error)))));
}
export const table = (rows, unit) => [`component,kind,peak_radius_arcsec,peak_radius_err,fwhm_arcsec,fwhm_err,amplitude_${unit.replace(/[^A-Za-z0-9]+/g, '_')},amplitude_err,fixed`,
  ...rows.map((g, i) => [i + 1, g.kind, ...VALUES.flatMap((k) => [g[k], g.errors?.[k] ?? '']), (g.fixed || []).join(' ')].join(','))].join('\n');
