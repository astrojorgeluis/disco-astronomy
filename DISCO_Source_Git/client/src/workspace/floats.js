/** Geometry of the panels that float over the docked ones. */
export const MIN_WIDTH = 260, MIN_HEIGHT = 160;
const clamp = (v, low, high) => Math.min(Math.max(v, low), Math.max(low, high));
/** Move (no edge) or resize a panel inside `room`; the opposite edge stays. */
export function resizeBox(box, edge, dx, dy, room) {
  if (!edge) return { ...box, x: clamp(box.x + dx, 0, room.width - 90), y: clamp(box.y + dy, 0, room.height - 26) };
  let { x, y, width, height } = box;
  if (edge.includes('e')) width = clamp(width + dx, MIN_WIDTH, room.width - x);
  if (edge.includes('s')) height = clamp(height + dy, MIN_HEIGHT, room.height - y);
  if (edge.includes('w')) { const left = clamp(x + dx, 0, x + width - MIN_WIDTH); width += x - left; x = left; }
  if (edge.includes('n')) { const top = clamp(y + dy, 0, y + height - MIN_HEIGHT); height += y - top; y = top; }
  return { x, y, width, height };
}
/** A panel leaves its place at its own size, slightly shifted so it reads as lifted. */
export function liftedBox(rect, room, viewer) {
  const width = Math.min(room.width - 20, Math.max(rect.width * 0.9, viewer ? 520 : 380)), height = Math.min(room.height - 20, Math.max(rect.height * 0.9, viewer ? 420 : 280));
  return { x: clamp(rect.x + 24, 0, room.width - width - 8), y: clamp(rect.y + 28, 0, room.height - height - 8), width, height };
}
