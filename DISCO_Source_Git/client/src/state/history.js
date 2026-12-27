import { create } from 'zustand';
/** Steps that can be undone: the shapes drawn on the images and the geometry
 * of each disk. Images, results and appearance are not part of it. */
const LIMIT = 100, PAUSE = 600;
export const PARAMS = { cx: 'centre', cy: 'centre', pa: 'position angle', incl: 'inclination', rout: 'radius', fov_arcsec: 'output grid', fit_rmin: 'fit range', fit_rmax: 'fit range', fit_components: 'number of Gaussians', fit_guesses: 'Gaussians', fit_baseline: 'background of the fit' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let quiet = 0, last = 0, now = () => performance.now();
export const useHistory = create(() => ({ past: [], future: [] }));
/** Runs a change that belongs to the session, not to the user. */
export function quietly(change) {
  quiet++;
  try { return change(); } finally { quiet--; }
}
/** The next change starts a step of its own. */
export const endStep = () => { last = -Infinity; };
export const clearHistory = () => { endStep(); useHistory.setState({ past: [], future: [] }); };
/** One gesture is one step: `group` joins the changes that follow closely, or
 * at any pace with `whole`, as when an ellipse takes several clicks. */
export function record(step, { group = null, whole = false } = {}) {
  if (quiet || same(step.before, step.after)) return;
  const { past } = useHistory.getState(), top = past.at(-1), time = now();
  const joined = group && top?.group === group && last > -Infinity && (whole || time - last < PAUSE);
  last = time;
  if (!joined) { useHistory.setState({ past: [...past.slice(1 - LIMIT), { ...step, group }], future: [] }); return; }
  const next = { ...top, before: { ...step.before, ...top.before }, after: { ...top.after, ...step.after }, label: top.label === step.label ? top.label : step.joined || step.label };
  if (Array.isArray(step.after)) Object.assign(next, { before: top.before, after: step.after });
  useHistory.setState({ past: same(next.before, next.after) ? past.slice(0, -1) : [...past.slice(0, -1), next], future: [] });
}
/** Applies one step back or forward; `apply` answers whether it still can. */
function travel(from, to, side, apply) {
  const steps = [...useHistory.getState()[from]];
  let step;
  do step = steps.pop(); while (step && !quietly(() => apply(step, step[side])));
  endStep();
  useHistory.setState((s) => ({ [from]: steps, [to]: step ? [...s[to], step] : s[to] }));
  return step || null;
}
export const stepBack = (apply) => travel('past', 'future', 'before', apply);
export const stepForward = (apply) => travel('future', 'past', 'after', apply);
/** Tests set the clock. */
export const setClock = (clock) => { now = clock; };
