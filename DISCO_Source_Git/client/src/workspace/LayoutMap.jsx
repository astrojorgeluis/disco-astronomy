import React from 'react';
/** Small plan of a layout, drawn from the layout itself. */
export default function LayoutMap({ layout }) {
  const draw = (node, across) => node.type === 'tabset'
    ? <i key={node.id} style={{ flexGrow: node.weight }} data-image={node.children.some((c) => c.component === 'viewer')}>{node.children[0]?.name}</i>
    : <div key={node.children.map((c) => c.id).join()} style={{ flexGrow: node.weight || 100, flexDirection: across ? 'row' : 'column' }}>{node.children.map((c) => draw(c, !across))}</div>;
  return <div className="layout-map" aria-hidden="true">{draw(layout, true)}</div>;
}
