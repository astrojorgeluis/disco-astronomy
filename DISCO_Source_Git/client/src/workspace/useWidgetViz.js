import { useMemo } from 'react';
import useVizStore, { NAN_COLOR } from '../state/viz';
import usePreferences from './preferences';
import { useWidgetSession } from './context';
import { effectiveLimits, sharedColours } from '../viewer/analysisState';
export default function useWidgetViz(product = 'data') {
  const id = useWidgetSession((s) => s.activeImageId),
    global = useVizStore(),
    originalStats = useWidgetSession((s) => s.rasterMeta?.stats),
    nanColor = usePreferences((s) => s.nanColor);
  return useMemo(() => {
    const key = `${id}:${product}`;
    const defaults =
      product === 'residuals'
        ? {
            cmap: 'seismic',
            stretch: 'linear',
            symmetric: true,
            limitMode: 'minmax',
          }
        : {
            cmap: 'inferno',
            stretch: 'linear',
            symmetric: false,
            limitMode: 'auto',
          };
    const own = global.productSettings?.[key];
    const shared = sharedColours(product, { ...global.imageSettings?.[id], ...global.productSettings?.[`${id}:data`] }, own);
    const statsFor = (stats) => (shared.range && originalStats) || stats;
    const settings = {
      ...global,
      ...defaults,
      ...(product === 'data' ? global.imageSettings?.[id] : {}),
      ...shared.settings,
      ...own,
      nanColor: nanColor || NAN_COLOR,
      // A chosen colour also fills the canvas around the image.
      nanBackground: nanColor || null,
    };
    // Contours start in units of the noise; typed intensities are respected.
    settings.contourMode ??= settings.contourLevels || settings.contourImageId ? 'intensity' : 'sigma';
    const setViz = (patch) =>
      useVizStore.setState((state) => ({
        productSettings: {
          ...state.productSettings,
          [key]: { ...state.productSettings?.[key], ...patch },
        },
      }));
    return {
      ...settings,
      setViz,
      applyStats: (_stats, mode = 'p999') =>
        setViz({ autoLimits: true, limitMode: mode, vmin: null, vmax: null }),
      setCustomLimits: (lo, hi) => {
        lo = Number(lo);
        hi = Number(hi);
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi)
          return false;
        setViz({ autoLimits: false, limitMode: 'custom', vmin: lo, vmax: hi });
        return true;
      },
      limitsFromStats: (stats) => effectiveLimits(settings, stats && statsFor(stats)),
      statsFor,
    };
  }, [id, product, global, nanColor, originalStats]);
}
