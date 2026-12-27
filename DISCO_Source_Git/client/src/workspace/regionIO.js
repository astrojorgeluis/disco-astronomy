// DS9 image coordinates are one-based; internal FITS arrays are zero-based.
export function parseRegions(text) {
  if (text.trim().startsWith('[')) {
    const regions = JSON.parse(text);
    if (!Array.isArray(regions)) throw new Error('Expected a region list');
    return regions;
  }
  let frame = 'image'; const out = [];
  for (const raw of text.split(/[\n;]/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('global')) continue;
    if (/^(image|physical|fk5|icrs|galactic|wcs)$/.test(line)) { frame = line; continue; }
    if (frame !== 'image') throw new Error('Import supports DS9 image coordinates. Convert sky/physical regions to image coordinates first.');
    const match = line.match(/^(circle|ellipse|box|polygon|line|point|annulus)\(([^)]+)\)(?:\s*#(.*))?$/);
    if (!match) throw new Error(`Unsupported region: ${line}`);
    const [, type, coords, attrs = ''] = match;
    const v = coords.split(',').map(Number);
    if (!v.every(Number.isFinite)) throw new Error('Invalid region coordinates');
    const r = { name: attrs.match(/text=\{([^}]+)\}/)?.[1], color: attrs.match(/color=(#[0-9a-f]{6})/i)?.[1] };
    if (type === 'circle' || type === 'ellipse') Object.assign(r, { type: 'ellipse', cx: v[0]-1, cy: v[1]-1, rx: v[2], ry: type === 'circle' ? v[2] : v[3], rotation: type === 'circle' ? 0 : -(v[4] || 0) });
    else if (type === 'box') Object.assign(r, { type: 'rectangle', x0: v[0]-1-v[2]/2, y0: v[1]-1-v[3]/2, x1: v[0]-1+v[2]/2, y1: v[1]-1+v[3]/2, rotation: -(v[4] || 0) });
    else if (type === 'polygon') Object.assign(r, { type, points: Array.from({ length: v.length/2 }, (_, i) => ({ x: v[2*i]-1, y: v[2*i+1]-1 })) });
    else if (type === 'line') Object.assign(r, { type, x0: v[0]-1, y0: v[1]-1, x1: v[2]-1, y1: v[3]-1 });
    else Object.assign(r, { type, cx: v[0]-1, cy: v[1]-1, ...(type === 'annulus' ? { r_in: v[2], r_out: v[3] } : {}) });
    const min = { circle: 3, ellipse: 4, box: 4, polygon: 6, line: 4, point: 2, annulus: 4 }[type];
    if (v.length < min || (type === 'polygon' && v.length % 2)) throw new Error('Incomplete region coordinates');
    out.push(r);
  }
  return out;
}
/** A projected straight line is still one line in the file. */
function withoutMidpoints(points) {
  const out = [];
  for (const p of points) {
    const a = out.at(-2), b = out.at(-1);
    if (a && Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) < 1e-3 * Math.hypot(p.x - a.x, p.y - a.y)) out.pop();
    out.push(p);
  }
  return out;
}
export function serializeRegions(regions) {
  const lines = ['# Region file format: DS9 version 4.1', 'image'];
  for (const r of regions) {
    let shape;
    if (r.type === 'ellipse') shape = `ellipse(${r.cx+1},${r.cy+1},${r.rx},${r.ry},${-(r.rotation || 0)})`;
    if (r.type === 'rectangle') shape = `box(${(r.x0+r.x1)/2+1},${(r.y0+r.y1)/2+1},${Math.abs(r.x1-r.x0)},${Math.abs(r.y1-r.y0)},${-(r.rotation || 0)})`;
    if (r.type === 'polygon') shape = `polygon(${r.points.flatMap(p => [p.x+1, p.y+1]).join(',')})`;
    if (r.type === 'line') shape = `line(${r.x0+1},${r.y0+1},${r.x1+1},${r.y1+1})`;
    if (r.type === 'path' && r.open) for (const line of r.lines.map(withoutMidpoints)) for (let i = 1; i < line.length; i++) lines.push(`line(${[line[i - 1], line[i]].flatMap((p) => [p.x + 1, p.y + 1]).join(',')}) # color=${r.color || '#00ff00'}`);
    if (r.type === 'path' && !r.open) for (const ring of r.rings) lines.push(`polygon(${ring.flatMap((p) => [p.x + 1, p.y + 1]).join(',')}) # color=${r.color || '#00ff00'}`);
    if (r.type === 'point') shape = `point(${r.cx+1},${r.cy+1})`;
    if (r.type === 'annulus') shape = `annulus(${r.cx+1},${r.cy+1},${r.r_in},${r.r_out})`;
    if (shape) lines.push(`${shape} # color=${r.color || '#00ff00'} text={${String(r.name || '').replace(/[{}\n]/g, '')}}`);
  }
  return lines.join('\n') + '\n';
}
