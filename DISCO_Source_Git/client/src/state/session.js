import { create } from 'zustand';
import { api } from '../api/client';
import { useRegionsStore } from './regions';
import { useViewportStore } from './viewport';
import { PARAMS, record } from './history';

const paramsTimers = new Map();

const defaultParams = () => ({
  incl: 0,
  pa: 0,
  cx: 0,
  cy: 0,
  rout: 1.2,
  fov_arcsec: null,
  fit_rmin: 0,
  fit_rmax: 0,
  // 0 finds the number of Gaussians.
  fit_components: 0,
  fit_guesses: null,
  fit_baseline: 'constant',
});

export const useSessionStore = create((set, get) => ({
  darkMode: true,
  viewMode: 'single', // 'single' | 'mosaic'
  layoutEpoch: 0,
  connected: true,
  images: [],
  activeImageId: null,
  filename: 'No Data Loaded',
  imgDimensions: null, // { width, height }
  pixelScale: 0.03,
  headerInfo: [],
  params: defaultParams(),
  results: null,
  profileData: null,
  fitStats: null,
  geometry: null,
  analysis: null,
  productMetadata: {},
  optimization: null,
  rasterMeta: null,
  viewerEpoch: 0,
  hasRunPipeline: false,
  activeViewerTab: 'renderConfig', // 'renderConfig' | 'product'
  loading: { pipeline: false, autoTune: false, simbad: false, image: false },
  probe: null,

  setDarkMode: (darkMode) => set({ darkMode }),
  resetLayout: () => set({ layoutEpoch: get().layoutEpoch + 1 }),
  setViewMode: (viewMode) => set({ viewMode }),
  setConnected: (connected) => set({ connected }),
  setProbe: (probe) => set({ probe }),
  setImageParams: (id, updater) => {
    const current = get();
    const row = current.images.find((i) => i.id === id);
    if (!row) return;
    const old = id === current.activeImageId ? current.params : row.params;
    const params =
      typeof updater === 'function' ? updater(old) : { ...old, ...updater };
    set({
      ...(id === current.activeImageId ? { params } : {}),
      images: current.images.map((i) => (i.id === id ? { ...i, params } : i)),
    });
    const changed = Object.keys(PARAMS).filter((k) => old?.[k] !== undefined && old[k] !== params[k]);
    if (changed.length) {
      const pick = (from) => Object.fromEntries(changed.map((k) => [k, from[k]])), names = [...new Set(changed.map((k) => PARAMS[k]))];
      const drawing = useRegionsStore.getState().regionTool === 'disk';
      record({ kind: 'params', imageId: id, label: names.length > 1 ? 'Disk geometry' : `Change ${names[0]}`, joined: 'Disk geometry', before: pick(old), after: pick(params) }, { group: `params:${id}${drawing ? ':draw' : ''}`, whole: drawing });
    }
    clearTimeout(paramsTimers.get(id));
    paramsTimers.set(
      id,
      setTimeout(() => {
        paramsTimers.delete(id);
        api
          .imageParams(id, params)
          .catch((e) => set({ parameterError: e.detail || e.message }));
      }, 180),
    );
  },
  setParams: (updater) => get().setImageParams(get().activeImageId, updater),
  setLoading: (key, val) =>
    set((s) => ({ loading: { ...s.loading, [key]: val } })),
  setActiveViewerTab: (activeViewerTab) => set({ activeViewerTab }),

  applyUpload: (payload, header) => {
    const shape = payload.shape || [0, 0];
    const ny = shape[0] || 0;
    const nx = shape[1] || 0;
    const ps = payload.pixel_scale || 0.03;
    const serverParams = payload.params || {};
    const rout =
      serverParams.rout ?? Math.max(0.3, (Math.min(nx, ny) / 2) * 0.35 * ps);
    useRegionsStore.getState().setActiveTool('pan');
    set({
      activeImageId: payload.id,
      filename: payload.filename,
      imgDimensions: { width: nx, height: ny },
      pixelScale: ps,
      headerInfo: header?.header || [],
      params: {
        ...defaultParams(),
        ...serverParams,
        cx: serverParams.cx ?? nx / 2,
        cy: serverParams.cy ?? ny / 2,
        rout,
        incl: serverParams.incl ?? 0,
        pa: serverParams.pa ?? 0,
      },
      results: null,
      profileData: null,
      fitStats: null,
      geometry: null,
      analysis: null,
      productMetadata: {},
      optimization: null,
      rasterMeta: null,
      hasRunPipeline: false,
      activeViewerTab: 'renderConfig',
      viewerEpoch: get().viewerEpoch + 1,
      images: [
        ...get().images.filter((i) => i.id !== payload.id),
        {
          id: payload.id,
          filename: payload.filename,
          path: payload.path,
          shape,
          pixel_scale: ps,
          params: {
            ...serverParams,
            cx: serverParams.cx ?? nx / 2,
            cy: serverParams.cy ?? ny / 2,
            rout,
          },
        },
      ],
    });
  },

  setActiveImage: async (id) => {
    const entry = get().images.find((i) => i.id === id);
    if (!entry) return;
    const previous = get();
    const serial = (get().activationSerial || 0) + 1;
    set({
      activationSerial: serial,
      images: previous.images.map((i) =>
        i.id === previous.activeImageId
          ? {
              ...i,
              params: previous.params,
              profileData: previous.profileData,
              fitStats: previous.fitStats,
              geometry: previous.geometry,
              hasRunPipeline: previous.hasRunPipeline,
            }
          : i,
      ),
      loading: { ...get().loading, image: true },
    });
    try {
      const payload = await api.setActive(id);
      const [header, meta] = await Promise.all([
        api.getHeader(id),
        api.rasterMeta('data', id),
      ]);
      const w = meta.full_width;
      const h = meta.full_height;
      const ps = meta.pixel_scale || entry.pixel_scale || 0.03;
      if (get().activationSerial !== serial) return;
      const saved =
        get().images.find((i) => i.id === id)?.params || payload.params || {};
      const rout =
        saved.rout ?? Math.max(0.3, (Math.min(w, h) / 2) * 0.35 * ps);
      set({
        activeImageId: id,
        filename: entry.filename,
        headerInfo: header?.header || [],
        imgDimensions: { width: w, height: h },
        pixelScale: ps,
        rasterMeta: meta,
        params: {
          ...defaultParams(),
          ...saved,
          cx: saved.cx ?? w / 2,
          cy: saved.cy ?? h / 2,
          rout,
          incl: saved.incl ?? 0,
          pa: saved.pa ?? 0,
        },
        results: null,
        profileData: payload.profileData || null,
        fitStats: payload.fitStats || null,
        geometry: payload.geometry || null,
        analysis: payload.analysis || null,
        productMetadata: payload.productMetadata || {},
        optimization: entry.optimization || null,
        hasRunPipeline: payload.hasRunPipeline || false,
        activeViewerTab: 'renderConfig',
        viewerEpoch: get().viewerEpoch + 1,
        images: get().images.map((i) =>
          i.id === id
            ? {
                ...i,
                analysis: payload.analysis,
                productMetadata: payload.productMetadata,
                profileData: payload.profileData,
                fitStats: payload.fitStats,
                hasRunPipeline: payload.hasRunPipeline,
              }
            : i,
        ),
        loading: { ...get().loading, image: false },
      });
    } catch (e) {
      set({ loading: { ...get().loading, image: false } });
      throw e;
    }
  },

  applyAnalysis: (id, data) => {
    const patch = {
      profileData: data.profile || data.profileData || null,
      fitStats: data.fit || data.fitStats || null,
      geometry: data.geometry || null,
      analysis: data.analysis || null,
      productMetadata: data.productMetadata || {},
      hasRunPipeline: true,
    };
    set((state) => ({
      images: state.images.map((i) => (i.id === id ? { ...i, ...patch } : i)),
      ...(state.activeImageId === id ? patch : {}),
      viewerEpoch: state.viewerEpoch + 1,
    }));
  },
  applyPipeline: (data) =>
    get().applyAnalysis(data.image_id || get().activeImageId, data),
  applyRefit: (id, data) =>
    set((state) => ({
      images: state.images.map((i) =>
        i.id === id ? { ...i, fitStats: data.fit, analysis: data.analysis } : i,
      ),
      ...(state.activeImageId === id
        ? { fitStats: data.fit, analysis: data.analysis }
        : {}),
      viewerEpoch: state.viewerEpoch + 1,
    })),
  setOptimization: (id, optimization) =>
    set((state) => ({
      images: state.images.map((i) =>
        i.id === id ? { ...i, optimization } : i,
      ),
      ...(state.activeImageId === id ? { optimization } : {}),
      viewerEpoch: state.viewerEpoch + 1,
    })),
  removeImage: async (id) => {
    await api.removeImage(id);
    const images = get().images.filter((i) => i.id !== id);
    set({ images });
    if (get().activeImageId === id) {
      if (images.length) {
        await get().setActiveImage(images[0].id);
      } else {
        await get().resetWorkspace(false);
      }
    } else {
      set({ images });
    }
  },

  resetWorkspace: async (wipe = false) => {
    for (const timer of paramsTimers.values()) clearTimeout(timer);
    paramsTimers.clear();
    try {
      await api.resetSession(wipe);
    } catch {
      /* ignore */
    }
    useRegionsStore.getState().clearRegions();
    useViewportStore.getState().clearTransform();
    set({
      images: [],
      activeImageId: null,
      filename: 'No Data Loaded',
      imgDimensions: null,
      pixelScale: 0.03,
      headerInfo: [],
      params: defaultParams(),
      results: null,
      profileData: null,
      fitStats: null,
      geometry: null,
      analysis: null,
      productMetadata: {},
      optimization: null,
      rasterMeta: null,
      hasRunPipeline: false,
      activeViewerTab: 'renderConfig',
      viewerEpoch: get().viewerEpoch + 1,
      probe: null,
      loading: {
        pipeline: false,
        autoTune: false,
        simbad: false,
        image: false,
      },
    });
  },

  /** Human-readable status for the menubar. */
  statusLabel: () => {
    const s = get();
    if (!s.connected) return 'Offline';
    if (s.loading.image) return 'Loading image…';
    if (s.loading.pipeline) return 'Running pipeline…';
    if (s.loading.autoTune) return 'Optimizing…';
    if (s.loading.simbad) return 'Querying SIMBAD…';
    return 'Idle';
  },

  exportSession: () => {
    const s = get();
    return {
      version: 3,
      activeImageId: s.activeImageId,
      images: s.images,
      params: s.params,
      viewMode: s.viewMode,
      darkMode: s.darkMode,
    };
  },
}));

export default useSessionStore;
