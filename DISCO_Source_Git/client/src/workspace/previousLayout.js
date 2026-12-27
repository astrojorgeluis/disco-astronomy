const KEY = 'disco-layout-before-v7';
/** First replaced layout wins, so a later reset cannot erase the user's own. */
export function keepPreviousLayout(layout) {
  const text = typeof layout === 'string' ? layout : layout && JSON.stringify(layout);
  if (text && !localStorage.getItem(KEY)) localStorage.setItem(KEY, text);
}
export const previousLayoutText = () => localStorage.getItem(KEY) || localStorage.getItem('disco-layout-v4-before-v6');
