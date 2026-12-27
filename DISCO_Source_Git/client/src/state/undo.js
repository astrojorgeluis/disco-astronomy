import { stepBack, stepForward } from './history';
import useRegionsStore from './regions';
import useSessionStore from './session';
function apply(step, value) {
  if (step.kind === 'regions') {
    useRegionsStore.setState((s) => ({ regions: value, selectedRegionId: value.some((r) => r.id === s.selectedRegionId) ? s.selectedRegionId : null }));
    return true;
  }
  // The image of an old step may have been closed since.
  if (!useSessionStore.getState().images.some((i) => i.id === step.imageId)) return false;
  useSessionStore.getState().setImageParams(step.imageId, value);
  return true;
}
export const undo = () => stepBack(apply);
export const redo = () => stepForward(apply);
