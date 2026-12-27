import React from 'react';
import ImagePane from './ImagePane';
import { useWidgetSession } from './context';
import { paneProducts } from './model';
export default function Viewer({
  node,
  onConfig,
  results
}) {
  const config = node.getConfig() || {};
  const products = useWidgetSession(s=>s.productMetadata);
  const panes = paneProducts(config,products), compare=panes.length>1;
  return <div className="image-viewer-workspace" data-mode={compare ? 'compare' : 'single'}>
    <div className="image-viewer-panels" data-count={panes.length} style={{
      '--pane-count': panes.length
    }}>
      {panes.map(product => {
        const paneConfig = {
          ...config,
          product,
          presentation: {
            orientation: config.orientation || 'original',
            ...config.presentation,
            ...config.panes?.[product]?.presentation
          }
        };
        const pane = {
          getId: () => `${node.getId()}:${product}`,
          getConfig: () => paneConfig
        };
        return <ImagePane key={product} node={pane} compare={compare} onProduct={product === 'data' ? null : value => onConfig(config.product ? { product: value } : { analysisProduct: value })} move={product === 'data' ? null : {
          start: event => results.start(event, node.getId(), product),
          close: () => results.close(node.getId()),
          back: () => results.back(node.getId(), product)
        }} onConfig={patch => onConfig({
          panes: {
            ...config.panes,
            [product]: {
              ...config.panes?.[product],
              ...patch
            }
          }
        })} />;
      })}
    </div>
  </div>;
}
