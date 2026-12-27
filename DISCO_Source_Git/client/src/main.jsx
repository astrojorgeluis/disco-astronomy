import '@fontsource-variable/inter/opsz.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/blueprint-theme.css';
import App from './App.jsx';
import usePreferences from './workspace/preferences';
import { applyPalette, themeOf } from './theme/palettes';
import { celebrate } from './theme/celebrate';

// One-time visual migration preserves the exact previous checkpoint for recovery.
if (!localStorage.getItem('disco-frontend-v6')) {
  for (const key of ['disco-workspace-v2','disco-layout-v4','disco-preferences-v2']) {
    const previous=localStorage.getItem(key);
    if(previous && !localStorage.getItem(key+'-before-v6')) localStorage.setItem(key+'-before-v6',previous);
  }
  usePreferences.getState().set({theme:'dark'});
  localStorage.setItem('disco-frontend-v6','1');
}
// Theme and palette are set before the first paint.
const applyLook = ({ theme, palette }) => {
  document.body.classList.toggle('bp6-dark', themeOf(theme, palette) !== 'light');
  applyPalette(palette);
};
applyLook(usePreferences.getState());
// Subscribed before React: canvases read the new colours in the same update.
usePreferences.subscribe((next, last) => {
  if (next.theme !== last.theme || next.palette !== last.palette) applyLook(next);
});

window.addEventListener('disco:analysis-complete', celebrate);

// Pinching on a touchpad zooms the image, never the page around it: a zoomed
// page gets scroll bars and slides. Ctrl and +/- still change the text size.
window.addEventListener('wheel', (e) => {
  if (e.ctrlKey && !(visualViewport?.scale > 1 && e.deltaY > 0)) e.preventDefault();
}, { passive: false, capture: true });

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
