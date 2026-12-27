import { create } from 'zustand';
/** Durable cameras indexed by stable pane, image and product identity. */
export const useViewportStore = create(set => ({
  cameras: {},
  setCamera: (key, camera) => set(s => ({
    cameras: {
      ...s.cameras,
      [key]: {
        ...camera
      }
    }
  })),
  clearTransform: () => set({
    cameras: {}
  })
}));
export default useViewportStore;
export function migrateCameras(cameras = {}, version = 3) {
  if (version >= 6) return cameras;
  return Object.fromEntries(Object.entries(cameras).map(([key, value]) => {
    const parts = key.split(':');
    return [parts.length === 4 && parts[0] === 'science' ? `${parts[0]}:${parts[1]}:${parts[3]}:${parts[2]}:${parts[3]}` : key, value];
  }));
}
