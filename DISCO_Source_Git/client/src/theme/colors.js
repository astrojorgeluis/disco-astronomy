/** Resolve CSS custom properties for canvas / Konva (non-DOM contexts). */

// Theme variables live on <body>; the key invalidates values after a switch.
let CACHE = {}, cacheKey = null;

export function cssVar(name, fallback = '#000') {
  try {
    const key = document.body.className + document.body.style.cssText + document.body.dataset.palette;
    if (key !== cacheKey) { CACHE = {}; cacheKey = key; }
    if (CACHE[name]) return CACHE[name];
    const v = getComputedStyle(document.body).getPropertyValue(name).trim();
    CACHE[name] = v || fallback;
    return CACHE[name];
  } catch {
    return fallback;
  }
}

export function invalidateThemeColors() {
  CACHE = {};
}

export function resolveThemeColors() {
  return {
    accent: cssVar('--disco-accent', '#a855f7'),
    roi: cssVar('--disco-roi', '#10b981'),
    roiAlt: cssVar('--disco-roi-alt', '#06b6d4'),
    warning: cssVar('--disco-warning', '#ea580c'),
    danger: cssVar('--disco-danger', '#dc2626'),
    text: cssVar('--disco-text', '#111827'),
    muted: cssVar('--disco-text-muted', '#6b7280'),
    border: cssVar('--disco-border', '#d1d5db'),
    panel: cssVar('--disco-bg-panel', '#ffffff'),
  };
}
