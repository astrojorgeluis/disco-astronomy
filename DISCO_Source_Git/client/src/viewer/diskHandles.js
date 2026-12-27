const RAD = Math.PI / 180;
const wrap = (angle) => ((angle % 180) + 180) % 180;
/** Position angle, east of north, and length of a line on the sky. */
export const axisOf = (east, north) => ({ pa: wrap(Math.atan2(east, north) / RAD), length: Math.hypot(east, north) });
/** Pulling an end of the major axis turns the ellipse and sets its radius. */
export function pullMajor(east, north) {
  const { pa, length } = axisOf(east, north);
  return length > 0 ? { pa, rout: length } : null;
}
/** Pulling an end of the minor axis tilts the disk; its radius stays. */
export function pullMinor(east, north, { pa, rout }) {
  const across = Math.abs(Math.sin(pa * RAD) * north - Math.cos(pa * RAD) * east);
  return { incl: Math.min(89, Math.acos(Math.min(1, across / rout)) / RAD) };
}
/** Sky offsets of the outline and of the ends of both axes. */
export function outline({ incl, pa, rout }, steps = 120) {
  const c = Math.cos(incl * RAD), s = Math.sin(pa * RAD), k = Math.cos(pa * RAD);
  const at = (minor, major) => ({ east: -k * c * minor + s * major, north: s * c * minor + k * major });
  return {
    rim: Array.from({ length: steps + 1 }, (_, i) => at(rout * Math.cos(i / steps * 2 * Math.PI), rout * Math.sin(i / steps * 2 * Math.PI))),
    major: [at(0, rout), at(0, -rout)],
    minor: [at(rout, 0), at(-rout, 0)],
  };
}
