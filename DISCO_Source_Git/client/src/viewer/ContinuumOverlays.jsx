import React, { useEffect, useId, useMemo, useState } from 'react';
import { pathOf, screenMatrix, traceWindow } from './contourPaths';
import useNoiseStore, { validNoise, sigmaLevels, rmsOf } from '../state/noise';
import useRegionsStore from '../state/regions';
import { outline } from './diskHandles';
import { offsetsWorld, pixelScreen, productToSky, skyToProduct } from './scienceCoords';
import { api } from '../api/client';
import { parseWcs, pixToWorld, worldToPix, pixToIcrs, icrsToPix } from './wcs';
import usePreferences from '../workspace/preferences';
export default function ContinuumOverlays({
  imageId,
  product,
  headerInfo,
  meta,
  imgW,
  imgH,
  width,
  height,
  transform,
  view,
  clip,
  bounds,
  viz,
  sourceRevision,
  sourceFileRevision,
  revision,
  onContourScene,
  showBeam = true,
}) {
  const p = usePreferences();
  const reference = useNoiseStore((s) => s.references[imageId]);
  const regions = useRegionsStore((s) => s.regions);
  const noiseValid = validNoise(
    reference,
    regions,
    sourceRevision,
    sourceFileRevision,
  );
  const [contours, setContours] = useState(null), [area, setArea] = useState(null);
  const header = useMemo(
    () => Object.fromEntries(headerInfo.map((r) => [r.key, r.value])),
    [headerInfo],
  );
  const wcs = useMemo(() => parseWcs(headerInfo), [headerInfo]);
  const scale = wcs?.pixelScale || meta?.pixel_scale || 0;
  const major = Number(header.BMAJ || 0) * 3600,
    minor = Number(header.BMIN || 0) * 3600;
  const sigma = viz.contourMode === 'sigma', on = !!imageId && viz.contours && (!sigma || noiseValid);
  const foreign = viz.contourImageId && viz.contourImageId !== imageId ? viz.contourImageId : null;
  const [bx0, by0, bx1, by1] = bounds || [];
  // Contours are traced on the pixels of the field on display, not on a
  // thumbnail of the image, and again when the view leaves that field.
  useEffect(() => {
    if (!on || foreign || bx0 === undefined) return;
    const timer = setTimeout(() => setArea((current) => {
      const same = current?.key === `${imageId}:${product}:${revision}`;
      const next = traceWindow(same ? current.window : null, [bx0, by0, bx1, by1], imgW, imgH);
      return same && next === current.window ? current : { key: `${imageId}:${product}:${revision}`, window: next };
    }), 120);
    return () => clearTimeout(timer);
  }, [on, foreign, imageId, product, revision, bx0, by0, bx1, by1, imgW, imgH]);
  const cos = meta?.frame === 'disk' ? Math.cos((meta.disk?.incl || 0) * Math.PI / 180) : 1;
  // A beam covers this many native pixels in the product on display.
  const beamPixels = meta?.frame === 'polar' || !(major > 0 && minor > 0 && meta?.pixel_scale > 0) ? 0
    : (Math.PI / 4) * major * minor / meta.pixel_scale ** 2 / Math.max(cos, 0.05);
  const smallest = viz.contourSpecks ? 0 : beamPixels;
  const rms = reference ? rmsOf(reference) : null;
  useEffect(() => {
    if (!on || (!foreign && area?.key !== `${imageId}:${product}:${revision}`)) return;
    let live = true;
    const ctrl = new AbortController();
    const worker = new Worker(new URL('./ContourWorker.js', import.meta.url), {
      type: 'module',
    });
    (async () => {
      try {
        const [{ data, meta: grid }, sourceHeader] = await Promise.all([
          foreign ? api.fetchCutout('data', foreign, [0, 0, 1e9, 1e9], 1024, ctrl.signal)
            : api.fetchCutout(product, imageId, area.window, 900, ctrl.signal),
          foreign ? api.getHeader(foreign) : null,
        ]);
        if (!live) return;
        const levels = sigma
          ? sigmaLevels({ rms }, viz.sigmaLevels)
          : (viz.contourLevels || '').split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite).slice(0, 32);
        if (!levels.length && !sigma)
          for (const fraction of [0.1, 0.3, 0.5, 0.7, 0.9])
            levels.push(grid.min + (grid.max - grid.min) * fraction);
        worker.onmessage = (e) => {
          if (live) setContours({ lines: e.data, revision, foreign, sourceWcs: foreign ? parseWcs(sourceHeader.header) : null });
        };
        worker.postMessage({
          values: data, levels, width: grid.width, height: grid.height, factor: grid.decimation, x0: grid.x0, y0: grid.y0,
          smallest: foreign ? 0 : smallest / grid.decimation ** 2,
        }, [data.buffer]);
      } catch (e) {
        if (live && e.name !== 'AbortError') setContours(null);
      }
    })();
    return () => {
      live = false;
      ctrl.abort();
      worker.terminate();
    };
  }, [on, sigma, foreign, area, imageId, product, revision, viz.contourLevels, viz.sigmaLevels, rms, smallest]);
  // Paths stay in image pixels: panning and zooming only change one matrix.
  const paths = useMemo(() => {
    if (!on || !contours || contours.revision !== revision || contours.foreign !== foreign) return [];
    if (!foreign) return contours.lines.map((lines) => pathOf(lines));
    if (!wcs || !contours.sourceWcs || product !== 'data') return [];
    return contours.lines.map((lines) => pathOf(lines, ([x, y]) => {
      const world = pixToIcrs(contours.sourceWcs, x, y), p = icrsToPix(wcs, world.ra, world.dec);
      return p && [p.x, p.y];
    }));
  }, [on, contours, revision, foreign, wcs, product]);
  useEffect(() => {
    onContourScene?.(paths);
  }, [paths, onContourScene]);
  const matrix = paths.length ? screenMatrix(view, imgH) : null, clipId = useId();
  return (
    <svg
      width={width}
      height={height}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
    >
      {matrix && (
        <g clipPath={clip ? `url(#${clipId})` : undefined}>
          {clip && <clipPath id={clipId}><rect {...clip} /></clipPath>}
          {paths.map((d, i) => (
            <path
              key={i}
              d={d}
              transform={`matrix(${matrix.join()})`}
              vectorEffect="non-scaling-stroke"
              stroke={viz.contourColor}
              strokeWidth={viz.contourWidth}
              strokeDasharray={sigma && Number((viz.sigmaLevels ?? '3,5,10').split(/[,\s]+/).filter(Boolean)[i]) < 0 ? '4 3' : undefined}
              fill="none"
            />
          ))}
        </g>
      )}
      {p.noiseArea && sigma && viz.contours && noiseValid && reference.automatic && product === 'data' && meta?.disk && (() => {
        const [cx, cy, incl, pa, rout] = reference.geometry.split(',').map(Number), frame = { ...meta, disk: { ...meta.disk, cx, cy, incl, pa, ...(wcs ? (({ ra, dec }) => ({ ra_deg: ra, dec_deg: dec }))(pixToIcrs(wcs, cx, cy)) : {}) } };
        const rim = outline({ incl, pa, rout: 1.2 * rout }).rim.map((s) => skyToProduct(s.east, s.north, frame, wcs)).filter(Boolean).map((q) => pixelScreen(q.x, q.y, view, imgH));
        const top = rim.reduce((a, b) => (b.y < a.y ? b : a), rim[0]);
        return top && <g className="noise-area"><polyline points={rim.map((q) => `${q.x},${q.y}`).join(' ')} /><text x={top.x} y={Math.max(38, top.y - 6)}>RMS measured outside this line</text></g>;
      })()}
      {showBeam &&
        p.beam &&
        product === 'data' &&
        major > 0 &&
        scale > 0 &&
        (() => {
          if (!wcs && !meta?.disk) return null;
          const center = wcs && pixToWorld(wcs, imgW / 2, imgH / 2),
            origin = wcs ? null : productToSky(imgW / 2, imgH / 2, meta, null),
            angle = (Number(header.BPA || 0) * Math.PI) / 180;
          const points = Array.from({ length: 65 }, (_, i) => {
            const t = (i / 64) * Math.PI * 2;
            const east =
              (Math.sin(angle) * major * Math.cos(t) +
                Math.cos(angle) * minor * Math.sin(t)) /
              2;
            const north =
              (Math.cos(angle) * major * Math.cos(t) -
                Math.sin(angle) * minor * Math.sin(t)) /
              2;
            const world = wcs && offsetsWorld(east, north, center.ra, center.dec),
              p = wcs ? worldToPix(wcs, world.ra, world.dec) : skyToProduct(origin.east + east, origin.north + north, meta, null);
            if(transform.basis) {
              const q=pixelScreen(p.x,p.y,transform,imgH),origin=pixelScreen(imgW/2,imgH/2,transform,imgH);
              return `${48+q.x-origin.x},${height-65+q.y-origin.y}`;
            }
            return `${48 + (p.x - imgW / 2) * transform.k},${height - 65 - (p.y - imgH / 2) * transform.k}`;
          }).join(' ');
          return (
            <polygon
              points={points}
              fill="white"
              fillOpacity=".5"
              stroke="white"
              strokeWidth="1"
            />
          );
        })()}
      {scale > 0 &&
        product === 'data' &&
        (() => {
          const maxArc = ((width * 0.15) / transform.k) * scale;
          const unit = 10 ** Math.floor(Math.log10(Math.max(maxArc, 1e-8)));
          const arc = Math.max(1, Math.floor(maxArc / unit)) * unit;
          const length = (arc / scale) * transform.k;
          return (
            <g stroke="white" fill="white" style={viz.nanBackground ? { filter: 'drop-shadow(0 0 1px #000) drop-shadow(0 0 1px #000)' } : undefined}>
              <path d={`M${width - 30 - length},${height - 40}h${length}`} />
              <text
                x={width - 30 - length / 2}
                y={height - 46}
                fontSize="11"
                textAnchor="middle"
                stroke="none"
              >
                {arc.toPrecision(2)}″
              </text>
            </g>
          );
        })()}
    </svg>
  );
}
