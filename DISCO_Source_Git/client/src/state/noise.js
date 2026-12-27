import { create } from 'zustand';
export function regionSignature(r) {
  if (!r) return null;
  const {
    type,
    cx,
    cy,
    rx,
    ry,
    x0,
    y0,
    x1,
    y1,
    rotation,
    points,
    r_in,
    r_out,
    theta0,
    theta1,
    theta2,
    product,
  } = r;
  return JSON.stringify({
    type,
    cx,
    cy,
    rx,
    ry,
    x0,
    y0,
    x1,
    y1,
    rotation,
    points,
    r_in,
    r_out,
    theta0,
    theta1,
    theta2,
    // Absent on the original, as in saved workspaces.
    ...(product && product !== 'data' ? { product } : {}),
  });
}
export function validNoise(ref, regions, revision, fileRevision = null) {
  const region = regions.find((r) => r.id === ref?.regionId);
  return (
    !!ref &&
    (ref.source_file_revision && fileRevision
      ? ref.source_file_revision === fileRevision
      : ref.source_revision === revision) &&
    (ref.automatic || regionSignature(region) === ref.signature) &&
    ref.npix >= 2 &&
    Number.isFinite(ref.mean) &&
    Number.isFinite(ref.stddev) &&
    ref.stddev > 0
  );
}
/** RMS about zero, as contours are quoted for interferometric images. */
export const rmsOf = (ref) => ref.rms ?? Math.hypot(ref.mean || 0, ref.stddev);
/** Absolute levels: each multiple times the RMS of the original. Deprojection
 * keeps surface brightness, so the same levels hold for every product. */
export function sigmaLevels(ref, text = '3,5,10') {
  return text.split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite).slice(0, 32).map((n) => n * rmsOf(ref));
}
export const geometrySignature = ({ cx, cy, incl, pa, rout }) => [cx, cy, incl, pa, rout].join();
/** Sky "around the disk" changes when the disk is outlined again. */
export const outdatedSky = (ref, params) => !!ref?.automatic && ref.geometry !== geometrySignature(params);
export default create((set) => ({
  references: {},
  errors: {},
  measuringId: null,
  setMeasuring: (measuringId) => set({ measuringId }),
  setReference: (id, ref) =>
    set((s) => ({ references: { ...s.references, [id]: ref }, errors: { ...s.errors, [id]: null } })),
  setError: (id, error) => set((s) => ({ errors: { ...s.errors, [id]: error } })),
  restore: (references) => set({ references: references || {} }),
}));
