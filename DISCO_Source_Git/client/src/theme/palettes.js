/** Interface palettes. Every tone is a CSS variable, so switching is immediate
 * and reaches Blueprint, the panels, canvas charts and pop-out windows. */
const BASE = {
  n1: '#1d1a26', n2: '#272331', n3: '#312c3d', n4: '#3a3449', n5: '#463f58', n6: '#6b6480', n7: '#7f7894', n8: '#9a93ac', n9: '#b5aec4', grid: '#352f43',
  l1: '#cac4d6', l2: '#d9d5e2', l3: '#dfdbe8', l4: '#eae7f0', l5: '#efedf4', l6: '#f7f5fb',
};
// [darkest … lightest accent, line colour on dark panels], hue and strength of the greys
export const PALETTES = {
  violet: { label: 'DISCO Violet', accent: ['#5b159f', '#741fc7', '#8b25eb', '#a855f7', '#cfa6ff', '#b983ff'] },
  blue: { label: 'Classic Blue', accent: ['#184a90', '#215db0', '#2d72d2', '#4c90f0', '#8abbff', '#68a6ff'], hue: 214, strength: 0.75 },
  teal: { label: 'Teal', accent: ['#0b4f52', '#0e6b6f', '#0f7f84', '#2cb5ba', '#8fe0e2', '#4fd0d4'], hue: 190, strength: 0.8 },
  green: { label: 'Green', accent: ['#14532d', '#166b3a', '#1c7c46', '#3bb273', '#9fe0bb', '#5fcf93'], hue: 155, strength: 0.6 },
  amber: { label: 'Amber', accent: ['#6b3c08', '#8a4e0b', '#a65f0e', '#e0952f', '#f5cd8e', '#f0ad4e'], hue: 32, strength: 0.6 },
  rose: { label: 'Rose', accent: ['#7d1746', '#9d1d58', '#c0266c', '#ea5a98', '#f9b1d0', '#f583b3'], hue: 335, strength: 0.7 },
  graphite: { label: 'Graphite', accent: ['#3a3f4a', '#4d5462', '#5f6878', '#97a1b3', '#cfd5df', '#b4bdcc'], hue: 220, strength: 0.25 },
};
/** Looks offered in Help only. Each brings its own light or dark theme;
 * `depth` darkens the panels below those of the usual palettes. */
export const SURPRISES = {
  holiday: { label: 'Holiday Edition', icon: 'snowflake', theme: 'dark', accent: ['#6b1220', '#8c1a2b', '#b3243a', '#d8405a', '#ffc2c8', '#ffd97a'], hue: 148, strength: 2.2 },
  retro: { label: 'DISCO 95', icon: 'desktop', theme: 'light', accent: ['#000050', '#000068', '#000080', '#1084d0', '#a8c8f0', '#7fb2e8'], hue: 0, strength: 0 },
  phosphor: { label: 'Phosphor Terminal', icon: 'console', theme: 'dark', accent: ['#08381b', '#0b4f27', '#0e6b34', '#1fae57', '#8dffb4', '#3dff83'], hue: 140, strength: 2.6, depth: 0.42 },
  fever: { label: 'Disco Fever', icon: 'music', theme: 'dark', accent: ['#6d0f63', '#8f1480', '#b5179e', '#f038c8', '#ffb3f0', '#3fe8ff'], hue: 278, strength: 2.6, depth: 0.7 },
  alma: { label: 'Atacama Control Room', icon: 'satellite', theme: 'dark', accent: ['#173a63', '#1f4d82', '#2a62a3', '#5b9be0', '#bfdcff', '#ffb878'], hue: 218, strength: 2.4, depth: 0.68 },
  record: { label: 'Golden Record', icon: 'record', theme: 'dark', accent: ['#4d380c', '#664b10', '#7d5c14', '#c99a2e', '#ffe3a0', '#f0c45c'], hue: 42, strength: 1.1, depth: 0.5 },
};
const LOOKS = { ...PALETTES, ...SURPRISES };
export const paletteId = (id) => (Object.hasOwn(LOOKS, id) ? id : 'violet');
export const themeOf = (theme, palette) => (Object.hasOwn(SURPRISES, palette) ? SURPRISES[palette].theme : theme);
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** Same lightness, another hue: contrast between surfaces does not change. */
function tint(hex, hue, strength, depth = 1) {
  const [r, g, b] = channels(hex).map((v) => v / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), level = (max + min) / 2, l = level * depth;
  const s = max === min ? 0 : Math.min(1, ((max - min) / (1 - Math.abs(2 * level - 1))) * strength), a = s * Math.min(l, 1 - l);
  const at = (n) => { const k = (n + hue / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [0, 8, 4].map((n) => at(n).toString(16).padStart(2, '0')).join('');
}
export function paletteTones(id) {
  const { accent, hue, strength, depth } = LOOKS[paletteId(id)];
  return {
    ...Object.fromEntries(accent.map((hex, i) => [`a${i + 1}`, hex])),
    ...Object.fromEntries(Object.entries(BASE).map(([k, hex]) => [k, hue == null ? hex : tint(hex, hue, strength, /^(n[1-5]|grid)$/.test(k) ? depth : 1)])),
  };
}
export const paletteCss = (id) =>
  `:root{${Object.entries(paletteTones(id)).map(([k, hex]) => `--tone-${k}:${hex};--tone-${k}-rgb:${channels(hex).join(',')}`).join(';')}}`;
/** A style sheet, not inline styles: FlexLayout copies sheets to pop-outs. */
export function applyPalette(id) {
  let style = document.getElementById('disco-palette');
  if (!style) {
    style = document.createElement('style');
    style.id = 'disco-palette';
    document.head.append(style);
  }
  style.textContent = paletteCss(id);
  document.body.dataset.palette = paletteId(id);
}
/** #rrggbb → WebGL colour. */
export const glColor = (hex) => (/^#[0-9a-f]{6}$/i.test(hex) ? [...channels(hex).map((v) => v / 255), 1] : [0.153, 0.137, 0.192, 1]);
