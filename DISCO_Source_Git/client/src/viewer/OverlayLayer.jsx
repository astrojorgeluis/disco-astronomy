import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Ellipse, Line, Circle, Group, Rect, Transformer } from 'react-konva';
import { konvaDisplayGroupProps, arrayToDisplay, displayToArray } from './coords';
import { resolveThemeColors } from '../theme/colors';
import { useWidgetSession } from '../workspace/context';
import { parseWcs } from './wcs';
import { appearsOn, covers, drawnShape, gridOf, handlesOf, isOpen, movedOn, moveRegion, regionOn, regionPaths, regionView, squareDrag, withHandle } from './sharedRegions';
import RegionBar from './RegionBar';
import useRegionsStore from '../state/regions';

const MANY = ['polygon', 'polyline'];
const ANCHORS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right', 'top-center', 'bottom-center'];
// Invisible, yet it can be grabbed.
const CLEAR = 'rgba(0,0,0,0.001)';

/** Regions of one image: drawn and edited in the pixels of the image they
 * belong to, and shown in place on the others only when asked. */
export default function OverlayLayer({ imageId, product = 'data', meta, width, height, transform, imgW, imgH, interactive, onWheel, onPanMove, onPanEnd, screenToImage }) {
  const colors = resolveThemeColors();
  const { activeTool, regionTool, regions, selectedRegionId, addRegion, updateRegion, setSelectedRegionId, setActiveTool } = useRegionsStore();
  const header = useWidgetSession((s) => s.headerInfo), products = useWidgetSession((s) => s.productMetadata);
  const polar = product === 'polar', basis = transform.basis;
  // A box in radius and azimuth is already a ring sector of the disk.
  const tool = activeTool !== 'region' || regionTool === 'disk' ? null : polar && ['annulus', 'wedge'].includes(regionTool) ? 'rectangle' : regionTool;
  const view = useMemo(() => {
    const base = regionView(imageId, product, header, products);
    return product === 'data' ? base : { ...base, meta };
  }, [imageId, product, header, products, meta]);
  // Shape being pulled by a handle, before it is stored.
  const [edit, setEdit] = useState(null);
  const shown = useMemo(() => regions.filter((r) => appearsOn(r, imageId, product)).map((r) => regionOn(r, view)).filter(Boolean)
    // The selection lies on top: its handles are never covered.
    .sort((a, b) => (a.id === selectedRegionId) - (b.id === selectedRegionId)), [regions, view, selectedRegionId, imageId, product]);

  const [draft, setDraft] = useState(null);
  const settled = useRef(false), grabbed = useRef(null);
  const panOverride = useRef(false), shapes = useRef({}), transformer = useRef(null);
  useEffect(() => {
    queueMicrotask(() => setDraft(null));
  }, [regionTool]);

  const group = konvaDisplayGroupProps(transform, imgH);
  // Markers keep their size and shape on screen, whatever the pixel aspect.
  const lens = { scaleX: 1 / (group.scaleX || 1), scaleY: 1 / (group.scaleY || 1) };
  // Without a drawing tool, a drag on a region moves it and elsewhere pans.
  const free = interactive && activeTool !== 'region';
  const at = (p) => arrayToDisplay(p.x, p.y, imgH), back = (node) => displayToArray(node.x(), node.y(), imgH);
  const flat = (points) => points.flatMap((p) => { const d = at(p); return [d.x, d.y]; });

  useEffect(() => {
    const node = free && shapes.current[selectedRegionId];
    transformer.current?.nodes(node?.getLayer() ? [node] : []);
    transformer.current?.getLayer()?.batchDraw();
  }, [selectedRegionId, shown, free, transform.k]);

  const add = (shape) => {
    addRegion({ ...shape, image_id: imageId, product, ...(product === 'data' ? { wcs: parseWcs(header) } : { grid: gridOf(meta) }) });
    // Ready to be adjusted at once; the click that ended it does nothing else.
    settled.current = true;
    setActiveTool('pan');
  };
  const apart = (p, q) => Math.hypot((p.x - q.x) * group.scaleX, (p.y - q.y) * group.scaleY);
  const update = (r, patch) => updateRegion(r.id, { ...r, ...patch });
  const pointer = (e) => { const p = e.target.getStage().getPointerPosition(); return p && screenToImage(p.x, p.y); };

  const down = (e) => {
    settled.current = false;
    if (!interactive) return;
    if (e.evt.button === 1 || ((e.evt.ctrlKey || e.evt.metaKey) && activeTool !== 'region')) {
      panOverride.current = true;
      const stage = e.target.getStage();
      stage.draggable(true);
      stage.startDrag();
      return;
    }
    if (e.evt.button || e.target.getParent()?.className === 'Transformer') return;
    const p = pointer(e);
    if (!p) return;
    if (tool === 'point') add({ type: 'point', cx: p.x, cy: p.y });
    else if (tool === 'polygon' && draft?.points.length > 2 && apart(p, draft.points[0]) < 10) finish();
    else if (MANY.includes(tool)) setDraft((d) => ({ type: tool, points: [...(d?.points || []), p], cursor: p }));
    else if (tool) setDraft({ type: tool, a: p, b: p });
  };
  const hover = (e) => {
    const p = draft && !panOverride.current && pointer(e);
    if (!p) return;
    if (MANY.includes(draft.type)) setDraft((d) => ({ ...d, cursor: p }));
    else setDraft((d) => ({ ...d, b: e.evt.shiftKey && ['ellipse', 'rectangle'].includes(d.type) ? squareDrag(d.a, p, basis) : p }));
  };
  const shapeOf = ({ type, a, b }) => {
    if (type === 'line') return { type, x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    if (type === 'ellipse' || type === 'rectangle') return drawnShape(type, a, b, basis);
    const r_out = Math.hypot(b.x - a.x, b.y - a.y), angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    return { type, cx: a.x, cy: a.y, r_in: type === 'annulus' ? r_out / 2 : 0, r_out, ...(type === 'wedge' ? { theta0: angle - 45, theta1: angle + 45 } : {}) };
  };
  const release = () => {
    if (!draft || MANY.includes(draft.type)) return;
    const { a, b } = draft;
    setDraft(null);
    const shape = shapeOf(draft), sides = shape.type === 'ellipse' ? [2 * shape.rx, 2 * shape.ry] : shape.type === 'rectangle' ? [shape.x1 - shape.x0, shape.y1 - shape.y0] : null;
    // A flat box would hold no pixels: the tool stays ready for another try.
    if (sides ? Math.min(sides[0] * Math.abs(group.scaleX), sides[1] * Math.abs(group.scaleY)) >= 4 : apart(a, b) >= 4) add(shape);
  };
  const finish = () => {
    if (!MANY.includes(draft?.type)) return;
    // The second press of a double click repeats the last vertex.
    const points = draft.points.filter((p, i, all) => !i || apart(p, all[i - 1]) > 3);
    if (points.length < (draft.type === 'polygon' ? 3 : 2)) return;
    add({ type: draft.type, points });
    setDraft(null);
  };
  const typing = useRef(null);
  useEffect(() => { typing.current = (key) => (key === 'Enter' ? finish() : setDraft((d) => (d?.points.length > 1 ? { ...d, points: d.points.slice(0, -1) } : null))); });
  const tracing = MANY.includes(draft?.type);
  useEffect(() => {
    if (!tracing) return;
    const key = (e) => {
      const undo = (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z';
      if (!undo && !['Enter', 'Backspace'].includes(e.key) || e.target.closest?.('input, textarea, select')) return;
      e.preventDefault(); e.stopPropagation();
      typing.current(e.key);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [tracing]);
  /** A click inside a region is enough; the smallest one wins. */
  const choose = (e) => {
    const p = free && !settled.current && !e.evt.button && pointer(e);
    if (!p || e.target.getParent()?.className === 'Transformer') return;
    const inside = shown.map((r) => [covers(r, p), r.id]).filter(([area]) => area).sort((a, b) => a[0] - b[0])[0]?.[1];
    const id = e.target.name().startsWith('edge:') && e.target.name().slice(5) !== selectedRegionId ? e.target.name().slice(5) : inside || (e.target.name().startsWith('edge:') ? selectedRegionId : null);
    if (id !== selectedRegionId) setSelectedRegionId(id, false);
  };
  const open = (e) => {
    if (draft) finish();
    else if (free && !settled.current && e.target.name().startsWith('edge:')) window.dispatchEvent(new CustomEvent('disco:add-widget', { detail: { type: 'regionConfig', focus: true } }));
  };
  const commit = (r, node) => {
    const c = back(node), patch = { rotation: node.rotation() };
    if (r.type === 'ellipse') Object.assign(patch, { cx: c.x, cy: c.y, rx: Math.abs(node.radiusX() * node.scaleX()), ry: Math.abs(node.radiusY() * node.scaleY()) });
    else {
      const w = Math.abs(node.width() * node.scaleX()) / 2, h = Math.abs(node.height() * node.scaleY()) / 2;
      Object.assign(patch, { x0: c.x - w, y0: c.y - h, x1: c.x + w, y1: c.y + h });
    }
    node.scale({ x: 1, y: 1 });
    update(r, patch);
  };

  const cursor = tool ? 'crosshair' : 'grab';
  const point = useCallback((e, style) => { e.target.getStage().container().style.cursor = style; }, []);
  const draw = (r, selected) => {
    const raw = regions.find((q) => q.id === r.id), movable = free && !!raw && !raw.locked && raw.image_id === imageId;
    const pen = { name: `edge:${r.id}`, stroke: r.color || colors.roi, strokeWidth: selected ? 3 : 2, hitStrokeWidth: 14, strokeScaleEnabled: false };
    // Inside, only the selected region is grabbed: elsewhere the image pans.
    const body = selected && !isOpen(r) ? { fill: CLEAR } : {};
    const hold = { draggable: movable, dragDistance: 3, onMouseEnter: (e) => { if (movable) point(e, 'move'); }, onMouseLeave: (e) => point(e, cursor),
      onDragStart: (e) => { grabbed.current = pointer(e); setSelectedRegionId(r.id, false); } };
    const carry = (from, to) => { const next = movedOn(raw, view, from, to); if (next) updateRegion(r.id, next); };
    if (r.type === 'point') return (
      <Group key={r.id} {...at({ x: r.cx, y: r.cy })} {...lens} {...hold} onDragEnd={(e) => {
        const p = back(e.target);
        if (r.shared) { e.target.position(at({ x: r.cx, y: r.cy })); carry({ x: r.cx, y: r.cy }, p); } else update(r, { cx: p.x, cy: p.y });
      }}>
        <Circle radius={selected ? 9 : 7} {...pen} fill={CLEAR} /><Line points={[-7, 0, 7, 0]} {...pen} /><Line points={[0, -7, 0, 7]} {...pen} />
      </Group>
    );
    const keep = (n) => { if (n) shapes.current[r.id] = n; else delete shapes.current[r.id]; };
    if (r.type === 'ellipse') return (
      <Ellipse key={r.id} ref={keep} {...at({ x: r.cx, y: r.cy })} radiusX={r.rx} radiusY={r.ry} rotation={r.rotation || 0}
        {...pen} {...body} {...hold} onDragEnd={(e) => commit(r, e.target)} onTransformEnd={(e) => commit(r, e.target)} />
    );
    if (r.type === 'rectangle') {
      const w = Math.abs(r.x1 - r.x0), h = Math.abs(r.y1 - r.y0);
      return (
        <Rect key={r.id} ref={keep} {...at({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 })} offsetX={w / 2} offsetY={h / 2} width={w} height={h} rotation={r.rotation || 0}
          {...pen} {...body} {...hold} onDragEnd={(e) => commit(r, e.target)} onTransformEnd={(e) => commit(r, e.target)} />
      );
    }
    const isPath = r.type === 'path', lines = isPath ? r.lines : regionPaths(r);
    // Paths carry no position of their own: a drag moves what they stand for.
    const drop = (e) => {
      const node = e.target, dx = node.x(), dy = -node.y(), from = grabbed.current;
      node.position({ x: 0, y: 0 });
      if (!isPath) update(r, moveRegion(r, dx, dy));
      else if (from) carry(from, { x: from.x + dx, y: from.y + dy });
    };
    return (
      <Group key={r.id} {...hold} onDragEnd={drop}>
        {isPath && selected && r.rings.map((points, i) => <Line key={`in${i}`} name={`edge:${r.id}`} points={flat(points)} closed fill={CLEAR} />)}
        {lines.map((points, i) => <Line key={i} points={flat(points)} closed={!isPath && !isOpen(r)} {...pen} {...(isPath ? {} : body)} />)}
      </Group>
    );
  };
  const selection = free ? shown.find((r) => r.id === selectedRegionId) : null;
  const pulled = selection && !selection.shared && !selection.locked ? (edit?.id === selection.id ? edit : selection) : null;
  const pull = (i) => (e) => {
    const next = withHandle(pulled, i, back(e.target));
    // A radius or an angle stays on its shape while the pointer wanders.
    e.target.position(at(handlesOf(next)[i]));
    if (e.type === 'dragend') { setEdit(null); update(pulled, next); } else setEdit(next);
  };
  const sketch = draft && (MANY.includes(draft.type) ? { type: 'polyline', points: [...draft.points, draft.cursor] } : shapeOf(draft));

  return (<>
    <Stage
      width={width}
      height={height}
      onWheel={onWheel}
      onMouseDown={down}
      onMouseMove={hover}
      onMouseUp={release}
      onClick={choose}
      onDblClick={open}
      draggable={free}
      dragDistance={3}
      x={0}
      y={0}
      onDragMove={(e) => {
        if (e.target !== e.currentTarget || (!free && !panOverride.current)) return;
        const dx = e.target.x(), dy = e.target.y();
        e.target.position({ x: 0, y: 0 });
        onPanMove?.(dx, dy);
      }}
      onDragEnd={(e) => {
        if (e.target !== e.currentTarget || (!free && !panOverride.current)) return;
        onPanEnd?.();
        e.target.position({ x: 0, y: 0 });
        panOverride.current = false;
        e.target.draggable(free);
      }}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor }}
    >
      <Layer listening>
        <Group {...group}>
          <Rect name="hit" x={0} y={0} width={imgW} height={imgH} fill="rgba(0,0,0,0.001)" />
          <Group listening={free}>{shown.map((r) => draw(edit?.id === r.id && !r.shared ? edit : r, r.id === selectedRegionId))}</Group>
          {free && (
            <Transformer ref={transformer} rotateEnabled={!polar} flipEnabled={false} ignoreStroke borderStroke={colors.accent} anchorStroke={colors.accent} anchorFill="#fff" anchorSize={10} rotateAnchorOffset={18} enabledAnchors={ANCHORS}
              boundBoxFunc={(before, after) => (Math.abs(after.width) < 4 || Math.abs(after.height) < 4 ? before : after)} />
          )}
          {pulled && handlesOf(pulled).map((p, i) => (
            <Circle key={i} name={`edge:${pulled.id}`} {...at(p)} {...lens} radius={6} fill="#fff" stroke={colors.accent} strokeWidth={1.5} strokeScaleEnabled={false} hitStrokeWidth={14} draggable
              onMouseEnter={(e) => point(e, 'pointer')} onMouseLeave={(e) => point(e, cursor)} onDragMove={pull(i)} onDragEnd={pull(i)} />
          ))}
          {draft?.type === 'polygon' && <Circle {...at(draft.points[0])} {...lens} radius={6} fill={draft.points.length > 2 ? colors.accent : '#fff'} stroke="#fff" strokeWidth={1.5} strokeScaleEnabled={false} listening={false} />}
          {sketch && <Group listening={false}>{draw({ ...sketch, id: 'draft' }, false)}</Group>}
        </Group>
      </Layer>
    </Stage>
    <RegionBar tool={tool} region={selection && regions.find((r) => r.id === selection.id)} shared={!!selection?.shared} />
  </>);
}
