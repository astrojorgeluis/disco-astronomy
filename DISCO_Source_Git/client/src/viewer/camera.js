import { basisPoint } from './presentation.js';
import { screenPixel, productToSky, skyToProduct, rebaseOffsets } from './scienceCoords.js';
/** Pixel-centre camera independent of widget dimensions and plot margins. */
export function cameraTransform(camera, plot, height, basis = null) {
  if (basis) {
    const p = basisPoint(camera.cx, camera.cy, basis);
    return {
      k: camera.k,
      x: plot.width / 2 - p.x * camera.k,
      y: plot.height / 2 - p.y * camera.k,
      basis
    };
  }
  return {
    k: camera.k,
    x: plot.width / 2 - (camera.cx + 0.5) * camera.k,
    y: plot.height / 2 - (height - camera.cy - 0.5) * camera.k
  };
}
/** Zoom about a screen anchor without dropping the native-to-screen basis. */
export function zoomTransform(transform,factor,x,y) {
  const k=Math.min(128,Math.max(.00001,transform.k*factor));
  return {...transform,k,x:x-(x-transform.x)*k/transform.k,y:y-(y-transform.y)*k/transform.k};
}
export function transformCamera(t, plot, height) {
  if (t.basis) {
    const p = screenPixel(plot.width / 2, plot.height / 2, t, height);
    return {
      cx: p.x,
      cy: p.y,
      k: t.k
    };
  }
  return {
    k: t.k,
    cx: (plot.width / 2 - t.x) / t.k - 0.5,
    cy: height - (plot.height / 2 - t.y) / t.k - 0.5
  };
}
export function fitCamera(width, height, plot, center = null, fieldPixels = null) {
  const w = fieldPixels || width,
    h = fieldPixels || height;
  return {
    cx: center?.x ?? (width - 1) / 2,
    cy: center?.y ?? (height - 1) / 2,
    k: Math.max(0.00001, Math.min(plot.width / w, plot.height / h) * 0.94)
  };
}
export function visibleBounds(camera, plot, width, height, basis = null) {
  if (basis) {
    const t = cameraTransform(camera, plot, height, basis),
      points = [[0, 0], [plot.width, 0], [0, plot.height], [plot.width, plot.height]].map(([x, y]) => screenPixel(x, y, t, height));
    return [Math.max(0, Math.floor(Math.min(...points.map(p => p.x)) + .5)), Math.max(0, Math.floor(Math.min(...points.map(p => p.y)) + .5)), Math.min(width, Math.ceil(Math.max(...points.map(p => p.x)) + .5)), Math.min(height, Math.ceil(Math.max(...points.map(p => p.y)) + .5))];
  }
  const halfX = plot.width / (2 * camera.k),
    halfY = plot.height / (2 * camera.k);
  return [Math.max(0, Math.floor(camera.cx - halfX + 0.5)), Math.max(0, Math.floor(camera.cy - halfY + 0.5)), Math.min(width, Math.ceil(camera.cx + halfX + 0.5)), Math.min(height, Math.ceil(camera.cy + halfY + 0.5))];
}
export function zoomCamera(camera, factor, x, y, plot) {
  const k = Math.min(128, Math.max(0.00001, camera.k * factor));
  return {
    k,
    cx: camera.cx + (x - plot.width / 2) * (1 / camera.k - 1 / k),
    cy: camera.cy - (y - plot.height / 2) * (1 / camera.k - 1 / k)
  };
}
export function validCamera(camera) {
  return !!camera && ['cx', 'cy', 'k'].every(key => Number.isFinite(camera[key])) && camera.k > 0;
}

/** A saved camera is used only if its image can be seen in it. */
export function visibleCamera(camera, width, height) {
  return camera && camera.k * Math.max(width, height) >= 48 ? camera : null;
}

/** Fit transformed footprint without clipping rotated/non-square products. */
export function fitImageCamera(width, height, plot, basis = null) {
  if (!basis) return fitCamera(width, height, plot);
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => basisPoint(x, y, basis));
  const w = Math.max(...corners.map(p => p.x)) - Math.min(...corners.map(p => p.x));
  const h = Math.max(...corners.map(p => p.y)) - Math.min(...corners.map(p => p.y));
  return {
    cx: (width - 1) / 2,
    cy: (height - 1) / 2,
    k: Math.min(plot.width / w, plot.height / h) / 1.06
  };
}

/** Keep physical position across replacement runs with different native grids. */
export function captureCamera(camera, meta, wcs, revision) {
  const point = meta?.disk && meta.frame !== 'polar' ? productToSky(camera.cx, camera.cy, meta, wcs) : null;
  return {
    ...camera,
    revision,
    ...(point ? {
      anchor: {
        ...point,
        disk: meta.disk,
        scale: meta.pixel_scale / camera.k
      }
    } : {})
  };
}
export function restoreCamera(saved, meta, wcs, revision) {
  if (!validCamera(saved)) return null;
  if (saved.revision === revision || !saved.anchor || !meta?.disk || meta.frame === 'polar') return saved;
  const sky = rebaseOffsets(saved.anchor.east, saved.anchor.north, saved.anchor.disk, meta.disk);
  const point = skyToProduct(sky.east, sky.north, meta, wcs);
  const next = point ? {
    cx: point.x,
    cy: point.y,
    k: meta.pixel_scale / saved.anchor.scale
  } : null;
  return validCamera(next) ? next : null;
}
