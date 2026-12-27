import { api } from '../api/client';
import { measurable, regionOn, regionView } from '../viewer/sharedRegions';
import useSessionStore from './session';
import useNoiseStore, { geometrySignature, regionSignature } from './noise';
import useRegionsStore from './regions';
const latest = {};
/** Noise belongs to the original, wherever the region was drawn. */
const onOriginal = (region, id, header) => {
  const s = useSessionStore.getState();
  return regionOn(region, regionView(id, 'data', header, s.activeImageId === id ? s.productMetadata : null));
};
/** Noise from one background region, kept as the reference of this image. */
export async function measureRegion(id, region, header) {
  const turn = (latest[id] = (latest[id] || 0) + 1);
  const result = await api.statistics({ image_id: id, region: measurable(onOriginal(region, id, header)) });
  if (turn !== latest[id]) return;
  const { stats } = result;
  if (!(stats.npix >= 2 && stats.stddev > 0)) throw new Error(`${region.name} has no usable pixels.`);
  useNoiseStore.getState().setReference(id, {
    regionId: region.id, signature: regionSignature(region), name: region.name,
    source_revision: result.source_revision, source_file_revision: result.source_file_revision,
    mean: stats.mean, stddev: stats.stddev, rms: stats.rms, npix: stats.npix, unit: result.unit,
  });
}
/** Noise of the sky around the disk, without drawing anything. */
export async function measureAutomatic(id, params) {
  const turn = (latest[id] = (latest[id] || 0) + 1);
  const { cx, cy, incl, pa, rout } = params;
  const found = await api.noise({ image_id: id, cx, cy, incl, pa, rout });
  if (turn === latest[id]) useNoiseStore.getState().setReference(id, { ...found, automatic: true, geometry: geometrySignature(params) });
}
/** Renew a missing or outdated reference: its own region if it still exists. */
export async function ensureNoise(id, params, header) {
  const reference = useNoiseStore.getState().references[id];
  const region = reference?.regionId && useRegionsStore.getState().regions.find((r) => r.id === reference.regionId);
  try {
    if (region && onOriginal(region, id, header)) await measureRegion(id, region, header);
    else await measureAutomatic(id, params);
  } catch (e) {
    useNoiseStore.getState().setError(id, e.detail || e.message);
  }
}
