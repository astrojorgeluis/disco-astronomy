import { glColor } from '../theme/palettes';
/* eslint-disable react-refresh/only-export-components -- SVG composition and export share this module. */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Renderer } from './Renderer';
import { TileCache } from './TileCache';
import AxisLayer from './AxisLayer';
import ColorbarLayer from './ColorbarLayer';
import { cameraTransform, fitImageCamera, visibleBounds } from './camera';
import {
  pixelScreen,
  diskToSky,
  skyToProduct,
  productToSky,
  offsetsWorld,
} from './scienceCoords';
import { parseWcs, pixToWorld, worldToPix } from './wcs';
import { isOpen, regionPaths } from './sharedRegions';
import { api } from '../api/client';
import { uprightClip } from './presentation';
import latin from '@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2?url';
import latinExt from '@fontsource-variable/inter/files/inter-latin-ext-opsz-normal.woff2?url';
import greek from '@fontsource-variable/inter/files/inter-greek-opsz-normal.woff2?url';
import { figureGrid, figureScale, movePath } from './figure';
let fontCSSOnce = null;
/** The figure is a standalone image: the letters of the interface are embedded in it. */
function exportFont() {
  fontCSSOnce ??= Promise.all([[latin, 'U+0-FF,U+2000-206F,U+2212'], [latinExt, 'U+100-2BA'], [greek, 'U+370-3FF']].map(fontFace))
    .then((faces) => faces.join(''))
    .catch((error) => { fontCSSOnce = null; throw error; });
  return fontCSSOnce;
}
async function fontFace([url, range]) {
  const response = await fetch(url);
  if (!response.ok) return '';
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `@font-face{font-family:'Inter Variable';src:url(data:font/woff2;base64,${btoa(binary)}) format('woff2');font-weight:100 900;unicode-range:${range};}`;
}
export function wireSnapshot(s, scope = s.scope) {
  return {
    image_id: s.image_id,
    product: s.product,
    source_revision: s.source_revision,
    run_id: s.run_id,
    scope,
    bounds: s.bounds,
  };
}
async function validate(s, signal) {
  return api.validateExport(wireSnapshot(s), signal);
}
function Shapes({ s, view, plot, clip, dataClip }) {
  const h = s.meta.height,
    k = view.k,
    wcs = parseWcs(s.header),
    screen = (x, y) => pixelScreen(x, y, view, h),
    parts = [];
  // Already in the pixels of this view: see `regionOn`.
  for (const r of s.regions) {
    const c = screen(r.cx || 0, r.cy || 0), open = isOpen(r);
    const text = (points) => points.map((p) => { const q = screen(p.x, p.y); return `${q.x},${q.y}`; }).join(' ');
    parts.push(
      <g key={r.id} fill="none" stroke={r.color || '#10b981'} strokeWidth="1.5" clipPath={dataClip ? `url(#${dataClip})` : undefined}>
        {r.type === 'point' ? <path d={`M${c.x - 5},${c.y}h10 M${c.x},${c.y - 5}v10`} />
          : r.type === 'path' ? r.lines.map((points, i) => <polyline key={i} points={text(points)} />)
          : regionPaths(r).map((points, i) => (open ? <polyline key={i} points={text(points)} /> : <polygon key={i} points={text(points)} />))}
      </g>,
    );
  }
  if (s.geometry && s.product === 'data' && s.meta.disk) {
    const disk = { ...s.meta.disk, ...s.params },
      pts = Array.from({ length: 121 }, (_, i) => {
        const t = (i / 120) * 2 * Math.PI,
          sky = diskToSky(
            s.params.rout * Math.cos(t),
            s.params.rout * Math.sin(t),
            disk,
          ),
          p = skyToProduct(sky.east, sky.north, { ...s.meta, disk }, wcs);
        return screen(p.x, p.y);
      });
    const c = screen(s.params.cx, s.params.cy);
    parts.push(
      <g key="geometry" fill="none" stroke="#44ddcc" strokeWidth="1.5">
        <polyline points={pts.map((p) => `${p.x},${p.y}`).join(' ')} />
        <circle cx={c.x} cy={c.y} r="4" stroke="white" />
      </g>,
    );
  }
  if (s.viz.contours && s.contourPaths.length) {
    parts.push(
      <g key="contours" clipPath={dataClip ? `url(#${dataClip})` : undefined}>
        {s.contourPaths.map((d, i) => (
          <path
            key={i}
            d={movePath(d, s.pathView || s.view, view)}
            fill="none"
            stroke={s.viz.contourColor}
            strokeWidth={s.viz.contourWidth || 1}
          />
        ))}
      </g>,
    );
  }
  if (s.marker) {
    const p = screen(s.marker.x, s.marker.y);
    parts.push(
      <path
        key="cursor"
        d={`M${p.x - 6},${p.y}h12 M${p.x},${p.y - 6}v12`}
        stroke="white"
        opacity=".8"
      />,
    );
  }
  const header = Object.fromEntries(s.header.map((r) => [r.key, r.value])),
    major = Number(header.BMAJ || 0) * 3600,
    minor = Number(header.BMIN || 0) * 3600,
    scale = wcs?.pixelScale || s.meta.pixel_scale;
  if (s.product === 'data' && (wcs || s.meta.disk) && scale) {
    if (s.settings.beam && s.prefs.beam && major > 0 && minor > 0) {
      const center = wcs && pixToWorld(wcs, s.meta.width / 2, h / 2),
        middle = wcs ? null : productToSky(s.meta.width / 2, h / 2, s.meta, null),
        angle = (Number(header.BPA || 0) * Math.PI) / 180;
      const pts = Array.from({ length: 65 }, (_, i) => {
        const t = (i / 64) * 2 * Math.PI,
          E =
            (Math.sin(angle) * major * Math.cos(t) +
              Math.cos(angle) * minor * Math.sin(t)) /
            2,
          N =
            (Math.cos(angle) * major * Math.cos(t) -
              Math.sin(angle) * minor * Math.sin(t)) /
            2,
          world = wcs && offsetsWorld(E, N, center.ra, center.dec),
          p = wcs ? worldToPix(wcs, world.ra, world.dec) : skyToProduct(middle.east + E, middle.north + N, s.meta, null);
        const q=screen(p.x,p.y),origin=screen(s.meta.width/2,h/2);
        return `${48+q.x-origin.x},${plot.height-65+q.y-origin.y}`;
      });
      parts.push(
        <polygon
          key="beam"
          points={pts.join(' ')}
          fill="white"
          fillOpacity=".5"
          stroke="white"
        />,
      );
    }
    const maxArc = ((plot.width * 0.15) / k) * scale,
      step = 10 ** Math.floor(Math.log10(Math.max(maxArc, 1e-8))),
      arc = Math.max(1, Math.floor(maxArc / step)) * step,
      length = (arc / scale) * k;
    if (s.layers?.scale !== false) parts.push(
      <g key="scale" stroke="white" fill="white">
        <path
          d={`M${plot.width - 30 - length},${plot.height - 40}h${length}`}
        />
        <text
          x={plot.width - 30 - length / 2}
          y={plot.height - 46}
          fontSize="11"
          textAnchor="middle"
          stroke="none"
        >
          {arc.toPrecision(2)}″
        </text>
      </g>,
    );
  }
  return (
    <g
      transform={`translate(${plot.left},${plot.top})`}
      clipPath={`url(#${clip})`}
    >
      {parts}
    </g>
  );
}
async function svgImage(svg, signal) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })),
      img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (signal?.aborted) reject(new DOMException('Cancelled', 'AbortError'));
      else resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not render image overlays'));
    };
    img.src = url;
  });
}
async function renderView(
  s,
  { scope = 'visible', scale = 1, index = 0, signal, onProgress = () => {} } = {},
) {
  await validate(s, signal);
  await document.fonts.ready;
  const canvas = document.createElement('canvas'),
    r = new Renderer(canvas, { preserveDrawingBuffer: true, pixelRatio: 1 });
  let cache;
  try {
    const maxSide = Math.min(
        8192,
        r.gl.getParameter(r.gl.MAX_RENDERBUFFER_SIZE),
        r.gl.getParameter(r.gl.MAX_TEXTURE_SIZE),
      ),
      factor = Math.min(
        scale,
        maxSide / s.size.width,
        maxSide / s.size.height,
        Math.sqrt(32000000 / (s.size.width * s.size.height)),
      );
    const camera =
        scope === 'full' && !s.framed
          ? fitImageCamera(s.meta.width, s.meta.height, s.plot, s.view.basis)
          : s.camera,
      view = cameraTransform(camera, s.plot, s.meta.height, s.view.basis),
      bounds = visibleBounds(camera, s.plot, s.meta.width, s.meta.height, s.view.basis);
    onProgress('Loading image tiles…');
    const overview = await api.fetchRaster(s.product, s.image_id, 512, signal);
    r.setImageSize(s.meta.width, s.meta.height);
    r.uploadOverview(overview.data, overview.meta.width, overview.meta.height);
    r.setLut(s.viz.cmap, s.viz.invert);
    cache = new TileCache({
      maxBytes: 128 * 1048576,
      concurrency: 6,
      fetchTile: async (z, x, y, abort) =>
        (await api.fetchTile(s.image_id, s.product, z, x, y, abort)).data,
      onEvict: (key) => r.removeTile(key),
    });
    const abort = () => cache.clear();
    signal?.addEventListener('abort', abort, { once: true });
    const metadata = await api.rasterMeta(s.product, s.image_id),
      z = Math.max(
        0,
        Math.min(
          metadata.n_levels - 1,
          Math.round(Math.log2(Math.max(1, 1 / (view.k * factor)))),
        ),
      );
    let count = 0;
    await cache.requestVisible({
      z,
      imgW: s.meta.width,
      imgH: s.meta.height,
      x0: bounds[0],
      y0: bounds[1],
      x1: bounds[2],
      y1: bounds[3],
      onTile: (level, x, y, data) => {
        if (signal?.aborted) return;
        r.uploadTile(level, x, y, data);
        onProgress(`Preparing image · ${++count} tiles`);
      },
    });
    signal?.removeEventListener('abort', abort);
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (cache.lastError) throw cache.lastError;
    const result = document.createElement('canvas');
    result.width = Math.floor(s.size.width * factor);
    result.height = Math.floor(s.size.height * factor);
    const ctx = result.getContext('2d');
    const background = s.background || '#272331';
    if (background !== 'transparent') {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, result.width, result.height);
    }
    r.setClearColor(
      ...(s.viz.nanBackground ? glColor(s.viz.nanBackground) : s.empty || glColor(s.viewerBackground || background)),
    );
    r.resize(s.plot.width * factor, s.plot.height * factor);
    const drawn = { ...view, k: view.k * factor, x: view.x * factor, y: view.y * factor };
    r.render({
      ...s.viz,
      ...s.limits,
      transform: drawn,
      clip: uprightClip(s.meta, drawn, s.params?.rout),
    });
    ctx.drawImage(canvas, s.plot.left * factor, s.plot.top * factor);
    const settings = {
        ...s.settings,
        color: s.settings.color || s.textColor || '#b983ff',
      },
      wcs = parseWcs(s.header);
    const clip = `plot-clip-${index}`, shown = uprightClip(s.meta, view, s.params?.rout);
    const overlay = (
      <svg
        key={index}
        overflow="hidden"
        width={s.size.width}
        height={s.size.height}
        style={{
          fontFamily: '"Inter Variable", Inter, sans-serif',
          '--disco-text': settings.color,
          '--disco-wcs-axis': settings.color,
          '--disco-font': '"Inter Variable", Inter, sans-serif',
        }}
      >
        <defs>
          <clipPath id={clip}>
            <rect x="0" y="0" width={s.plot.width} height={s.plot.height} />
          </clipPath>
          {shown && <clipPath id={`${clip}-data`}><rect {...shown} /></clipPath>}
        </defs>
        <Shapes s={s} view={view} plot={s.plot} clip={clip} dataClip={shown ? `${clip}-data` : null} />
        <AxisLayer
          meta={s.meta}
          wcs={wcs}
          view={view}
          height={s.meta.height}
          plot={s.plot}
          params={s.params}
          settings={settings}
          axesVisible={s.viz.showAxes}
        />
        {s.viz.showColorbar && (
          <ColorbarLayer
            size={s.size}
            plot={s.plot}
            settings={settings}
            viz={s.viz}
            limits={s.limits}
            unit={s.colorbarLabel || s.meta.unit}
            id={`export-lut-${index}`}
          />
        )}
        {s.meta.frame === 'polar' && s.viz.showAxes && s.plot.width > 420 && (
          <text
            x={s.plot.left + s.plot.width}
            y={s.plot.top + s.plot.height + settings.fontSize + settings.labelSize + 10}
            textAnchor="end"
            style={{ fill: settings.color, fontSize: 11 }}
          >
            {s.note ?? '0° = +major; positive towards +minor'}
          </text>
        )}
      </svg>
    );
    return {
      canvas: result,
      overlay,
      factor,
    };
  } finally {
    cache?.clear();
    r.destroy();
    r.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

const toBlob = (canvas) => new Promise((resolve, reject) =>
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
/** One image with every view in a grid, under an optional figure title. */
export async function captureFigure(views, { columns, title = '', titleSize = 18, gap = 12, scale = 1, signal, onProgress = () => {}, ...options } = {}) {
  const grid = figureGrid(views.map((v) => v.size), { columns, gap, header: title ? titleSize + 18 : 0 }),
    canvas = document.createElement('canvas'), first = views[0], panels = [];
  let factor = figureScale(grid, scale);
  for (const [index, view] of views.entries()) {
    const panel = await renderView(view, { ...options, index, scale: factor, signal,
      onProgress: (text) => onProgress(views.length > 1 ? `View ${index + 1} of ${views.length} · ${text}` : text) });
    panels.push(panel);
    // A smaller GPU limit on one panel lowers the scale of the whole figure.
    factor = Math.min(factor, panel.factor);
  }
  canvas.width = Math.floor(grid.width * factor);
  canvas.height = Math.floor(grid.height * factor);
  const ctx = canvas.getContext('2d');
  if (first.background !== 'transparent') {
    ctx.fillStyle = first.background || '#272331';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  panels.forEach((panel, i) => {
    const { x, y } = grid.cells[i], { size } = views[i];
    ctx.drawImage(panel.canvas, x * factor, y * factor, size.width * factor, size.height * factor);
  });
  // All text goes in one drawing: decoding the embedded fonts dominates the cost.
  onProgress('Drawing axes and labels…');
  const fontCSS = await exportFont();
  const overlay = await svgImage(renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" width={grid.width} height={grid.height}>
      <style>{fontCSS}</style>
      {panels.map((panel, i) => <g key={i} transform={`translate(${grid.cells[i].x},${grid.cells[i].y})`}>{panel.overlay}</g>)}
    </svg>,
  ), signal);
  ctx.drawImage(overlay, 0, 0, canvas.width, canvas.height);
  if (title) {
    ctx.fillStyle = first.settings.color || first.textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${titleSize * factor}px "Inter Variable", Inter, sans-serif`;
    ctx.fillText(title, canvas.width / 2, ((titleSize + 18) / 2) * factor, canvas.width - 24 * factor);
  }
  // The files must still be the ones that were on screen.
  await Promise.all(views.map((view) => validate(view, signal)));
  return { blob: await toBlob(canvas), width: canvas.width, height: canvas.height,
    warning: factor < scale ? `Graphics limit: exported at ${factor.toFixed(2)}× instead of ${scale}×.` : null };
}
