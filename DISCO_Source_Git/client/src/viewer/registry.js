import { create } from 'zustand';
const controllers = new Map();
export const useViewerFocus = create((set) => ({
  id: null,
  product: 'data',
  imageId: null,
  /** Every view on screen: { id, imageId, product }. */
  open: [],
  setId: (id) => set({ id }),
}));
const publishOpen = () => useViewerFocus.setState({ open: [...controllers].map(([id, { imageId, product }]) => ({ id, imageId, product })) });
export function registerViewer(id, controller) {
  controllers.set(id, controller);
  publishOpen();
  if (!useViewerFocus.getState().id || useViewerFocus.getState().id===id) focusViewer(id);
  return () => {
    if (controllers.get(id) === controller) controllers.delete(id);
    publishOpen();
    if (useViewerFocus.getState().id === id) {
      const next=controllers.keys().next().value;
      if(next) focusViewer(next);else useViewerFocus.setState({id:null,product:'data',imageId:null});
    }
  };
}
export function activeViewer() {
  return (
    controllers.get(useViewerFocus.getState().id) ||
    controllers.values().next().value
  );
}
/** The view that shows a product, the focused one first. */
export function viewerOf(imageId, product) {
  const shows = (c) => c?.ready && c.imageId === imageId && c.product === product;
  const focused = controllers.get(useViewerFocus.getState().id);
  return shows(focused) ? focused : [...controllers.values()].find(shows) || null;
}
const ORDER = ['data', 'deproj', 'polar', 'model', 'residuals'];
/** Every open view with pixels on screen, each original before its results. */
export function readyViewers() {
  const focused = useViewerFocus.getState().id;
  return [...controllers].filter(([, c]) => c.ready && c.snapshot)
    .sort(([, a], [, b]) => String(a.imageId).localeCompare(String(b.imageId)) || ORDER.indexOf(a.product) - ORDER.indexOf(b.product))
    .map(([id, controller]) => ({ id, controller, focused: id === focused }));
}
export function focusViewer(id) {
  const controller=controllers.get(id);
  if(controller) useViewerFocus.setState({id,imageId:controller.imageId,product:controller.product});
}
/** Fit the active view and those linked to it, or every view of one image. */
export function fitViewers(imageId = null) {
  const active = imageId ? [...controllers.values()].find((c) => c.imageId === imageId && c.linked && c.product !== 'polar') : activeViewer();
  if (!active) return;
  const group = [...controllers.values()].filter(
    (c) =>
      c.ready &&
      c.imageId === active.imageId &&
      c.linked &&
      c.product !== 'polar',
  );
  if (!active.linked || active.product === 'polar') {
    active.fit();
    return;
  }
  if (!group.length) return;
  // A result docked in a small panel is fitted by itself; it must not shrink
  // the disk in the main views to match.
  const best = Math.max(...group.map((c) => c.fitScale())), large = group.filter((c) => c.fitScale() >= best * 0.7);
  const scale = Math.min(...large.map((c) => c.fitScale()));
  for (const c of group) c.fit(large.includes(c) ? scale : undefined);
}

/** Field of another ready view of the same image, so comparisons open matched. */
export function linkedField(id, imageId) {
  for (const [key, c] of controllers)
    if (key !== id && c.ready && c.linked && c.imageId === imageId && c.product !== 'polar') {
      const field = c.getField?.();
      if (field) return { ...field, whole: 1 / field.scale <= c.fitScale() * 1.1 };
    }
  return null;
}

export function fitWhenReady(imageId, minimum = 1) {
  const started = performance.now();
  let sizes = '', since = started;
  const attempt = () => {
    const group = [...controllers.values()].filter(
      (c) => c.imageId === imageId && c.product !== 'polar',
    );
    // Panels may still be taking their new size: fit once it has settled.
    const now = group.map((c) => c.fitScale()).join();
    if (now !== sizes) { sizes = now; since = performance.now(); }
    if (group.length >= minimum && group.every((c) => c.ready) && performance.now() - since > 80) {
      fitViewers(imageId);
      return;
    }
    if (performance.now() - started < 5000) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}

export function viewerResources() {
  return [...controllers].map(([id,viewer])=>({id,image_id:viewer.imageId,product:viewer.product,...viewer.getResources?.()}));
}
