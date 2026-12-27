import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, HTMLSelect } from '@blueprintjs/core';
import useRegionsStore from '../state/regions';
import { useWidgetSession, useWidgetRegion } from '../workspace/context';
import { familyOf, measuredProduct, regionOn, regionView } from '../viewer/sharedRegions';
import { download } from '../workspace/download';
import { followCursor, insideImage, pixelScreen, productToSky } from '../viewer/scienceCoords';
import { presentationBasis } from '../viewer/presentation';
import { useViewerFocus, activeViewer, viewerOf } from '../viewer/registry';
import { interaction } from '../viewer/InteractionEngine';
import { registerSampler, sampleCursor, applySamples, decodeCut } from '../viewer/cursorSampler';
import { cursorCut, describeCut, cutFraction, cutPoint, visibleSpan } from '../viewer/cuts';
import { profileLink } from '../viewer/profileLink';
import { mapAxis, formatTick } from '../viewer/plot';
import { productRevision } from '../viewer/analysisState';
import { widgetProduct } from '../workspace/bindings';
import { liveDescriptor } from '../viewer/descriptor';
import { parseWcs } from '../viewer/wcs';
import { cssVar } from '../theme/colors';
import { record } from '../viewer/metrics';
import usePreferences from '../workspace/preferences';
import Chart from '../viewer/Chart';
import ScaleToggle from './ScaleToggle';
import { useLogScale } from '../workspace/preferences';
const LABELS = { data: 'Original', deproj: 'Deprojected', model: 'Model', residuals: 'Residuals', polar: 'Polar' };

