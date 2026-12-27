import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Actions, DockLocation, Layout, Model, Orientation, I18nLabel } from 'flexlayout-react';
import { Button } from '@blueprintjs/core';
import { PRESETS, preset, tab, migrateLayout, WIDGETS, PRODUCT_LABELS, LAYOUT_REVISION, imageColumn, keepImageShare } from './model';
import { startResultDrag } from './resultDrag';
import FloatingPanel from './FloatingPanel';
import { liftedBox } from './floats';
import { returnHome } from './returnHome';
import WidgetFrame, { WidgetControls } from './context';
import { keepPreviousLayout } from './previousLayout';
import Viewer from './Viewer';
import useViewportStore from '../state/viewport';
import Performance from '../widgets/Performance';
import ContinuumRender from '../widgets/ContinuumRender';
import Contours from '../widgets/Contours';
import ImageList from '../widgets/ImageList';
import FitsHeader from '../widgets/FitsHeader';
import CursorReadout from '../viewer/CursorReadout';
import Statistics from '../widgets/Statistics';
import Histogram from '../widgets/Histogram';
import SliceProfile from '../widgets/SliceProfile';
import RegionList from '../widgets/RegionList';
import RegionConfiguration from '../widgets/RegionConfiguration';
import EventLog from '../widgets/EventLog';
import RenderConfig from '../widgets/RenderConfig';
import RadialProfile from '../widgets/RadialProfile';
import CumulativeFlux from '../widgets/CumulativeFlux';
import GaussianFit from '../widgets/GaussianFit';
import { fitWhenReady } from '../viewer/registry';
import usePreferences from './preferences';
import useSessionStore from '../state/session';
const START = 'disco-start-layout';
/** Viewers showing one deprojected product, in layout order. */
const results = (model) => {
  const found = [];
  model.visitNodes((n) => {
    if (n.getType() === 'tab' && n.getComponent() === 'viewer' && n.getConfig()?.product && n.getConfig().product !== 'data') found.push(n);
  });
  return found;
};
export default function DockingWorkspace({ onRun, running, layoutRef, report }) {
  const [initial] = useState(() => {
    const stored = localStorage.getItem('disco-layout-v6') || localStorage.getItem('disco-layout-v3');
    try {
      const saved = JSON.parse(stored);
      if (saved?.science_revision === LAYOUT_REVISION) { const layout = migrateLayout(saved); return { model: Model.fromJson(layout), floats: layout.floats || [] }; }
    } catch {
      /* An unreadable layout is kept below for recovery. */
    }
    // The redesigned default opens once; the previous one stays in Layouts.
    keepPreviousLayout(stored);
    return { model: Model.fromJson(preset()), floats: [] };
  });
  const [model, setModel] = useState(initial.model);
  // Panels lifted out of the docked layout: { tab, x, y, width, height, z, home }.
  const [floats, setFloats] = useState(initial.floats), floating = useRef(initial.floats);
  const actions = useRef(null);
  const current = useRef(model), frame = useRef(null), imageShare = useRef(0.62);
  useEffect(() => {
    current.current = model;
  }, [model]);
  useEffect(() => {
    // An image dropped on the middle of another would hide it behind a tab.
    // It docks beside it instead; the tab strip still stacks on purpose.
    model.setOnAllowDrop((dragged, drop) => {
      const over = drop.node, isViewer = (n) => n.getComponent?.() === 'viewer';
      if (drop.location === DockLocation.CENTER && drop.index === -1 && over.getType() === 'tabset' && isViewer(dragged)
        && over.getSelectedNode?.() !== dragged && over.getChildren().some(isViewer)) {
        const box = over.getRect();
        drop.location = box.width >= box.height ? DockLocation.RIGHT : DockLocation.BOTTOM;
        drop.rect = drop.location.getDockRect(box);
      }
      return true;
    });
  }, [model]);
  useEffect(() => {
    // A window closed by the system does not announce it: bring its panel back.
    const timer = setInterval(() => model.visitNodes((n) => {
      if (n.getType() === 'tab' && n.isFloating() && n.getWindow?.()?.closed) model.doAction(Actions.unFloatTab(n.getId()));
    }), 1000);
    return () => clearInterval(timer);
  }, [model]);
  const theme = usePreferences((s) => s.theme), locked = usePreferences((s) => s.lockPanels);
  const save = useCallback((m) => {
    localStorage.setItem(
      'disco-layout-v6',
      JSON.stringify({ ...m.toJson(), floats: floating.current, science_revision: LAYOUT_REVISION }),
    );
    // Keep the periodic workspace checkpoint from overwriting a newer layout.
    try {
      const checkpoint = JSON.parse(
        localStorage.getItem('disco-workspace-v2') || 'null',
      );
      if (checkpoint) {
        checkpoint.layout = { ...m.toJson(), floats: floating.current, science_revision: LAYOUT_REVISION };
        checkpoint.cameras = useViewportStore.getState().cameras;
        localStorage.setItem('disco-workspace-v2', JSON.stringify(checkpoint));
      }
    } catch {
      /* The existing invalid checkpoint remains available for recovery. */
    }
  }, []);
  const changeFloats = useCallback((change, m = current.current) => {
    floating.current = change(floating.current);
    setFloats(floating.current);
    save(m);
  }, [save]);
  const raise = useCallback((id) => {
    const top = Math.max(0, ...floating.current.map((f) => f.z)), item = floating.current.find((f) => f.tab.id === id);
    if (item && (item.z < top || floating.current.some((f) => f !== item && f.z === top))) changeFloats((all) => all.map((f) => (f === item ? { ...f, z: top + 1 } : f)));
  }, [changeFloats]);
  const patchFloat = useCallback((id, patch) => changeFloats((all) => all.map((f) => (f.tab.id === id ? { ...f, tab: { ...f.tab, ...(patch.product && f.tab.component === 'viewer' ? { name: PRODUCT_LABELS[patch.product] } : {}), config: { ...f.tab.config, ...patch } } } : f))), [changeFloats]);
  useEffect(() => {
    layoutRef.current = {
      get: () => ({ ...current.current.toJson(), floats: floating.current, science_revision: LAYOUT_REVISION }),
      // Where every new session begins: the arrangement chosen last.
      choose: (json) => { layoutRef.current.restore(json); localStorage.setItem(START, JSON.stringify(json)); },
      fresh: () => {
        let start;
        try { start = JSON.parse(localStorage.getItem(START) || 'null'); } catch { /* The default is used. */ }
        try { layoutRef.current.restore(!start || typeof start === 'string' ? preset(Object.hasOwn(PRESETS, start || '') ? start : 'Explore') : start); }
        catch { layoutRef.current.restore(preset('Explore')); }
      },
      restore: (json) => {
        const layout = migrateLayout(json), m = Model.fromJson(layout);
        setModel(m);
        changeFloats(() => layout.floats || [], m);
      },
    };
    const add = (e) => {
      const { type, config = {} } = e.detail;
      if (!WIDGETS[type]) return;
      const m = current.current;
      if (e.detail.focus) {
        const lifted = floating.current.find(({ tab: t }) => t.component === type && (type !== 'viewer' || t.config?.product === config.product) && (!config.axis || t.config?.axis === config.axis) && (!e.detail.activeBinding || (!t.config?.imageId && !t.config?.regionId)));
        if (lifted) { raise(lifted.tab.id); return; }
        let found;
        m.visitNodes((n) => {
          if (
            n.getType() === 'tab' &&
            n.getComponent() === type &&
            (type !== 'viewer' || n.getConfig()?.product === config.product) &&
            (!config.axis || n.getConfig()?.axis === config.axis) &&
            (!e.detail.activeBinding ||
              (!n.getConfig()?.imageId && !n.getConfig()?.regionId))
          )
            found = n;
        });
        if (found) {
          m.doAction(Actions.selectTab(found.getId()));
          return;
        }
      }
      const preferred = ({geometry:m.getNodeById('geometry-area')?'geometry-area':'rendering-area',statistics:'list-area',contours:'rendering-area',header:'list-area',histogram:'y-profile-area',spatial:'x-profile-area',render:'rendering-area',radialProfile:'rendering-area',cumulative:'rendering-area',gaussianFit:'rendering-area',images:'list-area',regions:'list-area'})[type];
      let target = (preferred && m.getNodeById(preferred)) || m.getActiveTabset();
      if (!target)
        m.visitNodes((n) => {
          if (!target && n.getType() === 'tabset') target = n;
        });
      let placement = DockLocation.CENTER;
      if(type==='viewer') {
        let main=m.getNodeById('main-view');
        if(!main) m.visitNodes(n=>{if(!main && n.getType()==='tabset' && n.getChildren().some(c=>c.getComponent?.()==='viewer')) main=n;});
        // Later results stack below a roomy one instead of narrowing the original.
        const alone=n=>n.getParent().getChildren().every(c=>c.getComponent?.()==='viewer');
        const last=results(m).findLast(n=>{ const box=n.getParent().getRect(); return alone(n) && box.width>300 && box.height>400; });
        // An original kept among other widgets has no room for one more image.
        const crowded=main?.getChildren().some(c=>c.getComponent?.()!=='viewer') && results(m).findLast(alone);
        if(config.product && last) {target=last.getParent();placement=DockLocation.BOTTOM;}
        else if(crowded) target=crowded.getParent();
        else if(main) {target=main;placement=DockLocation.RIGHT;}
      }
      if (
        type !== 'viewer' &&
        target?.getChildren().some((n) => n.getComponent?.() === 'viewer')
      ) {
        let auxiliary;
        m.visitNodes((n) => {
          if (
            !auxiliary &&
            n.getType() === 'tabset' &&
            !n.getChildren().some((c) => c.getComponent?.() === 'viewer')
          )
            auxiliary = n;
        });
        if (auxiliary) target = auxiliary;
        else placement = DockLocation.RIGHT;
      }
      if (target) {
        m.doAction(
          Actions.addNode(
            tab(type, config),
            target.getId(),
            placement,
            -1,
            true,
          ),
        );
        save(m);
      }
    };
    const complete = (e) => {
      if(useSessionStore.getState().activeImageId!==e.detail.imageId || e.detail.restoring) return;
      const m=current.current;
      let viewer,radial;
      const separate=results(m).some(n=>n.getConfig().product==='deproj' && !n.getConfig().imageId) || floating.current.some(({ tab: t })=>t.config?.product==='deproj' && !t.config.imageId);
      m.visitNodes(n=>{
        if(n.getType()!=='tab') return;
        if(n.getComponent()==='viewer' && !n.getConfig()?.imageId && (!n.getConfig()?.product || n.getConfig()?.product==='data')) viewer ||= n;
        if(n.getComponent()==='radialProfile' && !n.getConfig()?.imageId) radial ||= n;
      });
      if(viewer) {
        // A result the user moved to its own panel is not repeated here.
        if(!separate) m.doAction(Actions.updateNodeAttributes(viewer.getId(),{config:{...viewer.getConfig(),mode:'compare',analysisProduct:viewer.getConfig()?.analysisProduct || 'deproj'}}));
        // With the results on view, whoever adjusts Geometry stays there.
        if(!separate || viewer.getParent().getChildren().every(n=>n.getComponent()==='viewer')) m.doAction(Actions.selectTab(viewer.getId()));
      }
      const lifted=!viewer && floating.current.find(({ tab: t })=>t.component==='viewer' && !t.config?.imageId && (t.config?.product || 'data')==='data');
      if(lifted && !separate) patchFloat(lifted.tab.id,{mode:'compare',analysisProduct:lifted.tab.config?.analysisProduct || 'deproj'});
      if(radial) m.doAction(Actions.selectTab(radial.getId()));
      save(m); fitWhenReady(e.detail.imageId,2);
    };
    const closeResult = (e) => {
      const [node] = e.detail.viewerId.split(':');
      actions.current.close(node);
    };
    const reset = (e) => {
      localStorage.setItem(START, JSON.stringify(e.detail || 'Explore'));
      const m = Model.fromJson(preset(e.detail || 'Explore')), { activeImageId, hasRunPipeline } = useSessionStore.getState();
      // Results already computed are shown at once.
      if (hasRunPipeline && (e.detail || 'Explore') === 'Explore') m.visitNodes((n) => {
        if (n.getType() === 'tab' && n.getComponent() === 'viewer') m.doAction(Actions.updateNodeAttributes(n.getId(), { config: { ...n.getConfig(), mode: 'compare', analysisProduct: 'deproj' } }));
      });
      if (activeImageId) fitWhenReady(activeImageId, 1);
      setModel(m);
      changeFloats(() => [], m);
    };
    const original = (e) => {
      const lifted = floating.current.find(({ tab: t }) => t.component === 'viewer' && (t.config?.product || 'data') === 'data' && (!e.detail?.imageId || !t.config?.imageId || t.config.imageId === e.detail.imageId));
      if (lifted) { raise(lifted.tab.id); return; }
      current.current.visitNodes((n) => {
        if (
          n.getType() === 'tab' &&
          n.getComponent() === 'viewer' &&
          (n.getConfig()?.product || 'data') === 'data' &&
          (!e.detail?.imageId ||
            !n.getConfig()?.imageId ||
            n.getConfig().imageId === e.detail.imageId)
        )
          current.current.doAction(Actions.selectTab(n.getId()));
      });
    };
    window.addEventListener('disco:close-result', closeResult);
    window.addEventListener('disco:show-original', original);
    window.addEventListener('disco:add-widget', add);
    window.addEventListener('disco:preset', reset);
    window.addEventListener('disco:analysis-complete', complete);
    return () => {
      window.removeEventListener('disco:close-result', closeResult);
      window.removeEventListener('disco:show-original', original);
      window.removeEventListener('disco:add-widget', add);
      window.removeEventListener('disco:preset', reset);
      window.removeEventListener('disco:analysis-complete', complete);
    };
  }, [layoutRef, save, changeFloats, raise, patchFloat]);
  /** Everything a result image can do with its place in the layout. */
  const configOf = (source, product) => {
    const { imageId, panes } = source.getConfig() || {};
    return { product, ...(imageId ? { imageId } : {}), ...(panes?.[product] ? { panes: { [product]: panes[product] } } : {}) };
  };
  const refit = (source) => {
    const id = source.getConfig()?.imageId || useSessionStore.getState().activeImageId;
    if (id) fitWhenReady(id, 1);
  };
  const patchConfig = (source, patch) => model.doAction(Actions.updateNodeAttributes(source.getId(), { config: { ...source.getConfig(), ...patch } }));
  const mainSet = (except) => {
    let main = null;
    model.visitNodes((n) => {
      if (!main && n.getType() === 'tab' && n.getId() !== except && n.getComponent() === 'viewer' && (n.getConfig()?.product || 'data') === 'data') main = n.getParent();
    });
    return main;
  };
  /** A docked image took half of its neighbour: leaving gives that room back. */
  const giveBack = (source) => {
    const set = source.getParent(), host = model.getNodeById(source.getConfig()?.host);
    if (!host || host.getType() !== 'tabset' || set.getChildren().length > 1 || host === set || host.getParent() !== set.getParent()) return;
    model.doAction(Actions.updateNodeAttributes(host.getId(), { weight: host.getWeight() + set.getWeight() }));
  };
  /** Every docked panel, as places to drop on. */
  const dropPanels = (nodeId) => {
    const source = model.getNodeById(nodeId) || null, own = !!source?.getConfig()?.product, origin = frame.current.getBoundingClientRect(), sets = [];
    // A maximised panel hides every place to drop on.
    const large = model.getMaximizedTabset();
    if (large) model.doAction(Actions.maximizeToggle(large.getId()));
    model.visitNodes((n) => {
      if (n.getType() !== 'tabset') return;
      const r = n.getRect(), inside = own && source.getParent() === n;
      sets.push({
        id: n.getId(), name: n.getSelectedNode?.()?.getName() || 'panel', x: r.x + origin.left, y: r.y + origin.top, width: r.width, height: r.height,
        images: n.getChildren().some((c) => c.getComponent?.() === 'viewer'), own: inside, only: inside && n.getChildren().length === 1,
      });
    });
    return sets;
  };
  const resultActions = {
    /** Press on a title strip or a result tab: a drag moves it, a click selects. */
    start: (event, nodeId, product, click) => startResultDrag(event, {
      title: PRODUCT_LABELS[product],
      click,
      panels: () => dropPanels(nodeId),
      drop: ({ id, place }) => resultActions.move(nodeId, product, place === 'center' ? { tabset: id } : { tabset: id, side: place }),
    }),
    move: (nodeId, product, { side, tabset }) => {
      const source = model.getNodeById(nodeId);
      if (!source) return;
      const own = !!source.getConfig()?.product;
      // The comparison closes: its result now lives in the new panel.
      const release = () => { if (!own) patchConfig(source, { mode: 'single', analysisProduct: 'deproj' }); save(model); refit(source); };
      const large = model.getMaximizedTabset();
      if (large) model.doAction(Actions.maximizeToggle(large.getId()));
      const target = tabset ? model.getNodeById(tabset) : mainSet(nodeId) || source.getParent();
      if (!target) return;
      const place = side ? DockLocation[side.toUpperCase()] : DockLocation.CENTER;
      if (own) giveBack(source);
      const placed = own ? (model.doAction(Actions.moveNode(nodeId, target.getId(), place, -1, true)), source)
        : model.doAction(Actions.addNode(tab('viewer', configOf(source, product)), target.getId(), place, -1, true));
      if (placed) patchConfig(placed, { host: side ? target.getId() : null });
      release();
    },
    close: (nodeId) => {
      const source = model.getNodeById(nodeId);
      if (!source) return;
      if (source.getConfig()?.product) { giveBack(source); model.doAction(Actions.deleteTab(nodeId)); }
      else patchConfig(source, { mode: 'single' });
      save(model);
    },
    back: (nodeId, product) => {
      const original = mainSet(nodeId)?.getChildren().find((n) => n.getComponent?.() === 'viewer' && (n.getConfig()?.product || 'data') === 'data');
      if (!original) return;
      patchConfig(original, { mode: 'compare', analysisProduct: product });
      model.doAction(Actions.selectTab(original.getId()));
      giveBack(model.getNodeById(nodeId));
      model.doAction(Actions.deleteTab(nodeId));
      save(model);
      refit(original);
    },
  };
  /** Lift a tab out of the layout, remembering where it came from. */
  const lift = (node) => {
    const large = model.getMaximizedTabset();
    const set = node.getParent(), row = set.getParent(), siblings = row?.getChildren() || [], at = siblings.indexOf(set), after = siblings[at + 1], beside = after || siblings[at - 1];
    const across = row?.getOrientation() === Orientation.HORZ, viewer = node.getComponent() === 'viewer';
    const room = { width: frame.current.clientWidth, height: frame.current.clientHeight };
    const home = { set: set.getId(), index: set.getChildren().indexOf(node), weight: set.getWeight() };
    if (beside) Object.assign(home, { beside: beside.getId(), besideWeight: beside.getWeight(), side: across ? (after ? 'LEFT' : 'RIGHT') : (after ? 'TOP' : 'BOTTOM') });
    const item = { tab: node.toJson(), ...liftedBox(set.getRect(), room, viewer), z: 1 + Math.max(0, ...floating.current.map((f) => f.z)), home };
    if (large) model.doAction(Actions.maximizeToggle(large.getId()));
    home.before = model.toJson();
    model.doAction(Actions.deleteTab(node.getId()));
    changeFloats((all) => [...all, item]);
    if (viewer) refit(node);
  };
  const drop = (id) => changeFloats((all) => all.filter((f) => f.tab.id !== id));
  const refitTab = ({ component, config }) => {
    const id = config?.imageId || useSessionStore.getState().activeImageId;
    if (component === 'viewer' && id) fitWhenReady(id, 1);
  };
  /** Dock a floating panel where asked, or back where it was. */
  const land = (id, target) => {
    const item = floating.current.find((f) => f.tab.id === id);
    if (!item) return;
    const { home = {} } = item, set = model.getNodeById(home.set), beside = model.getNodeById(home.beside);
    let any = null;
    model.visitNodes((n) => { if (!any && n.getType() === 'tabset') any = n; });
    drop(id);
    const restored = !target && returnHome(home.before, model.toJson(), item.tab);
    if (restored) {
      const m = Model.fromJson(restored);
      setModel(m);
      save(m);
      refitTab(item.tab);
      return;
    }
    const add = (to, location, index = -1) => model.doAction(Actions.addNode(item.tab, to.getId(), location, index, true));
    if (target) add(model.getNodeById(target.id), target.place === 'center' ? DockLocation.CENTER : DockLocation[target.place.toUpperCase()]);
    else if (set) add(set, DockLocation.CENTER, Math.min(home.index, set.getChildren().length));
    else if (beside) {
      const placed = add(beside, DockLocation[home.side]);
      // Each side recovers the share it had.
      if (placed?.getParent().getParent() === beside.getParent()) for (const [n, weight] of [[placed.getParent(), home.weight], [beside, home.besideWeight]]) model.doAction(Actions.updateNodeAttributes(n.getId(), { weight }));
    } else add(any || model.getRoot(), DockLocation.CENTER);
    save(model);
    refitTab(item.tab);
  };
  /** The same moves for a result shown in a floating viewer. */
  const floatResults = (item) => {
    const { id, config = {} } = item.tab, own = !!config.product && config.product !== 'data', source = { getConfig: () => config };
    return {
      start: (event, nodeId, product, click) => startResultDrag(event, {
        title: PRODUCT_LABELS[product], click, panels: () => dropPanels(id),
        drop: ({ id: set, place }) => {
          if (own) { land(id, { id: set, place }); return; }
          model.doAction(Actions.addNode(tab('viewer', configOf(source, product)), set, place === 'center' ? DockLocation.CENTER : DockLocation[place.toUpperCase()], -1, true));
          patchFloat(id, { mode: 'single', analysisProduct: 'deproj' });
          refit(source);
        },
      }),
      close: () => { if (own) drop(id); else patchFloat(id, { mode: 'single' }); },
      back: (nodeId, product) => {
        const original = mainSet(id)?.getChildren().find((n) => n.getComponent?.() === 'viewer' && (n.getConfig()?.product || 'data') === 'data');
        const lifted = floating.current.find((f) => f.tab.component === 'viewer' && (f.tab.config?.product || 'data') === 'data');
        if (!original && !lifted) return;
        drop(id);
        if (original) { patchConfig(original, { mode: 'compare', analysisProduct: product }); model.doAction(Actions.selectTab(original.getId())); }
        else patchFloat(lifted.tab.id, { mode: 'compare', analysisProduct: product });
        refit(source);
      },
    };
  };
  useEffect(() => { actions.current = { close: (id) => { const item = floating.current.find((f) => f.tab.id === id); if (item) floatResults(item).close(); else resultActions.close(id); } }; });
  /** The tab of a result under the pointer, dragged by the same rules. */
  const resultTab = (event) => {
    const button = event.target.closest?.('.flexlayout__tab_button');
    if (!button || event.target.closest('.flexlayout__tab_button_trailing')) return null;
    const point = event.touches?.[0] || event, origin = frame.current.getBoundingClientRect();
    return results(model).find((n) => n.getTabRect()?.contains(point.clientX - origin.left, point.clientY - origin.top)) || null;
  };
  const pressTab = (event) => {
    const node = resultTab(event);
    if (node) resultActions.start(event, node.getId(), node.getConfig().product, () => model.doAction(Actions.selectTab(node.getId())));
  };
  const keepTab = (event) => { if (!event.button && resultTab(event)) event.stopPropagation(); };
  const configureDocked = (node) => (patch) => {
    model.doAction(
      Actions.updateNodeAttributes(node.getId(), {
        config: { ...node.getConfig(), ...patch },
      }),
    );
    if (node.getComponent() === 'viewer' && patch.product) model.doAction(Actions.renameTab(node.getId(), PRODUCT_LABELS[patch.product]));
    save(model);
  };
  /** Buttons of a widget's bar, docked or floating. */
  const controls = (component, config, update) => {
    const extra=[<WidgetControls key="controls" component={component} config={config} onConfig={update} />];
    if(component==='viewer' && (!config.product || config.product==='data')) {
      const compare=config.mode==='compare';
      extra.unshift(<Button key="viewer-mode" minimal small active={compare} icon="panel-table" title={compare?'Single image':'Compare with the deprojected image'} onClick={()=>{
        update({mode:compare?'single':'compare'});
        const id=config.imageId || useSessionStore.getState().activeImageId;
        if(id) fitWhenReady(id,!compare && useSessionStore.getState().hasRunPipeline?2:1);
      }}/>);
    }
    return extra;
  };
  const factory = (node) => {
    // A tab in its own window is hidden here, but not there.
    if (!node.isVisible() && !node.isFloating()) return null;
    return widget(node, configureDocked(node), resultActions);
  };
  const widget = (node, configure, moves) => {
    const kind = node.getComponent();
    const components = {
      performance: <Performance />,
      render: <ContinuumRender node={node} onConfig={configure} />,
      contours: <Contours node={node} onConfig={configure} />,
      images: <ImageList />,
      header: <FitsHeader />,
      cursor: <CursorReadout />,
      regions: <RegionList />,
      regionConfig: <RegionConfiguration />,
      statistics: <Statistics node={node} onConfig={configure} />,
      histogram: <Histogram />,
      spatial: <SliceProfile node={node} onConfig={configure} />,
      log: <EventLog />,
      geometry: <RenderConfig onRun={onRun} running={running} />,
      radialProfile: <RadialProfile />,
      cumulative: <CumulativeFlux />,
      gaussianFit: <GaussianFit />,
    };
    return (
      <WidgetFrame node={node}>
        {kind === 'viewer' ? (
          <Viewer node={node} onConfig={configure} results={moves} />
        ) : (
          components[kind]
        )}
      </WidgetFrame>
    );
  };
  return (
    <div
      ref={frame}
      className={`workspace-docking ${theme === 'light' ? 'workspace-light' : ''} ${locked ? 'workspace-locked' : ''}`}
      onPointerDownCapture={pressTab}
      onMouseDownCapture={keepTab}
      onTouchStartCapture={keepTab}
    >
      <Layout
        model={model}
        factory={factory}
        onAction={(action) => {
          if (action.type === Actions.FLOAT_TAB) setTimeout(() => {
            if (!model.getNodeById(action.data.node)?.isFloating()) report('Your browser blocked the new window. Allow pop-ups for this page and try again.');
          }, 600);
          return action;
        }}
        onModelChange={(m, action) => {
          const structural = [Actions.MOVE_NODE, Actions.ADD_NODE, Actions.DELETE_TAB, Actions.DELETE_TABSET].includes(action?.type);
          if (action?.type === Actions.ADJUST_SPLIT) imageShare.current = imageColumn(m.toJson().layout)?.share ?? imageShare.current;
          if (structural) for (const { id, weight } of keepImageShare(m.toJson().layout, imageShare.current)) m.doAction(Actions.updateNodeAttributes(id, { weight }));
          save(m);
          // A moved image gets a new shape: show its whole disk again.
          const moved = action?.type === Actions.MOVE_NODE && m.getNodeById(action.data.fromNode);
          if (moved?.getComponent?.() === 'viewer') refit(moved);
        }}
        onRenderTabSet={(tabset,values)=>{
          const node=tabset.getSelectedNode?.();
          if(!node?.getComponent) return;
          const update=patch=>{
            model.doAction(Actions.updateNodeAttributes(node.getId(),{config:{...node.getConfig(),...patch}}));save(model);
          };
          const extra=controls(node.getComponent(),node.getConfig() || {},update);
          extra.push(<Button key="lift" minimal small icon="unpin" title="Float this panel over the others" onClick={()=>lift(node)} />);
          values.buttons.unshift(...extra);
        }}
        supportsPopout
        popoutURL={`${import.meta.env.BASE_URL}popout.html`}
        i18nMapper={(id) => (id === I18nLabel.Float_Tab ? 'Open in a browser window, for a second screen' : undefined)}
      />
      {floats.map((item) => {
        const { id, component, config = {}, name } = item.tab, configure = (patch) => patchFloat(id, patch);
        const node = { getId: () => id, getComponent: () => component, getConfig: () => config, getName: () => name };
        return (
          <FloatingPanel
            key={id}
            item={item}
            controls={controls(component, config, configure)}
            onRaise={() => raise(id)}
            onBox={(box) => changeFloats((all) => all.map((f) => (f.tab.id === id ? { ...f, ...box } : f)))}
            onDock={(event) => { if (event) startResultDrag(event, { title: name, click: () => land(id), panels: () => dropPanels(id), drop: (target) => land(id, target) }); else land(id); }}
            onClose={() => drop(id)}
          >
            {widget(node, configure, floatResults(item))}
          </FloatingPanel>
        );
      })}
    </div>
  );
}
