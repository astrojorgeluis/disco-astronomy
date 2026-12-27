import { dragAxes, scaleValue, zoomScaleDomain } from './chartDomain.js';

const sameRange = (a, b) => a[0] === b[0] && a[1] === b[1];
const fractionX = (x, rect) => Math.max(0, Math.min(1, (x - rect.left) / Math.max(1, rect.width)));
const fractionY = (y, rect) => Math.max(0, Math.min(1, 1 - (y - rect.top) / Math.max(1, rect.height)));

/** Chart interaction state survives React paints and streaming profile updates. */
export class ChartViewport {
  constructor({ x, y, identity = '', logY = false, frame = fn => requestAnimationFrame(fn), cancel = id => cancelAnimationFrame(id) }) {
    this.extent = { x, y, identity, logY };
    this.view = { x, y };
    this.frame = frame;
    this.cancelFrame = cancel;
    this.listeners = new Set();
    this.manualX = false;
    this.manualY = false;
  }
  subscribe = listener => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = () => this.view;
  notify(immediate = false) {
    if (immediate) {
      if (this.frameId != null) this.cancelFrame(this.frameId);
      this.frameId = null;
      for (const listener of this.listeners) listener();
    } else if (this.frameId == null) {
      this.frameId = this.frame(() => {
        this.frameId = null;
        for (const listener of this.listeners) listener();
      });
    }
  }
  /** Intensity range of the samples on display, for charts that ask for it. */
  fitY(x) {
    return this.manualY || !this.extent.yOf ? this.view.y : this.extent.yOf(x);
  }
  /** `x` is the automatic interval; `full` everything there is to see. */
  setExtent({ x, y, identity = '', logY = false, full = x, yOf = null }) {
    const changedIdentity = identity !== this.extent.identity;
    // Another scale keeps the interval on display.
    if (logY !== this.extent.logY) { this.manualY = false; this.drag = null; }
    this.extent = { x, y, identity, logY, full, yOf };
    if (changedIdentity) {
      this.reset();
      return;
    }
    if (this.drag && !this.drag.pan) return;
    const range = this.manualX ? this.view.x : x, next = { x: range, y: this.manualY ? this.view.y : yOf ? yOf(range) : y };
    if (!sameRange(next.x, this.view.x) || !sameRange(next.y, this.view.y)) {
      this.view = next;
      this.notify(true);
    }
  }
  reset() {
    this.drag = null;
    this.manualX = false;
    this.manualY = false;
    this.view = { x: this.extent.x, y: this.extent.y };
    this.notify(true);
  }
  wheel(x, rect, deltaY, deltaMode = 0) {
    // Line charts zoom X only, including over their horizontal axes.
    if (x < rect.left || x > rect.right) return false;
    const pixels = deltaY * (deltaMode === 1 ? 15 : deltaMode === 2 ? rect.height : 1);
    const factor = 1 + pixels * .001;
    if (!(factor > 0) || factor === 1) return false;
    const range = zoomScaleDomain(this.view.x, fractionX(x, rect), factor);
    if (!range.every(Number.isFinite) || !(range[1] > range[0])) return false;
    this.manualX = true;
    this.view = { x: range, y: this.fitY(range) };
    this.notify();
    return true;
  }
  /** Buttons: a factor below one zooms in, with `at` brought to the middle. */
  zoom(factor, at = null) {
    const [low, high] = this.extent.full || this.extent.x, [a, b] = this.view.x, width = (b - a) * factor;
    if (!(width > 0) || width < (high - low) * 1e-4) return;
    if (width >= (high - low) * 0.999) {
      // The whole profile, even while the automatic interval is shorter.
      this.manualX = !sameRange(this.extent.x, [low, high]);
      this.view = { x: [low, high], y: this.fitY([low, high]) };
    }
    else {
      const start = Math.max(low, Math.min(high - width, (Number.isFinite(at) ? at : (a + b) / 2) - width / 2));
      this.manualX = true;
      this.view = { x: [start, start + width], y: this.fitY([start, start + width]) };
    }
    this.notify(true);
  }
  /** Shows an interval. Unless `manual`, the next automatic one still replaces it. */
  look(range, manual = false) {
    this.manualX ||= manual;
    this.view = { x: range, y: this.fitY(range) };
    this.notify(true);
  }
  pointerDown(x, y, rect, pan = false, pointerId = 0) {
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
    this.drag = { x, y, rect, pan, pointerId, base: this.view };
    return true;
  }
  pointerMove(x, y, pointerId = 0) {
    const drag = this.drag;
    if (!drag || drag.pointerId !== pointerId) return null;
    if (drag.pan) {
      const delta = (fractionX(drag.x, drag.rect) - fractionX(x, drag.rect)) * (drag.base.x[1] - drag.base.x[0]);
      this.manualX = true;
      const range = drag.base.x.map(value => value + delta);
      this.view = { x: range, y: this.fitY(range) };
      this.notify();
      return null;
    }
    const axes = dragAxes(x - drag.x, y - drag.y);
    if (!axes) return null;
    const cx = Math.max(drag.rect.left, Math.min(drag.rect.right, x));
    const cy = Math.max(drag.rect.top, Math.min(drag.rect.bottom, y));
    return {
      left: axes === 'y' ? drag.rect.left : Math.min(cx, drag.x),
      top: axes === 'x' ? drag.rect.top : Math.min(cy, drag.y),
      width: axes === 'y' ? drag.rect.width : Math.abs(cx - drag.x),
      height: axes === 'x' ? drag.rect.height : Math.abs(cy - drag.y),
    };
  }
  pointerUp(x, y, pointerId = 0) {
    const drag = this.drag;
    if (!drag || drag.pointerId !== pointerId) return;
    if (drag.pan) {
      this.pointerMove(x, y, pointerId);
    } else {
      const axes = dragAxes(x - drag.x, y - drag.y);
      if (axes) {
        const range = (domain, a, b, log = false) => [scaleValue(domain, a, log), scaleValue(domain, b, log)].sort((a, b) => a - b);
        const next = { ...drag.base };
        if (axes.includes('x')) {
          next.x = range(drag.base.x, fractionX(drag.x, drag.rect), fractionX(x, drag.rect));
          this.manualX = true;
        }
        if (axes.includes('y')) {
          next.y = range(drag.base.y, fractionY(drag.y, drag.rect), fractionY(y, drag.rect), this.extent.logY);
          this.manualY = true;
        }
        if (next.x[1] > next.x[0] && next.y[1] > next.y[0]) this.view = next;
      }
    }
    this.drag = null;
    this.refreshAutomatic();
    this.notify(true);
  }
  refreshAutomatic() {
    const x = this.manualX ? this.view.x : this.extent.x;
    this.view = { x, y: this.manualY ? this.view.y : this.extent.yOf ? this.extent.yOf(x) : this.extent.y };
  }
  cancelDrag() {
    this.drag = null;
    this.refreshAutomatic();
    this.notify(true);
  }
  dispose() {
    if (this.frameId != null) this.cancelFrame(this.frameId);
    this.frameId = null;
    this.drag = null;
    this.listeners.clear();
  }
}

