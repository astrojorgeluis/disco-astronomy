import React, { useEffect, useMemo, useState } from 'react';
import { useWidgetSession } from './context';
import ResultTitle from './ResultTitle';
import { PRODUCT_LABELS } from './model';
import useWidgetViz from './useWidgetViz';
import usePreferences from './preferences';
import ScientificCanvas from '../viewer/ScientificCanvas';
import CursorReadout from '../viewer/CursorReadout';
import ViewerSettings from '../viewer/ViewerSettings';
import { AXES_DEFAULTS, plotLayout } from '../viewer/axes';
import { focusViewer, activeViewer, useViewerFocus } from '../viewer/registry';
import useRegionsStore from '../state/regions';
import useNoiseStore, { outdatedSky, validNoise } from '../state/noise';
import { ensureNoise } from '../state/measureNoise';
import useMatching, { isMatched } from '../state/matching';
import { liveDescriptor } from '../viewer/descriptor';
import { isOutdated, productRevision } from '../viewer/analysisState';
export default function ImagePane({ node, onConfig, onProduct, move, compare = false }) {
  const id = useWidgetSession((s) => s.activeImageId),
    header = useWidgetSession((s) => s.headerInfo),
    params = useWidgetSession((s) => s.params),
    setParams = useWidgetSession((s) => s.setParams),
    products = useWidgetSession((s) => s.productMetadata),
    analysis = useWidgetSession((s) => s.analysis),
    epoch = useWidgetSession((s) => s.viewerEpoch),
    raster = useWidgetSession((s) => s.rasterMeta),
    cached = useWidgetSession((s) => s.hasRunPipeline);
  const product = node.getConfig()?.product || 'data',
    viz = useWidgetViz(product),
    pref = usePreferences(),
    source = product === 'data',
    available = source || (cached && !!products?.[product]),
    outdated = isOutdated(analysis, params);
  const [settingsOpen, setSettingsOpen] = useState(false),
    [camera, setCamera] = useState(null);
  const linked = useMatching((s) => isMatched(s.free, id, product));
  const active = useViewerFocus((s) => s.id === node.getId());
  const noiseReference = useNoiseStore((s) => s.references[id]);
  const regions = useRegionsStore((s) => s.regions);
  // σ contours always have a current noise: it is measured when it is missing.
  const noiseMissing =
    viz.contours &&
    viz.contourMode === 'sigma' &&
    !!raster &&
    !validNoise(
      noiseReference,
      regions,
      raster.source_revision,
      raster.source_file_revision,
    );
  // The sky around the disk is measured again when its outline changes.
  const renewNoise = noiseMissing || (viz.contours && viz.contourMode === 'sigma' && outdatedSky(noiseReference, params));
  const noiseError = useNoiseStore((s) => s.errors[id]);
  useEffect(() => {
    if (!renewNoise) return;
    const timer = setTimeout(() => ensureNoise(id, params, header), 350);
    return () => clearTimeout(timer);
  }, [renewNoise, id, params, header, regions]);
  const settings = { ...AXES_DEFAULTS, ...node.getConfig()?.presentation };
  const descriptor = useMemo(
    () => liveDescriptor(product, products, raster, header, params),
    [products, product, raster, header, params],
  );
  const margins = plotLayout({ width: 1000, height: 1000 }, settings, viz.showAxes, viz.showColorbar);
  const strip = { left: margins.left + 1, right: margins.right + 1, top: margins.top + 1 };
  const openSettings = () => {
    focusViewer(node.getId());
    setCamera(activeViewer()?.getCamera());
    setSettingsOpen(true);
  };
  const exportView = () => {
    focusViewer(node.getId());
    window.dispatchEvent(new Event('disco:export-view'));
  };
  return (
    <div
      className="workspace-viewer"
      data-product={product}
      data-active={active}
      onPointerDownCapture={() => focusViewer(node.getId())}
    >
      <div className="viewer-stage">
        <div className="viewer-cursor" data-labelled={!!onProduct || compare} data-movable={!!move} onPointerDown={move ? (e) => { if (!e.target.closest('.result-action')) move.start(e); } : undefined} style={{ left: strip.left, right: strip.right, top: strip.top }}>
          {onProduct ? <ResultTitle {...{ product, products, onProduct }} move={move} own={!compare} /> : compare && <strong>{PRODUCT_LABELS[product]}</strong>}
          <CursorReadout product={product} descriptor={descriptor} presentation={settings} />
        </div>
        {available ? (
          <ScientificCanvas
            imageId={id}
            product={product}
            headerInfo={header}
            params={params}
            descriptor={descriptor}
            epoch={
              productRevision(product, raster, analysis, epoch)
            }
            viz={viz}
            showGeometry={pref.geometry}
            linked={linked}
            instanceId={node.getId()}
            presentation={settings}
            onSettings={openSettings}
            onExport={exportView}
            onPresentation={(patch) => onConfig({ presentation: { ...settings, ...patch } })}
            onCameraChange={(c) => {
              if (settingsOpen) setCamera(c);
            }}
            setParams={setParams}
          />
        ) : (
          <div className="science-empty">
            Open Geometry and press Deproject to create this product.
          </div>
        )}
        {noiseMissing && noiseError && (
          <span className="viewer-status" role="status">
            {noiseError}
          </span>
        )}
        {!source && analysis && available && outdated && (
          <span
            className="viewer-status"
            role="status"
            title={`Result ${analysis.id}; inclination ${analysis.params.incl}°, PA ${analysis.params.pa}°`}
          >
            Outdated · Deproject to update
          </span>
        )}
      </div>
      <ViewerSettings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(patch) =>
          onConfig({ presentation: { ...settings, ...patch } })
        }
        product={product}
        camera={camera}
        scene={activeViewer()?.getScene?.()}
        onCamera={(patch) => {
          activeViewer()?.setCamera(patch);
          setCamera(activeViewer()?.getCamera());
        }}
        linked={linked}
        onLinked={(matched) => useMatching.getState().setMatched(id, [product], matched)}
        viz={viz}
      />
    </div>
  );
}
