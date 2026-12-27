/** Blueprint 6 ships its palette as literals. Turn its blue ramp and cool greys
 * into the tones of theme/palettes.js, so every control follows the palette. */
const TONES = {
  '#184a90': 'a1', '#215db0': 'a2', '#2d72d2': 'a3', '#4c90f0': 'a4', '#8abbff': 'a5',
  '#1c2127': 'n1', '#252a31': 'n2', '#2f343c': 'n3', '#383e47': 'n4', '#404854': 'n5',
  '#5f6b7c': 'n6', '#738091': 'n7', '#8f99a8': 'n8', '#abb3bf': 'n9',
};
const triple = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
const RGB = Object.fromEntries(Object.entries(TONES).map(([hex, tone]) => [triple(hex), tone]));
export function disco(value) {
  return value
    .replace(/#[0-9a-f]{6}\b/gi, (m) => (TONES[m.toLowerCase()] ? `var(--tone-${TONES[m.toLowerCase()]})` : m))
    .replace(/(rgba?\()(\d{1,3}, ?\d{1,3}, ?\d{1,3})\b/g, (m, open, rgb) => {
      const tone = RGB[rgb.replace(/, ?/g, ', ')];
      return tone ? `${open}var(--tone-${tone}-rgb)` : m;
    });
}
export default function accent() {
  return {
    postcssPlugin: 'disco-accent',
    Once(root) {
      root.walkDecls((d) => { if (/#|rgb/i.test(d.value)) d.value = disco(d.value); });
    },
  };
}
accent.postcss = true;
