import React, { useRef, useState } from 'react';
import { Button } from '@blueprintjs/core';
import { resizeBox } from './floats';
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
/** A widget over the workspace: drag its bar to move it, its edges to resize. */
export default function FloatingPanel({ item, controls, onBox, onRaise, onDock, onClose, children }) {
  const [live, setLive] = useState(null), panel = useRef(null), press = useRef(null);
  const box = live || item;
  const follow = (edge) => ({
    onPointerDown: (e) => {
      if (e.button || e.target.closest('button')) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const host = panel.current.parentElement;
      press.current = { x: e.clientX, y: e.clientY, box: { x: panel.current.offsetLeft, y: panel.current.offsetTop, width: panel.current.offsetWidth, height: panel.current.offsetHeight }, room: { width: host.clientWidth, height: host.clientHeight } };
    },
    onPointerMove: (e) => {
      const p = press.current;
      if (p) setLive(resizeBox(p.box, edge, e.clientX - p.x, e.clientY - p.y, p.room));
    },
    onPointerUp: () => {
      if (press.current && live) onBox(live);
      press.current = null;
      setLive(null);
    },
    onPointerCancel: () => { press.current = null; setLive(null); },
  });
  return (
    <section
      ref={panel}
      className="floating-panel"
      aria-label={`${item.tab.name} (floating)`}
      style={{ left: `clamp(0px, ${box.x}px, calc(100% - 90px))`, top: `clamp(0px, ${box.y}px, calc(100% - 26px))`, width: box.width, height: box.height, zIndex: item.z }}
      onPointerDownCapture={onRaise}
    >
      <header {...follow('')}>
        <span>{item.tab.name}</span>
        {controls}
        <Button minimal small icon="pin" title="Dock this panel · Drag to choose where" onPointerDown={onDock} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDock(null); } }} />
        <Button minimal small icon="cross" title="Close" onClick={onClose} />
      </header>
      <div className="floating-body">{children}</div>
      {EDGES.map((edge) => <i key={edge} className={`floating-edge floating-${edge}`} {...follow(edge)} />)}
    </section>
  );
}
