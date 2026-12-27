import React from 'react';
import {
  Button,
  FormGroup,
  InputGroup,
  NumericInput,
  Switch,
  HTMLSelect,
} from '@blueprintjs/core';
import useWidgetViz from '../workspace/useWidgetViz';
import { useWidgetSession } from '../workspace/context';
import useSessionStore from '../state/session';
import { PRODUCTS, setProductViz } from '../state/viz';
import { useViewerFocus } from '../viewer/registry';
import { widgetProduct } from '../workspace/bindings';
import { PRODUCT_LABELS } from '../workspace/model';
import useNoiseStore, { rmsOf, sigmaLevels, validNoise } from '../state/noise';
import { measureAutomatic, measureRegion } from '../state/measureNoise';
import usePreferences from '../workspace/preferences';
import useRegionsStore from '../state/regions';
export default function Contours({ node, onConfig }) {
  const products = useWidgetSession((s) => s.productMetadata);
  const imageId = useWidgetSession((s) => s.activeImageId);
  const focus = useViewerFocus();
  const chosen = node?.getConfig()?.product || '';
  // Follow the selected view, so its contours are the ones being edited.
  const product = widgetProduct({ product: chosen }, imageId, focus.imageId, focus.product, products);
  const viz = useWidgetViz(product);
  const images = useSessionStore((s) => s.images);
  const revision = useWidgetSession((s) => s.rasterMeta?.source_revision);
  const fileRevision = useWidgetSession(
    (s) => s.rasterMeta?.source_file_revision,
  );
  const reference = useNoiseStore((s) => s.references[imageId]), noiseError = useNoiseStore((s) => s.errors[imageId]);
  const params = useWidgetSession((s) => s.params), header = useWidgetSession((s) => s.headerInfo);
  const regions = useRegionsStore((s) => s.regions);
  const valid =
    validNoise(reference, regions, revision, fileRevision);
  const pref = usePreferences();
  const sigma = viz.contourMode === 'sigma';
  return (
    <div className="widget-form contour-form">
      <FormGroup label="Image">
        <HTMLSelect
          fill
          aria-label="Contoured image"
          value={chosen}
          onChange={(e) => onConfig?.({ product: e.target.value || null })}
        >
          <option value="">Active ({PRODUCT_LABELS[product]})</option>
          {PRODUCTS.map((p) => (
            <option key={p} value={p} disabled={p !== 'data' && !products?.[p]}>
              {PRODUCT_LABELS[p]}
            </option>
          ))}
        </HTMLSelect>
      </FormGroup>
      <Switch
        label="Show contours"
        checked={viz.contours}
        onChange={(e) => viz.setViz({ contours: e.target.checked })}
      />
      <FormGroup label="Source image">
        <HTMLSelect
          disabled={product !== 'data' || sigma}
          fill
          value={viz.contourImageId || ''}
          onChange={(e) =>
            viz.setViz({ contourImageId: e.target.value || null })
          }
        >
          <option value="">Viewer image</option>
          {images.map((i) => (
            <option key={i.id} value={i.id}>
              {i.filename}
            </option>
          ))}
        </HTMLSelect>
      </FormGroup>
      <FormGroup label="Level units">
        <HTMLSelect
          fill
          aria-label="Level units"
          value={sigma ? 'sigma' : 'intensity'}
          onChange={(e) =>
            viz.setViz({
              contourMode: e.target.value,
              ...(e.target.value === 'sigma' ? { contourImageId: null } : {}),
            })
          }
        >
          <option value="sigma">Multiples of the RMS noise</option>
          <option value="intensity">Image intensity</option>
        </HTMLSelect>
      </FormGroup>
      <FormGroup
        label={sigma ? 'Levels (× RMS)' : 'Levels (image intensity units)'}
      >
        <InputGroup
          aria-label="Contour levels"
          value={sigma ? viz.sigmaLevels ?? '3,5,10' : viz.contourLevels}
          onChange={(e) =>
            viz.setViz(
              sigma
                ? { sigmaLevels: e.target.value }
                : { contourLevels: e.target.value },
            )
          }
          placeholder={sigma ? '3, 5, 10' : 'Automatic: 10, 30, 50, 70, 90%'}
        />
      </FormGroup>
      {sigma && (
        <FormGroup label="Measure the RMS in">
          <HTMLSelect
            fill
            aria-label="Noise source"
            value={reference?.automatic || !reference ? '' : reference.regionId}
            onChange={(e) => {
              const region = regions.find((r) => r.id === e.target.value);
              (region ? measureRegion(imageId, region, header) : measureAutomatic(imageId, params))
                .catch((error) => useNoiseStore.getState().setError(imageId, error.detail || error.message));
            }}
          >
            <option value="">The sky around the disk (automatic)</option>
            {regions.filter((r) => r.image_id === imageId && !['point', 'line', 'polyline'].includes(r.type)).map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </HTMLSelect>
          {reference?.automatic && <Switch label="Show the area on the image" checked={pref.noiseArea} onChange={(e) => pref.set({ noiseArea: e.target.checked })} />}
        </FormGroup>
      )}
      {sigma && (
        <div className="noise-note" role="status">
          {!valid ? noiseError || (viz.contours ? 'Measuring the noise…' : 'Measured when contours are shown.') : <>
            <strong>RMS {rmsOf(reference).toPrecision(3)} {reference.unit}</strong>
            <small>StdDev {reference.stddev.toPrecision(3)} · mean {reference.mean.toPrecision(2)} · {reference.npix.toLocaleString('en-US')} pixels of the original</small>
            <table aria-label="Contour levels in image units"><tbody>
              {sigmaLevels(reference, viz.sigmaLevels ?? '3,5,10').slice(0, 8).map((v, i) => <tr key={i}><td>{Number((v / rmsOf(reference)).toPrecision(6))} × RMS</td><td>{v.toPrecision(3)} {reference.unit}</td></tr>)}
            </tbody></table>
          </>}
        </div>
      )}
      <Switch
        label="Hide specks smaller than the beam"
        checked={!viz.contourSpecks}
        onChange={(e) => viz.setViz({ contourSpecks: !e.target.checked })}
      />
      <FormGroup label="Line width">
        <NumericInput
          min={0.5}
          max={5}
          stepSize={0.5}
          value={viz.contourWidth}
          onValueChange={(v) =>
            Number.isFinite(v) && viz.setViz({ contourWidth: v })
          }
        />
      </FormGroup>
      <label>
        Color{' '}
        <input
          type="color"
          aria-label="Contour color"
          value={viz.contourColor}
          onChange={(e) => viz.setViz({ contourColor: e.target.value })}
        />
      </label>
      <Button
        small
        text="Apply to all images of this disk"
        title="Copy these levels and style to the original and every deprojected product"
        onClick={() =>
          setProductViz(imageId, PRODUCTS, {
            contours: viz.contours,
            contourMode: viz.contourMode,
            contourLevels: viz.contourLevels,
            sigmaLevels: viz.sigmaLevels,
            contourWidth: viz.contourWidth,
            contourColor: viz.contourColor,
            contourSpecks: viz.contourSpecks,
          })
        }
      />
    </div>
  );
}
