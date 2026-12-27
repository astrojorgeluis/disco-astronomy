import React, { useEffect, useMemo, useRef } from 'react';
import { useWidgetSession } from '../workspace/context';
import { interaction } from './InteractionEngine';
import { registerSampler } from './cursorSampler';
import { followCursor, insideImage } from './scienceCoords';
import { planeOffset } from './cuts';
import { formatAxis } from './axes';
import { liveDescriptor } from './descriptor';
import { parseWcs, pixToWorld } from './wcs';
let next = 0;
const number = v => {
  if (!Number.isFinite(v)) return 'NaN';
  const m = Math.abs(v);
  return m !== 0 && (m < 1e-3 || m >= 1e5) ? v.toExponential(4) : String(Number(v.toPrecision(5)));
};
function coordinate(p, meta, wcs, native) {
  if (meta.frame === 'sky' && wcs) {
    const world = pixToWorld(wcs, p.x, p.y);
    return `${wcs.frame}: (${formatAxis(world.ra, 'ra', { format: 'sexagesimal', precision: 4 })}, ${formatAxis(world.dec, 'dec', { format: 'sexagesimal', precision: 3 })})`;
  }
  if (meta.frame !== 'sky') {
    const [u, v] = meta.axes.map((axis, i) => ((i ? p.y : p.x) - axis.reference_pixel) * axis.increment + axis.reference_value);
    if (meta.frame === 'polar') return `Disk: (R ${u.toFixed(4)}″, φ ${v.toFixed(2)}°)`;
    if (native) return `Disk: (minor ${u.toFixed(4)}″, major ${v.toFixed(4)}″)`;
  }
  const offset = planeOffset(p, meta, wcs);
  return offset ? `${meta.frame === 'sky' ? 'Offset' : 'Disk'}: (E ${offset.east.toFixed(3)}″, N ${offset.north.toFixed(3)}″)` : '';
}

/** Coordinates follow the pointer locally. The value arrives with the shared
 * sample and is dimmed while it still belongs to the previous position. */
export default function CursorReadout({ product = 'data', descriptor, presentation = {} }) {
  const imageId = useWidgetSession(s => s.activeImageId), header = useWidgetSession(s => s.headerInfo);
  const products = useWidgetSession(s => s.productMetadata), raster = useWidgetSession(s => s.rasterMeta), params = useWidgetSession(s => s.params);
  const wcs = useMemo(() => parseWcs(header), [header]);
  const meta = useMemo(() => descriptor || liveDescriptor(product, products, raster, header, params), [descriptor, product, products, raster, header, params]);
  const root = useRef(null), world = useRef(null), pixel = useRef(null), value = useRef(null);
  const native = presentation.orientation === 'native';
  useEffect(() => {
    if (!imageId || !meta) return;
    let point = null;
    const id = `value:${++next}`;
    const draw = position => {
      const p = followCursor(position, imageId, product, meta, wcs);
      point = insideImage(p, meta) ? p : null;
      root.current.hidden = !point;
      if (!point) return;
      world.current.textContent = coordinate(point, meta, wcs, native);
      pixel.current.textContent = `Image: (${Math.round(point.x)}, ${Math.round(point.y)})`;
      value.current.dataset.stale = 'true';
    };
    const consumer = {
      id,
      request: position => {
        const p = followCursor(position, imageId, product, meta, wcs);
        return insideImage(p, meta) ? { image_id: imageId, product, x: p.x, y: p.y } : null;
      },
      accept: (sample, item) => {
        if (!point) return;
        value.current.textContent = `${sample.value == null ? 'NaN' : `${number(sample.value)} ${meta.unit || ''}`}`;
        value.current.dataset.stale = String(Math.round(item.x) !== Math.round(point.x) || Math.round(item.y) !== Math.round(point.y));
      },
    };
    const unregister = registerSampler(id, consumer), unsubscribe = interaction.subscribe('cursor', draw);
    value.current.textContent = '';
    draw(interaction.latest.get('cursor'));
    return () => { unregister(); unsubscribe(); };
  }, [imageId, product, meta, wcs, native]);
  return (
    <div className="science-readout" ref={root} hidden>
      <span ref={world} /><span className="readout-pixel" ref={pixel} /><span className="readout-value" ref={value} />
    </div>
  );
}
