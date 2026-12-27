import { niceTicks } from './wcs.js';
/** One immediate-mode painter for every scientific chart. No DOM per sample. */
export function formatTick(v, step = 0) {
  if (!Number.isFinite(v)) return '';
  if (step > 0 && Math.abs(v) < step * 1e-6) return '0';
  const m = Math.abs(v);
  if (m !== 0 && (m < 1e-3 || m >= 1e5)) {
    const digits = step > 0 ? Math.max(0, Math.min(6, Math.ceil(Math.log10(m / step) - 1e-9))) : 2;
    return v.toExponential(digits).replace('e+', 'e');
  }
  return step > 0 ? v.toFixed(Math.max(0, Math.min(8, Math.ceil(-Math.log10(step) - 1e-9)))) : String(Number(v.toPrecision(4)));
}
export function chartTicks(lo, hi, count) {
  if (!(Math.abs(hi - lo) > 0)) return { values: [], step: 0 };
  const values = niceTicks(Math.min(lo, hi), Math.max(lo, hi), Math.max(2, count))
    .filter(v => v >= Math.min(lo, hi) && v <= Math.max(lo, hi));
  return { values, step: values.length > 1 ? Math.abs(values[1] - values[0]) : Math.abs(hi - lo) };
}
const superscript = n => String(n).replace(/./g, c => ({ '-': '⁻' })[c] || '⁰¹²³⁴⁵⁶⁷⁸⁹'[c]);
/** Decades; 1-2-5 when few are on display, and plain steps inside one. */
export function logTicks(lo, hi, room) {
  const decades = [], fine = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.log10(hi) + 1e-9; e++) for (const m of [1, 2, 5]) {
    const v = Number(`${m}e${e}`);
    if (v < lo * (1 - 1e-9) || v > hi * (1 + 1e-9)) continue;
    fine.push(v);
    if (m === 1) decades.push(v);
  }
  if (decades.length < 3) {
    if (fine.length >= 3 && fine.length <= Math.max(3, room)) return { values: fine, labels: fine.map(v => formatTick(v)) };
    if (hi / lo < 10) { const { values, step } = chartTicks(lo, hi, room); return { values, labels: values.map(v => formatTick(v, step)) }; }
  }
  const every = Math.max(1, Math.ceil(decades.length / Math.max(2, room))), values = decades.filter((_, i) => i % every === 0);
  return { values, labels: values.map(v => `10${superscript(Math.round(Math.log10(v)))}`) };
}
/** Horizontal axis: `from`/`to` label the domain values 0 and 1 of a linear map. */
export const mapAxis = (axis, u) => axis.from + (axis.to - axis.from) * u;

export function chartLayout(ctx, size, spec) {
  ctx.font = spec.style.font;
  const height = size.height, y = spec.logY ? logTicks(...spec.y, Math.floor(height / 28)) : chartTicks(...spec.y, Math.floor(height / 45));
  const labels = y.labels || y.values.map(v => formatTick(v, y.step));
  const wide = Math.max(12, ...labels.map(t => ctx.measureText(t).width));
  const left = Math.ceil(wide + (spec.yLabel ? 28 : 12)), top = spec.topAxis ? 22 : 8;
  return {
    left, top, width: Math.max(1, size.width - left - 12), height: Math.max(1, height - top - (spec.xLabel ? 38 : 22)),
    yTicks: { ...y, labels },
  };
}

