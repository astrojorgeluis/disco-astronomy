const KEY = 'disco-last-session';
/** DISCO starts empty; the work left open is set aside here, to be reopened. */
export const readLast = () => {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
};
export function keepLast(state) {
  if (state?.images?.length) localStorage.setItem(KEY, JSON.stringify(state));
}
export const forgetLast = () => localStorage.removeItem(KEY);
export const lastNames = () => readLast()?.images?.map((i) => i.filename).join(', ') || '';
