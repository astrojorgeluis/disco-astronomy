import React from 'react';
import { Button, HTMLTable, Icon, Tag } from '@blueprintjs/core';
import useSessionStore from '../state/session';
import useVizStore, { PRODUCTS, setProductViz } from '../state/viz';
import useMatching, { isMatched } from '../state/matching';
import { focusViewer, useViewerFocus } from '../viewer/registry';
import { PRODUCT_LABELS } from '../workspace/model';
const send = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
/** Shows or hides the contours of this image alone. */
function Contours({ id, product }) {
  const on = useVizStore((s) => !!(s.productSettings?.[`${id}:${product}`]?.contours ?? s.contours));
  return (
    <Tag interactive minimal={!on} intent={on ? 'primary' : 'none'} title={`${on ? 'Hide' : 'Show'} contours`} onClick={(e) => {
      e.stopPropagation();
      setProductViz(id, [product], { contours: !on });
    }}>C</Tag>
  );
}
function Match({ id, product }) {
  const on = useMatching((s) => isMatched(s.free, id, product));
  const what = product === 'polar' ? ['Shares the cursor with the other images. Click to release it', 'Keeps its own cursor. Click to match it again'] : ['Moves with the other images. Click to release it', 'Moves on its own. Click to match it again'];
  return (
    <Tag interactive minimal={!on} intent={on ? 'primary' : 'none'} title={what[on ? 0 : 1]} onClick={(e) => {
      e.stopPropagation();
      useMatching.getState().setMatched(id, [product], !on);
    }}>XY</Tag>
  );
}
export default function ImageList() {
  const images = useSessionStore((s) => s.images), active = useSessionStore((s) => s.activeImageId), products = useSessionStore((s) => s.productMetadata);
  const open = useViewerFocus((s) => s.open), focused = useViewerFocus((s) => s.id);
  const free = useMatching((s) => s.free);
  const [error, setError] = React.useState('');
  const guard = (task) => async (event) => {
    event?.stopPropagation();
    try { await task(); setError(''); } catch (e) { setError(e.detail || e.message); }
  };
  const activate = (id) => useSessionStore.getState().setActiveImage(id);
  const viewOf = (id, product) => open.find((v) => v.imageId === id && v.product === product);
  const show = (id, product) => guard(async () => {
    if (id !== useSessionStore.getState().activeImageId) await activate(id);
    const view = viewOf(id, product);
    if (view) focusViewer(view.id);
    else if (product === 'data') send('disco:show-original', { imageId: id });
    else send('disco:add-widget', { type: 'viewer', focus: true, config: { product } });
  });
  const any = images.some((img) => PRODUCTS.some((p) => free[`${img.id}:${p}`]));
  return (
    <div className="list-surface">
      <HTMLTable compact interactive>
        <colgroup><col style={{ width: 28 }} /><col /><col style={{ width: 34 }} /><col style={{ width: 40 }} /><col style={{ width: 92 }} /><col style={{ width: 54 }} /></colgroup>
        <thead>
          <tr><th /><th>Image</th><th title="Contours">C</th><th title="Match pan, zoom and cursor">XY</th><th title="Width × height in pixels">Size</th><th /></tr>
        </thead>
        <tbody>
          {images.map((img, i) => {
            const results = img.id === active ? PRODUCTS.filter((p) => p !== 'data' && products?.[p]) : img.analysis ? PRODUCTS.slice(1) : [];
            return (
              <React.Fragment key={img.id}>
                <tr className={img.id === active ? 'selected-row' : ''} onClick={show(img.id, 'data')}>
                  <td>{i}</td>
                  <td title={img.path || img.filename}>{img.filename}</td>
                  <td><Contours id={img.id} product="data" /></td>
                  <td><Match id={img.id} product="data" /></td>
                  <td>{img.shape?.length === 2 ? `${img.shape[1]}×${img.shape[0]}` : '—'}</td>
                  <td>
                    <Button minimal small icon="add-to-artifact" title="Open in another viewer" onClick={guard(() => send('disco:add-widget', { type: 'viewer', config: { imageId: img.id } }))} />
                    <Button minimal small icon="cross" title="Close image (the file is kept)" onClick={guard(() => useSessionStore.getState().removeImage(img.id))} />
                  </td>
                </tr>
                {results.map((product) => {
                  const view = viewOf(img.id, product);
                  return (
                    <tr key={product} className={`result-row ${view && view.id === focused ? 'focused-row' : ''}`} onClick={show(img.id, product)}>
                      <td />
                      <td><Icon icon="nest" size={11} /> {PRODUCT_LABELS[product]}</td>
                      <td><Contours id={img.id} product={product} /></td>
                      <td><Match id={img.id} product={product} /></td>
                      <td>{img.id === active && products[product]?.width ? `${products[product].width}×${products[product].height}` : ''}</td>
                      <td>
                        <Button minimal small icon={view ? 'eye-open' : 'eye-off'} title={view ? 'Hide this result' : 'Show this result'} onClick={view ? guard(() => send('disco:close-result', { viewerId: view.id })) : show(img.id, product)} />
                      </td>
                    </tr>
                  );
                })}
              </React.Fragment>
            );
          })}
        </tbody>
      </HTMLTable>
      {any && <Button className="match-all" minimal small icon="link" text="Match all images again" onClick={() => useMatching.setState({ free: {} })} />}
      {!images.length && <p className="widget-message">Open images from File → Open Image.</p>}
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  );
}
