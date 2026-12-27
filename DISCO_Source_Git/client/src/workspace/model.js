export const WIDGETS = {
  performance: ['Performance', 'dashboard'],
  viewer: ['Image Viewer', 'media'],
  render: ['Render Config', 'contrast'],
  contours: ['Contours', 'heatmap'],
  images: ['Image List', 'properties'],
  header: ['File Info', 'info-sign'],
  cursor: ['Cursor Info', 'cross'],
  regions: ['Region List', 'polygon-filter'],
  regionConfig: ['Region Configuration', 'edit'],
  statistics: ['Statistics', 'calculator'],
  histogram: ['Histogram', 'timeline-bar-chart'],
  spatial: ['Spatial Profiler', 'pulse'],
  log: ['Log', 'console'],
  geometry: ['DISCO Geometry', 'layout-circle'],
  radialProfile: ['Radial Profile', 'timeline-line-chart'],
  cumulative: ['Cumulative Flux', 'timeline-area-chart'],
  gaussianFit: ['Gaussian Fit', 'function']
};
export const PRODUCT_LABELS = { data: 'Original', deproj: 'Deprojected', polar: 'Polar', model: 'Axisymmetric model', residuals: 'Residuals' };
export function tab(component, config = {}) {
  return {
    type: 'tab',
    name: component === 'spatial' && config.axis ? config.axis === 'line' ? 'Line Profile' : `${config.axis.toUpperCase()} Profile` : (component === 'viewer' && config.product && config.product !== 'data' && PRODUCT_LABELS[config.product]) || WIDGETS[component][0],
    component,
    ...(component === 'viewer' ? { enableFloat: true } : {}),
    config
  };
}
export const LAYOUT_REVISION = 4;
/** Below this width a fourth column of controls would starve the image. */
const isCompact = () => typeof window !== 'undefined' && window.innerWidth < 1400;
export const PRESETS = {
  Explore: ['Overview', 'One large view, split in two after Deproject, with cursor profiles'],
  Deprojection: ['Deprojection', 'The deprojected disk in front, its polar map and the original at hand'],
  Compare: ['Side by side', 'Original and deprojected at the largest equal size'],
  Products: ['All results', 'Deprojected, model, polar map and residuals, with the original beside Geometry'],
  Profiles: ['Radial analysis', 'Large radial profile and Gaussian fit beside the disk'],
};
export function preset(name = 'Explore', compact = isCompact()) {
  const tabset = (id, weight, children) => ({ type: 'tabset', id, weight, children });
  const row = (weight, children) => ({ type: 'row', weight, children });
  const geometry = { ...tab('geometry'), name: 'Geometry' };
  const analysis = [tab('radialProfile'), tab('cumulative'), tab('gaussianFit'), tab('contours')];
  const render = { ...tab('render'), name: 'Render Config' };
  const original = (mode = 'single') => ({ ...tab('viewer', { role: 'main', mode, orientation: 'original' }), name: 'Image Viewer' });
  const result = (id, product, weight) => tabset(id, weight, [tab('viewer', { product })]);
  const lists = [tab('images'), tab('regions'), tab('statistics'), tab('header')];
  const cuts = [tabset('x-profile-area', 34, [tab('spatial', { axis: 'x' })]), tabset('y-profile-area', 33, [tab('spatial', { axis: 'y' }), tab('histogram')])];
  // Geometry needs its own column to be usable, or a tab where there is no room.
  const controls = (weight, share = 34) => (compact
    ? tabset('rendering-area', weight, [geometry, render, ...analysis])
    : row(weight, [tabset('rendering-area', 100 - share, [render, ...analysis]), tabset('geometry-area', share, [geometry])]));
  const layouts = {
    Explore: () => [
      row(64, [tabset('main-view', 62, [original()]), controls(38)]),
      row(36, [...cuts, tabset('list-area', 33, lists)]),
    ],
    Deprojection: () => [
      row(66, [result('result-view', 'deproj', 63), row(37, [
        ...(compact ? [tabset('rendering-area', 60, [geometry, render, ...analysis])] : [tabset('rendering-area', 42, [render, ...analysis]), tabset('geometry-area', 28, [geometry])]),
        tabset('main-view', compact ? 40 : 30, [original(), ...lists]),
      ])]),
      row(34, [tabset('x-profile-area', 32, [tab('spatial', { axis: 'x' }), tab('histogram')]), tabset('y-profile-area', 31, [tab('spatial', { axis: 'y' })]), result('polar-view', 'polar', 37)]),
    ],
    Compare: () => [row(100, [tabset('main-view', 64, [original('compare')]), row(36, [
      ...(compact ? [tabset('rendering-area', 52, [geometry, render, tab('contours')])] : [tabset('geometry-area', 24, [geometry]), tabset('rendering-area', 40, [render, tab('contours'), tab('spatial', { axis: 'x' }), tab('spatial', { axis: 'y' })])]),
      tabset('list-area', compact ? 48 : 36, [tab('radialProfile'), tab('cumulative'), tab('gaussianFit'), ...lists]),
    ])])],
    Products: () => [
      row(37, [result('result-view', 'deproj', 50), result('polar-view', 'polar', 50)]),
      row(37, [result('model-view', 'model', 50), result('residual-view', 'residuals', 50)]),
      row(26, [tabset('main-view', 42, [original(), geometry, render]), tabset('rendering-area', 30, analysis), tabset('list-area', 28, lists)]),
    ],
    Profiles: () => [
      row(48, [tabset('main-view', 56, [original('compare')]), controls(44, 40)]),
      row(52, [tabset('profile-area', 50, [tab('radialProfile'), tab('cumulative')]), tabset('fit-area', 50, [tab('gaussianFit'), ...lists])]),
    ],
  };
  if (name === 'Profiles') analysis.splice(0, 3);
  return {
    science_revision: LAYOUT_REVISION,
    global: {
      tabEnableFloat: false,
      tabSetEnableMaximize: true,
      tabSetMinWidth: 180,
      tabSetMinHeight: 110,
      tabSetTabStripHeight: 20,
      tabSetHeaderHeight: 20,
      tabEnableRename: false,
      splitterSize: 4
    },
    borders: [],
    layout: { type: 'row', children: (layouts[name] || layouts.Explore)() }
  };
}
/** Older layouts keep their panels. Disk axes saved as minor/major return to
 * sky orientation: beside the original they read as a mirrored image. */
