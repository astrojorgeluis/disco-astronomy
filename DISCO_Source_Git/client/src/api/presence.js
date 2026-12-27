/** Ties this page to the DISCO in the terminal, so that closing one closes the other. */
export function keepPresence({ onStop, onLost, onBack, close = () => window.close() }) {
  // Not randomUUID: this only has to differ between the pages open now.
  const url = `/api/presence?page=${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  let source = null;
  let again = 0;
  const open = () => {
    source = new EventSource(url);
    source.onopen = onBack;
    source.onerror = () => {
      onLost();
      // The browser tries again by itself except after an answer that is not a stream.
      if (source.readyState === EventSource.CLOSED) again = setTimeout(open, 3000);
    };
    source.addEventListener('stop', () => {
      onStop();
      // Browsers close only some tabs for a page; in the others the notice stays.
      close();
    });
  };
  const leave = () => {
    clearTimeout(again);
    source?.close();
    navigator.sendBeacon(url.replace('presence?', 'presence/leave?'));
  };
  const back = (e) => { if (e.persisted) open(); };
  open();
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', back);
  return () => {
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', back);
    leave();
  };
}
