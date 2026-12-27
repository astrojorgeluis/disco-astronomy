import { create } from 'zustand';
import { moveRegion } from '../viewer/sharedRegions';
import { clearHistory, endStep, record } from './history';

let _seq = 1;
export function makeRegionId() {
  return `r${Date.now().toString(36)}_${_seq++}`;
}

const COLORS = [
  '#10b981',
  '#06b6d4',
  '#8b25eb',
  '#ea580c',
  '#dc2626',
  '#8b5cf6',
];

/** A line is drawn to see its profile; an area, to measure it. */
function revealResult(region) {
  const line = ['line', 'polyline'].includes(region?.type);
  window.dispatchEvent(new CustomEvent('disco:add-widget', { detail: line ? { type: 'spatial', config: { axis: 'line' }, focus: true } : { type: 'statistics', focus: true } }));
}

export const useRegionsStore = create((set, get) => ({
  activeTool: 'pan', // pan | select | radial | region
  regionTool: null, // ellipse | rectangle | polygon | annulus | line | disk | null
  regions: [],
  selectedRegionId: null,
  regionStats: null,

  setActiveTool: (activeTool) =>
    set({
      activeTool,
      regionTool: null,
    }),
  setRegionTool: (regionTool) => {
    endStep();
    set(
      regionTool
        ? {
            regionTool,
            activeTool: 'region',
            selectedRegionId: null,
          }
        : { regionTool: null, activeTool: 'select' },
    );
  },
  /** A click on the image only selects; the lists also bring up the result. */
  setSelectedRegionId: (selectedRegionId, reveal = true) => {
    set({ selectedRegionId });
    if (selectedRegionId && reveal) revealResult(get().regions.find((r) => r.id === selectedRegionId));
  },
  setRegionStats: (regionStats) => set({ regionStats }),
  setRegions: (regions) => { clearHistory(); set({ regions }); },

  addRegion: (region) => {
    const before = get().regions;
    set((s) => {
      const id = region.id || makeRegionId();
      const color = region.color || COLORS[s.regions.length % COLORS.length];
      const next = [
        ...s.regions,
        {
          ...region,
          id,
          name: region.name || `${region.type} ${s.regions.length + 1}`,
          color,
          locked: !!region.locked,
        },
      ];
      queueMicrotask(() => revealResult(region));
      return { regions: next, selectedRegionId: id };
    });
    record({ kind: 'regions', label: `Add ${get().regions.at(-1).name}`, before, after: get().regions });
  },

  /** The copy lies beside the original, not hidden on top of it. */
  duplicateRegion: (region) => get().addRegion({ ...moveRegion(structuredClone(region), 8, -8), id: makeRegionId(), name: `${region.name} copy`, locked: false }),

  updateRegion: (id, patch) => {
    const before = get().regions;
    set({ regions: before.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
    record({ kind: 'regions', label: `Edit ${before.find((r) => r.id === id)?.name}`, before, after: get().regions }, { group: `region:${id}` });
  },

  /** Show all of them on every image, or each one only where it was drawn. */
  showEverywhere: (everywhere) => {
    const before = get().regions;
    set({ regions: before.map((r) => ({ ...r, everywhere })) });
    record({ kind: 'regions', label: everywhere ? 'Show regions on all images' : 'Show regions where drawn', before, after: get().regions });
  },

  removeRegion: (id) => {
    const before = get().regions;
    set((s) => ({
      regions: before.filter((r) => r.id !== id),
      selectedRegionId: s.selectedRegionId === id ? null : s.selectedRegionId,
    }));
    record({ kind: 'regions', label: `Delete ${before.find((r) => r.id === id)?.name}`, before, after: get().regions });
  },

  clearRegions: () => {
    clearHistory();
    set({
      regions: [],
      selectedRegionId: null,
      regionStats: null,
    });
  },
}));

export default useRegionsStore;
