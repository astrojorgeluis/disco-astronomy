import React, { useEffect, useMemo, useRef, useState } from 'react';
import { axisOf, outline, pullMajor, pullMinor } from './diskHandles';
import { pixelScreen, productToSky, screenPixel, skyToProduct } from './scienceCoords';
/** The disk on the image: outline, both axes by colour, and handles to shape it.
 * Drawing takes one drag along the major axis and one click for the width. */
export default function DiskEllipse({ meta, wcs, view, height, plot, params, setParams, drawing, axes = true, onDrawn, onWheel }) {
  const latest = useRef({}), frame = useRef(null), next = useRef(null), before = useRef(null);
  const [start, setStart] = useState(null), [pointer, setPointer] = useState(null), [shaping, setShaping] = useState(false);
  latest.current = { meta, wcs, view, height, params, setParams };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // Leaving the tool halfway gives back the geometry it started from.
  useEffect(() => {
    if (!drawing) return;
    before.current = null;
    return () => {
      if (before.current) latest.current.setParams(before.current);
      before.current = null;
      setStart(null); setPointer(null); setShaping(false);
    };
  }, [drawing]);
  /** At most one geometry per frame, always the most recent. */
  const change = (patch) => {
    if (!patch) return;
    next.current = { ...next.current, ...patch };
    frame.current ||= requestAnimationFrame(() => {
      frame.current = null;
      latest.current.setParams(next.current);
      next.current = null;
    });
  };
  const pixelAt = (e) => {
    const r = e.currentTarget.closest('.science-plot').getBoundingClientRect();
    return screenPixel(e.clientX - r.left, e.clientY - r.top, latest.current.view, latest.current.height);
  };
  const skyAt = (e) => { const p = pixelAt(e); return productToSky(p.x, p.y, latest.current.meta, latest.current.wcs); };
  const scene = useMemo(() => {
    if (!meta?.disk || !(params.rout > 0)) return null;
    const shape = outline({ ...meta.disk, incl: params.incl, pa: params.pa, rout: params.rout });
    const place = ({ east, north }) => { const p = skyToProduct(east, north, meta, wcs); return p && pixelScreen(p.x, p.y, view, height); };
    return { rim: shape.rim.map(place).filter(Boolean), major: shape.major.map(place), minor: shape.minor.map(place), centre: place({ east: 0, north: 0 }) };
  }, [meta, params.incl, params.pa, params.rout, wcs, view, height]);
  if (!scene) return null;
  const { rim, major, minor, centre } = scene;
  const drag = (act) => ({
    onPointerDown: (e) => { if (e.button) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { e.stopPropagation(); act(e); } },
    onWheel,
  });
  const moveCentre = (e) => { const p = pixelAt(e); change({ cx: p.x, cy: p.y }); };
  const turn = (e) => { const s = skyAt(e); change(s && pullMajor(s.east, s.north)); };
  const tilt = (e) => { const s = skyAt(e); change(s && pullMinor(s.east, s.north, latest.current.params)); };
  const between = (a, b) => {
    const s = productToSky(a.x, a.y, meta, wcs), t = productToSky(b.x, b.y, meta, wcs);
    return s && t && axisOf(t.east - s.east, t.north - s.north);
  };
  const line = start && pointer && !shaping ? between(start, pointer) : null;
  const surface = drawing && {
    onPointerDown: (e) => {
      if (e.button) return;
      e.stopPropagation();
      if (shaping) { cancelAnimationFrame(frame.current); frame.current = null; tiltNow(e); before.current = null; onDrawn(); return; }
      e.currentTarget.setPointerCapture(e.pointerId);
      setStart(pixelAt(e)); setPointer(pixelAt(e));
    },
    onPointerMove: (e) => { if (shaping) tilt(e); else if (start) setPointer(pixelAt(e)); },
    onPointerUp: (e) => {
      if (shaping || !start) return;
      const end = pixelAt(e), axis = between(start, end);
      const a = pixelScreen(start.x, start.y, view, height), b = pixelScreen(end.x, end.y, view, height);
      if (!axis || Math.hypot(a.x - b.x, a.y - b.y) < 12) { setStart(null); return; }
      before.current = { cx: params.cx, cy: params.cy, pa: params.pa, incl: params.incl, rout: params.rout };
      setParams({ cx: (start.x + end.x) / 2, cy: (start.y + end.y) / 2, pa: axis.pa, rout: axis.length / 2 });
      setShaping(true);
    },
    onWheel,
  };
  const tiltNow = (e) => { const s = skyAt(e); if (s) setParams(pullMinor(s.east, s.north, latest.current.params)); };
  const path = (points) => points.map((p) => `${p.x},${p.y}`).join(' ');
  const shown = !drawing || shaping;
  return (
    <div className="disk-ellipse">
      {drawing && <div className="disk-draw" {...surface} />}
      <svg width={plot.width} height={plot.height}>
        {shown && <>
          <polyline className="disk-rim" points={path(rim)} />
          {(axes || shaping) && <polyline className="disk-axis disk-major" points={path(major)} />}
          {(axes || shaping) && <polyline className="disk-axis disk-minor" points={path(minor)} />}
        </>}
        {line && <>
          <polyline className="disk-axis disk-major" points={path([pixelScreen(start.x, start.y, view, height), pixelScreen(pointer.x, pointer.y, view, height)])} />
          {[start, pointer].map((p, i) => { const q = pixelScreen(p.x, p.y, view, height); return <circle key={i} className="disk-handle disk-major" cx={q.x} cy={q.y} r="5" />; })}
        </>}
        {!drawing && axes && <>
          {major.map((p, i) => <g key={i} className="disk-grip" {...drag(turn)}><title>{`Major axis · PA ${params.pa.toFixed(1)}° · radius ${params.rout.toFixed(3)}″\nDrag to turn and resize`}</title><circle className="disk-hit" cx={p.x} cy={p.y} r="14" /><circle className="disk-handle disk-major" cx={p.x} cy={p.y} r="6" /></g>)}
          {minor.map((p, i) => <g key={i} className="disk-grip" {...drag(tilt)}><title>{`Minor axis · inclination ${params.incl.toFixed(1)}°\nDrag to tilt`}</title><circle className="disk-hit" cx={p.x} cy={p.y} r="14" /><rect className="disk-handle disk-minor" x={p.x - 5} y={p.y - 5} width="10" height="10" /></g>)}
          <g className="disk-grip disk-move" {...drag(moveCentre)}><title>Centre: drag to move the disk</title><circle className="disk-hit" cx={centre.x} cy={centre.y} r="14" /><path d={`M${centre.x - 7},${centre.y}h14M${centre.x},${centre.y - 7}v14`} /></g>
        </>}
      </svg>
      {drawing && <div className="disk-hint" role="status">{shaping ? 'Move until the ellipse matches the width of the disk, then click' : line ? `PA ${line.pa.toFixed(1)}° · radius ${(line.length / 2).toFixed(3)}″` : 'Drag along the longest axis of the disk, from edge to edge'}<small>Esc cancels</small></div>}
    </div>
  );
}