/** Min/max per device column: a 16k-pixel row costs the same as the plot width. */
function trace(ctx, series, toX, toY, plot, domain, positive) {
  const { x, y } = series, n = y.length;
  ctx.beginPath();
  let open = false, column = null, lo, hi, first, last;
  const flush = () => {
    if (column == null) return;
    ctx.lineTo(column, first);
    if (lo !== hi) { ctx.lineTo(column, lo); ctx.lineTo(column, hi); ctx.lineTo(column, last); }
    column = null;
  };
  const margin = (domain[1] - domain[0]) * 0.02;
  let previous = -1;
  for (let i = 0; i < n; i++) {
    const vx = x[i], vy = y[i];
    if (vy == null || !Number.isFinite(vy) || !Number.isFinite(vx) || positive && !(vy > 0)) { flush(); open = false; previous = -1; continue; }
    if (vx < domain[0] - margin) { previous = i; continue; }
    const px = toX(vx), py = toY(vy);
    if (!open) {
      if (previous >= 0) { ctx.moveTo(toX(x[previous]), toY(y[previous])); ctx.lineTo(px, py); } else ctx.moveTo(px, py);
      open = true;
    }
    const c = Math.round(px * 2) / 2;
    if (c !== column) { flush(); column = c; lo = hi = first = last = py; }
    else { lo = Math.min(lo, py); hi = Math.max(hi, py); last = py; }
    if (vx > domain[1] + margin) break;
  }
  flush();
  ctx.stroke();
}

