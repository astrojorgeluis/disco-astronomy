import { previousLayoutText } from './previousLayout';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogBody,
  FormGroup,
  HTMLSelect,
  InputGroup,
} from '@blueprintjs/core';
import { api } from '../api/client';
import usePreferences from './preferences';
import { download } from './download';
import LayoutMap from './LayoutMap';
import { preset, PRESETS } from './model';
export function FileBrowser({ open, onClose, onOpen, onUpload, missing = [], last, onReopen }) {
  const [path, setPath] = useState(() => usePreferences.getState().lastDirectory || '~');
  const [folder, setFolder] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [chosen, setReplace] = useState(null);
  // The file looked for is the first one missing, unless another is chosen.
  const replace = chosen === '' || missing.some((i) => i.id === chosen) ? chosen : missing[0]?.id || '';
  /** A file with the name of a missing one takes its place. */
  const placeOf = (entry) => replace && (missing.find((i) => i.filename === entry.name)?.id || replace);
  const wanted = missing.find((i) => i.id === replace);
  const request = useRef(null);
  const browse = useCallback(async (nextPath) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPath(nextPath);
    setFolder(null);
    setLoading(true);
    setError('');
    try {
      const r = await api.files(nextPath, controller.signal);
      if (controller.signal.aborted) return;
      setFolder(r);
      setPath(r.path);
      usePreferences.getState().set({lastDirectory:r.path});
    } catch (e) {
      if (!controller.signal.aborted) setError(e.detail || e.message);
    } finally {
      if (request.current === controller) setLoading(false);
    }
  }, []);
  useEffect(() => {
    let live = true;
    if (open) Promise.resolve().then(() => {
      if (live) browse(usePreferences.getState().lastDirectory || '~');
    });
    return () => {
      live = false;
      request.current?.abort();
      request.current = null;
    };
  }, [open, browse]);
  return (
    <Dialog
      isOpen={open}
      onClose={onClose}
      title="Open Image"
      style={{ width: 740 }}
    >
      <DialogBody>
        <form
          className="browser-path"
          onSubmit={(e) => {
            e.preventDefault();
            browse(path);
          }}
        >
          <Button
            minimal
            icon="arrow-up"
            title="Parent directory"
            disabled={loading || !folder}
            onClick={() => browse(folder?.parent || '~')}
          />
          <InputGroup
            fill
            aria-label="Directory"
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <Button type="submit" text="Go" />
          <Button icon="upload" text="Upload…" onClick={onUpload} />
        </form>
        {last && <div className="last-session"><span title={last}>Last session: {last}</span><Button icon="history" text="Reopen Last Session" onClick={onReopen} /></div>}
        {!!missing.length && (
          <FormGroup label={missing.length > 1 ? `${missing.length} files of this session were not found` : 'A file of this session was not found'} helperText={<span className="missing-path" title={wanted?.path}>{wanted ? `Select the file that replaces it. It was at ${wanted.path || wanted.filename}` : 'The next file opens on its own; the missing ones are kept in the session.'}</span>}>
            <HTMLSelect
              aria-label="Missing workspace image"
              fill
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
            >
              <option value="">Open another image instead</option>
              {missing.map((i) => (
                <option key={i.id} value={i.id}>
                  Locate {i.filename}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
        )}
        {error && <div className="widget-message" role="alert">
          <p>{error}</p>
          <Button small text="Return to last folder" onClick={() => browse(usePreferences.getState().lastDirectory || '~')} />
        </div>}
        {loading && <p className="widget-message" role="status">Loading directory…</p>}
        <div className="file-browser-list" aria-busy={loading}>
          {folder?.entries.map((entry) => (
            <button
              key={entry.path}
              className="file-entry"
              disabled={loading || !!error}
              onClick={() =>
                entry.directory
                  ? browse(entry.path)
                  : onOpen(
                      entry.path,
                      placeOf(entry) || null,
                    )
              }
            >
              <span>{entry.directory ? '▸' : '◇'}</span>
              <span>{entry.name}</span>
              <small>
                {entry.directory
                  ? 'Folder'
                  : `${(entry.size / 1048576).toFixed(1)} MB`}
              </small>
            </button>
          ))}
        </div>
        <p className="widget-message">
          Local files are opened in place and remain read-only. Select a file to
          open it.
        </p>
      </DialogBody>
    </Dialog>
  );
}
export function LayoutDialog({ open, onClose, layoutRef }) {
  const [saved, setSaved] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('disco-saved-layouts') || '{}');
    } catch {
      return {};
    }
  });
  const [name, setName] = useState('My layout');
  let previousLayout = null;
  try {
    previousLayout = JSON.parse(
      previousLayoutText() || 'null',
    );
  } catch {
    /* No valid migration backup. */
  }

  const store = (next) => {
    localStorage.setItem('disco-saved-layouts', JSON.stringify(next));
    setSaved(next);
  };
  const loadFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      layoutRef.current.restore(JSON.parse(await f.text()));
    } catch (e) {
      window.alert(e.message);
    }
  };
  return (
    <Dialog isOpen={open} onClose={onClose} title="Layouts" style={{ width: 720 }}>
      <DialogBody>
        <div className="browser-path">
          <InputGroup
            fill
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            text="Save"
            disabled={!name.trim()}
            onClick={() =>
              store({ ...saved, [name.trim()]: layoutRef.current.get() })
            }
          />
        </div>
        <div className="layout-presets">
          {Object.entries(PRESETS).map(([id, [label, about]]) => (
            <button key={id} type="button" onClick={() => { window.dispatchEvent(new CustomEvent('disco:preset', { detail: id })); onClose(); }}>
              <LayoutMap layout={preset(id).layout} />
              <strong>{label}</strong><small>{about}</small>
            </button>
          ))}
        </div>
        {previousLayout && (
          <div className="layout-entry">
            <strong>Layout of an earlier version</strong>
            <Button
              small
              text="Restore backup"
              onClick={() => layoutRef.current.restore(previousLayout)}
            />
          </div>
        )}
        {Object.keys(saved).map((n) => (
          <div className="layout-entry" key={n}>
            <span>{n}</span>
            <Button
              small
              icon="import"
              title="Restore layout"
              onClick={() => layoutRef.current.choose(saved[n])}
            />
            <Button
              small
              icon="edit"
              title="Rename using name field above"
              disabled={
                !name.trim() || (name !== n && Object.hasOwn(saved, name))
              }
              onClick={() => {
                const next = { ...saved };
                delete next[n];
                next[name] = saved[n];
                store(next);
              }}
            />
            <Button
              small
              icon="cross"
              title="Delete saved layout"
              onClick={() => {
                const next = { ...saved };
                delete next[n];
                store(next);
              }}
            />
          </div>
        ))}
        <div className="preset-buttons">
          <Button
            text="Export current layout"
            icon="export"
            onClick={() =>
              download('disco-layout.json', layoutRef.current.get())
            }
          />
          <label className="bp6-button bp6-small">
            Import layout
            <input hidden type="file" accept=".json" onChange={loadFile} />
          </label>
        </div>
      </DialogBody>
    </Dialog>
  );
}
