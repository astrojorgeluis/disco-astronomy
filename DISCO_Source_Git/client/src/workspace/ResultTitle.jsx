import React, { useState } from 'react';
import { Button, Icon, Menu, MenuDivider, MenuItem, Popover } from '@blueprintjs/core';
import { PRODUCT_LABELS } from './model';
import { useWidgetPage } from './context';
import { justDragged } from './resultDrag';
const RESULTS = Object.entries(PRODUCT_LABELS).filter(([p]) => p !== 'data');
/** Names the result on show and chooses another. Dragging the bar moves it. */
export default function ResultTitle({ product, products, onProduct, move, own }) {
  const [open, setOpen] = useState(false), page = useWidgetPage();
  return (
    <>
      <Popover
        portalContainer={page}
        isOpen={open}
        onInteraction={(next) => setOpen(next && !justDragged())}
        placement="bottom-start"
        minimal
        content={
          <Menu>
            <MenuDivider title="Show here" />
            {RESULTS.map(([p, label]) => (
              <MenuItem key={p} text={label} icon={p === product ? 'tick' : 'blank'} disabled={!products?.[p]} onClick={() => onProduct(p)} />
            ))}
            {own && <><MenuDivider /><MenuItem icon="panel-table" text="Return beside the original" onClick={() => move.back()} /></>}
          </Menu>
        }
      >
        <button type="button" className="result-title" aria-label={`Result image: ${PRODUCT_LABELS[product]}`} title="Click to show another result · Drag this bar to move the image">
          <Icon icon="drag-handle-vertical" size={12} />{PRODUCT_LABELS[product]}<Icon icon="caret-down" size={12} />
        </button>
      </Popover>
      <Button className="result-action" minimal small icon={<Icon icon="cross" size={12} />} title="Close this result" onClick={() => move.close()} />
    </>
  );
}
