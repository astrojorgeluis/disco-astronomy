import { axisValues, plotLayout } from './axes.js';
import { cameraTransform, visibleBounds } from './camera.js';
import { inverseBasis } from './presentation.js';
import { screenPixel } from './scienceCoords.js';
/** Panels share one cell size, so axes of the same field line up. */
export function figureGrid(sizes, { columns, gap = 12, header = 0 } = {}) {
  const n = sizes.length, cols = Math.max(1, Math.min(n, Math.floor(columns) || (n <= 3 ? n : Math.ceil(Math.sqrt(n))))), rows = Math.ceil(n / cols);
  const w = Math.max(...sizes.map((s) => s.width)), h = Math.max(...sizes.map((s) => s.height));
  return {
    width: cols * w + (cols - 1) * gap,
    height: header + rows * h + (rows - 1) * gap,
    cells: sizes.map((_, i) => ({ x: (i % cols) * (w + gap), y: header + Math.floor(i / cols) * (h + gap) })),
  };
}
export const figureScale = (grid, scale) =>
  Math.min(scale, 8192 / grid.width, 8192 / grid.height, Math.sqrt(32000000 / (grid.width * grid.height)));

export const BACKGROUNDS = {
  theme: null,
  white: ['#ffffff', '#1d1a26'],
  black: ['#000000', '#ffffff'],
  transparent: ['transparent', '#1d1a26'],
};
export const FIGURE_DEFAULTS = {
  title: '', titleSize: 18, columns: null, fill: true, width: 640, height: 600, background: 'white', color: '',
  coordinates: 'offsets', format: 'sexagesimal', tickCount: 5, precision: -1, fontSize: 13, labelSize: 14, viewTitleSize: 15,
  field: null, axes: true, border: true, grid: false, colorbar: 'right',
  contours: true, geometry: false, regions: false, beam: true, scale: true,
};
/** Whether an upright window (half sizes in camera pixels) only shows data. */
function covered({ x, y }, camera, basis, width, height) {
  const slack = 1e-6 * Math.max(width, height);
  return [[x, y], [x, -y], [-x, y], [-x, -y]].every(([dx, dy]) => {
    const p = inverseBasis(dx, dy, basis), px = camera.cx + p.x, py = camera.cy + p.y;
    return px >= -0.5 - slack && py >= -0.5 - slack && px <= width - 0.5 + slack && py <= height - 0.5 + slack;
  });
}
/** Largest t in [0, 1] accepted by a monotonic test. */
function largest(test) {
  let lo = 0, hi = 1;
  if (test(hi)) return hi;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (test(mid)) lo = mid; else hi = mid; }
  return lo;
}
/** Carry a traced path from the view it was drawn in to another one. */
export function movePath(d, from, to) {
  const x = to.k / from.k, y = x * ((to.basis?.[3] ?? -1) / (from.basis?.[3] ?? -1));
  if (x === 1 && y === 1 && from.x === to.x && from.y === to.y) return d;
  // Turned products keep their basis, so a change of view is one scale and shift.
  const sy = to.basis?.[1] || to.basis?.[2] ? x : y;
  return d.replace(/(-?[\d.]+(?:e[-+]?\d+)?),(-?[\d.]+(?:e[-+]?\d+)?)/gi, (_, px, py) =>
    `${((px - from.x) * x + to.x).toFixed(3)},${((py - from.y) * sy + to.y).toFixed(3)}`);
}
/** Every panel of a figure. Views that share a field on screen keep sharing it. */
export function customViews(items, options, measure) {
  const make = (extra) => items.map(({ snapshot, labels, wcs }, i) => customView(snapshot, { ...options, ...extra?.[i] }, labels, wcs, measure));
  const first = make(), field = (s) => s.meta.pixel_scale / s.camera.k;
  return make(items.map(({ snapshot: s }) => {
    if (s.meta.frame === 'polar' || options.field) return null;
    const peers = first.filter((v, j) => {
      const other = items[j].snapshot;
      return v.extent && other.image_id === s.image_id && Math.abs(field(other) / field(s) - 1) < 0.005;
    });
    return peers.length > 1 ? { extent: { x: Math.min(...peers.map((v) => v.extent.x)), y: Math.min(...peers.map((v) => v.extent.y)) } } : null;
  }));
}
/** Re-lay one frozen view for a figure. Data, limits and colours are kept;
 * only its frame, text and optional layers change. */
