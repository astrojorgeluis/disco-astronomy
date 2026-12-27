import React from 'react';
import { Button, ButtonGroup, Divider } from '@blueprintjs/core';
import useSessionStore from '../state/session';
import useRegionsStore from '../state/regions';
import { useHistory } from '../state/history';
import { undo, redo } from '../state/undo';
import { WIDGETS } from '../workspace/model';
const REGIONS = [
  ['point', 'symbol-cross', 'Point (B)'],
  ['line', 'minus', 'Line (-)'],
  ['rectangle', 'widget', 'Rectangle (R)'],
  ['ellipse', 'circle', 'Ellipse (E)'],
  ['annulus', 'ring', 'Annulus'],
  ['wedge', 'pie-chart', 'Sector'],
  ['polygon', 'polygon-filter', 'Polygon (P)'],
  ['polyline', 'path-search', 'Polyline'],
];
const CORE = ['images', 'regions', 'header', 'render', 'contours'];
const ANALYSIS = ['spatial', 'histogram', 'statistics'];
const DISK = ['geometry', 'radialProfile', 'cumulative', 'gaussianFit'];
const reveal = (type, focus = true) =>
  window.dispatchEvent(new CustomEvent('disco:add-widget', { detail: { type, focus } }));
export default function Toolbar({ onOpenFile, onExport, onPreferences }) {
  const loaded = useSessionStore((s) => !!s.activeImageId), r = useRegionsStore();
  const before = useHistory((s) => s.past.at(-1)?.label), after = useHistory((s) => s.future.at(-1)?.label);
  const widgets = (types) => types.map((type) => (
    <Button key={type} icon={WIDGETS[type][1]} title={WIDGETS[type][0]} onClick={() => reveal(type)} />
  ));
  return (
    <div className="disco-toolbar">
      <ButtonGroup>
        <Button icon="folder-open" title="Open image (Alt+O)" onClick={onOpenFile} />
        <Button icon="floppy-disk" title="Export view (Alt+E)" disabled={!loaded} onClick={onExport} />
      </ButtonGroup>
      <ButtonGroup aria-label="History">
        <Button icon="undo" title={before ? `Undo: ${before} (Ctrl+Z)` : 'Undo (Ctrl+Z)'} disabled={!before} onClick={undo} />
        <Button icon="redo" title={after ? `Redo: ${after} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)'} disabled={!after} onClick={redo} />
      </ButtonGroup>
      <ButtonGroup aria-label="Region tools">
        {REGIONS.map(([type, icon, title]) => (
          <Button key={type} icon={icon} title={title} disabled={!loaded} active={r.activeTool === 'region' && r.regionTool === type}
            onClick={() => r.activeTool === 'region' && r.regionTool === type ? r.setActiveTool('pan') : r.setRegionTool(type)} />
        ))}
      </ButtonGroup>
      <ButtonGroup aria-label="Widgets" className="toolbar-widgets-extra">{widgets(CORE)}{widgets(ANALYSIS)}</ButtonGroup>
      <ButtonGroup aria-label="Disk analysis">{widgets(DISK)}</ButtonGroup>
      <div className="toolbar-primary">
        <Button icon="regression-chart" text="Measure RMS" title="Measure RMS in a background region" disabled={!loaded} onClick={() => window.dispatchEvent(new Event('disco:measure-rms'))} />
        <Divider />
        <Button minimal icon="cog" title="Preferences" onClick={onPreferences} />
      </div>
    </div>
  );
}
