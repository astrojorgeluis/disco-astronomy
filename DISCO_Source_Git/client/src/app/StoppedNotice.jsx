import React from 'react';
import { Icon } from '@blueprintjs/core';

/** Covers the page while there is no DISCO behind it. */
export default function StoppedNotice({ stopped, work }) {
  return (
    <div className="stopped-notice" role="alertdialog" aria-modal="true" aria-label="DISCO has stopped">
      <div>
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
        <h2>{stopped ? 'DISCO has stopped' : 'DISCO is not answering'}</h2>
        <p>{stopped ? 'You can close this tab.' : 'It may have been closed in the terminal.'}{work ? ' Your work is kept.' : ''}</p>
        <p>To continue, start it again. This page reconnects by itself:</p>
        <code>disco-start gui</code>
        {work && <p className="stopped-hint"><Icon icon="history" size={13} /> Then choose File → Reopen Last Session.</p>}
      </div>
    </div>
  );
}
