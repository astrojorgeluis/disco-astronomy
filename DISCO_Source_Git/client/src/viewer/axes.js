import { niceTicks, pixToWorld, worldToPix } from './wcs.js';
import {
  screenPixel,
  productToSky,
  pixelScreen,
  skyToProduct,
  diskToSky,
  skyToDisk,
} from './scienceCoords.js';
export const AXES_DEFAULTS = {
  coordinates: 'offsets',
  orientation: 'original',
  format: 'sexagesimal',
  precision: -1,
  tickCount: 5,
  fontSize: 12,
  labelSize: 13,
  titleSize: 14,
  title: '',
  xLabel: '',
  yLabel: '',
  color: '',
  showGrid: false,
  showBorder: true,
  colorbarPosition: 'right',
  colorbarWidth: 10,
  beam: true,
};
export function formatAxis(value, kind, settings) {
  if (!Number.isFinite(value)) return '—';
  if ((kind === 'ra' || kind === 'dec') && settings.format === 'sexagesimal') {
    const precision =
      settings.precision >= 0
        ? settings.precision
        : settings.autoStep > 0
          ? Math.max(
              0,
              Math.min(
                8,
                Math.ceil(
                  -Math.log10(
                    (settings.autoStep * 3600) / (kind === 'ra' ? 15 : 1),
                  ),
                ) + 1,
              ),
            )
          : kind === 'ra'
            ? 3
            : 2;
    const degrees =
      kind === 'ra' ? (((value % 360) + 360) % 360) / 15 : Math.abs(value);
    const factor = 10 ** precision;
    let total = Math.round(degrees * 3600 * factor) / factor;
    if (kind === 'ra') total %= 86400;
    const first = Math.floor(total / 3600),
      minutes = Math.floor(total / 60) % 60,
      seconds = total % 60;
    return `${kind === 'dec' ? (value < 0 ? '-' : '+') : ''}${String(first).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${seconds.toFixed(precision).padStart(precision ? precision + 3 : 2, '0')}`;
  }
  if (kind === 'ra') value = ((value % 360) + 360) % 360;
  if (settings.autoStep > 0 && Math.abs(value) < settings.autoStep * 1e-8)
    value = 0;
  if (settings.precision >= 0) return value.toFixed(settings.precision);
  if (settings.autoStep > 0 && value !== 0) {
    const step = settings.autoStep,
      magnitude = Math.abs(value);
    if (magnitude < 0.001 || magnitude > 9999)
      return value.toExponential(
        Math.max(1, Math.min(12, Math.ceil(Math.log10(magnitude / step)) + 1)),
      );
    return Number(
      value.toFixed(
        Math.max(0, Math.min(12, Math.ceil(-Math.log10(step)) + 1)),
      ),
    ).toString();
  }
  return Math.abs(value) < 1e-8
    ? '0'
    : Math.abs(value) < 0.001 || Math.abs(value) > 9999
      ? value.toExponential(2)
      : Number(value.toPrecision(4)).toString();
}
export function axisValues({ meta, wcs, view, height, plot, settings }) {
  const mode = meta.frame === 'sky' ? settings.coordinates : meta.frame;
  const celestial = mode === 'sky' && wcs;
  const oriented = !!view.basis && meta.frame !== 'sky' && meta.frame !== 'polar';
  const at = (x, y) => {
    const p = screenPixel(x, y, view, height);
    if (celestial) {
      const q = pixToWorld(wcs, p.x, p.y),
        origin = meta.disk?.ra_deg ?? q.ra;
      return { x: origin + ((q.ra - origin + 540) % 360) - 180, y: q.dec };
    }
    if (mode === 'pixels' || (meta.frame === 'sky' && !meta.disk)) return p;
    if (meta.frame === 'sky') {
      const s = productToSky(p.x, p.y, meta, wcs);
      return { x: s.east, y: s.north };
    }
    const [a, b] = meta.axes;
    if(oriented) {
      const u=(p.x-a.reference_pixel)*a.increment+a.reference_value;
      const v=(p.y-b.reference_pixel)*b.increment+b.reference_value;
      const sky=diskToSky(u,v,{...meta.disk,incl:0});
      return {x:sky.east,y:sky.north};
    }
    return {
      x: (p.x - a.reference_pixel) * a.increment + a.reference_value,
      y: (p.y - b.reference_pixel) * b.increment + b.reference_value,
    };
  };
  // Tick positions are evaluated at their actual labelled plot edge.
  const left = at(0, plot.height),
    right = at(plot.width, plot.height),
    bottom = at(0, plot.height),
    top = at(0, 0);
  const swap =
    (meta.frame === 'sky' || oriented) && mode !== 'pixels' &&
    Math.abs(meta.disk?.matrix?.[1]?.[0] || 0) > Math.abs(meta.disk?.matrix?.[0]?.[0] || 0);
  const xv = (p) => (swap ? p.y : p.x),
    yv = (p) => (swap ? p.x : p.y);
  let labels,
    kinds = ['value', 'value'];
  if (oriented) labels=swap?['Disk-plane North offset (arcsec)','Disk-plane East offset (arcsec)']:['Disk-plane East offset (arcsec)','Disk-plane North offset (arcsec)'];
  else if (meta.frame !== 'sky')
    labels = meta.axes.map((a) => `${a.label} (${a.unit})`);
  else if (mode === 'pixels' || !meta.disk) labels = ['X (pixel)', 'Y (pixel)'];
  else if (celestial) {
    labels = swap
      ? ['Declination', 'Right ascension']
      : ['Right ascension', 'Declination'];
    kinds = swap ? ['dec', 'ra'] : ['ra', 'dec'];
    if (settings.format === 'decimal') labels = labels.map((x) => x + ' (deg)');
  } else
    labels = swap
      ? ['North offset (arcsec)', 'East offset (arcsec)']
      : ['East offset (arcsec)', 'North offset (arcsec)'];
  const ranges = [
    [xv(left), xv(right)],
    [yv(bottom), yv(top)],
  ];
  return {
    labels: [settings.xLabel || labels[0], settings.yLabel || labels[1]],
    kinds,
    ranges,
    gridPath: (axis, value) => {
      const points = Array.from({ length: 65 }, (_, i) => {
        const corners = [
          at(0, 0),
          at(plot.width, 0),
          at(0, plot.height),
          at(plot.width, plot.height),
        ];
        const otherValues = corners.map(axis === 0 ? yv : xv),
          lo = Math.min(...otherValues),
          hi = Math.max(...otherValues);
        const other = lo + ((hi - lo) * i) / 64;
        const values = axis === 0 ? [value, other] : [other, value];
        const q = swap
          ? { x: values[1], y: values[0] }
          : { x: values[0], y: values[1] };
        let p;
        if (celestial) p = worldToPix(wcs, q.x, q.y);
        else if (meta.frame === 'sky' && mode !== 'pixels' && meta.disk)
          p = skyToProduct(q.x, q.y, meta, wcs);
        else if (meta.frame === 'sky') p = q;
        else if(oriented) {
          const disk=skyToDisk(q.x,q.y,{...meta.disk,incl:0});
          p={x:(disk.minor-meta.axes[0].reference_value)/meta.axes[0].increment+meta.axes[0].reference_pixel,y:(disk.major-meta.axes[1].reference_value)/meta.axes[1].increment+meta.axes[1].reference_pixel};
        }
        else
          p = {
            x:
              (q.x - meta.axes[0].reference_value) / meta.axes[0].increment +
              meta.axes[0].reference_pixel,
            y:
              (q.y - meta.axes[1].reference_value) / meta.axes[1].increment +
              meta.axes[1].reference_pixel,
          };
        const screen = p && pixelScreen(p.x, p.y, view, height);
        return screen && Number.isFinite(screen.x) && Number.isFinite(screen.y)
          ? `${i ? 'L' : 'M'}${screen.x + plot.left},${screen.y + plot.top}`
          : '';
      });
      return points.join('');
    },
    ticks: ranges.map(([a, b], i) =>
      niceTicks(
        Math.min(a, b),
        Math.max(a, b),
        Math.min(
          settings.tickCount,
          Math.max(
            2,
            Math.floor(
              (i === 0 ? plot.width : plot.height) /
                (kinds[i] === 'ra' || kinds[i] === 'dec'
                  ? settings.fontSize * 9
                  : settings.fontSize * 5),
            ),
          ),
        ),
      )
        .filter(
          (v) =>
            Number.isFinite(v) && v >= Math.min(a, b) && v <= Math.max(a, b),
        )
        .map((v) => ({
          value: v,
          label: formatAxis(v, kinds[i], {
            ...settings,
            autoStep: Math.abs(b - a) / settings.tickCount,
          }),
          fraction: (v - a) / (b - a),
        })),
    ),
  };
}
export function plotLayout(
  size,
  settings,
  axesVisible,
  colorbarVisible,
  measure,
  labels = {},
) {
  const font = settings.fontSize,
    label = settings.labelSize;
  // Every vertical label is rotated, so margins depend on type size alone and
  // the image keeps the same frame while values change length.
  const bar = colorbarVisible ? settings.colorbarWidth + font + label + 14 : 0;
  const left = axesVisible ? font + label + 18 : 6;
  const bottom = (axesVisible ? font + label + 16 : 6) + (settings.colorbarPosition === 'bottom' ? bar : 0);
  const right = settings.colorbarPosition === 'right' && bar ? bar : 8;
  const top = settings.title ? settings.titleSize + 12 : 6;
  const width = Math.max(1, size.width - left - right), height = Math.max(1, size.height - top - bottom);
  const titles = labels.axes?.map((text,i) => {
    const length = measure ? measure(text,label) : text.length*label*.62;
    if(length <= (i===0?width:height)-8) return text;
    // Keep the disk frame explicit in portrait comparison panels.
    return text.replace(/^Disk-plane (East|North) offset/, (_,direction)=>`Disk ${direction[0]} offset`);
  });
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    titles,
  };
}
