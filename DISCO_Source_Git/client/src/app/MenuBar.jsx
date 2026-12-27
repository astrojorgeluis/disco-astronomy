import React from 'react';
import {
  Button,
  Icon,
  Menu,
  MenuDivider,
  MenuItem,
  Popover,
  Position,
} from '@blueprintjs/core';
import useSessionStore from '../state/session';
import usePreferences from '../workspace/preferences';
import { useHistory } from '../state/history';
import { undo, redo } from '../state/undo';
import { PALETTES, SURPRISES, paletteId } from '../theme/palettes';
import { activeViewer } from '../viewer/registry';
import { WIDGETS, PRODUCT_LABELS, PRESETS } from '../workspace/model';
/** Puts on one of the hidden looks, or takes it off again. */
function dressUp(id) {
  const { palette, usualPalette, set } = usePreferences.getState();
  if (palette === id) set({ palette: usualPalette });
  else set({ palette: id, ...(Object.hasOwn(SURPRISES, palette) ? {} : { usualPalette: palette }) });
}
export default function MenuBar({
  onOpenFile,
  onSaveSession,
  onRestoreSession,
  onReset,
  last,
  onReopen,
  onPreferences,
  onShortcuts,
  onLayouts,
  onExport,
}) {
  const palette = paletteId(usePreferences((s) => s.palette));
  const locked = usePreferences((s) => s.lockPanels);
  const connected = useSessionStore((s) => s.connected);
  const imageId = useSessionStore((s) => s.activeImageId);
  const products = useSessionStore((s) => s.productMetadata);
  const before = useHistory((s) => s.past.at(-1)?.label), after = useHistory((s) => s.future.at(-1)?.label);
  const menus = {
    File: (
      <Menu>
        <MenuItem
          icon="folder-open"
          text="Open Image…"
          label="Alt+O"
          onClick={onOpenFile}
        />
        <MenuDivider />
        <MenuItem
          icon="floppy-disk"
          text="Save Workspace…"
          onClick={onSaveSession}
        />
        <MenuItem
          icon="import"
          text="Open Workspace…"
          onClick={onRestoreSession}
        />
        <MenuItem icon="history" text="Reopen Last Session" title={last || undefined} disabled={!last} onClick={onReopen} />
        <MenuItem
          icon="export"
          text="Export Image…"
          disabled={!imageId}
          onClick={onExport}
        />
        <MenuDivider />
        <MenuItem icon="cog" text="Preferences…" onClick={onPreferences} />
        <MenuDivider />
        <MenuItem
          icon="document"
          text="New Session"
          title="Close every image, region and extra panel"
          onClick={onReset}
        />
      </Menu>
    ),
    Edit: (
      <Menu>
        <MenuItem icon="undo" text={before ? `Undo ${before}` : 'Undo'} label="Ctrl+Z" disabled={!before} onClick={undo} />
        <MenuItem icon="redo" text={after ? `Redo ${after}` : 'Redo'} label="Ctrl+Shift+Z" disabled={!after} onClick={redo} />
      </Menu>
    ),
    View: (
      <Menu>
        <MenuItem icon="layout" text="Layouts">
          {Object.entries(PRESETS).map(([id, [label, about]]) => <MenuItem key={id} text={label} title={about} onClick={() => window.dispatchEvent(new CustomEvent('disco:preset', { detail: id }))} />)}
          <MenuDivider />
          <MenuItem icon="cog" text="Save and manage…" onClick={onLayouts} />
        </MenuItem>
        <MenuItem icon={locked ? 'lock' : 'unlock'} text="Lock Panel Sizes" shouldDismissPopover={false} labelElement={locked ? <Icon icon="tick" /> : null} onClick={() => usePreferences.getState().set({ lockPanels: !locked })} />
        <MenuItem icon="tint" text="Color Palette">
          {Object.entries(PALETTES).map(([id, { label, accent }]) => (
            <MenuItem
              key={id}
              shouldDismissPopover={false}
              icon={<i className="palette-swatch" style={{ background: accent[3] }} />}
              text={label}
              labelElement={palette === id ? <Icon icon="tick" /> : null}
              onClick={() => usePreferences.getState().set({ palette: id })}
            />
          ))}
        </MenuItem>
        <MenuItem icon="zoom-to-fit" text="Fit Entire Image" onClick={()=>activeViewer()?.fitImage()}/>
        <MenuItem
          icon="zoom-to-fit"
          text="Fit Disk"
          label="Home"
          disabled={!imageId}
          onClick={() => window.dispatchEvent(new Event('disco:fit'))}
        />
      </Menu>
    ),
    Widgets: (
      <Menu>
        <MenuItem icon="layout-circle" text="Result Images" disabled={!imageId}>
          {['deproj', 'polar', 'model', 'residuals'].map((product) => (
            <MenuItem
              key={product}
              text={PRODUCT_LABELS[product]}
              disabled={!products?.[product]}
              onClick={() => window.dispatchEvent(new CustomEvent('disco:add-widget', { detail: { type: 'viewer', focus: true, config: { product } } }))}
            />
          ))}
        </MenuItem>
        <MenuDivider />
        {Object.entries(WIDGETS).map(([type, [label, icon]]) => (
          <MenuItem
            key={type}
            icon={icon}
            text={label}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('disco:add-widget', { detail: { type } }),
              )
            }
          />
        ))}
      </Menu>
    ),
    Help: (
      <Menu>
        <MenuItem
          icon="key"
          text="Controls and Shortcuts…"
          onClick={onShortcuts}
        />
        <MenuItem icon="clean" text="Special Themes">
          {Object.entries(SURPRISES).map(([id, { label, icon }]) => (
            <MenuItem key={id} icon={icon} text={label} title={palette === id ? 'Choose it again to go back' : undefined} shouldDismissPopover={false} labelElement={palette === id ? <Icon icon="tick" /> : null} onClick={() => dressUp(id)} />
          ))}
        </MenuItem>
        <MenuItem
          icon="info-sign"
          text="About DISCO"
          href="https://astrojorgeluis.github.io/disco-astronomy/"
          target="_blank"
          rel="noreferrer"
          labelElement={<Icon icon="share" size={12} />}
        />
      </Menu>
    ),
  };
  return (
    <div className="disco-menubar">
      <strong className="disco-wordmark">
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />DISCO
      </strong>
      {Object.entries(menus).map(([name, menu]) => (
        <Popover
          key={name}
          content={menu}
          position={Position.BOTTOM_LEFT}
          minimal
        >
          <Button minimal text={name} />
        </Popover>
      ))}

      <span className="connection-label sr-only">
        {connected ? 'Connected' : 'Offline'}
      </span>
      <span title={connected ? 'Connected' : 'Offline'} className={`disco-conn-dot${connected ? '' : ' offline'}`} />
    </div>
  );
}
