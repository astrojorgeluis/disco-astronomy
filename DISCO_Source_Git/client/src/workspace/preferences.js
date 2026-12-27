import { create } from 'zustand';
import { persist } from 'zustand/middleware';
export const DEFAULT_SHORTCUTS = {
  open: 'alt+o',
  append: 'alt+l',
  close: 'alt+w',
  export: 'alt+e',
  saveImage: 'alt+s',
  freeze: 'f',
  mirror: 'g',
  toggleRegion: 'c',
  lock: 'l',
  unlockAll: 'shift+l',
  theme: 'shift+d',
  help: '?',
  fit: 'home',
  pan: 'v',
  select: 'escape',
  rectangle: 'r',
  ellipse: 'e',
  polygon: 'p',
  line: '-',
  point: 'b',
};
/** Mark of a chart radius on the images, and the lines it can use. */
export const RADIUS_LINE = { color: '#c4c4c4', style: 'dashed', width: 1.5 };
export const RADIUS_LINES = { dashed: { label: 'Dashed', dash: '6 4' }, dotted: { label: 'Dotted', dash: '1.5 4' }, solid: { label: 'Solid', dash: undefined } };
const usePreferences = create(
  persist(
    (set) => ({
      shortcutVersion: 1,
      theme: 'dark',
      palette: 'violet',
      // The palette to go back to after one of the looks in Help.
      usualPalette: 'violet',
      // Empty follows the palette.
      chartColor: '',
      chartGrid: true,
      cursor: true,
      cursorFrozen: false,
      mirrorCursor: true,
      grid: false,
      beam: true,
      geometry: false,
      diskAxes: true,
      noiseArea: false,
      // Empty is the default colour; the viewer keeps its own background.
      nanColor: '',
      logCharts: {},
      radiusLine: RADIUS_LINE,
      // X and Y profiles with one zoom, or with the cursor in the middle.
      profileZoom: false,
      profileCentre: false,
      lockPanels: false,
      tileBudgetMB: 32,
      requestLimit: 6,
      shortcuts: DEFAULT_SHORTCUTS,
      set: (patch) => set(patch),
    }),
    {
      name: 'disco-preferences-v2',
      version: 3,
      migrate: (state, version) => ({
        ...state,
        ...(version < 1 ? { shortcutVersion: 1, shortcuts: DEFAULT_SHORTCUTS } : {}),
        // Only the former defaults follow the palette; a chosen colour stays.
        ...(['#48aff0', '#a855f7'].includes(state.chartColor) ? { chartColor: '' } : {}),
      }),
    },
  ),
);
export default usePreferences;
/** Linear or logarithmic intensity axis, remembered for each kind of chart. */
export const useLogScale = (chart) => usePreferences((s) => s.logCharts?.[chart] ?? chart === 'histogram');
export const useRadiusLine = () => usePreferences((s) => s.radiusLine) || RADIUS_LINE;