export function chartPlotRect(element) {
  return element.querySelector('[data-plot-rect]')?.getBoundingClientRect() || element.getBoundingClientRect();
}

/** DOM adapter: all chart widgets share the same capture/keyboard contract. */
export function bindChartViewport(element, viewport) {
  const box = element.ownerDocument.createElement('div');
  box.className = 'chart-zoom-selection';
  let pointerId = null;
  const clear = () => {
    box.remove();
    const id = pointerId;
    pointerId = null;
    if (id != null && element.hasPointerCapture(id)) element.releasePointerCapture(id);
  };
  const ignore = e => e.target.closest('[data-chart-control],button,input,select');
  const down = e => {
    if (e.button !== 0 || e.detail > 1 || ignore(e)) return;
    if (!viewport.pointerDown(e.clientX, e.clientY, chartPlotRect(element), e.shiftKey || e.ctrlKey || e.altKey, e.pointerId)) return;
    e.preventDefault();
    pointerId = e.pointerId;
    element.setPointerCapture(pointerId);
    element.focus({ preventScroll: true });
  };
  const move = e => {
    const selection = viewport.pointerMove(e.clientX, e.clientY, e.pointerId);
    if (!selection) return;
    const parent = element.getBoundingClientRect();
    Object.assign(box.style, {
      left: `${selection.left - parent.left}px`, top: `${selection.top - parent.top}px`,
      width: `${selection.width}px`, height: `${selection.height}px`,
    });
    if (!box.parentElement) element.appendChild(box);
  };
  const up = e => {
    if (e.pointerId !== pointerId) return;
    viewport.pointerUp(e.clientX, e.clientY, e.pointerId);
    clear();
  };
  const cancel = () => { viewport.cancelDrag(); clear(); };
  const reset = e => {
    if (ignore(e)) return;
    e.preventDefault(); e.stopPropagation();
    viewport.reset(); clear();
  };
  const wheel = e => {
    if (!ignore(e) && viewport.wheel(e.clientX, chartPlotRect(element), e.deltaY, e.deltaMode)) e.preventDefault();
  };
  const key = e => {
    if (e.key === 'Escape' && viewport.drag) { e.preventDefault(); e.stopPropagation(); cancel(); }
  };
  const unsubscribe = viewport.subscribe(() => { if (!viewport.drag) clear(); });
  const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, lostpointercapture: cancel, dblclick: reset, keydown: key };
  for (const [name, handler] of Object.entries(handlers)) element.addEventListener(name, handler, true);
  element.addEventListener('wheel', wheel, { passive: false });
  return () => {
    unsubscribe(); clear();
    for (const [name, handler] of Object.entries(handlers)) element.removeEventListener(name, handler, true);
    element.removeEventListener('wheel', wheel);
    viewport.cancelDrag();
  };
}
