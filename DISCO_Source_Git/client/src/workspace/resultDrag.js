/** Moving result images between panels: one gesture, one rule for the target. */
const STRIP = 20, MIN_WIDTH = 200, MIN_HEIGHT = 170;
const NAMES = { left: 'Left of', right: 'Right of', top: 'Above', bottom: 'Below' };
/**
 * Where an image lands for a pointer anywhere on the screen.
 * `sets` are the panels: { id, name, x, y, width, height, images, own, only }.
 * Every point has a target, so releasing the pointer always does what the
 * outline announced. Images never cover each other: they dock side by side.
 */
export function dropTarget(sets, px, py) {
  const gap = (s) => Math.hypot(Math.max(s.x - px, 0, px - s.x - s.width), Math.max(s.y - py, 0, py - s.y - s.height));
  const set = sets.reduce((best, s) => (!best || gap(s) < gap(best) ? s : best), null);
  if (!set) return null;
  const { x, y, width, height } = set, whole = { x, y, width, height };
  if (set.only) return { id: set.id, place: null, rect: whole, label: 'Stays here' };
  const fx = Math.min(1, Math.max(0, (px - x) / width)), fy = Math.min(1, Math.max(0, (py - y - STRIP) / (height - STRIP)));
  const fits = { left: width / 2 >= MIN_WIDTH, top: height / 2 >= MIN_HEIGHT };
  fits.right = fits.left; fits.bottom = fits.top;
  const edges = Object.entries({ left: fx, right: 1 - fx, top: fy, bottom: 1 - fy }).filter(([side]) => fits[side]).sort((a, b) => a[1] - b[1]);
  const onStrip = py >= y && py < y + STRIP;
  let place = onStrip || !edges.length || edges[0][1] > 0.3 ? 'center' : edges[0][0];
  if (place === 'center' && set.images && !set.own && edges.length)
    place = edges.find(([side]) => (width >= height ? /left|right/ : /top|bottom/).test(side))?.[0] || edges[0][0];
  if (place === 'center') return { id: set.id, place: set.own ? null : 'center', rect: whole, label: set.own ? 'Stays here' : `Tab with ${set.name}` };
  const w = /left|right/.test(place) ? width / 2 : width, h = /top|bottom/.test(place) ? height / 2 : height;
  return {
    id: set.id, place, label: `${NAMES[place]} ${set.name}`,
    rect: { x: place === 'right' ? x + w : x, y: place === 'bottom' ? y + h : y, width: w, height: h },
  };
}
let cancelCurrent = null;
/** Follow the pointer from a press; `drop` runs only after a real drag. */
export function startResultDrag(event, { title, panels, drop, click }) {
  if (event.button || event.isPrimary === false) return;
  const doc = event.currentTarget.ownerDocument;
  // Panels in another window have no place to drop on; their menu still works.
  if (doc !== document) return;
  cancelCurrent?.();
  const { clientX, clientY, pointerId } = event;
  let layer = null, outline, tag, sets, target = null;
  const show = (e) => {
    if (!layer) {
      if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
      sets = panels();
      layer = Object.assign(document.createElement('div'), { className: 'result-drag' });
      outline = Object.assign(document.createElement('div'), { className: 'result-drag-target' });
      tag = Object.assign(document.createElement('div'), { className: 'result-drag-label' });
      layer.append(outline, tag);
      document.body.append(layer);
    }
    target = dropTarget(sets, e.clientX, e.clientY);
    if (!target) return;
    const { x, y, width, height } = target.rect;
    Object.assign(outline.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    outline.dataset.stay = !target.place;
    tag.textContent = `${title} → ${target.label}`;
    tag.style.transform = `translate(${Math.min(e.clientX + 14, innerWidth - tag.offsetWidth - 6)}px, ${Math.min(e.clientY + 16, innerHeight - 30)}px)`;
  };
  const move = (e) => {
    if (e.pointerId !== pointerId) return;
    // The button was released outside the window.
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) { finish(); return; }
    show(e);
    if (layer) e.stopPropagation();
  };
  const up = (e) => {
    if (e.pointerId !== pointerId) return;
    // A quick flick may end before any movement was reported.
    show(e);
    const landed = layer && target?.place ? target : null, dragged = !!layer;
    finish();
    if (landed) drop(landed);
    else if (!dragged) click?.();
    if (dragged) lastDrag = performance.now();
  };
  const cancel = (e) => { if (e.pointerId === pointerId) finish(); };
  const key = (e) => { if (e.key === 'Escape' && layer) { e.stopPropagation(); finish(); } };
  const still = (e) => e.preventDefault();
  const events = [['pointermove', move], ['pointerup', up], ['pointercancel', cancel], ['keydown', key], ['selectstart', still], ['dragstart', still]];
  function finish() {
    for (const [name, handler] of events) window.removeEventListener(name, handler, true);
    layer?.remove();
    if (cancelCurrent === finish) cancelCurrent = null;
  }
  cancelCurrent = finish;
  for (const [name, handler] of events) window.addEventListener(name, handler, true);
}
let lastDrag = -Infinity;
/** The click that ends a drag must not open a menu. */
export const justDragged = () => performance.now() - lastDrag < 250;
