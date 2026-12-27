import { contours } from 'd3-contour';
import { contourLines } from './contourPaths.js';
self.onmessage = ({ data: { values, levels, ...window } }) => {
  const clean = Array.from(values, v => Number.isFinite(v) ? v : -Infinity);
  const traced = contours().size([window.width, window.height]).thresholds(levels)(clean);
  self.postMessage(traced.map(shape => contourLines(shape.coordinates, window)));
};
