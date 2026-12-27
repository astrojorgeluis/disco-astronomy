import React, { memo } from 'react';
import { Button, ButtonGroup } from '@blueprintjs/core';
/** Buttons over an image. `actions` is a ref, so moving the camera does not draw them again. */
function ViewerToolbar({ actions, panning, sky, celestial, grid }) {
  const run = (name, ...args) => () => actions.current[name](...args);
  return (
    <div className="viewer-toolbar">
      <ButtonGroup minimal>
        <Button small icon="hand" title="Pan, and select or edit regions (Esc)" active={panning} onClick={run('pan')} />
        <Button small icon="zoom-in" title="Zoom in" onClick={run('zoom', 2)} />
        <Button small icon="zoom-out" title="Zoom out" onClick={run('zoom', 0.5)} />
        <Button small text="1:1" title="One screen pixel per image pixel" onClick={run('native')} />
        <Button small icon="layout-circle" title="Fit disk (Home)" onClick={run('fitDisk')} />
        <Button small icon="zoom-to-fit" title="Fit entire image" onClick={run('fitImage')} />
        {sky && <Button small icon="globe" title={celestial ? 'Show offset axes' : 'Show celestial axes'} active={celestial} onClick={run('axes')} />}
        <Button small icon="grid" title="Coordinate grid" active={grid} onClick={run('grid')} />
        <Button small icon="cog" title="Image Viewer settings" onClick={run('settings')} />
        <Button small icon="floppy-disk" title="Export this view" onClick={run('exportView')} />
      </ButtonGroup>
    </div>
  );
}
export default memo(ViewerToolbar);
