// Copy the drawings of the icons used in the pages from the interface, so both look the same.
//   node scripts/icons.mjs      (needs `npm install` in ../client)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const home = new URL('..', import.meta.url);
const packages = new URL('../client/node_modules/', home);
const names = new Set();
for (const file of readdirSync(new URL('content/docs', home), { recursive: true })) {
  if (!file.endsWith('.mdx')) continue;
  const text = readFileSync(new URL(`content/docs/${file}`, home), 'utf8');
  for (const [, name] of text.matchAll(/<Icon name="([\w-]+)"/g)) names.add(name);
}
// Two buttons at the top of the panels belong to the library that moves them.
const panels = readFileSync(new URL('flexlayout-react/src/view/Icons.tsx', packages), 'utf8');
const own = { 'panel-window': ['PopoutIcon', 20], 'panel-maximize': ['MaximizeIcon', 24] };
const icons = {};
for (const name of [...names].sort()) {
  if (own[name]) {
    const [title, size] = own[name];
    const drawing = panels.split(`const ${title} `)[1].split('\n}')[0].replace(/^\s*\/\/.*$/gm, '');
    icons[name] = { size, paths: [...drawing.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).filter((d) => !d.endsWith('H0z')) };
  } else {
    const file = new URL(`@blueprintjs/icons/lib/esm/generated/16px/paths/${name}.js`, packages);
    icons[name] = { size: 16, paths: (await import(file)).default };
  }
}
writeFileSync(new URL('src/components/icons.json', home), JSON.stringify(icons, null, 1) + '\n');
console.log(`${names.size} icons`);
