import { Actions, Model } from 'flexlayout-react';
const tabsOf = (json) => {
  const found = new Map();
  const visit = (n) => { if (n.type === 'tab') found.set(n.id, n); n.children?.forEach(visit); };
  visit(json.layout);
  return found;
};
/** Which panels sit together, and how; sizes and selected tabs do not matter. */
const shape = (node) => (node.type === 'tab' ? node.id : `${node.type}(${(node.children || []).map(shape).join()})`);
/**
 * The layout a floating tab was lifted from, with everything else as it is now.
 * Null when the panels were rearranged meanwhile: that place no longer exists.
 */
export function returnHome(before, now, tab) {
  if (!before) return null;
  const docked = tabsOf(now), wanted = structuredClone(before);
  const refresh = (n) => { if (n.children) n.children = n.children.map((c) => (c.type === 'tab' ? (c.id === tab.id ? tab : docked.get(c.id) || c) : (refresh(c), c))); };
  refresh(wanted.layout);
  const build = (without) => {
    const model = Model.fromJson(structuredClone(wanted));
    for (const id of tabsOf(wanted).keys()) if (id === tab.id ? without : !docked.has(id)) model.doAction(Actions.deleteTab(id));
    return model.toJson();
  };
  return shape(build(true).layout) === shape(now.layout) ? build(false) : null;
}
