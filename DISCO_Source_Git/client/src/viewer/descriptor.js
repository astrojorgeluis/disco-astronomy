import { parseWcs, pixToIcrs } from './wcs.js';
/** The source follows the draft geometry; derived grids keep their computed one. */
export function liveDescriptor(product, products, raster, header, params) {
  const saved = products?.[product] || (product === 'data' ? raster?.descriptor : null);
  if (product !== 'data' || !saved) return saved || null;
  const wcs = parseWcs(header), world = wcs ? pixToIcrs(wcs, params.cx, params.cy) : null;
  return {
    ...saved,
    disk: saved.disk ? { ...saved.disk, ...params, ...(world ? { ra_deg: world.ra, dec_deg: world.dec } : {}) } : null,
    center: [params.cx, params.cy],
  };
}
