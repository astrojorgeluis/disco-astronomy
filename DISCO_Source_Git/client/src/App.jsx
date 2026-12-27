import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, ProgressBar } from '@blueprintjs/core';
import MenuBar from './app/MenuBar';
import StoppedNotice from './app/StoppedNotice';
import { keepPresence } from './api/presence';
import Toolbar from './app/Toolbar';
import DockingWorkspace from './workspace/DockingWorkspace';
import { preset, LAYOUT_REVISION } from './workspace/model';
import { keepPreviousLayout } from './workspace/previousLayout';
import { forgetLast, keepLast, lastNames, readLast } from './workspace/lastSession';
import useMatching from './state/matching';
import {
  FileBrowser,
  LayoutDialog,
} from './workspace/Dialogs';
import ExportViewDialog from './viewer/ExportViewDialog';
import { activeViewer, fitViewers } from './viewer/registry';
import useNoiseStore from './state/noise';
import MatplotlibDialog from './widgets/MatplotlibDialog';
import useSessionStore from './state/session';
import { quietly } from './state/history';
import { undo, redo } from './state/undo';
import { inverseBasis, presentationBasis } from './viewer/presentation';
import { moveRegion } from './viewer/sharedRegions';
import { themeOf } from './theme/palettes';
import PreferencesDialog from './workspace/PreferencesDialog';
import useRegionsStore from './state/regions';
import useViewportStore, { migrateCameras } from './state/viewport';
import useVizStore from './state/viz';
import usePreferences, { DEFAULT_SHORTCUTS } from './workspace/preferences';
import { api } from './api/client';
import { download } from './workspace/download';
import { invalidateThemeColors } from './theme/colors';
import './workspace/workspace.css';

