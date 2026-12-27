import React from 'react';
import { Button, FormGroup } from '@blueprintjs/core';
import usePreferences from '../workspace/preferences';
import { NAN_COLOR } from '../state/viz';
/** One colour for everything without data, in every image. */
export default function NanColor() {
  const color = usePreferences((s) => s.nanColor), set = usePreferences((s) => s.set);
  return (
    <FormGroup inline label="NaN color" title="Pixels without data and the background around every image">
      <input aria-label="NaN color" type="color" value={color || NAN_COLOR} onChange={(e) => set({ nanColor: e.target.value })} />
      <Button small minimal text="Default" title="Use the default NaN color" disabled={!color} onClick={() => set({ nanColor: '' })} />
    </FormGroup>
  );
}
