import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChartViewport, bindChartViewport } from './ChartViewport';
import { extents, paintChart, formatTick } from './plot';
import { cssVar } from '../theme/colors';

function nearest(x, value) {
  let lo = 0, hi = x.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (x[mid] <= value) lo = mid; else hi = mid; }
  return Math.abs(x[lo] - value) <= Math.abs(x[hi] - value) ? lo : hi;
}

function Overlay({ viewport, root, children }) {
  const view = useSyncExternalStore(viewport.subscribe, viewport.getSnapshot);
  return children({ root, domain: view.x, range: view.y });
}

/** Canvas chart. Declarative callers pass `spec`; live profiles push specs
 * through `handle` so a moving cursor never re-renders React. */
export default function Chart({ spec, handle, label, describe, onHover, children, className = '' }) {
  const root = useRef(null), canvas = useRef(null), rect = useRef(null), hair = useRef(null), marker = useRef(null), data = useRef(null);
  const current = useRef(null), size = useRef({ width: 0, height: 0 }), frame = useRef(null), plot = useRef(null), cursor = useRef(null), describeRef = useRef(describe), hoverRef = useRef(onHover);
  const [viewport] = useState(() => new ChartViewport({ x: [0, 1], y: [0, 1] }));
  useLayoutEffect(() => { describeRef.current = describe; hoverRef.current = onHover; });

  const place = useCallback(() => {
    const node = marker.current, p = plot.current, u = cursor.current, { x } = viewport.getSnapshot();
    if (!node) return;
    const visible = p && Number.isFinite(u) && u >= x[0] && u <= x[1];
    node.style.visibility = visible ? 'visible' : 'hidden';
    if (visible) node.style.transform = `translate(${p.left + (u - x[0]) / (x[1] - x[0]) * p.width}px, ${p.top}px)`;
  }, [viewport]);

  const paint = useCallback(() => {
    frame.current = null;
    const node = canvas.current, s = current.current, { width, height } = size.current;
    if (!node || !s || width < 40 || height < 40) return;
    const ratio = window.devicePixelRatio || 1, w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (node.width !== w || node.height !== h) { node.width = w; node.height = h; }
    const view = viewport.getSnapshot(), grid = !document.body.classList.contains('chart-grid-hidden');
    const p = paintChart(node.getContext('2d'), size.current, ratio, {
      ...s, x: view.x, y: view.y,
      style: {
        font: `12px ${cssVar('--disco-font')}`,
        axis: cssVar('--disco-axis'), text: cssVar('--disco-axis-text'), title: cssVar('--disco-axis-text'),
        grid: grid ? cssVar('--disco-grid') : null,
      },
    });
    plot.current = p;
    Object.assign(rect.current.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, height: `${p.height}px` });
    marker.current.style.height = hair.current.style.height = `${p.height}px`;
    place();
  }, [viewport, place]);
  const schedule = useCallback(() => { frame.current ??= requestAnimationFrame(paint); }, [paint]);

  const update = useCallback(next => {
    current.current = next;
    // Charts with `xFull` fit their intensity to the interval on display.
    const follows = next.xFull && { full: next.xFull, yOf: range => extents({ ...next, within: range }).y };
    viewport.setExtent({ ...extents(next.xFull ? { ...next, within: next.xRange } : next), ...follows, identity: next.identity || '', logY: !!next.logY });
    schedule();
  }, [viewport, schedule]);
  useLayoutEffect(() => { if (spec) update(spec); }, [spec, update]);
  useLayoutEffect(() => {
    if (!handle) return;
    handle.current = { update, setCursor: u => { cursor.current = u; place(); }, zoom: factor => viewport.zoom(factor, cursor.current), reset: () => viewport.reset(), look: (range, manual) => viewport.look(range, manual), range: () => viewport.getSnapshot().x, busy: () => !!viewport.drag, watch: viewport.subscribe };
    return () => { handle.current = null; };
  }, [handle, update, place, viewport]);

  useEffect(() => {
    const element = root.current, unbind = bindChartViewport(element, viewport), unsubscribe = viewport.subscribe(schedule);
    const resize = new ResizeObserver(([entry]) => {
      size.current = { width: entry.contentRect.width, height: entry.contentRect.height };
      paint();
    });
    resize.observe(element);
    const theme = new MutationObserver(schedule);
    theme.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-palette'] });
    document.fonts?.addEventListener('loadingdone', schedule);
    const leave = () => { hair.current.style.visibility = 'hidden'; data.current.textContent = ''; hoverRef.current?.(null); };
    const hover = e => {
      const p = plot.current, s = current.current, x = s?.series[0]?.x, { x: domain } = viewport.getSnapshot();
      if (!p || !x?.length) return;
      const box = element.getBoundingClientRect(), t = (e.clientX - box.left - p.left) / p.width;
      if (t < 0 || t > 1) { leave(); return; }
      hoverRef.current?.(domain[0] + t * (domain[1] - domain[0]));
      const i = nearest(x, domain[0] + t * (domain[1] - domain[0]));
      hair.current.style.visibility = 'visible';
      hair.current.style.transform = `translate(${p.left + t * p.width}px, ${p.top}px)`;
      data.current.textContent = describeRef.current?.(i, s) ?? `${formatTick(x[i])} · ${formatTick(s.series[0].y[i])}`;
    };
    element.addEventListener('pointermove', hover);
    element.addEventListener('pointerleave', leave);
    return () => {
      hoverRef.current?.(null);
      unbind(); unsubscribe(); resize.disconnect(); theme.disconnect();
      document.fonts?.removeEventListener('loadingdone', schedule);
      element.removeEventListener('pointermove', hover);
      element.removeEventListener('pointerleave', leave);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [viewport, schedule, paint]);

  return (
    <div className={`chart ${className}`}>
      <div className="chart-surface" ref={root} tabIndex={0} role="img" aria-label={label}>
        <canvas ref={canvas} />
        <div ref={rect} data-plot-rect className="chart-plot-rect" />
        <div ref={marker} className="chart-marker" />
        <div ref={hair} className="chart-hair" />
        {children && <Overlay viewport={viewport} root={root}>{children}</Overlay>}
      </div>
      <div className="chart-data" ref={data} />
    </div>
  );
}