class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error)
      return (
        <div className="widget-form">
          <h3>Workspace could not be displayed</h3>
          <p>{this.state.error.message}</p>
          <Button
            text="Reset layout and reload"
            onClick={() => {
              localStorage.removeItem('disco-layout-v6');
              window.location.reload();
            }}
          />
        </div>
      );
    return this.props.children;
  }
}
export default function App() {
  const fileRef = useRef(null),
    sessionRef = useRef(null),
    layoutRef = useRef(null);
  const jobRef = useRef(null),
    restoreQueue = useRef([]),
    regionClipboard = useRef(null);
  const [last, setLast] = useState(lastNames);
  const [browserOpen, setBrowserOpen] = useState(false),
    [preferencesTab, setPreferences] = useState(null),
    [layoutsOpen, setLayoutsOpen] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [figureOpen, setFigureOpen] = useState(false);
  const [missing, setMissing] = useState([]),
    [error, setError] = useState(''),
    [job, setJob] = useState(null);
  const theme = usePreferences((s) => s.theme);
  const palette = usePreferences((s) => s.palette);
  const chartColor = usePreferences((s) => s.chartColor),
    chartGrid = usePreferences((s) => s.chartGrid);
  useEffect(() => {
    if (chartColor) document.body.style.setProperty('--disco-chart-1', chartColor);
    else document.body.style.removeProperty('--disco-chart-1');
    document.body.classList.toggle('chart-grid-hidden', !chartGrid);
  }, [chartColor, chartGrid]);
  const imageId = useSessionStore((s) => s.activeImageId);
  const filename = useSessionStore((s) => s.filename);
  const loading = useSessionStore((s) => s.loading);
  const [absent, setAbsent] = useState('');
  const report = (e) => setError(String(e?.detail || e?.message || e));

  useEffect(() => {
    const dark = themeOf(theme, palette) === 'dark';
    useSessionStore.getState().setDarkMode(dark);
    invalidateThemeColors();
  }, [theme, palette]);
  useEffect(() => {
    let live = true;
    let boot = null;
    const ping = () =>
      api
        .health()
        .then((health) => {
          if (!live) return;
          useSessionStore.getState().setConnected(true);
          // DISCO was started again: what this page shows no longer exists.
          if (boot && health.boot !== boot) window.location.reload();
          boot = health.boot;
        })
        .catch(() => {
          if (live) useSessionStore.getState().setConnected(false);
        });
    ping();
    const id = setInterval(ping, 15000);
    let late = 0;
    const leave = keepPresence({
      onStop: () => { useSessionStore.getState().setConnected(false); setAbsent('stopped'); },
      // A short break needs no notice.
      onLost: () => { if (!late) late = setTimeout(() => api.health().catch(() => live && setAbsent((now) => now || 'lost')).finally(() => { late = 0; }), 4000); },
      onBack: () => { clearTimeout(late); late = 0; setAbsent(''); ping(); },
    });
    return () => {
      live = false;
      clearInterval(id);
      clearTimeout(late);
      leave();
    };
  }, []);

  const missingRef = useRef([]);
  useEffect(() => { missingRef.current = missing; }, [missing]);
  const hydrate = async (payload, saved = null) => {
    const [header, meta] = await Promise.all([
      api.getHeader(payload.id),
      api.rasterMeta('data', payload.id),
    ]);
    useSessionStore.getState().applyUpload(payload, header);
    useSessionStore.setState({ rasterMeta: meta });
    if (saved) {
      const store = useSessionStore.getState();
      quietly(() => store.setParams(saved.params || {}));
      await api.imageParams(payload.id, useSessionStore.getState().params);
      if (saved.analysis?.params) {
        useSessionStore.setState((state) => ({
          analysis: saved.analysis,
          images: state.images.map((i) =>
            i.id === payload.id ? { ...i, analysis: saved.analysis } : i,
          ),
        }));
        const target = {
          imageId: payload.id,
          params: saved.analysis.params,
          restoring: true,
        };
        if (jobRef.current) restoreQueue.current.push(target);
        else await run('pipeline', target);
      }
    }
  };
  const openPath = async (path, replacement) => {
    useSessionStore.getState().setLoading('image', true);
    setError('');
    try {
      const payload = await api.openLocal(path, replacement);
      await hydrate(
        payload,
        missing.find((i) => i.id === replacement),
      );
      setMissing(missing.filter((i) => i.id !== replacement));
      setBrowserOpen(false);
    } catch (e) {
      report(e);
    } finally {
      useSessionStore.getState().setLoading('image', false);
    }
  };
  const upload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    useSessionStore.getState().setLoading('image', true);
    try {
      for (const file of files) await hydrate(await api.upload(file));
      setBrowserOpen(false);
    } catch (e) {
      report(e);
    } finally {
      useSessionStore.getState().setLoading('image', false);
    }
  };

  const run = useCallback(async (kind = 'pipeline', target = null) => {
    const s = useSessionStore.getState();
    if (!(target?.imageId || s.activeImageId) || jobRef.current) return;
    // A session closed meanwhile leaves this mark behind and the job unwanted.
    const mark = { pending: true };
    jobRef.current = mark;
    try {
      const id = target?.imageId || s.activeImageId,
        params = structuredClone(target?.params || s.params);
      const geometry = { ...params };
      for (const key of ['incl_err', 'pa_err', 'centre_err']) delete geometry[key];
      if (!target?.restoring) await api.imageParams(id, geometry);
      if (jobRef.current !== mark) return;
      const j = await api.startTask(id, kind, params);
      if (jobRef.current !== mark) { await api.cancelTask(j.id); return; }
      jobRef.current = { ...j, restoring: !!target?.restoring };
      setJob(j);
    } catch (e) {
      if (jobRef.current !== mark) return;
      jobRef.current = null;
      report(e);
    }
  }, []);

  const restore = useCallback(
    async (state) => {
      restoreQueue.current = [];
      if (jobRef.current) {
        const { id } = jobRef.current;
        jobRef.current = null;
        if (id) await api.cancelTask(id);
        setJob(null);
      }
      const result = await api.restoreWorkspace(state);
      useSessionStore.setState({
        images: result.images,
        activeImageId: null,
        filename: 'No Data Loaded',
        analysis: null,
        productMetadata: {},
        profileData: null,
        fitStats: null,
        hasRunPipeline: false,
        rasterMeta: null,
        probe: null,
      });
      useRegionsStore.getState().setRegions(state.regions || []);
      if (state.layout) layoutRef.current.restore(state.layout);
      if (state.preferences)
        usePreferences.getState().set({
          ...state.preferences,
          shortcuts:
            state.preferences.shortcutVersion === 1
              ? state.preferences.shortcuts
              : DEFAULT_SHORTCUTS,
        });
      if (state.viz) useVizStore.getState().setViz(state.viz);
      useViewportStore.setState({ cameras: migrateCameras(state.cameras,state.version) });
      useNoiseStore.getState().restore(state.noise);
      if (result.active_id)
        await useSessionStore.getState().setActiveImage(result.active_id);
      setMissing(result.missing || []);
      if (result.missing?.length) setBrowserOpen(true);
      // Derived arrays are rebuilt from each saved immutable run, retaining draft geometry.
      restoreQueue.current = (state.images || [])
        .filter(
          (i) => i.analysis?.params && result.images.some((r) => r.id === i.id),
        )
        .map((i) => ({
          imageId: i.id,
          params: i.analysis.params,
          restoring: true,
        }));
      const next = restoreQueue.current.shift();
      if (next) await run('pipeline', next);
    },
    [run],
  );
  /** Nothing of one session reaches the next: only preferences stay. */
  const blank = useCallback(() => {
    useRegionsStore.getState().clearRegions();
    useNoiseStore.getState().restore({});
    useNoiseStore.getState().setMeasuring(null);
    useViewportStore.getState().clearTransform();
    useVizStore.setState({ productSettings: {}, imageSettings: {} });
    useMatching.setState({ free: {} });
    layoutRef.current.fresh();
  }, []);
  useEffect(() => {
    let live = true;
    api
      .getSession()
      .then(async (state) => {
        if (!live || useSessionStore.getState().images.length) return;
        const checkpoint = localStorage.getItem('disco-workspace-v2');
        const saved = checkpoint ? JSON.parse(checkpoint) : null;
        if (saved && localStorage.getItem('disco-preferences-v2'))
          saved.preferences = Object.fromEntries(
            Object.entries(usePreferences.getState()).filter(
              ([, value]) => typeof value !== 'function',
            ),
          );

        if (state.images?.length) {
          const compatible =
            saved &&
            saved.images?.every((i) =>
              i.missing || state.images.some((current) => current.id === i.id),
            );
          const images = state.images.map((i) => ({
            ...i,
            params: compatible
              ? saved.images.find((local) => local.id === i.id)?.params ||
                i.params
              : i.params,
          }));
          useSessionStore.setState({ images });
          if (compatible) {
            setMissing(saved.images.filter((i) => i.missing));
            useRegionsStore.getState().setRegions(saved.regions || []);
            if (saved.layout?.science_revision === LAYOUT_REVISION)
              layoutRef.current.restore(saved.layout);
            else if (saved.layout)
              keepPreviousLayout(saved.layout);
            if (saved.viz) useVizStore.getState().setViz(saved.viz);
            useViewportStore.setState({ cameras: migrateCameras(saved.cameras,saved.version) });
            useNoiseStore.getState().restore(saved.noise);
            if (saved.preferences)
              usePreferences.getState().set({
                ...saved.preferences,
                shortcuts:
                  saved.preferences.shortcutVersion === 1
                    ? saved.preferences.shortcuts
                    : DEFAULT_SHORTCUTS,
              });
          }
          const active =
            compatible && saved.active_id ? saved.active_id : state.active_id;
          if (active) await useSessionStore.getState().setActiveImage(active);
        } else if (live) {
          // DISCO starts clean. The previous work waits in Reopen Last Session.
          keepLast(saved);
          localStorage.removeItem('disco-workspace-v2');
          blank();
          setLast(lastNames());
        }
        // A new session begins by choosing an image.
        if (live && !state.images?.length) setBrowserOpen(true);
      })
      .catch(report);
    return () => {
      live = false;
    };
  }, [blank]);

  const collectWorkspace = useCallback(async () => {
    const server = await api.getSession();
    const s = useSessionStore.getState();
    if (
      s.images.some(
        (local) => !server.images.some((remote) => remote.id === local.id),
      )
    )
      throw new Error(
        'Server session changed; previous workspace checkpoint preserved. Reload to restore it.',
      );
    const state = {
      ...server,
      version: 6,
      active_id: s.activeImageId,
      // Files out of reach keep their place, with all that was done on them.
      images: [...server.images.map((i) => ({
        ...i,
        analysis:
          i.id === s.activeImageId
            ? s.analysis
            : s.images.find((local) => local.id === i.id)?.analysis ||
              i.analysis,
        params:
          i.id === s.activeImageId
            ? s.params
            : s.images.find((local) => local.id === i.id)?.params || i.params,
      })), ...missingRef.current.map((i) => ({ ...i, missing: true }))],
      regions: useRegionsStore.getState().regions,
      layout: layoutRef.current.get(),
      viz: JSON.parse(JSON.stringify(useVizStore.getState())),
      cameras: useViewportStore.getState().cameras,
      noise: useNoiseStore.getState().references,
      preferences: JSON.parse(JSON.stringify(usePreferences.getState())),
    };
    localStorage.setItem('disco-workspace-v2', JSON.stringify(state));
    return state;
  }, []);
  const newSession = async () => {
    try {
      restoreQueue.current = [];
      if (useSessionStore.getState().images.length || missingRef.current.length) keepLast(await collectWorkspace());
      const running = jobRef.current?.id;
      jobRef.current = null;
      if (running) await api.cancelTask(running);
      setJob(null);
      await useSessionStore.getState().resetWorkspace(false);
      localStorage.removeItem('disco-workspace-v2');
      setMissing([]);
      setError('');
      blank();
      setLast(lastNames());
      setBrowserOpen(true);
    } catch (e) {
      report(e);
    }
  };
  const reopen = async () => {
    const saved = readLast();
    if (!saved) return;
    setBrowserOpen(false);
    try {
      const current = useSessionStore.getState().images.length || missingRef.current.length ? await collectWorkspace() : null;
      const known = saved.layout?.science_revision === LAYOUT_REVISION;
      if (!known) keepPreviousLayout(saved.layout);
      // Preferences are those of today, not those of that session.
      await restore({ ...saved, preferences: undefined, ...(known ? {} : { layout: preset('Explore') }) });
      localStorage.setItem('disco-workspace-v2', JSON.stringify(saved));
      if (current) keepLast(current); else forgetLast();
      setLast(lastNames());
    } catch (e) {
      report(e);
    }
  };
  useEffect(() => {
    const id = setInterval(() => {
      if (useSessionStore.getState().images.length)
        collectWorkspace().catch(() => {});
    }, 10000);
    return () => clearInterval(id);
  }, [collectWorkspace]);
  useEffect(() => {
    const fit = () => fitViewers();
    const exportView = () => setExportOpen(true);
    const noise = async () => {
      const v = activeViewer();
      const s = useSessionStore.getState();
      const target = v?.imageId || s.activeImageId;
      if (!target) return;
      if (target !== s.activeImageId) await s.setActiveImage(target);
      window.dispatchEvent(
        new CustomEvent('disco:show-original', { detail: { imageId: target } }),
      );
      useNoiseStore.getState().setMeasuring(target);
      const r = useRegionsStore.getState(),
        selected = r.regions.find(
          (x) => x.id === r.selectedRegionId && x.image_id === target,
        );
      window.dispatchEvent(
        new CustomEvent('disco:add-widget', {
          detail: { type: 'statistics', focus: true, activeBinding: true },
        }),
      );
      if (!selected) {
        r.setSelectedRegionId(null);
        r.setRegionTool('rectangle');
      }
    };
    window.addEventListener('disco:export-view', exportView);
    window.addEventListener('disco:fit', fit);
    window.addEventListener('disco:measure-rms', noise);
    return () => {
      window.removeEventListener('disco:export-view', exportView);
      window.removeEventListener('disco:fit', fit);
      window.removeEventListener('disco:measure-rms', noise);
    };
  }, [run]);
  const save = async () => {
    try {
      download('disco-workspace.json', await collectWorkspace());
    } catch (e) {
      report(e);
    }
  };
  const restoreFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      await restore(JSON.parse(await f.text()));
    } catch (e) {
      report(e);
    }
  };

  useEffect(() => {
    if (!job) return;
    let live = true;
    const id = setInterval(async () => {
      try {
        const next = await api.task(job.id);
        if (!live) return;
        if (next.status === 'running') {
          setJob(next);
          return;
        }
        clearInterval(id);
        const restoring = jobRef.current?.restoring;
        jobRef.current = null;
        setJob(null);
        if (next.status === 'failed') {
          restoreQueue.current = [];
          throw new Error(next.error);
        }
        if (next.status === 'completed') {
          const store = useSessionStore.getState();
          if (next.kind === 'geometry') {
            const r = next.result,
              patch = {
                incl: r.optimized_incl,
                pa: r.optimized_pa,
                cx: r.optimized_cx,
                cy: r.optimized_cy,
              };
            const row = store.images.find((i) => i.id === next.image_id);
            if (row) {
              const current =
                next.image_id === store.activeImageId
                  ? store.params
                  : row.params;
              const unchanged = ['cx', 'cy', 'pa', 'incl', 'rout'].every(
                (k) => current[k] === next.params[k],
              );
              store.setOptimization(next.image_id, {
                previous: next.params,
                proposed: patch,
                applied: unchanged,
              });
              if (unchanged) store.setImageParams(next.image_id, patch);
            }
          } else {
            store.applyAnalysis(next.image_id, next.result);
            if (!restoring && store.activeImageId === next.image_id)
              window.dispatchEvent(
                new CustomEvent('disco:analysis-complete', {
                  detail: { imageId: next.image_id },
                }),
              );
          }
        }
        const restored = restoreQueue.current.shift();
        if (restored) await run('pipeline', restored);
      } catch (e) {
        clearInterval(id);
        jobRef.current = null;
        setJob(null);
        report(e);
      }
    }, 350);
    return () => {
      live = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id]); // Polling belongs to the task identity, not each progress update.

  useEffect(() => {
    const keydown = (e) => {
      if (
        e.target.closest('input, textarea, select, [contenteditable="true"]') ||
        browserOpen ||
        preferencesTab ||
        layoutsOpen ||
        exportOpen
      )
        return;
      const preferences = usePreferences.getState();
      const keys = preferences.shortcuts;
      const key = e.key.toLowerCase();
      const combo = `${e.altKey ? 'alt+' : ''}${e.shiftKey && key !== '?' ? 'shift+' : ''}${key}`;
      const r = useRegionsStore.getState();
      if (e.metaKey || e.ctrlKey) {
        const selected = r.regions.find((x) => x.id === r.selectedRegionId);
        if ((key === 'z' || key === 'y') && !e.altKey) {
          e.preventDefault();
          if (key === 'y' || e.shiftKey) redo(); else undo();
        }
        if (key === 'c' && selected) {
          regionClipboard.current = structuredClone(selected);
          e.preventDefault();
        }
        if (key === 'v' && regionClipboard.current) {
          r.duplicateRegion(regionClipboard.current);
          e.preventDefault();
        }
        return;
      }
      const action = Object.keys(keys).find((a) => keys[a] === combo);
      if (action) {
        e.preventDefault();
        if (action === 'open' || action === 'append') setBrowserOpen(true);
        else if (action === 'close' && useSessionStore.getState().activeImageId)
          useSessionStore
            .getState()
            .removeImage(useSessionStore.getState().activeImageId)
            .catch(report);
        else if (action === 'export') setExportOpen(true);
        else if (
          action === 'saveImage' &&
          useSessionStore.getState().activeImageId
        )
          setExportOpen(true);
        else if (action === 'freeze')
          preferences.set({ cursorFrozen: !preferences.cursorFrozen });
        else if (action === 'mirror')
          preferences.set({ mirrorCursor: !preferences.mirrorCursor });
        else if (action === 'theme')
          preferences.set({
            theme: preferences.theme === 'dark' ? 'light' : 'dark',
          });
        else if (action === 'help') setPreferences('shortcuts');
        else if (action === 'toggleRegion')
          r.regionTool ? r.setActiveTool('pan') : r.setRegionTool('rectangle');
        else if (action === 'lock') {
          const selected = r.regions.find((x) => x.id === r.selectedRegionId);
          if (selected)
            r.updateRegion(selected.id, { locked: !selected.locked });
        } else if (action === 'unlockAll')
          r.regions.forEach((region) =>
            r.updateRegion(region.id, { locked: false }),
          );
        else if (action === 'fit') window.dispatchEvent(new Event('disco:fit'));
        else if (action === 'pan' || action === 'select') {
          r.setActiveTool(action);
          if (action === 'select') r.setSelectedRegionId(null);
        } else r.setRegionTool(action);
      }
      const selected = r.regions.find((x) => x.id === r.selectedRegionId);
      if (!selected || selected.locked) return;
      if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        r.removeRegion(selected.id);
      }
      const delta = {
        arrowleft: [-1, 0],
        arrowright: [1, 0],
        arrowup: [0, 1],
        arrowdown: [0, -1],
      }[key];
      if (delta) {
        e.preventDefault();
        const [right, up] = delta.map(
          (v) => v * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1),
        );
        // As seen on screen, although the array of a result is turned.
        const step = inverseBasis(right, -up, presentationBasis(selected.grid));
        r.updateRegion(selected.id, moveRegion(selected, step.x, step.y));
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [browserOpen, preferencesTab, layoutsOpen, exportOpen]);

  return (
    <ErrorBoundary>
      <div className="disco-shell">
        <input
          ref={fileRef}
          type="file"
          accept=".fits,.fit,.fts,.gz,.fz"
          multiple
          hidden
          onChange={upload}
        />
        <input
          ref={sessionRef}
          type="file"
          accept=".json"
          hidden
          onChange={restoreFile}
        />
        <header className="disco-appbar">
        <MenuBar
          onOpenFile={() => setBrowserOpen(true)}
          onSaveSession={save}
          onRestoreSession={() => sessionRef.current.click()}
          onReset={newSession}
          last={last}
          onReopen={reopen}
          onPreferences={() => setPreferences('appearance')}
          onShortcuts={() => setPreferences('shortcuts')}
          onLayouts={() => setLayoutsOpen(true)}
          onExport={() => setExportOpen(true)}
        />
        <Toolbar
          onOpenFile={() => setBrowserOpen(true)}
          onExport={() => setExportOpen(true)}
          onPreferences={() => setPreferences('appearance')}
        />
        </header>
        {error && (
          <div className="workspace-error" role="alert">
            {error}
            <Button minimal small icon="cross" onClick={() => setError('')} />
          </div>
        )}
        <DockingWorkspace report={report}
          layoutRef={layoutRef}
          onRun={(kind, target) =>
            run(typeof kind === 'string' ? kind : 'pipeline', target)
          }
          running={job}
        />
        <footer className="workspace-status">
          <span>{loading.image ? 'Opening image…' : filename}</span>
          <span>
            {job
              ? job.stage
              : imageId
                ? 'Continuum · FITS · Read-only source'
                : 'Open an image to begin'}
          </span>
          {job && (
            <>
              <ProgressBar stripes animate />
              <Button
                small
                minimal
                text="Cancel"
                onClick={async () => {
                  restoreQueue.current = [];
                  await api.cancelTask(job.id);
                  jobRef.current = null;
                  setJob(null);
                }}
              />
            </>
          )}
        </footer>
        <FileBrowser
          open={browserOpen}
          onClose={() => setBrowserOpen(false)}
          onOpen={openPath}
          onUpload={() => fileRef.current.click()}
          missing={missing}
          last={last}
          onReopen={reopen}
        />
        {absent && <StoppedNotice stopped={absent === 'stopped'} work={useSessionStore.getState().images.length > 0} />}
        <PreferencesDialog tab={preferencesTab} onTab={setPreferences} onClose={() => setPreferences(null)} />
        <LayoutDialog
          open={layoutsOpen}
          onClose={() => setLayoutsOpen(false)}
          layoutRef={layoutRef}
        />
        <ExportViewDialog
          isOpen={exportOpen}
          onClose={() => setExportOpen(false)}
          onAdvanced={() => {
            setExportOpen(false);
            setFigureOpen(true);
          }}
        />
        <MatplotlibDialog
          isOpen={figureOpen}
          onClose={() => setFigureOpen(false)}
        />
      </div>
    </ErrorBoundary>
  );
}
