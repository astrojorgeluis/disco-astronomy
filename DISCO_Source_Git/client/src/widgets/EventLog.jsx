import React, { useEffect, useState } from 'react';
import { Button } from '@blueprintjs/core';
import { api } from '../api/client';
import { download } from '../workspace/download';
export default function EventLog() {
  const [events, setEvents] = useState([]);
  useEffect(() => { let live = true; const update = () => api.getHistory().then(r => { if (live) setEvents(r.history); }).catch(() => {}); update(); const id = setInterval(update, 2000); return () => { live = false; clearInterval(id); }; }, []);
  return <div className="widget-form"><Button small minimal icon="export" text="Export reproducible script" onClick={async () => download('disco-session.py', (await api.getHistoryScript()).script, 'text/x-python')} /><div className="event-log">{events.map((e, i) => <div key={i}><time>{new Date((e.timestamp || e.ts || 0) * 1000).toLocaleTimeString()}</time> <strong>{e.action}</strong> {JSON.stringify(e.payload)}</div>)}</div></div>;
}