export function customView(s, options, labels = {}, wcs = null, measure) {
  const o = { ...FIGURE_DEFAULTS, ...options }, paper = BACKGROUNDS[o.background], sky = s.meta.frame === 'sky';
  const settings = {
    ...s.settings,
    // A blank title keeps neighbouring frames aligned with a titled one.
    title: labels.title || (o.reserveTitle ? '\u00a0' : ''), titleSize: o.viewTitleSize,
    xLabel: labels.x || '', yLabel: labels.y || '',
    coordinates: sky ? o.coordinates : s.settings.coordinates,
    format: o.format, tickCount: o.tickCount, precision: o.precision,
    fontSize: o.fontSize, labelSize: o.labelSize,
    color: o.color || paper?.[1] || s.settings.color || s.textColor,
    showGrid: o.grid, showBorder: o.border, beam: o.beam,
    colorbarPosition: o.colorbar === 'bottom' ? 'bottom' : 'right',
  };
  const viz = { ...s.viz, showAxes: o.axes, showColorbar: o.colorbar !== 'none', contours: s.viz.contours && o.contours };
  const size = { width: o.width, height: o.height }, { height, width: imageWidth, pixel_scale: scale } = s.meta;
  const lay = (axes) => plotLayout(size, settings, viz.showAxes, viz.showColorbar, measure, { axes });
  const plain = lay(), polar = s.meta.frame === 'polar', full = o.scope === 'full';
  let { basis } = s.view, camera = { ...s.camera }, extent = null;
  let frame = (p) => p;
  if (polar) {
    // Radius and azimuth share no unit: the part on display fills the frame,
    // and the axes end where the map does instead of at impossible angles.
    const a = screenPixel(0, s.plot.height, s.view, height), b = screenPixel(s.plot.width, 0, s.view, height);
    const range = (from, to, n) => {
      const lo = Math.max(-0.5, Math.min(from, to)), hi = Math.min(n - 0.5, Math.max(from, to));
      return full || !(hi - lo > 1e-6) ? [-0.5, n - 0.5] : [lo, hi];
    };
    const [x0, x1] = range(a.x, b.x, imageWidth), [y0, y1] = range(a.y, b.y, height), k = plain.width / (x1 - x0);
    basis = [1, 0, 0, -plain.height / (y1 - y0) / k];
    camera = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k };
  } else {
    const angular = o.field > 0 && scale > 0;
    if (full) camera = { ...camera, cx: (imageWidth - 1) / 2, cy: (height - 1) / 2 };
    // Same centre; the shorter side keeps the field unless a width is given.
    let half = angular ? { x: o.field / scale / 2, y: 0 } : full
      ? { x: 1e9, y: 1e9 } : { x: s.plot.width / s.camera.k / 2, y: s.plot.height / s.camera.k / 2 };
    const wide = (h) => { const k = Math.min(plain.width / h.x, plain.height / h.y) / 2; return { x: plain.width / k / 2, y: plain.height / k / 2 }; };
    let shown = angular ? { x: half.x, y: (half.x * plain.height) / plain.width } : wide(half);
    if (!angular && (o.fill || full)) {
      if (o.extent) shown = { x: Math.min(shown.x, o.extent.x / scale), y: Math.min(shown.y, o.extent.y / scale) };
      const inside = (h) => covered(h, camera, basis, imageWidth, height);
      if (!inside(shown)) {
        // Without data to fill the frame, first give up the added field, then
        // zoom in — never closer than the disk.
        const disk = full ? 0 : ((s.params?.rout || 0) / (scale || 1)) * 1.02;
        half = { x: Math.min(half.x, shown.x), y: Math.min(half.y, shown.y) };
        const least = Math.min(1, disk / Math.min(half.x, half.y));
        const add = (t) => ({ x: half.x + t * (shown.x - half.x), y: half.y + t * (shown.y - half.y) });
        const zoom = (t) => ({ x: half.x * t, y: half.y * t });
        if (inside(half)) shown = add(largest((t) => inside(add(t))));
        else {
          const t = largest((v) => inside(zoom(v)));
          if (t >= least) shown = zoom(t);
          else if (inside({ x: disk, y: disk })) shown = { x: disk, y: disk };
        }
      }
    }
    extent = scale > 0 ? { x: shown.x * scale, y: shown.y * scale } : null;
    camera.k = Math.min(plain.width / shown.x, plain.height / shown.y) / 2;
    frame = (p) => {
      const width = Math.min(p.width, 2 * shown.x * camera.k), tall = Math.min(p.height, 2 * shown.y * camera.k);
      return { ...p, left: p.left + (p.width - width) / 2, top: p.top + (p.height - tall) / (o.colorbar === 'bottom' ? 1 : 2), width, height: tall };
    };
  }
  const framed = frame(plain), view = cameraTransform(camera, framed, height, basis);
  const plot = frame(lay(axisValues({ meta: s.meta, wcs, view, height, plot: framed, settings }).labels));
  return {
    ...s, settings, viz, size, plot, camera, extent, framed: true,
    // Contours were traced on screen and are carried over from that view.
    pathView: s.pathView || s.view,
    view: cameraTransform(camera, plot, height, basis),
    bounds: visibleBounds(camera, plot, s.meta.width, height, basis),
    colorbarLabel: labels.colorbar || '',
    note: labels.x ? '' : undefined,
    regions: o.regions ? s.regions : [],
    geometry: s.geometry && o.geometry,
    layers: { scale: o.scale },
    prefs: { ...s.prefs, beam: o.beam },
    marker: null,
    background: paper?.[0] || s.background,
    // Areas without data take the colour of the page.
    empty: { white: [1, 1, 1, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] }[o.background],
    dark: paper ? o.background === 'black' : s.dark,
  };
}
