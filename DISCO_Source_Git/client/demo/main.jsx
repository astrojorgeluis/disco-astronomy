/** DISCO in a page of the site: the real interface over a small backend that
 * runs here. The geometry is ready, and Deproject is the only control that works. */
import { createBackend } from './backend.js';
import { LAYOUT_REVISION, tab } from '../src/workspace/model.js';
import images from './images/index.json';
import image from './images/AS209.bin?url';
import './demo.css';

const kept = new Map();
const memory = {
  getItem: (key) => kept.get(key) ?? null,
  setItem: (key, value) => { kept.set(key, String(value)); },
  removeItem: (key) => { kept.delete(key); },
  clear: () => kept.clear(),
  key: (i) => [...kept.keys()][i] ?? null,
  get length() { return kept.size; },
};
Object.defineProperty(window, 'localStorage', { configurable: true, value: memory });

// A large image, and under it the disk, its profile and the list of images.
const area = (id, weight, ...children) => ({ type: 'tabset', id, weight, children });
memory.setItem('disco-layout-v6', JSON.stringify({
  science_revision: LAYOUT_REVISION,
  global: { tabSetMinWidth: 180, tabSetMinHeight: 110, tabSetTabStripHeight: 20, tabSetHeaderHeight: 20, tabEnableRename: false, splitterSize: 4 },
  borders: [],
  layout: { type: 'row', children: [{ type: 'row', weight: 100, children: [
    area('main-view', 62, { ...tab('viewer', { role: 'main', mode: 'single', orientation: 'original' }), name: 'Image Viewer' }),
    { type: 'row', weight: 38, children: [
      area('geometry-area', 28, { ...tab('geometry'), name: 'Geometry' }),
      area('rendering-area', 44, tab('radialProfile'), tab('cumulative'), tab('gaussianFit'), tab('spatial', { axis: 'x' }), tab('contours'), tab('render')),
      area('list-area', 28, tab('images'), tab('regions'), tab('header')),
    ] },
  ] }] },
}));

const network = window.fetch.bind(window);
const answer = createBackend(images, async () => {
  const response = await network(image);
  if (!response.ok) throw new Error('The image could not be loaded. Reload the page to try again.');
  return response.arrayBuffer();
});
window.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input, location.href);
  return url.pathname.startsWith('/api/') ? answer(url, options) : network(input, options);
};

const button = (text) => [...document.querySelectorAll('.geometry-panel button')].find((b) => b.textContent.trim() === text);
const note = Object.assign(document.createElement('div'), { className: 'demo-note', textContent: 'In this demo only Deproject works. Install DISCO to use the rest.' });
note.setAttribute('role', 'status');
let hide;
const refuse = (event) => {
  // The demo itself presses Find disk, so only what the reader does is stopped.
  if (!event.isTrusted || event.key === 'Tab' || button('Deproject')?.contains(event.target)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type !== 'pointerdown' && event.type !== 'keydown') return;
  if (!note.isConnected) document.body.append(note);
  note.classList.add('shown');
  clearTimeout(hide);
  hide = setTimeout(() => note.classList.remove('shown'), 2500);
};
for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'keydown', 'keyup', 'keypress', 'beforeinput', 'dragstart', 'dragover', 'drop', 'paste']) window.addEventListener(type, refuse, { capture: true, passive: false });
// The wheel still scrolls the page around the demo, and does not zoom the image.
window.addEventListener('wheel', (event) => event.stopImmediatePropagation(), { capture: true, passive: true });

const { default: usePreferences } = await import('../src/workspace/preferences.js');
const { default: useVizStore } = await import('../src/state/viz.js');
usePreferences.getState().set({ palette: 'violet', theme: 'dark' });
// asinh shows faint rings beside a bright centre.
useVizStore.setState({ imageSettings: { AS209: { stretch: 'asinh', cmap: 'inferno' } } });
// Imported only now: the app reads its settings while it loads.
await import('../src/main.jsx');

const ready = setInterval(() => {
  const find = button('Find disk'), deproject = button('Deproject');
  if (!find || find.disabled || !deproject) return;
  clearInterval(ready);
  find.click();
  deproject.classList.add('demo-next');
  deproject.addEventListener('click', () => deproject.classList.remove('demo-next'), { once: true });
}, 100);