export default function SliceProfile({ node, onConfig }) {
  const id = node.getId(), config = node.getConfig() || {}, axis = config.axis || 'x';
  const focusedProduct = useViewerFocus(s => s.product), focusedImage = useViewerFocus(s => s.imageId);
  const metadata = useWidgetSession(s => s.productMetadata), imageId = useWidgetSession(s => s.activeImageId);
  const header = useWidgetSession(s => s.headerInfo), params = useWidgetSession(s => s.params);
  const raster = useWidgetSession(s => s.rasterMeta), analysis = useWidgetSession(s => s.analysis), fallback = useWidgetSession(s => s.viewerEpoch);
  const regionId = useWidgetRegion(), regions = useRegionsStore(s => s.regions);
  const theme = usePreferences(s => s.theme), chartColor = usePreferences(s => s.chartColor), palette = usePreferences(s => s.palette);
  const log = useLogScale('spatial'), logY = useRef(log);
  useLayoutEffect(() => { logY.current = log; }, [log]);
  const chosen = regions.find(r => r.id === regionId), isLine = r => r?.type === 'line' || r?.type === 'polyline';
  // Any other selection keeps the last line on screen.
  const drawn = axis === 'line' ? (isLine(chosen) ? chosen : regions.findLast(isLine)) : chosen;
  const focused = widgetProduct(config, imageId, focusedImage, focusedProduct, metadata);
  const active = axis === 'line' ? measuredProduct(config.product, drawn, imageId, focused, metadata) : focused, home = drawn?.product || 'data';
  // Seen on the polar map, a line of another image bends and breaks at ±180°.
  const product = axis === 'line' && active === 'polar' && home !== 'polar' ? home : active;
  const epoch = productRevision(product, raster, analysis, fallback);
  const descriptor = useMemo(() => liveDescriptor(product, metadata, raster, header, params), [product, metadata, raster, header, params]);
  const wcs = useMemo(() => parseWcs(header), [header]);
  const orientation = descriptor && activeViewer()?.getOrientation?.() || 'original';
  const basis = useMemo(() => presentationBasis(descriptor, orientation), [descriptor, orientation]);
  const unit = String(descriptor?.unit || header?.find(row => row.key === 'BUNIT')?.value || 'unknown units');
  const region = useMemo(() => regionOn(drawn, regionView(imageId, product, header, metadata)), [drawn, imageId, product, header, metadata]);
  const fixed = axis !== 'line' && region?.type === 'point' ? { x: region.cx, y: region.cy } : null;
  const fixedKey = JSON.stringify(fixed), context = `${imageId}:${product}:${epoch}:${axis}:${fixedKey}`;

  const chart = useRef(null), readout = useRef(null), last = useRef(null);
  const [status, setStatus] = useState({ context: null, samples: false, error: '' });

  const sameZoom = usePreferences(s => s.profileZoom), centred = usePreferences(s => s.profileCentre), setPreference = usePreferences(s => s.set);
  const at = useRef(null), member = useRef(null);
  useEffect(() => {
    if (axis === 'line' || !chart.current) return;
    const view = chart.current, self = {
      range: view.range, busy: view.busy, look: view.look, reset: view.reset,
      length: () => { const cut = last.current?.live && last.current.segments[0]; return cut ? cut.sky?.arcsec ?? cut.length : 0; },
      centre: () => at.current,
    };
    member.current = self;
    const leave = profileLink.join(self), unwatch = view.watch(() => profileLink.settle(self));
    return () => { member.current = null; unwatch(); leave(); };
  }, [axis, !!imageId, product === 'polar', !!descriptor?.disk, status.error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { profileLink.setModes({ zoom: sameZoom, centre: centred }); }, [sameZoom, centred]);
  const link = patch => {
    const next = { zoom: sameZoom, centre: centred, ...patch };
    // The profile whose button was pressed sets the width.
    profileLink.setModes(next, patch.zoom ? member.current : null);
    setPreference({ profileZoom: next.zoom, profileCentre: next.centre });
  };

  const field = useRef(() => [0, 1]);
  useLayoutEffect(() => {
    field.current = cut => {
      const scene = axis === 'line' ? null : viewerOf(imageId, product)?.getScene();
      if (!scene?.view || !(scene.plot?.width > 0)) return [0, 1];
      const at = p => pixelScreen(p.x, p.y, scene.view, scene.meta.height);
      return visibleSpan(at(cut.a), at(cut.b), scene.plot, axis === 'x');
    };
  }, [axis, imageId, product]);

  const show = useCallback((segments, values, value) => {
    const n = values.length, x = new Float64Array(n), first = segments[0];
    // A drawn line is read along its length; cuts at the cursor, by coordinate.
    const live = segments.length === 1 && (first.pixel || (axis !== 'line' || first.sky?.polar ? first.sky : null));
    if (live) for (let i = 0; i < n; i++) x[i] = i / (n - 1);
    else {
      // Polylines use cumulative distance; shared vertices are not repeated.
      let k = 0, base = 0;
      for (const [j, s] of segments.entries()) {
        const length = s.sky?.arcsec ?? s.length;
        for (let i = j ? 1 : 0; i < s.samples; i++) x[k++] = base + length * i / (s.samples - 1);
        base += length;
      }
    }
    last.current = { context, segments, x, values, value, live };
    chart.current?.update({
      identity: `${context}:${live ? 'axis' : 'distance'}`,
      logY: logY.current,
      // Cuts at the cursor open on the field their image is showing.
      xRange: live ? field.current(first) : null,
      xFull: live && axis !== 'line' ? [0, 1] : null,
      series: [{ x, y: values, color: cssVar('--disco-chart-1'), width: 1.25 }],
      bottomAxis: live ? { ...(first.pixel || first.sky), scale: [0, 1] } : {},
      topAxis: live && first.pixel && first.sky ? { ...first.sky, scale: [0, 1] } : null,
      xLabel: live ? (first.pixel || first.sky).label : `Distance along cut (${first.sky ? 'arcsec' : 'pixel'})`,
      yLabel: unit,
    });
    if (member.current) profileLink.settle(member.current);
  }, [context, unit, axis]);

  const clear = useCallback(() => {
    if (!last.current || last.current.context === context) return;
    last.current = null;
    chart.current?.update({ identity: context, series: [], xLabel: '', yLabel: unit });
    chart.current?.setCursor(null);
  }, [context, unit]);

  const locate = useCallback(position => {
    if (!descriptor?.disk || product === 'polar') return null;
    if (fixedKey !== 'null') return JSON.parse(fixedKey);
    const centre = { x: (descriptor.width - 1) / 2, y: (descriptor.height - 1) / 2 };
    if (!position) return centre;
    return followCursor(position, imageId, product, descriptor, wcs);
  }, [descriptor, product, imageId, wcs, fixedKey]);

  useEffect(() => {
    if (axis === 'line' || !imageId || !descriptor || product === 'polar') return;
    const consumer = {
      id: `profile:${id}`,
      request: position => {
        const p = locate(position), cut = p && cursorCut(axis, p, descriptor, basis, wcs);
        return cut && { image_id: imageId, product, x: p.x, y: p.y, cuts: [cut.request], cut, inputTime: position?.inputTime };
      },
      accept: (sample, item) => {
        show([item.cut], decodeCut(sample.cuts[0]), sample.value);
        setStatus(s => s.context === context && s.samples && !s.error ? s : { context, samples: true, error: '' });
        if (item.inputTime) record('profile_update_latency', performance.now() - item.inputTime);
      },
    };
    const unregister = registerSampler(consumer.id, consumer);
    const follow = position => {
      const p = locate(position), cut = last.current?.segments[0];
      // The hairline follows the pointer locally; only its curve waits for data.
      at.current = p && cut && last.current.context === context ? cutFraction(cut, p) : null;
      chart.current?.setCursor(at.current);
      if (member.current) profileLink.settle(member.current);
      if (readout.current) readout.current.textContent = p ? describeCursor(p, cursorCut(axis, p, descriptor, basis, wcs), axis) : 'Cursor: —';
    };
    // A curve must never outlive its image, product or run.
    clear();
    const abort = new AbortController(), latest = interaction.latest.get('cursor') || null;
    // A pointer left on a distant image would give this one no cut at all.
    const position = insideImage(locate(latest), descriptor) ? latest : null;
    sampleCursor(position, abort.signal).then(callbacks => {
      if (abort.signal.aborted) return;
      applySamples(callbacks);
      follow(position);
    }).catch(error => {
      if (!abort.signal.aborted) setStatus({ context, samples: false, error: error.detail || error.message });
    });
    const unsubscribe = interaction.subscribe('cursor', follow);
    return () => { abort.abort(); unsubscribe(); unregister(); };
  }, [axis, imageId, descriptor, product, basis, wcs, locate, show, clear, context, id]);

  useEffect(() => {
    if (axis === 'line') return;
    let shown = '', timer = 0, painted = 0;
    const follow = () => {
      timer = 0;
      painted = performance.now();
      const l = last.current;
      if (l?.context !== context || !l.live) return;
      const span = field.current(l.segments[0]).join();
      if (span !== shown) { shown = span; show(l.segments, l.values, l.value); }
    };
    // The image leads while it moves; the profiles catch up at 20 frames a second.
    const unsubscribe = interaction.subscribe('field', () => { timer ||= setTimeout(follow, Math.max(0, 50 - (performance.now() - painted))); });
    return () => { unsubscribe(); clearTimeout(timer); };
  }, [axis, context, show]);

  // The pointer on a line profile moves the common cursor along that line.
  const before = useRef(undefined);
  const trace = u => {
    const l = last.current, sharing = usePreferences.getState();
    if (axis !== 'line' || !descriptor?.disk || !sharing.cursor || sharing.cursorFrozen) return;
    const p = u === null ? null : l?.context === context && cutPoint(l.segments, u, l.live);
    if (p) {
      const sky = productToSky(p.x, p.y, descriptor, wcs);
      if (!sky) return;
      if (before.current === undefined) before.current = interaction.latest.get('cursor') || null;
      const position = { imageId, instanceId: `line:${id}`, product, epoch, traced: true, inputTime: performance.now(), disk: descriptor.disk, ...sky, ...p };
      interaction.cursor(position, signal => sampleCursor(position, signal), applySamples);
    } else if (before.current !== undefined) {
      // Leaving the chart puts the cursor back where it was.
      const position = before.current;
      before.current = undefined;
      if (position) interaction.cursor(position, signal => sampleCursor(position, signal), applySamples);
      else { interaction.cancelSampling(); interaction.publish('cursor', null); }
    }
  };

  const points = axis !== 'line' ? null : region?.points || (region?.type === 'line' ? [{ x: region.x0, y: region.y0 }, { x: region.x1, y: region.y1 }] : null);
  const pointsKey = JSON.stringify(points);
  useEffect(() => {
    const vertices = JSON.parse(pointsKey);
    clear();
    if (!vertices || vertices.length < 2 || !imageId || !descriptor) return;
    const segments = vertices.slice(1, 65).map((b, i) => describeCut(vertices[i], b, descriptor, wcs));
    const consumer = {
      id: `line:${id}`,
      request: position => position ? null : { image_id: imageId, product, cuts: segments.map(s => s.request) },
      accept: sample => {
        const parts = sample.cuts.map(decodeCut), total = parts.reduce((n, p) => n + p.length, 0) - parts.length + 1;
        const values = new Float32Array(total);
        let k = 0;
        parts.forEach((part, i) => { const tail = i ? part.subarray(1) : part; values.set(tail, k); k += tail.length; });
        show(segments, values, null);
        setStatus({ context, samples: true, error: '' });
      },
    };
    const unregister = registerSampler(consumer.id, consumer), abort = new AbortController();
    const timer = setTimeout(() => sampleCursor(null, abort.signal).then(applySamples).catch(error => {
      if (!abort.signal.aborted) setStatus({ context, samples: false, error: error.detail || error.message });
    }), 40);
    chart.current?.setCursor(null);
    return () => { clearTimeout(timer); abort.abort(); unregister(); };
  }, [pointsKey, imageId, descriptor, wcs, product, show, clear, context, id]);

  useEffect(() => {
    const l = last.current;
    if (l?.context === context) show(l.segments, l.values, l.value);
    // Repaint the retained curve after a change of colour or scale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, chartColor, palette, log]);

  const describe = i => {
    const l = last.current;
    if (!l) return '';
    const value = `${formatTick(l.values[i]) || 'no data'} ${unit}`;
    if (!l.live) return `Data: ${formatTick(l.x[i])}, ${value}`;
    const cut = l.segments[0], parts = [cut.pixel && `${cut.pixel.short} ${Math.round(mapAxis(cut.pixel, l.x[i]))} px`, cut.sky && `${cut.sky.short} ${mapAxis(cut.sky, l.x[i]).toFixed(4)}${cut.sky.unit || '″'}`];
    return `Data: ${parts.filter(Boolean).join(', ')}, ${value}`;
  };
  const exportCsv = () => {
    const l = last.current, cut = l.segments[0];
    const column = l.live ? cut.sky?.polar ? (cut.sky.unit === '°' ? 'azimuth_deg' : 'radius_arcsec') : cut.sky ? 'offset_arcsec' : 'offset_pixel' : cut.sky ? 'distance_arcsec' : 'distance_pixel';
    const at = i => l.live ? mapAxis(cut.sky || cut.pixel, l.x[i]) : l.x[i];
    const pixel = l.live && cut.pixel;
    download(`${axis}-profile.csv`, `${pixel ? `${axis}_pixel,` : ''}${column},intensity_${unit}\n` + Array.from(l.values, (v, i) =>
      `${pixel ? `${Math.round(mapAxis(cut.pixel, l.x[i]))},` : ''}${at(i)},${Number.isFinite(v) ? v : ''}`).join('\n'), 'text/csv');
  };
  const message = !imageId ? 'Open an image to inspect a live cursor profile.'
    : product === 'polar' && axis !== 'line' ? 'Cuts at the cursor follow East and North. Draw a line on the polar map to see its profile.'
    : axis === 'line' && !points ? 'Draw a line on any image (toolbar, or press -) to see its profile.'
    : status.error || (!descriptor?.disk && axis !== 'line' ? 'This image has no usable pixel scale.' : '');
  return (
    <div className="spatial-profile">
      <div className="profile-tools">
        <label>Image<HTMLSelect aria-label="Profile image" value={config.product || ''} onChange={e => onConfig({ product: e.target.value || null })}>
          <option value="">Active ({LABELS[product]})</option>
          {['data', 'deproj', 'model', 'residuals', ...(axis === 'line' && familyOf(home) === 'polar' ? ['polar'] : [])].map(p => <option key={p} value={p} disabled={p !== 'data' && !metadata?.[p]}>{LABELS[p]}</option>)}
        </HTMLSelect></label>
        <label>Cut<HTMLSelect aria-label="Profile axis" value={axis} options={[{ value: 'x', label: 'X at cursor' }, { value: 'y', label: 'Y at cursor' }, { value: 'line', label: 'Line / polyline' }]} onChange={e => onConfig({ axis: e.target.value })} /></label>
        <ScaleToggle chart="spatial" />
        <span className="profile-zoom">
          <Button minimal small icon="zoom-in" title={axis === 'line' ? 'Zoom in' : 'Zoom in on the cursor'} disabled={!!message} onClick={() => chart.current?.zoom(0.5)} />
          <Button minimal small icon="zoom-out" title="Zoom out" disabled={!!message} onClick={() => chart.current?.zoom(2)} />
          <Button minimal small icon="zoom-to-fit" title={axis === 'line' ? 'Fit the whole profile (double click)' : 'Same field as the image (double click)'} disabled={!!message} onClick={() => chart.current?.reset()} />
          {axis !== 'line' && <>
            <Button minimal small icon="equals" active={sameZoom} aria-pressed={sameZoom} aria-label="Same zoom in X and Y" title="Same zoom in the X and Y profiles" disabled={!!message} onClick={() => link({ zoom: !sameZoom })} />
            <Button minimal small icon="locate" active={centred} aria-pressed={centred} aria-label="Keep the cursor centred" title="Keep the cursor, or the selected point, in the middle of both profiles" disabled={!!message} onClick={() => link({ centre: !centred })} />
          </>}
        </span>
        <Button minimal small icon="export" title="Export profile CSV" disabled={!status.samples || status.context !== context} onClick={exportCsv} />
      </div>
      {message ? <p className="widget-message" role={status.error ? 'alert' : undefined}>{message}</p> : (
        <Chart handle={chart} label={`${axis.toUpperCase()} spatial profile`} describe={describe} onHover={axis === 'line' ? trace : undefined} />
      )}
      {!message && axis !== 'line' && <div className="chart-readout" ref={readout}>Cursor: —</div>}
    </div>
  );
}
function describeCursor(p, cut, axis) {
  if (!cut) return 'Cursor: outside image';
  const t = cutFraction(cut, p);
  return `Cursor: ${[cut.pixel && `${axis.toUpperCase()} ${Math.round(mapAxis(cut.pixel, t))} px`, cut.sky && `${cut.sky.short} ${mapAxis(cut.sky, t).toFixed(4)}″`].filter(Boolean).join(', ')}`;
}