export function migrateLayout(layout) {
  const next = structuredClone(validateLayout(layout));
  // Browsers block windows opened without a click: panels come back docked.
  // Only images open in a browser window; every panel floats inside this one.
  const dock = node => {
    delete node.floating;
    if (node.type === 'tab') { if (node.component === 'viewer') node.enableFloat = true; else delete node.enableFloat; }
    node.children?.forEach(dock);
  };
  dock(next.layout);
  next.global = { ...next.global, tabEnableFloat: false };
  if ((next.science_revision || 0) < LAYOUT_REVISION) {
    const reset = value => value?.orientation === 'native' ? { ...value, orientation: 'original' } : value;
    const visit = node => {
      if (node.component === 'viewer' && node.config) {
        const config = reset(node.config);
        node.config = {
          ...config,
          ...(config.presentation ? { presentation: reset(config.presentation) } : {}),
          ...(config.panes ? { panes: Object.fromEntries(Object.entries(config.panes).map(([k, pane]) => [k, { ...pane, ...(pane.presentation ? { presentation: reset(pane.presentation) } : {}) }])) } : {})
        };
      }
      node.children?.forEach(visit);
    };
    visit(next.layout);
    next.borders?.forEach(visit);
    next.global = { ...next.global, tabSetTabStripHeight: 20, tabSetHeaderHeight: 20 };
  }
  next.science_revision = LAYOUT_REVISION;
  return next;
}
export function validateLayout(value) {
  let count = 0;
  function visit(node, depth = 0) {
    if (!node || depth > 16 || ++count > 128) throw new Error('Invalid layout structure');
    if (node.type === 'tab') {
      if (!WIDGETS[node.component]) throw new Error(`Unknown widget: ${node.component}`);
    } else if (['row', 'tabset', 'border'].includes(node.type) && Array.isArray(node.children)) {
      node.children.forEach(c => visit(c, depth + 1));
    } else throw new Error('Invalid layout node');
  }
  visit(value?.layout);
  value?.borders?.forEach(b => visit(b));
  value?.floats?.forEach(f => {
    visit(f.tab);
    if (f.home?.before) { count = 0; visit(f.home.before.layout); }
    if (![f.x, f.y, f.width, f.height, f.z].every(Number.isFinite)) throw new Error('Invalid floating panel');
  });
  return value;
}

const holdsViewer = (node, original = false) => node.component === 'viewer'
  ? !original || (node.config?.product || 'data') === 'data' : !!node.children?.some((n) => holdsViewer(n, original));
/** The original among other widgets is a panel at the side, not the main image. */
const aside = (node) => (node.type === 'tabset' ? holdsViewer(node, true) && node.children.some((n) => n.component !== 'viewer') : !!node.children?.some(aside));
/** The column with the original image: which of its parts show images. */
export function imageColumn(layout) {
  const column = layout.children?.find((n) => n.type === 'row' && holdsViewer(n, true) && !aside(n));
  const images = column?.children.filter((n) => holdsViewer(n)) || [], others = column?.children.filter((n) => !holdsViewer(n)) || [];
  if (!images.length || !others.length) return null;
  const sum = (list) => list.reduce((total, n) => total + (n.weight ?? 100), 0);
  return { images, others, share: sum(images) / (sum(images) + sum(others)) };
}
/** Weights that give the images `share` of their column. Docking halves the
 * panel it lands on and never gives the room back, so images would shrink. */
export function keepImageShare(layout, share) {
  const column = imageColumn(layout);
  if (!column) return [];
  const wanted = Math.max(share, column.images.length > 1 ? 0.72 : 0.5);
  if (Math.abs(column.share - wanted) < 0.01) return [];
  const scale = (list, part) => {
    const total = list.reduce((sum, n) => sum + (n.weight ?? 100), 0);
    return list.map((n) => ({ id: n.id, weight: ((n.weight ?? 100) / total) * part * 100 }));
  };
  return [...scale(column.images, wanted), ...scale(column.others, 1 - wanted)];
}

/** Keep comparison preference without reserving an empty product column. */
export function paneProducts(config, products) {
  if(config.product && config.product!=='data')return [config.product];
  const derived=config.analysisProduct || 'deproj';
  return config.mode==='compare' && products?.[derived] ? ['data',derived] : ['data'];
}
