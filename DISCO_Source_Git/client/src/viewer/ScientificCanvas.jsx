import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RasterEngine } from './RasterEngine';
import { interaction } from './InteractionEngine';
import { presentationBasis, basisPoint, uprightClip } from './presentation';
import { parseWcs } from './wcs';
import { pixelScreen, screenPixel, productToSky, skyToProduct, diskToSky, rebaseOffsets, followCursor, insideImage } from './scienceCoords';
import RadiusRing from './RadiusRing';
import { sampleCursor, applySamples } from './cursorSampler';
import useSessionStore from '../state/session';
import useViewportStore from '../state/viewport';
import usePreferences from '../workspace/preferences';
import useRegionsStore from '../state/regions';
import OverlayLayer from './OverlayLayer';
import DiskEllipse from './DiskEllipse';
import ViewerToolbar from './ViewerToolbar';
import ColorbarLayer from './ColorbarLayer';
import AxisLayer from './AxisLayer';
import { AXES_DEFAULTS, plotLayout, axisValues } from './axes';
import { cameraTransform, transformCamera, visibleCamera, zoomTransform, fitCamera, fitImageCamera, visibleBounds, captureCamera, restoreCamera } from './camera';
import useMatching, { isMatched } from '../state/matching';
import { registerViewer, focusViewer, fitViewers, linkedField } from './registry';
import { record } from './metrics';
import { cssVar } from '../theme/colors';
import ContinuumOverlays from './ContinuumOverlays';
import { appearsOn, regionOn, regionView } from './sharedRegions';
import { screenMatrix, placePath } from './contourPaths';
/** A released image neither follows the shared cursor nor moves it. */
const isFree = p => !isMatched(useMatching.getState().free, p.imageId, p.product);
export default function ScientificCanvas({
  imageId,
  product = 'data',
  headerInfo,
  params,
  epoch,
  viz,
  descriptor,
  onMeta,
  setParams,
  showGeometry,
  linked = true,
  instanceId,
  coordinates = 'offsets',
  presentation,
  onSettings,
  onExport,
  onPresentation,
  onCameraChange
}) {
  const host = useRef(null),
    canvas = useRef(null),
    engine = useRef(null),
    cursorPath = useRef(null),
    cursorPosition = useRef(null),
    measuredCursorSequence = useRef(null),
    markerRef = useRef(null),
    loadToken = useRef(0),
    placed = useRef(null),
    drag = useRef(null);
  const [size, setSize] = useState({
      width: 0,
      height: 0
    }),
    [camera, setCamera] = useState({
      cx: 0,
      cy: 0,
      k: 1
    }),
    [state, setState] = useState({}),
    [shared, setShared] = useState(false);
  const stateRef = useRef(state),
    viewRef = useRef(null),
    cameraRef = useRef(camera),
    runtime = useRef({}),
    toolbar = useRef({}),
    lastPlot = useRef(null),
    cameraFrame = useRef(null),
    pendingCamera = useRef(null),
    lastFrame = useRef(0),
    contourPaths = useRef({revision:null,paths:[]});
  stateRef.current = state;
  cameraRef.current = camera;
  const identity = `${imageId}:${product}:${epoch}`;
  const ready = state.ready && state.identity === identity;
  const wcs = useMemo(() => parseWcs(headerInfo), [headerInfo]);
  const pref = usePreferences();
  const regionTool = useRegionsStore(s => s.regionTool),
    activeTool = useRegionsStore(s => s.activeTool);
  const meta = descriptor || state.meta?.descriptor;
  const width = meta?.width || state.meta?.full_width || 0,
    height = meta?.height || state.meta?.full_height || 0;
  const settings = useMemo(() => ({
    ...AXES_DEFAULTS,
    coordinates,
    ...presentation
  }), [coordinates, presentation]);
  const polar = meta?.frame === 'polar', room = plotLayout(size, settings, viz.showAxes, viz.showColorbar);
  // A polar map has no common unit for its axes, so it fills the panel.
  const stretch = polar && width && height ? (room.height / height) / (room.width / width) : null;
  const basis = useMemo(() => stretch ? [1, 0, 0, -stretch] : presentationBasis(meta, settings.orientation), [meta, settings.orientation, stretch]);
  const [measureContext] = useState(() => document.createElement('canvas').getContext('2d'));
  const measure = useCallback((text, font) => {
    const ctx = measureContext;
    ctx.font = `${font}px "Inter Variable", Inter, sans-serif`;
    return ctx.measureText(text).width;
  }, [measureContext]);
  const stats = state.meta?.stats, limits = useMemo(() => viz.limitsFromStats(stats), [viz, stats]);
  const plot = useMemo(() => {
    const base = plotLayout(size, settings, viz.showAxes, viz.showColorbar, measure, {unit:meta?.unit});
    if (!meta) return base;
    const scene = axisValues({
      meta,
      wcs,
      view: cameraTransform(camera, base, height, basis),
      height,
      plot: base,
      settings
    });
    const next = plotLayout(size, settings, viz.showAxes, viz.showColorbar, measure, {
      unit: meta.unit,
      axes: scene.labels
    });
    // The same object while its numbers do not change: panning keeps the frame.
    if (JSON.stringify(next) !== JSON.stringify(lastPlot.current)) lastPlot.current = next;
    return lastPlot.current;
  }, [size, settings, viz.showAxes, viz.showColorbar, measure, meta, wcs, camera, height, basis]);
  const view = cameraTransform(camera, plot, height, basis);
  viewRef.current = view;
  const clip = uprightClip(meta, view, params.rout);
  // Nothing can be framed before the panel has a size.
  const roomy = plot.width > 32 && plot.height > 32;
  const source = product === 'data', drawing = source && regionTool === 'disk',
    viewKey = `science:${instanceId}:${imageId}:${product}`;
  const persistCamera = useCallback(c => useViewportStore.getState().setCamera(viewKey, captureCamera(c, meta, wcs, epoch)), [viewKey, meta, wcs, epoch]);
  const initialCamera = useCallback(() => {
    if (polar) return { cx: (width - 1) / 2, cy: (height - 1) / 2, k: plot.width / width };
    if (!meta?.disk || meta.frame === 'polar') return fitCamera(width, height, plot);
    const disk = meta.disk,
      radius = params.rout || disk.rout;
    if (!(radius > 0)) return fitCamera(width, height, plot);
    const points = Array.from({
      length: 128
    }, (_, i) => {
      const angle = i * Math.PI / 64;
      const sky = diskToSky(radius * Math.cos(angle), radius * Math.sin(angle), disk);
      const p = skyToProduct(sky.east, sky.north, meta, wcs);
      return p && basisPoint(p.x, p.y, basis);
    }).filter(Boolean);
    if (!points.length) return fitCamera(width, height, plot);
    const dx = Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x));
    const dy = Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y));
    const center = skyToProduct(0, 0, meta, wcs);
    return {
      cx: center.x,
      cy: center.y,
      k: Math.max(.00001, Math.min(plot.width / (dx * 1.06), plot.height / (dy * 1.06)))
    };
  }, [width, height, plot, meta, params.rout, basis, wcs, polar]);
  const fit = useCallback(angularScale => {
    if (!width || !height) return;
    const c = initialCamera();
    if (Number.isFinite(angularScale) && meta?.pixel_scale) c.k = angularScale * meta.pixel_scale;
    cameraRef.current = c;
    setCamera(c);
    persistCamera(c);
  }, [width, height, initialCamera, meta, persistCamera]);
  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      const r = entries[0].contentRect;
      setSize({
        width: Math.floor(r.width),
        height: Math.floor(r.height)
      });
    });
    observer.observe(host.current);
    const fontReady = () => setSize(s => ({
      ...s
    }));
    document.fonts?.addEventListener('loadingdone', fontReady);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', fontReady);
    };
  }, []);
  useEffect(() => {
    try {
      engine.current = new RasterEngine(canvas.current);
    } catch (e) {
      queueMicrotask(() => setState({
        error: 'WebGL2 is required: ' + e.message
      }));
    }
    return () => engine.current?.destroy();
  }, []);
  useEffect(() => {
    let alive = true;
    const token = ++loadToken.current;
    queueMicrotask(async () => {
      if (!alive || !engine.current) return;
      setState(imageId ? {
        loading: true
      } : {});
      try {
        const metadata = await engine.current.load(imageId, product, usePreferences.getState());
        if (alive && metadata) {
          setState({
            meta: metadata,
            ready: true,
            token,
            identity
          });
          onMeta?.(metadata);
        }
      } catch (e) {
        if (alive && e.name !== 'AbortError') setState({
          error: e.detail || e.message
        });
      }
    });
    return () => {
      alive = false;
      engine.current?.unload();
      interaction.invalidate(instanceId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageId, product, epoch]);
  const fieldCamera = field => {
    const sky = rebaseOffsets(field.east, field.north, field.disk, meta.disk),
      p = skyToProduct(sky.east, sky.north, meta, wcs);
    return p ? { cx: p.x, cy: p.y, k: meta.pixel_scale / field.scale } : null;
  };
  useEffect(() => {
    if (!ready || !roomy || placed.current === identity) return;
    const saved = useViewportStore.getState().cameras?.[viewKey];
    // Another open view of this image decides the field: a comparison must
    // never start at two different angular scales.
    const field = linked && meta?.disk && meta.frame !== 'polar' ? linkedField(instanceId, imageId) : null;
    // Panels of different sizes each show the whole disk rather than crop it.
    const shared = field && fieldCamera(field), whole = initialCamera(), joined = shared && !(field.whole && shared.k > whole.k * 1.05) ? shared : field && whole;
    const restored = joined || !polar && visibleCamera(restoreCamera(saved, meta, wcs, epoch), width, height) || initialCamera();
    cameraRef.current = restored;
    placed.current = identity;
    setCamera(restored);
    persistCamera(restored);
    // A resize only changes the camera transform, never centre or scale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.token, ready, viewKey, roomy]);
  const polarWidth = useRef(0);
  useLayoutEffect(() => {
    const before = polarWidth.current;
    polarWidth.current = polar ? plot.width : 0;
    if (polar && before && before !== plot.width) setCamera(c => (cameraRef.current = { ...c, k: c.k * plot.width / before }));
  }, [polar, plot.width]);
  useEffect(() => () => {
    if (cameraFrame.current) cancelAnimationFrame(cameraFrame.current);
  }, []);
  useEffect(() => {
    engine.current?.present({
      plot,
      view,
      viz,
      limits,
      clip,
      background: cssVar('--disco-viewer-bg')
    });
  }, [plot, view, viz, limits, clip, ready, pref.theme, pref.palette]);
  const commitCamera = current => {
    cameraRef.current = current;
    setCamera(current);
    persistCamera(current);
    onCameraChange?.(current);
    if (linked && meta?.disk && meta.frame !== 'polar') {
      const sky = productToSky(current.cx, current.cy, meta, wcs);
      if (sky) interaction.publish('camera', {
        imageId,
        instanceId,
        ...sky,
        disk: meta.disk,
        scale: meta.pixel_scale / current.k
      });
    }
  };
  const publish = next => {
    pendingCamera.current = transformCamera({...next,basis}, plot, height);
    if (cameraFrame.current) return;
    cameraFrame.current = requestAnimationFrame(() => {
      cameraFrame.current = null;
      const current = pendingCamera.current;
      pendingCamera.current = null;
      commitCamera(current);
      const now = performance.now();
      if (lastFrame.current && now - lastFrame.current < 250) record('pointer_camera_interval', now - lastFrame.current);
      lastFrame.current = now;
    });
  };
  useEffect(() => {
    const receive = d => {
      if (!d || !linked || d.instanceId === instanceId || d.imageId !== imageId && !(Number.isFinite(d.disk?.ra_deg) && Number.isFinite(meta?.disk?.ra_deg)) || !meta?.disk || meta.frame === 'polar') return;
      const sky = rebaseOffsets(d.east, d.north, d.disk, meta.disk),
        p = skyToProduct(sky.east, sky.north, meta, wcs);
      if (!p || d.imageId !== imageId && (p.x < 0 || p.y < 0 || p.x >= width || p.y >= height)) return;
      const k = meta.pixel_scale / d.scale;
      setShared(true);
      const next = {
        cx: p.x,
        cy: p.y,
        k
      };
      cameraRef.current = next;
      setCamera(next);
      persistCamera(next);
    };
    return interaction.subscribe('camera', receive);
  }, [linked, instanceId, imageId, meta, wcs, plot.width, plot.height, height, viewKey, persistCamera, width]);
  // Profiles follow the field on display; they read it from the registry.
  useEffect(() => { if (ready) interaction.publish('field', { instanceId }); }, [ready, instanceId, imageId, product, view.k, view.x, view.y, plot.width, plot.height]);
  // An image matched again joins the field the others are showing.
  const wasLinked = useRef(linked);
  useEffect(() => {
    const joins = linked && !wasLinked.current;
    wasLinked.current = linked;
    const field = joins && ready && meta?.disk && !polar ? linkedField(instanceId, imageId) : null, next = field && fieldCamera(field);
    if (!next) return;
    cameraRef.current = next;
    setCamera(next);
    persistCamera(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked]);
  const zoom = (factor, x = plot.width / 2, y = plot.height / 2) => {
    const t = cameraTransform(pendingCamera.current || cameraRef.current, plot, height, basis);
    publish(zoomTransform(t,factor,x,y));
  };
  const inspect = (x, y) => {
    if (!imageId || pref.cursorFrozen || !pref.cursor || !meta?.disk) return;
    const p = screenPixel(x, y, viewRef.current, height),
      sky = productToSky(p.x, p.y, meta, wcs);
    if (!sky) return;
    const position = {
      imageId,
      instanceId,
      product,
      epoch,
      inputTime: performance.now(),
      disk: meta.disk,
      ...sky,
      x: p.x,
      y: p.y
    };
    interaction.cursor(position, signal => sampleCursor(position, signal), applySamples);
  };
  const pointer = e => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top
    };
  };
  const wheel = e => {
    const event = e.evt || e;
    event.preventDefault();
    const r = host.current.getBoundingClientRect();
    zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - r.left - plot.left, event.clientY - r.top - plot.top);
  };
  const nativeTransform = basis ? view : {
    ...view,
    x: view.x + 0.5 * view.k,
    y: view.y - 0.5 * view.k
  };
  const drawCursor = useCallback(position => {
    cursorPosition.current = position;
    let marker = null;
    if (position && pref.cursor && (position.instanceId === instanceId || position.traced && position.imageId === imageId || linked && !isFree(position) && pref.mirrorCursor)) {
      const p = followCursor(position, imageId, product, meta, wcs);
      if (insideImage(p, meta)) marker = pixelScreen(p.x, p.y, viewRef.current, height);
    }
    markerRef.current = marker;
    const node = cursorPath.current;
    if (node) {
      // A composited transform: moving the cross never repaints the image.
      node.style.visibility = marker ? 'visible' : 'hidden';
      node.classList.toggle('traced', !!position?.traced);
      if (marker) node.style.transform = `translate(${marker.x}px, ${marker.y}px)`;
    }
    if (marker && Number.isFinite(position.inputTime) && measuredCursorSequence.current !== position.sequence) {
      measuredCursorSequence.current = position.sequence;
      record(position.instanceId === instanceId ? 'cursor_dom_latency' : 'mirrored_cursor_dom_latency', performance.now() - position.inputTime);
    }
  }, [meta, pref.cursor, pref.mirrorCursor, instanceId, imageId, product, wcs, height, linked]);
  useEffect(() => interaction.subscribe('cursor', drawCursor), [drawCursor]);
  useEffect(() => {
    drawCursor(cursorPosition.current);
  }, [drawCursor, camera]);
  Object.assign(runtime.current, {
    imageId,
    product,
    revision: epoch,
    linked,
    fit,
    fitImage: () => {
      const next = polar ? initialCamera() : fitImageCamera(width, height, plot, basis);
      cameraRef.current = next;
      setCamera(next);
      persistCamera(next);
    },
    ready: ready && plot.width > 32 && plot.height > 32,
    fitScale: () => initialCamera().k / (meta?.pixel_scale || 1),
    getCamera: () => cameraRef.current,
    getOrientation: () => settings.orientation,
    getField: () => {
      // Ready pixels are not a field yet: the first camera is set one effect later.
      if (placed.current !== identity) return null;
      const c = cameraRef.current, sky = meta?.disk && productToSky(c.cx, c.cy, meta, wcs);
      return sky ? { ...sky, disk: meta.disk, scale: meta.pixel_scale / c.k } : null;
    },
    getResources: () => engine.current?.resources(),
    getScene: () => ({
      meta,
      wcs,
      view: viewRef.current,
      plot
    }),
    setCamera: patch => commitCamera({
      ...cameraRef.current,
      ...patch
    }),
    snapshot: () => {
      if (!ready || !stateRef.current.ready) throw new Error('Wait for the image to finish loading.');
      return {
        image_id: imageId,
        filename: useSessionStore.getState().images.find(i => i.id === imageId)?.filename || imageId,
        product,
        source_revision: state.meta.source_revision,
        run_id: meta?.run_id || null,
        scope: 'visible',
        bounds: visibleBounds(cameraRef.current, plot, width, height, basis),
        meta: structuredClone(meta),
        header: structuredClone(headerInfo),
        params: structuredClone(params),
        settings: {
          ...settings
        },
        viz: JSON.parse(JSON.stringify(viz)),
        limits: {
          ...limits
        },
        camera: {
          ...cameraRef.current
        },
        view: cameraTransform(cameraRef.current, plot, height, basis),
        size: {
          ...size
        },
        plot: {
          ...plot
        },
        regions: structuredClone(useRegionsStore.getState().regions.filter(r => appearsOn(r, imageId, product)).map(r => regionOn(r, regionView(imageId, product, headerInfo, { ...(useSessionStore.getState().activeImageId === imageId ? useSessionStore.getState().productMetadata : {}), ...(source ? {} : { [product]: meta }) }))).filter(Boolean)),
        geometry: showGeometry,
        contourPaths: contourPaths.current.revision===epoch?contourPaths.current.paths.map(d => placePath(d, screenMatrix(viewRef.current, height))):[],
        marker: markerRef.current ? screenPixel(markerRef.current.x, markerRef.current.y, view, height) : null,
        prefs: {
          beam: pref.beam,
          geometry: showGeometry
        },
        dark: document.body.classList.contains('bp6-dark'),
        background: getComputedStyle(host.current).getPropertyValue('--disco-bg-panel').trim(),
        viewerBackground: getComputedStyle(host.current).getPropertyValue('--disco-viewer-bg').trim(),
        textColor: getComputedStyle(host.current).getPropertyValue('--disco-wcs-axis').trim()
      };
    }
  });
  toolbar.current = {
    pan: () => useRegionsStore.getState().setActiveTool('pan'),
    zoom: factor => zoom(factor),
    native: () => zoom(1 / cameraRef.current.k),
    fitDisk: () => { focusViewer(instanceId); fitViewers(); },
    fitImage: () => { runtime.current.fitImage(); commitCamera(cameraRef.current); },
    axes: () => onPresentation?.({ coordinates: settings.coordinates === 'sky' ? 'offsets' : 'sky' }),
    grid: () => onPresentation?.({ showGrid: !settings.showGrid }),
    settings: () => onSettings?.(),
    exportView: () => { focusViewer(instanceId); onExport?.(); },
  };
  useEffect(() => registerViewer(instanceId, runtime.current), [instanceId, imageId, product]);
  return <div className="scientific-canvas" ref={host} onPointerDownCapture={() => focusViewer(instanceId)}>
      {!imageId ? <div className="science-empty">Open a FITS image to begin</div> : state.error ? <div className="science-empty" role="alert">
          {state.error}
        </div> : !ready ? <div className="science-empty">Loading image…</div> : null}
      {/* Keep the WebGL canvas mounted across loading and image changes. */}
      <div className="science-plot" onPointerMoveCapture={e => {
      if (!drag.current) {
        const p = pointer(e);
        inspect(p.x, p.y);
      }
    }} style={{
      left: plot.left,
      top: plot.top,
      width: plot.width,
      height: plot.height,
      visibility: ready ? 'visible' : 'hidden'
    }}>
        <canvas ref={canvas} style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none'
      }} />
        {ready ? <OverlayLayer imageId={imageId} product={product} meta={meta} width={plot.width} height={plot.height} transform={nativeTransform} imgW={width} imgH={height} interactive onWheel={wheel} onPanMove={(dx, dy) => {
        // Konva reports total displacement from the drag origin, even though
        // the stage position is reset after each event to keep regions aligned.
        const a = drag.current?.view || viewRef.current;
        if (!drag.current) drag.current = {view:a};
        publish({...a,x:a.x+dx,y:a.y+dy});
      }} onPanEnd={() => {
        drag.current = null;
        if (!cameraFrame.current) publish(viewRef.current);
      }} screenToImage={(x, y) => screenPixel(x, y, viewRef.current, height)} /> : null}
        {ready && pref.cursor && !isFree({ imageId, product }) && <RadiusRing {...{ imageId, meta, wcs, view, height }} follows={!!linked && pref.mirrorCursor} />}
        <div ref={cursorPath} className="science-cross" />
        {ready && <ContinuumOverlays {...{
        imageId,
        product,
        headerInfo,
        imgW: width,
        imgH: height,
        transform: nativeTransform,
        view,
        clip,
        bounds: roomy ? visibleBounds(camera, plot, width, height, basis) : null,
        viz,
        meta
      }} width={plot.width} height={plot.height} revision={epoch} sourceRevision={state.meta?.source_revision} sourceFileRevision={state.meta?.source_file_revision} showBeam={settings.beam} showGrid={false} onContourScene={paths => {
        contourPaths.current = {paths,revision:epoch};
      }} />}
        {ready && source && (showGeometry || drawing) && <DiskEllipse {...{ meta, wcs, view, height, plot, params, setParams, drawing }} axes={pref.diskAxes !== false} onDrawn={() => useRegionsStore.getState().setActiveTool('pan')} onWheel={wheel} />}
        <ViewerToolbar actions={toolbar} panning={activeTool !== 'region'} sky={source && !!wcs} celestial={settings.coordinates === 'sky'} grid={!!settings.showGrid} />

      </div>
      {ready && roomy && meta && <AxisLayer {...{
      meta,
      wcs,
      view,
      height,
      plot,
      params,
      settings
    }} axesVisible={viz.showAxes} />}
      {ready && viz.showColorbar && <ColorbarLayer {...{
      size,
      plot,
      settings,
      viz,
      limits
    }} unit={meta?.unit} id={'bar-' + instanceId.replace(/[^a-z0-9]/gi, '')} />}
      {ready && polar && plot.width > 420 && <span className="science-axis-note">
          0° = +major; positive towards +minor
        </span>}
      {shared && <span className="sr-only">Matched to another view</span>}
    </div>;
}
