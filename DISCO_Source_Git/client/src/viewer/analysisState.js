/** The same product revision gates cameras, cursor samples and spatial cuts. */
export function productRevision(product, raster, analysis, fallback = 0) {
  return product === 'data' ? (raster?.source_revision ?? 0) : (analysis?.id ?? fallback);
}
export const GEOMETRY_KEYS = ['cx', 'cy', 'incl', 'pa', 'rout', 'fov_arcsec'];
export function isOutdated(analysis, params) {
  return (
    !!analysis &&
    GEOMETRY_KEYS.some(
      (k) => (params[k] ?? null) !== (analysis.params[k] ?? null),
    )
  );
}
/** Clipping presets keep the central fraction of finite pixels. */
export const PERCENTILES = { p90: '90', p95: '95', p99: '99', p995: '99.5', p999: '99.9', p9995: '99.95', p9999: '99.99' };
/** Automatic clipping: 99.9%, unless the disk is so small in the image that
 * this cut falls to the level of the noise and would show it as one flat patch. */
export function clipMode(settings, stats) {
  if (settings.limitMode !== 'auto') return settings.limitMode;
  return ['p999', 'p9995', 'p9999'].find((mode) => {
    const top = stats?.percentiles?.[PERCENTILES[mode]]?.[1] ?? (mode === 'p999' ? stats?.p999 : undefined);
    return !(stats?.max > 0) || top >= 0.25 * stats.max;
  }) || 'minmax';
}
export function effectiveLimits(options, stats) {
  const settings = { ...options, limitMode: clipMode(options, stats) };
  if (
    settings.limitMode === 'custom' &&
    Number.isFinite(settings.vmin) &&
    Number.isFinite(settings.vmax)
  )
    return { vmin: settings.vmin, vmax: settings.vmax };
  if (settings.symmetric) {
    const bound = Math.max(
      Math.abs(stats?.min || 0),
      Math.abs(stats?.max || 0),
      1e-12,
    );
    return { vmin: -bound, vmax: bound };
  }
  if (!stats) return { vmin: 0, vmax: 1 };
  const tails = stats.percentiles?.[PERCENTILES[settings.limitMode]];
  if (tails && tails[1] > tails[0]) return { vmin: tails[0], vmax: tails[1] };
  const named = settings.limitMode === 'p995' ? ['p005', 'p995'] : settings.limitMode === 'p999' ? ['p001', 'p999'] : [];
  return { vmin: stats[named[0]] ?? stats.min, vmax: stats[named[1]] ?? stats.max };
}
const LIKE_THE_ORIGINAL = ['deproj', 'polar', 'model'], COLOURS = ['cmap', 'stretch', 'bias', 'contrast', 'invert'], RANGE = ['limitMode', 'autoLimits', 'vmin', 'vmax'];
/** Deprojecting keeps the brightness, so one intensity has one colour in the original
 * and in its results. What is chosen for a result wins, and residuals have their own. */
export function sharedColours(product, original = {}, own = {}) {
  if (!LIKE_THE_ORIGINAL.includes(product)) return { settings: {}, range: false };
  const range = own.limitMode == null;
  const settings = Object.fromEntries([...COLOURS, ...(range ? RANGE : [])].filter((k) => original[k] != null).map((k) => [k, original[k]]));
  return { settings, range };
}
export function intensityFraction(t, settings) {
  t = Math.max(0, Math.min(1, t));
  if (settings.stretch === 'log') t = Math.log1p(9 * t) / Math.log(10);
  else if (settings.stretch === 'sqrt') t = Math.sqrt(t);
  else if (settings.stretch === 'square') t = t * t;
  else if (settings.stretch === 'power') t = (10 ** t - 1) / 9;
  else if (settings.stretch === 'gamma') t = t ** (1 / 2.2);
  else if (settings.stretch === 'asinh')
    t = Math.asinh(t / 0.1) / Math.asinh(10);
  return Math.max(
    0,
    Math.min(1, (t - (settings.bias ?? 0.5)) * (settings.contrast ?? 1) + 0.5),
  );
}
