import { pixelScreen } from './scienceCoords.js';
/** Native pixel centres → screen, as an SVG matrix. */
export function screenMatrix(view, height) {
  const o = pixelScreen(0, 0, view, height), x = pixelScreen(1, 0, view, height), y = pixelScreen(0, 1, view, height);
  return [x.x - o.x, x.y - o.y, y.x - o.x, y.y - o.y, o.x, o.y];
}
export function placePath(d, [a, b, c, e, f, g]) {
  return d.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, px, py) => `${(a * px + c * py + f).toFixed(2)},${(b * px + e * py + g).toFixed(2)}`);
}
export function ringArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return Math.abs(sum) / 2;
}
/** Traced rings as open lines in native pixels.
 * `smallest` drops islands and holes under that many cells. Lines along the
 * border of the traced window are not contours and are left out. */
export function contourLines(polygons, { width, height, factor = 1, x0 = 0, y0 = 0, smallest = 0 }) {
  const lines = [];
  // Beyond the centres of the outermost cells there is nothing to interpolate.
  const outside = ([x, y]) => x < 0.5 || y < 0.5 || x > width - 0.5 || y > height - 0.5;
  const native = ([x, y]) => [x0 + x * factor - 0.5, y0 + y * factor - 0.5];
  for (const polygon of polygons) {
    if (smallest && ringArea(polygon[0]) < smallest) continue;
    for (const [n, ring] of polygon.entries()) {
      if (n && smallest && ringArea(ring) < smallest) continue;
      let line = [];
      for (let i = 0; i < ring.length; i++) {
        if (i && (outside(ring[i - 1]) || outside(ring[i]))) {
          if (line.length > 1) lines.push(line);
          line = [];
        }
        if (!outside(ring[i])) line.push(native(ring[i]));
      }
      if (line.length > 1) lines.push(line);
    }
  }
  return lines;
}
export const pathOf = (lines, project = (p) => p) => lines.map((line) => {
  let pen = 'M';
  return line.map(([x, y]) => {
    const p = project([x, y]);
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) { pen = 'M'; return ''; }
    const step = `${pen}${p[0].toFixed(3)},${p[1].toFixed(3)}`;
    pen = 'L';
    return step;
  }).join('');
}).join('');
/** Window to trace around the visible one, or the current one if it still serves. */
export function traceWindow(current, [x0, y0, x1, y1], width, height, cells = 900) {
  const w = x1 - x0, h = y1 - y0;
  if (!(w > 1 && h > 1)) return current;
  const grow = 0.3, next = [Math.max(0, Math.floor(x0 - w * grow)), Math.max(0, Math.floor(y0 - h * grow)), Math.min(width, Math.ceil(x1 + w * grow)), Math.min(height, Math.ceil(y1 + h * grow))];
  const level = (b) => Math.max(0, Math.ceil(Math.log2(Math.max(b[2] - b[0], b[3] - b[1]) / cells)));
  if (current && current[0] <= x0 && current[1] <= y0 && current[2] >= x1 && current[3] >= y1 && level(current) === level(next)) return current;
  return next;
}