export function paintChart(ctx, size, ratio, spec) {
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  const plot = chartLayout(ctx, size, spec), { style } = spec, [x0, x1] = spec.x, [y0, y1] = spec.y;
  const toX = v => plot.left + (v - x0) / (x1 - x0) * plot.width;
  const toY = v => plot.top + plot.height * (1 - (spec.logY ? Math.log(Math.max(v, y0 * 1e-6) / y0) / Math.log(y1 / y0) : (v - y0) / (y1 - y0)));
  const crisp = v => Math.round(v) + 0.5, bottom = plot.top + plot.height, right = plot.left + plot.width;
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  const horizontal = (axis, y, direction) => {
    const u0 = axis.scale ? (x0 - axis.scale[0]) / (axis.scale[1] - axis.scale[0]) : x0;
    const u1 = axis.scale ? (x1 - axis.scale[0]) / (axis.scale[1] - axis.scale[0]) : x1;
    const a = axis.from == null ? x0 : mapAxis(axis, u0), b = axis.from == null ? x1 : mapAxis(axis, u1);
    const ticks = chartTicks(a, b, Math.floor(plot.width / 85));
    for (const value of ticks.values) {
      const px = plot.left + (value - a) / (b - a) * plot.width;
      if (direction > 0 && style.grid) {
        ctx.strokeStyle = style.grid;
        ctx.beginPath(); ctx.moveTo(crisp(px), plot.top); ctx.lineTo(crisp(px), bottom); ctx.stroke();
      }
      ctx.strokeStyle = style.axis;
      ctx.beginPath(); ctx.moveTo(crisp(px), y); ctx.lineTo(crisp(px), y - 5 * direction); ctx.stroke();
      const text = formatTick(value, ticks.step), half = ctx.measureText(text).width / 2;
      ctx.fillStyle = style.text; ctx.textAlign = 'center';
      ctx.fillText(text, Math.min(size.width - half - 1, Math.max(half + 1, px)), y + 11 * direction);
    }
  };
  if (style.grid) {
    ctx.strokeStyle = style.grid;
    for (const v of plot.yTicks.values) { ctx.beginPath(); ctx.moveTo(plot.left, crisp(toY(v))); ctx.lineTo(right, crisp(toY(v))); ctx.stroke(); }
  }
  horizontal(spec.bottomAxis || {}, bottom, 1);
  if (spec.topAxis) horizontal(spec.topAxis, plot.top, -1);

  ctx.save();
  ctx.beginPath(); ctx.rect(plot.left, plot.top, plot.width, plot.height); ctx.clip();
  for (const span of spec.spans || []) {
    ctx.fillStyle = span.color;
    if (span.axis === 'y') ctx.fillRect(plot.left, toY(span.to), plot.width, toY(span.from) - toY(span.to));
    else ctx.fillRect(toX(span.from), plot.top, toX(span.to) - toX(span.from), plot.height);
  }
  for (const band of spec.bands || []) {
    ctx.fillStyle = band.color; ctx.globalAlpha = band.alpha ?? 0.18;
    let start = 0;
    const n = band.x.length;
    while (start < n) {
      while (start < n && !band.y[start]) start++;
      let end = start;
      while (end < n && band.y[end]) end++;
      if (end > start) {
        ctx.beginPath();
        for (let i = start; i < end; i++) ctx.lineTo(toX(band.x[i]), toY(band.y[i][1]));
        for (let i = end - 1; i >= start; i--) ctx.lineTo(toX(band.x[i]), toY(band.y[i][0]));
        ctx.fill();
      }
      start = end;
    }
    ctx.globalAlpha = 1;
  }
  for (const line of spec.lines || []) {
    ctx.strokeStyle = line.color; ctx.setLineDash(line.dash || []);
    ctx.beginPath();
    if (line.axis === 'y') { ctx.moveTo(plot.left, crisp(toY(line.at))); ctx.lineTo(right, crisp(toY(line.at))); }
    else { ctx.moveTo(crisp(toX(line.at)), plot.top); ctx.lineTo(crisp(toX(line.at)), bottom); }
    ctx.stroke(); ctx.setLineDash([]);
  }
  for (const series of spec.series) {
    ctx.strokeStyle = series.color; ctx.lineWidth = series.width || 1.25; ctx.lineJoin = 'round';
    ctx.setLineDash(series.dash || []);
    // A normalised curve (0–1) shares the plot without another labelled axis.
    trace(ctx, series, toX, series.normalised ? v => plot.top + plot.height * (1 - v) : toY, plot, spec.x, spec.logY && !series.normalised);
  }
  ctx.setLineDash([]);
  ctx.restore();
  ctx.lineWidth = 1; ctx.strokeStyle = style.axis; ctx.fillStyle = style.text;
  ctx.strokeRect(plot.left + 0.5, plot.top + 0.5, Math.max(0, plot.width - 1), Math.max(0, plot.height));
  ctx.textAlign = 'right';
  plot.yTicks.values.forEach((v, i) => {
    const y = toY(v);
    ctx.beginPath(); ctx.moveTo(plot.left, crisp(y)); ctx.lineTo(plot.left + 5, crisp(y)); ctx.stroke();
    ctx.fillText(plot.yTicks.labels[i], plot.left - 6, Math.min(bottom - 2, Math.max(plot.top + 4, y)));
  });
  ctx.fillStyle = style.title; ctx.textAlign = 'center';
  if (spec.xLabel) ctx.fillText(spec.xLabel, plot.left + plot.width / 2, size.height - 9);
  if (spec.yLabel) {
    ctx.save(); ctx.translate(9, plot.top + plot.height / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText(spec.yLabel, 0, 0); ctx.restore();
  }
  return plot;
}

/** Data range of the plotted arrays, with the padding used by every chart. */
/** `within` limits the vertical range to the samples on display. */
export function extents({ within = null, series, bands = [], logY, counts, includeZero, xRange }) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const y = v => { if (Number.isFinite(v) && (!logY || v > 0)) { if (v < y0) y0 = v; if (v > y1) y1 = v; } };
  for (const s of series) {
    for (const v of s.x) if (Number.isFinite(v)) { if (v < x0) x0 = v; if (v > x1) x1 = v; }
    if (!s.normalised) for (let i = 0; i < s.y.length; i++) if (s.y[i] != null && (!within || s.x[i] >= within[0] && s.x[i] <= within[1])) y(s.y[i]);
  }
  for (const band of bands) for (const pair of band.y) if (pair) { y(pair[0]); y(pair[1]); }
  if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; }
  if (!(x1 > x0)) x1 = x0 + 1;
  if (!Number.isFinite(y0)) { y0 = logY ? 1 : 0; y1 = logY ? 10 : 1; }
  else if (logY && counts) { y0 = Math.min(1, y0); y1 = Math.max(10, y1 * 1.4); }
  else if (logY) {
    // Noise crossing zero is arbitrarily small: it must not flatten the signal.
    y0 = Math.max(y0, y1 / 1e4) / 1.25; y1 *= 1.25;
  }
  else {
    const pad = (y1 - y0 || Math.abs(y1) || 1) * 0.05;
    y0 = includeZero ? Math.min(0, y0 - pad) : y0 - pad; y1 += pad;
  }
  return { x: xRange || [x0, x1], y: [y0, y1] };
}
