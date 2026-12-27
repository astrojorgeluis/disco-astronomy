import React from 'react';
import { Button, Dialog, DialogBody, FormGroup, HTMLSelect, NumericInput, SegmentedControl, Switch, Tab, Tabs } from '@blueprintjs/core';
import usePreferences, { DEFAULT_SHORTCUTS } from './preferences';
import { PALETTES, paletteId, paletteTones } from '../theme/palettes';

function PalettePicker() {
  const palette = paletteId(usePreferences((s) => s.palette)), set = usePreferences((s) => s.set);
  return (
    <div className="palette-picker" role="radiogroup" aria-label="Color palette">
      {Object.entries(PALETTES).map(([id, { label, accent }]) => (
        <button key={id} type="button" role="radio" aria-checked={palette === id} onClick={() => set({ palette: id })}>
          <i style={{ background: `linear-gradient(90deg, ${accent[1]}, ${accent[3]}, ${accent[4]})` }} />{label}
        </button>
      ))}
    </div>
  );
}

const GROUPS = [
  ['General', { open: 'Open an image', close: 'Close the active image', export: 'Export', fit: 'Fit the disk', help: 'Controls and shortcuts', theme: 'Dark or light' }],
  ['Cursor', { freeze: 'Freeze or release it', mirror: 'Show it on the matched images' }],
  ['Drawing tools', { point: 'Point', line: 'Line', rectangle: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', toggleRegion: 'Start or stop drawing', pan: 'Move the image', select: 'Stop and deselect' }],
  ['Selected region', { lock: 'Lock or unlock it', unlockAll: 'Unlock all regions' }],
];
const FIXED = [
  ['Mouse', [['Scroll', 'Zoom at the cursor'], ['Drag', 'Move the image, or draw'], ['Shift + drag', 'Draw a circle or a square'], ['Double-click', 'Finish a polygon']]],
  ['Always the same', [['Ctrl + Z', 'Undo'], ['Ctrl + Shift + Z', 'Redo'], ['Delete', 'Delete the region'], ['Arrows', 'Move it 1 pixel'], ['Shift + arrows', 'Move it 10 pixels'], ['Alt + arrows', 'Move it 0.1 pixels'], ['Ctrl + C, Ctrl + V', 'Copy and paste it']]],
];
const NAMES = { escape: 'Esc', ' ': 'Space', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right' };
/** `shift+d` as it is written on a keyboard. */
const shown = (combo) => (combo || '').split(/(?<=.)\+/).map((k) => NAMES[k] || (k.length > 1 ? k[0].toUpperCase() + k.slice(1) : k.toUpperCase())).join(' + ') || 'None';

/** Click it and press the new keys. */
function ShortcutKey({ action, label, taken }) {
  const shortcuts = usePreferences((s) => s.shortcuts), set = usePreferences((s) => s.set);
  const [waiting, setWaiting] = React.useState(false);
  const press = (e) => {
    if (!waiting) return;
    e.preventDefault();
    e.stopPropagation();
    const key = e.key.toLowerCase();
    if (['shift', 'alt', 'control', 'meta'].includes(key)) return;
    if (!e.ctrlKey && !e.metaKey) set({ shortcuts: { ...shortcuts, [action]: `${e.altKey ? 'alt+' : ''}${e.shiftKey && key !== '?' ? 'shift+' : ''}${key}` } });
    setWaiting(false);
  };
  return (
    <div className="shortcut-row">
      <span>{label}{taken && <small>Same keys as “{taken}”</small>}</span>
      <button type="button" className="shortcut-key" aria-label={`${label}: ${shown(shortcuts[action])}. Change`} aria-pressed={waiting} onClick={() => setWaiting(true)} onKeyDown={press} onBlur={() => setWaiting(false)}>
        {waiting ? 'Press keys…' : shown(shortcuts[action])}
      </button>
    </div>
  );
}
function Shortcuts() {
  const shortcuts = usePreferences((s) => s.shortcuts), set = usePreferences((s) => s.set);
  const labels = Object.assign({}, ...GROUPS.map(([, group]) => group));
  const taken = (action) => labels[Object.keys(labels).find((other) => other !== action && shortcuts[other] === shortcuts[action])];
  return (
    <>
      <p className="preference-hint">Click a key to change it, then press the new one.</p>
      <div className="shortcut-grid">
        {GROUPS.map(([title, group]) => (
          <section key={title}>
            <h4>{title}</h4>
            {Object.entries(group).map(([action, label]) => <ShortcutKey key={action} action={action} label={label} taken={taken(action)} />)}
          </section>
        ))}
        {FIXED.map(([title, rows]) => (
          <section key={title}>
            <h4>{title}</h4>
            {rows.map(([keys, label]) => <div className="shortcut-row" key={keys}><span>{label}</span><kbd>{keys}</kbd></div>)}
          </section>
        ))}
      </div>
      <Button small icon="reset" text="Reset shortcuts" onClick={() => set({ shortcuts: DEFAULT_SHORTCUTS })} />
    </>
  );
}
function Appearance() {
  const p = usePreferences();
  return (
    <>
      <FormGroup label="Theme">
        <SegmentedControl size="small" value={p.theme} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} onValueChange={(theme) => p.set({ theme })} />
      </FormGroup>
      <FormGroup label="Color palette"><PalettePicker /></FormGroup>
      <FormGroup label="Charts">
        <div className="preference-row">
          <label>Line color <input type="color" aria-label="Chart line color" value={p.chartColor || paletteTones(p.palette)[p.theme === 'light' ? 'a3' : 'a6']} onChange={(e) => p.set({ chartColor: e.target.value })} /></label>
          {p.chartColor && <Button small minimal text="Use palette" onClick={() => p.set({ chartColor: '' })} />}
          <Switch label="Grid" checked={p.chartGrid} onChange={(e) => p.set({ chartGrid: e.target.checked })} />
        </div>
      </FormGroup>
    </>
  );
}
function Viewer() {
  const p = usePreferences();
  const amount = (key, min, max) => (v) => Number.isFinite(v) && p.set({ [key]: Math.round(Math.max(min, Math.min(max, v))) });
  return (
    <>
      <Switch checked={p.cursor} label="Read the image under the cursor all the time" onChange={(e) => p.set({ cursor: e.target.checked })} />
      <Switch checked={p.geometry} label="Show the ellipse of the disk" onChange={(e) => p.set({ geometry: e.target.checked })} />
      <div className="form-pair">
        <FormGroup label="Memory for each viewer (MiB)" helperText="More memory keeps more of a large image ready"><NumericInput fill min={4} max={128} value={p.tileBudgetMB} onValueChange={amount('tileBudgetMB', 4, 128)} /></FormGroup>
        <FormGroup label="Parts loaded at once" helperText="Lower it if the computer slows down"><NumericInput fill min={1} max={12} value={p.requestLimit} onValueChange={amount('requestLimit', 1, 12)} /></FormGroup>
      </div>
      <p className="preference-hint">Both apply to the next image that you open.</p>
    </>
  );
}
/** `tab` is the page on display, or null when closed. */
export default function PreferencesDialog({ tab, onTab, onClose }) {
  return (
    <Dialog isOpen={!!tab} onClose={onClose} title="Preferences" className="preferences-dialog">
      <DialogBody>
        <Tabs id="preferences" selectedTabId={tab || 'appearance'} onChange={onTab} renderActiveTabPanelOnly>
          <Tab id="appearance" title="Appearance" panel={<Appearance />} />
          <Tab id="viewer" title="Image viewer" panel={<Viewer />} />
          <Tab id="shortcuts" title="Controls and shortcuts" panel={<Shortcuts />} />
        </Tabs>
      </DialogBody>
    </Dialog>
  );
}
