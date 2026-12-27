import React, { useRef } from 'react';
import { Button, ButtonGroup, HTMLTable } from '@blueprintjs/core';
import useRegionsStore from '../state/regions';
import useSessionStore from '../state/session';
import { parseWcs } from '../viewer/wcs';
import { regionOn, regionView } from '../viewer/sharedRegions';
import { PRODUCT_LABELS } from '../workspace/model';
import { download } from '../workspace/download';
import { parseRegions, serializeRegions } from '../workspace/regionIO';
export default function RegionList() {
  const s = useRegionsStore();
  const images = useSessionStore((q) => q.images);
  const ref = useRef(null);
  const selected = s.regions.find(r => r.id === s.selectedRegionId);
  const exportFile = () => {
    // DS9 opens the FITS file, so every region goes out in its pixels.
    const { activeImageId: id, headerInfo, productMetadata, images } = useSessionStore.getState();
    const views = new Map(images.map((i) => [i.id, regionView(i.id, 'data', i.id === id ? headerInfo : null, i.id === id ? productMetadata : null)]));
    download('disco.reg', serializeRegions(s.regions.map((r) => regionOn(r, views.get(r.image_id || id))).filter(Boolean)), 'text/plain');
  };
  const importFile = async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    try { const active = useSessionStore.getState(); parseRegions(await file.text()).forEach(r => s.addRegion({ ...r, image_id: active.activeImageId, wcs: parseWcs(active.headerInfo) })); }
    catch (err) { window.alert(err.message); }
  };
  const all = s.regions.length > 0 && s.regions.every((r) => r.everywhere);
  const files = new Map(images.map((i) => [i.id, i.filename]));
  const act = (run) => (e) => { e.stopPropagation(); run(); };
  return (
    <div className="list-surface region-list">
      <input ref={ref} type="file" accept=".reg,.json" hidden onChange={importFile} />
      <ButtonGroup minimal>
        <Button small icon="import" title="Import DS9 image regions" onClick={() => ref.current.click()} />
        <Button small icon="export" title="Export DS9 regions" disabled={!s.regions.length} onClick={exportFile} />
        <Button small icon="duplicate" disabled={!selected} title="Duplicate region" onClick={() => s.duplicateRegion(selected)} />
        <Button small icon="layers" text="Show on all images" active={all} aria-pressed={all} disabled={!s.regions.length} title="Show every region on the other images and results too" onClick={() => s.showEverywhere(!all)} />
      </ButtonGroup>
      {s.regions.length > 0 && (
        <HTMLTable compact interactive>
          <thead><tr><th>Region</th><th>Drawn on</th><th /></tr></thead>
          <tbody>
            {s.regions.map((r) => (
              <tr key={r.id} className={s.selectedRegionId === r.id ? 'selected-row' : ''} onClick={() => s.setSelectedRegionId(r.id)}>
                <td style={{ color: r.color }} title={`${r.name} (${r.type})`}>{r.name}</td>
                <td title={files.get(r.image_id)}>{PRODUCT_LABELS[r.product || 'data']}</td>
                <td>
                  <Button minimal small icon="layers" active={!!r.everywhere} aria-pressed={!!r.everywhere} title={r.everywhere ? 'Show only where it was drawn' : 'Show on the other images too'} onClick={act(() => s.updateRegion(r.id, { everywhere: !r.everywhere }))} />
                  <Button minimal small icon={r.hidden ? 'eye-off' : 'eye-open'} title={r.hidden ? 'Show region' : 'Hide region'} onClick={act(() => s.updateRegion(r.id, { hidden: !r.hidden }))} />
                  <Button minimal small icon={r.locked ? 'lock' : 'unlock'} title={r.locked ? 'Unlock region' : 'Lock region'} onClick={act(() => s.updateRegion(r.id, { locked: !r.locked }))} />
                  <Button minimal small icon="cross" title="Delete region" onClick={act(() => s.removeRegion(r.id))} />
                </td>
              </tr>
            ))}
          </tbody>
        </HTMLTable>
      )}
      {!s.regions.length && <p className="widget-message">Draw a region with the toolbar, or import a DS9 file in image coordinates. A region appears only on the image where you draw it; from here you can show it on the others.</p>}
    </div>
  );
}
