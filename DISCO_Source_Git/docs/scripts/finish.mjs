/** After the build: keep the old addresses working, and check every internal link. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const OUT = new URL('../out/', import.meta.url).pathname;
const BASE = '/disco-astronomy';

// The site of version 1 was written with Sphinx.
const MOVED = {
  'installation.html': 'start/installation',
  'quickstart.html': 'start/first-disk',
  'gui.html': 'interface/workspace',
  'cli.html': 'cli/usage',
  'file_io.html': 'reference/fits',
  'pipeline.html': 'science/method',
  'training.html': 'science/disconet',
  'architecture.html': 'reference/architecture',
  'changelog.html': 'reference/changelog',
  ...Object.fromEntries(
    ['main', 'cli_module', 'server', 'fits_utils', 'optimization', 'cnn_inference'].map((name) => [`api/${name}.html`, 'reference/python']),
  ),
};
for (const [old, now] of Object.entries(MOVED)) {
  const url = `${BASE}/docs/${now}/`;
  const file = join(OUT, old);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>Moved</title><link rel="canonical" href="${url}"><meta http-equiv="refresh" content="0;url=${url}"><a href="${url}">This page has moved</a>`);
}
writeFileSync(join(OUT, '.nojekyll'), '');

// The README takes its images from here: GitHub and PyPI then serve them from their own servers.
mkdirSync(join(OUT, 'readme'), { recursive: true });
for (const name of ['disco-logo.svg', 'disco-logo-dark.svg', 'disco_demo.webp']) {
  copyFileSync(new URL(`../../assets/${name}`, import.meta.url), join(OUT, 'readme', name));
}

const pages = readdirSync(OUT, { recursive: true }).filter((name) => name.endsWith('.html')).map((name) => join(OUT, name));
const html = new Map(pages.map((file) => [file, readFileSync(file, 'utf8').replaceAll(/<link rel="preconnect"[^>]*>/g, '')]));
const bad = new Set();
let links = 0;
for (const [file, text] of html) {
  for (const [, , raw] of text.matchAll(/\s(href|src)="([^"]+)"/g)) {
    if (!raw.startsWith('/') && !raw.startsWith('#')) continue;
    links += 1;
    const [path, anchor] = raw.replaceAll('&amp;', '&').split('#');
    const clean = decodeURI(path.split('?')[0]);
    let target = path ? join(OUT, clean.slice(BASE.length)) : file;
    if (path && !(clean === BASE || clean.startsWith(`${BASE}/`))) target = '';
    if (target && existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html');
    const found = target && existsSync(target) && (!anchor || !html.has(target) || html.get(target).includes(`id="${decodeURIComponent(anchor)}"`));
    if (!found) bad.add(`${file.slice(OUT.length)} -> ${raw}`);
  }
}
if (bad.size) {
  console.error(`Broken links:\n${[...bad].join('\n')}`);
  process.exit(1);
}
console.log(`${pages.length} pages, ${links} internal links, all valid.`);
