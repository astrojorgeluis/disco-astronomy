import React, { useCallback, useEffect, useRef } from 'react';
import { RADIUS_LINES, useRadiusLine } from '../workspace/preferences';
import { interaction } from './InteractionEngine';
import { pixelScreen, radiusPath } from './scienceCoords';
/** The radius under the pointer in a radial chart, drawn where it lies on this
 * image. It moves with the pointer without rendering React again. */
export default function RadiusRing({ imageId, meta, wcs, view, height, follows }) {
  const group = useRef(null), { color, style, width } = useRadiusLine(), line = RADIUS_LINES[style];
  const draw = useCallback((mark) => {
    const node = group.current;
    if (!node) return;
    // Another image shares the ring only through its sky coordinates.
    const placed = mark && meta?.disk && (mark.imageId === imageId || follows && Number.isFinite(mark.disk.ra_deg) && Number.isFinite(meta.disk.ra_deg));
    const d = placed ? radiusPath(mark.radius, mark.disk, meta, wcs).map((line) => 'M' + line.map((p) => { const s = pixelScreen(p.x, p.y, view, height); return `${s.x.toFixed(1)},${s.y.toFixed(1)}`; }).join('L')).join('') : '';
    for (const path of node.children) path.setAttribute('d', d);
  }, [imageId, meta, wcs, view, height, follows]);
  useEffect(() => {
    draw(interaction.latest.get('radius'));
    return interaction.subscribe('radius', draw);
    // `style`: drawn again when it comes back after being hidden.
  }, [draw, style]);
  if (!line) return null;
  return <svg className="radius-ring" aria-hidden="true"><g ref={group} strokeDasharray={line.dash}><path stroke="rgba(0,0,0,.45)" strokeWidth={width + 1.5} /><path stroke={color} strokeWidth={width} /></g></svg>;
}
