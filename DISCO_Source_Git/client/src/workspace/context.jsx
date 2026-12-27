/* eslint-disable react-refresh/only-export-components -- Widget scope and hooks share one context. */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { HTMLSelect, Spinner, Button, Popover } from '@blueprintjs/core';
import useSessionStore from '../state/session';
import useRegionsStore from '../state/regions';
import { api } from '../api/client';
import { useViewerFocus } from '../viewer/registry';
import usePreferences from './preferences';
import { widgetImageId } from './bindings';
const WidgetContext = createContext(null), PageContext = createContext(undefined);
/** Where menus of this widget open: the body of the window it is shown in. */
export const useWidgetPage = () => useContext(PageContext);
export function useWidgetSession(selector) {
  const override = useContext(WidgetContext);
  const value = useSessionStore(selector);
  return override
    ? selector({ ...useSessionStore.getState(), ...override })
    : value;
}
useWidgetSession.getState = useSessionStore.getState;
export function useWidgetRegion() {
  return useContext(WidgetContext)?.regionId;
}
/** Gives a window of its own the look of the main one. */
function dress(page, name) {
  page.body.className = document.body.className;
  page.body.dataset.palette = document.body.dataset.palette;
  page.body.style.cssText = document.body.style.cssText;
  page.title = `${name} · DISCO`;
  const tones = document.getElementById('disco-palette'), copy = page.getElementById('disco-palette') || page.head.appendChild(Object.assign(page.createElement('style'), { id: 'disco-palette' }));
  copy.textContent = tones?.textContent || '';
  // Canvases read their colours and size once the styles are in place.
  page.defaultView.dispatchEvent(new Event('resize'));
}
export default function WidgetFrame({ node, children }) {
  const config = node.getConfig() || {};
  const images = useSessionStore((s) => s.images);
  const activeId = useSessionStore((s) => s.activeImageId);
  const epoch = useSessionStore((s) => s.viewerEpoch);
  const selectedRegion = useRegionsStore((s) => s.selectedRegionId);
  const [bound, setBound] = useState(null);
  const [error, setError] = useState('');
  const focusedId = useViewerFocus(s => s.imageId);
  const id = widgetImageId(node.getComponent(), config, activeId, focusedId);
  const scopedImage = !!config.imageId || id !== activeId;
  useEffect(() => {
    let valid = true;
    if (!scopedImage || !id) return;
    api
      .imageState(id)
      .then((s) => {
        if (valid) {
          setBound(s);
          setError('');
        }
      })
      .catch((e) => {
        if (valid) setError(e.detail || e.message);
      });
    return () => {
      valid = false;
    };
  }, [id, scopedImage, epoch]);
  // In a window of its own, a widget takes the look of the main one.
  const [body, setBody] = useState(undefined);
  const frame = useRef(null), attach = useCallback((element) => {
    frame.current = element;
    if (element) setBody(element.ownerDocument === document ? undefined : element.ownerDocument.body);
  }, []), theme = usePreferences((s) => s.theme), palette = usePreferences((s) => s.palette);
  useEffect(() => {
    const page = frame.current?.ownerDocument;
    if (!page || page === document) return;
    dress(page, node.getName());
  }, [theme, palette, node]);
  const setParams = (patch) => {
    const current =
      useSessionStore.getState().images.find((i) => i.id === id)?.params ||
      bound.params;
    const params =
      typeof patch === 'function' ? patch(current) : { ...current, ...patch };
    setBound({ ...bound, params });
    useSessionStore.getState().setImageParams(id, params);
  };
  const regionId =
    config.regionId === 'image' ? null : config.regionId || selectedRegion;
  return (
    <div ref={attach} className="workspace-widget" data-widget={node.getComponent()}>
      <div className="widget-content">
        {config.imageId && !images.some(i=>i.id===config.imageId) ? <p className="widget-message">Bound image is closed. Choose another image in widget settings.</p> : error && scopedImage ? (
          <p className="widget-message">{error}</p>
        ) : scopedImage && bound?.activeImageId !== id ? (
          <Spinner size={18} />
        ) : (
          <WidgetContext.Provider
            value={
              scopedImage
                ? {
                    ...bound,
                    params:
                      images.find((i) => i.id === id)?.params || bound?.params,
                    regionId,
                    setParams,
                  }
                : { regionId }
            }
          >
            <PageContext.Provider value={body}>{children}</PageContext.Provider>
          </WidgetContext.Provider>
        )}
      </div>
    </div>
  );
}

const SCOPED = ['viewer', 'render', 'contours', 'header', 'statistics', 'histogram', 'spatial', 'geometry', 'radialProfile', 'cumulative', 'gaussianFit'];
/** Per-widget bindings live in the tab bar, leaving the panel to its content. */
export function WidgetControls({ component, config, onConfig }) {
  const images = useSessionStore((s) => s.images), activeId = useSessionStore((s) => s.activeImageId);
  const computed = useSessionStore((s) => s.hasRunPipeline), regions = useRegionsStore((s) => s.regions);
  const [open, setOpen] = useState(false);
  if (!SCOPED.includes(component)) return null;
  const id = config.imageId || activeId, following = component === 'render' ? 'Active viewer' : 'Active image';
  const ready = id === activeId ? computed : !!images.find((i) => i.id === id)?.analysis;
  return (
    <>
      {['radialProfile', 'cumulative', 'gaussianFit'].includes(component) && (
        <Button minimal small icon="export" title="Export profile with units and provenance" disabled={!ready} onClick={() => { window.location.href = `/api/v2/images/${id}/profile.csv`; }} />
      )}
      <Popover
        isOpen={open}
        onInteraction={setOpen}
        placement="bottom-end"
        content={
          <div className="widget-form binding-popover">
            <label>Image
              <HTMLSelect fill aria-label="Widget image" value={config.imageId || ''} onChange={(e) => onConfig({ imageId: e.target.value || null })}>
                <option value="">{following}</option>
                {images.map((i) => <option key={i.id} value={i.id}>{i.filename}</option>)}
              </HTMLSelect>
            </label>
            {['statistics', 'histogram', 'spatial'].includes(component) && (
              <label>Region
                <HTMLSelect fill aria-label="Widget region" value={config.regionId || ''} onChange={(e) => onConfig({ regionId: e.target.value })}>
                  <option value="">Active region</option>
                  <option value="image">Entire image</option>
                  {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </HTMLSelect>
              </label>
            )}
            <Button small icon="duplicate" text="Duplicate widget" onClick={() => {
              setOpen(false);
              window.dispatchEvent(new CustomEvent('disco:add-widget', { detail: { type: component, config } }));
            }} />
          </div>
        }
      >
        <Button small minimal icon={config.imageId ? 'pin' : 'link'} intent={config.imageId || config.regionId ? 'warning' : 'none'} title={config.imageId ? 'Pinned to one image' : `Follows the ${following.toLowerCase()}`} />
      </Popover>
    </>
  );
}
