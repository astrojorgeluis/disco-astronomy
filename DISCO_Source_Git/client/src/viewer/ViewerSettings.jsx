import React, { useState } from 'react';
import {
  Dialog,
  DialogBody,
  DialogFooter,
  Tabs,
  Tab,
  FormGroup,
  NumericInput,
  HTMLSelect,
  Switch,
  InputGroup,
  Button,
} from '@blueprintjs/core';
import NanColor from '../widgets/NanColor';
export default function ViewerSettings({
  open,
  onClose,
  settings,
  onChange,
  product,
  camera,
  scene,
  onCamera,
  linked,
  onLinked,
  viz,
}) {
  const [tab, setTab] = useState('pan');
  const [fieldDraft,setFieldDraft]=useState('');
  const numeric = (key, label, min, max, step = 1) => (
    <FormGroup label={label} labelFor={'axis-' + key}>
      <NumericInput
        id={'axis-' + key}
        fill
        min={min}
        max={max}
        stepSize={step}
        minorStepSize={key === 'precision' || key === 'tickCount' ? 1 : 0.001}
        value={settings[key]}
        onValueChange={(v) =>
          Number.isFinite(v) && v >= min && v <= max && onChange({ [key]: v })
        }
      />
    </FormGroup>
  );
  return (
    <Dialog
      isOpen={open}
      onClose={onClose}
      title="Image Viewer Settings"
      style={{ width: 680, maxWidth: '95vw' }}
    >
      <DialogBody>
        <Tabs selectedTabId={tab} onChange={setTab} renderActiveTabPanelOnly>
          <Tab
            id="pan"
            title="Pan & Zoom"
            panel={
              <div className="viewer-settings">
                {['cx', 'cy', 'k'].map((key) => (
                  <FormGroup
                    key={key}
                    label={
                      key === 'k'
                        ? 'Zoom (screen px / image px)'
                        : `Centre ${key === 'cx' ? 'X' : 'Y'} (pixel)`
                    }
                  >
                    <NumericInput
                      aria-label={
                        key === 'k'
                          ? 'Zoom (screen px / image px)'
                          : `Centre ${key === 'cx' ? 'X' : 'Y'} (pixel)`
                      }
                      fill
                      value={Number((camera?.[key] || 0).toFixed(5))}
                      stepSize={key === 'k' ? 0.1 : 1}
                      minorStepSize={0.00001}
                      onValueChange={(v) =>
                        Number.isFinite(v) &&
                        v !== Number((camera?.[key] || 0).toFixed(5)) &&
                        (key !== 'k' || v > 0) &&
                        onCamera({ [key]: v })
                      }
                    />
                  </FormGroup>
                ))}
                {scene?.meta?.pixel_scale && product!=='polar' && <FormGroup label="Visible field width (arcsec)">
                  <div className="form-pair">
                    <NumericInput aria-label="Visible field width (arcsec)" fill min={.000001} stepSize={.1}
                      value={fieldDraft || Number((scene.plot.width*scene.meta.pixel_scale/(camera?.k || 1)).toPrecision(7))}
                      onValueChange={(_value,text)=>setFieldDraft(text)}/>
                    <Button text="Apply field" disabled={!(Number(fieldDraft)>0)} onClick={()=>{
                      onCamera({k:scene.plot.width*scene.meta.pixel_scale/Number(fieldDraft)});setFieldDraft('');
                    }}/>
                  </div>
                </FormGroup>}
                <Switch
                  label={product === 'polar' ? 'Match the cursor with the other images' : 'Match pan, zoom and cursor with the other images'}
                  checked={linked}
                  onChange={(e) => onLinked(e.target.checked)}
                />
              </div>
            }
          />
          <Tab
            id="axes"
            title="Axes & Grid"
            panel={
              <div className="viewer-settings">
                <FormGroup label="Coordinates">
                  <HTMLSelect
                    fill
                    value={product === 'data' ? settings.coordinates : 'disk'}
                    disabled={product !== 'data'}
                    options={
                      product !== 'data'
                        ? [
                            {
                              value: 'disk',
                              label:
                                product === 'polar'
                                  ? 'Radius / azimuth'
                                  : 'Disk axes (arcsec)',
                            },
                          ]
                        : [
                            {
                              value: 'offsets',
                              label: 'Celestial offsets (arcsec)',
                            },
                            { value: 'sky', label: 'RA / Dec' },
                            { value: 'pixels', label: 'Image pixels' },
                          ]
                    }
                    onChange={(e) => onChange({ coordinates: e.target.value })}
                  />
                </FormGroup>
                <Switch
                  label="Axes"
                  checked={viz.showAxes}
                  onChange={(e) => viz.setViz({ showAxes: e.target.checked })}
                />
                <Switch
                  label="Coordinate grid"
                  checked={settings.showGrid}
                  onChange={(e) => onChange({ showGrid: e.target.checked })}
                />
                <Switch
                  label="Border"
                  checked={settings.showBorder}
                  onChange={(e) => onChange({ showBorder: e.target.checked })}
                />
                {numeric('tickCount', 'Tick density', 2, 10)}
                <label>
                  Overlay colour{' '}
                  <input
                    aria-label="Axes colour"
                    type="color"
                    value={settings.color || '#a6b5c7'}
                    onChange={(e) => onChange({ color: e.target.value })}
                  />
                </label>
                <Button
                  minimal
                  text="Use theme colour"
                  onClick={() => onChange({ color: '' })}
                />
                {product !== 'data' && product !== 'polar' && <FormGroup label="Disk presentation">
                  <HTMLSelect value={settings.orientation || 'original'} options={[{value:'original',label:'Preserve original orientation'},{value:'native',label:'Native minor / major axes'}]} onChange={e=>onChange({orientation:e.target.value})}/>
                </FormGroup>}
              </div>
            }
          />
          <Tab
            id="numbers"
            title="Numbers & Labels"
            panel={
              <div className="viewer-settings">
                <FormGroup label="Celestial number format">
                  <HTMLSelect
                    fill
                    value={settings.format}
                    options={['sexagesimal', 'decimal']}
                    onChange={(e) => onChange({ format: e.target.value })}
                  />
                </FormGroup>
                {numeric('precision', 'Precision (−1 = automatic)', -1, 10)}
                {numeric('fontSize', 'Number size (px)', 12, 24)}
                {numeric('labelSize', 'Label size (px)', 12, 28)}
                {numeric('titleSize', 'Title size (px)', 13, 30)}
                {['title', 'xLabel', 'yLabel'].map((key) => (
                  <FormGroup
                    key={key}
                    label={
                      key === 'title'
                        ? 'Title'
                        : `${key === 'xLabel' ? 'X' : 'Y'} label (empty = scientific default)`
                    }
                  >
                    <InputGroup
                      value={settings[key]}
                      onChange={(e) => onChange({ [key]: e.target.value })}
                    />
                  </FormGroup>
                ))}
              </div>
            }
          />
          <Tab
            id="bar"
            title="Colors & Beam"
            panel={
              <div className="viewer-settings">
                <Switch
                  label="Colorbar"
                  checked={viz.showColorbar}
                  onChange={(e) =>
                    viz.setViz({ showColorbar: e.target.checked })
                  }
                />
                <NanColor />
                <FormGroup label="Colorbar position">
                  <HTMLSelect
                    fill
                    value={settings.colorbarPosition}
                    options={['right', 'bottom']}
                    onChange={(e) =>
                      onChange({ colorbarPosition: e.target.value })
                    }
                  />
                </FormGroup>
                {numeric('colorbarWidth', 'Colorbar width (px)', 8, 32)}
                <Switch
                  label="Original restoring beam"
                  checked={settings.beam && product === 'data'}
                  disabled={product !== 'data'}
                  onChange={(e) => onChange({ beam: e.target.checked })}
                />
                {product !== 'data' && (
                  <p>The original beam is not the deprojected PSF.</p>
                )}
              </div>
            }
          />
        </Tabs>
      </DialogBody>
      <DialogFooter actions={<Button text="Close" onClick={onClose} />} />
    </Dialog>
  );
}
