/** The answers of disco/server that the interface needs in the demo. */
import { analyze, blocks, Frame, histogram, noise, statistics } from './science.js';

const TILE = 256;
const KEYS = ['cx', 'cy', 'pa', 'incl', 'rout', 'fov_arcsec'];
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
class Refusal extends Error { constructor(status, message) { super(message); this.status = status; } }

export function createBackend(index, load) {
  const stamp = Date.now() / 1000, tasks = new Map();
  const images = new Map(index.map((about) => {
    const { width, height, pixel_scale: scale } = about, side = Math.min(width, height) * scale;
    return [about.id, { ...about, results: {}, products: {}, params: { cx: width / 2, cy: height / 2, incl: 0, pa: 0, rout: Math.max(0.3, Math.min(5, side * 0.175)) } }];
  }));
  const active = index[0].id;

  const find = async (id) => {
    const image = images.get(id || active);
    if (!image) throw new Refusal(404, 'Image not found');
    image.loading ??= load(image.id).then((buffer) => {
      const raw = new DataView(buffer);
      image.data = Float32Array.from({ length: image.width * image.height }, (_, i) => raw.getInt16(2 * i, true) * image.unit);
    }).catch((e) => { image.loading = null; throw e; });
    await image.loading;
    return image;
  };
  const raster = (image, product) => {
    if (product === 'data') return image;
    if (!image.results[product]) throw new Refusal(404, 'Product unavailable; run the disk analysis first');
    return image.results[product];
  };
  const stats = (array) => (array.stats ??= statistics(array));
  const source = (image) => {
    const { params } = image, frame = new Frame(image, params);
    return { product: 'data', frame: 'sky', width: image.width, height: image.height, unit: image.units.native, center: [params.cx, params.cy], disk: frame.describe(), pixel_scale: frame.scale, regions_supported: true, fov_arcsec: params.fov_arcsec || Math.max(128 * frame.scale, 2.3 * params.rout) };
  };
  const analysis = ({ analysis: record, params, results }) => record && {
    ...record, status: !results.deproj ? 'unavailable' : KEYS.some((k) => (params[k] ?? null) !== (record.params[k] ?? null)) ? 'outdated' : 'current', fit_outdated: false,
  };
  const row = (image) => ({ id: image.id, filename: image.filename, path: `/DSHARP/${image.filename}`, shape: [image.height, image.width], pixel_scale: image.pixel_scale, params: image.params, analysis: image.analysis || null });
  const session = () => ({ version: 2, active_id: active, images: [...images.values()].map(row), regions: [], viz: {}, layout: null });
  const levels = ({ width, height }) => {
    const out = [{ z: 0, width, height }];
    while (Math.max(out.at(-1).width, out.at(-1).height) > 512) { const z = out.length; out.push({ z, width: Math.ceil(width / 2 ** z), height: Math.ceil(height / 2 ** z) }); }
    return out;
  };
  const floats = (image, array, part, factor, extra = {}) => {
    const s = stats(array);
    return new Response(part.data, { headers: { 'Content-Type': 'application/octet-stream', ...Object.fromEntries(Object.entries({
      Width: part.width, Height: part.height, Min: s.min, Max: s.max, P995: s.p995, P999: s.p999, PixelScale: image.pixel_scale, Decimation: factor,
      FullWidth: array.width, FullHeight: array.height, TileSize: TILE, Level: Math.round(Math.log2(factor)), ...extra,
    }).map(([k, v]) => [`X-DISCO-${k}`, String(v)])) } });
  };
  /** Nearest pixel; outside the image, NaN. */
  const nearest = ({ data, width, height }, x, y) => { const i = Math.round(x), j = Math.round(y); return i >= 0 && j >= 0 && i < width && j < height ? data[j * width + i] : NaN; };
  const cut = (array, { x0, y0, x1, y1, samples }) => Float32Array.from({ length: samples }, (_, i) => { const t = i / (samples - 1); return nearest(array, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); });
  const base64 = (values) => { const bytes = new Uint8Array(values.buffer); let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(text); };

  const routes = {
    'GET /api/health': () => ({ status: 'ok', boot: 'demo' }),
    'GET /api/session': session,
    'GET /api/images': session,
    'POST /api/session/regions': () => ({ status: 'ok' }),
    'POST /api/images/active': async (_, { image_id }) => {
      const image = await find(image_id);
      return { ...row(image), hasRunPipeline: !!image.results.deproj, profileData: image.profile || null, fitStats: null, geometry: image.geometry || null, analysis: analysis(image) || null, productMetadata: { ...image.products, data: source(image) } };
    },
    'GET /api/header': async (q) => ({ header: (await find(q.get('image_id'))).header }),
    'GET /api/raster/meta': async (q) => {
      const image = await find(q.get('image_id')), product = q.get('product') || 'data', array = raster(image, product), all = levels(array);
      return { descriptor: product === 'data' ? source(image) : image.products[product], image_id: image.id, source_revision: stamp, source_file_revision: null, product, full_width: array.width, full_height: array.height, tile_size: TILE, n_levels: all.length, levels: all, pixel_scale: image.pixel_scale, stats: stats(array) };
    },
    'GET /api/raster': async (q) => {
      const image = await find(q.get('image_id')), array = raster(image, q.get('product') || 'data'), f = 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(array.width, array.height) / Number(q.get('max_size') || 2048))));
      const width = Math.ceil(array.width / f), height = Math.ceil(array.height / f);
      return floats(image, array, { width, height, data: Float32Array.from({ length: width * height }, (_, i) => array.data[Math.floor(i / width) * f * array.width + (i % width) * f]) }, f);
    },
    'GET /api/raster/cutout': async (q) => {
      const image = await find(q.get('image_id')), array = raster(image, q.get('product') || 'data'), n = (key) => Math.trunc(Number(q.get(key)));
      const x0 = Math.max(0, n('x0')), y0 = Math.max(0, n('y0')), x1 = Math.min(array.width, n('x1')), y1 = Math.min(array.height, n('y1'));
      if (x1 - x0 < 2 || y1 - y0 < 2) throw new Refusal(422, 'The window does not cover the image');
      const f = 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(x1 - x0, y1 - y0) / n('max_size')))), ax = Math.floor(x0 / f), ay = Math.floor(y0 / f);
      return floats(image, array, blocks(array, f, ax, ay, Math.ceil(x1 / f) - ax, Math.ceil(y1 / f) - ay), f, { X0: ax * f, Y0: ay * f });
    },
    'POST /api/v2/histogram': async (_, { image_id, product = 'data', bins = 80 }) => {
      const array = raster(await find(image_id), product), s = stats(array);
      return { ...histogram(array.data, bins, s.min, s.max), sampled: false };
    },
    'POST /api/v2/cursor': async (_, { items }) => ({ items: await Promise.all(items.map(async ({ image_id, product, x, y, cuts = [] }) => {
      const array = raster(await find(image_id), product || 'data'), value = x == null || y == null ? NaN : nearest(array, x, y);
      return { value: Number.isFinite(value) ? value : null, cuts: cuts.map((c) => base64(cut(array, c))) };
    })) }),
    'POST /api/v2/noise': async (_, { image_id, ...params }) => { const image = await find(image_id); return { ...noise(image, params), unit: image.units.native, source_revision: stamp, source_file_revision: null }; },
    'POST /api/v2/find-disk': async (_, { image_id }) => (await find(image_id)).found,
    'POST /api/v2/tasks': async (_, { image_id, kind, params }) => {
      if (kind !== 'pipeline') throw new Refusal(501, 'This needs DISCO itself.');
      const image = await find(image_id), id = `run-${tasks.size + 1}`, created_at = Date.now() / 1000, task = { id, image_id, kind, params, progress: 1, stage: 'Computing disk products', created_at };
      try {
        const { results, products, profile, geometry } = analyze(image, params);
        image.params = Object.fromEntries(Object.entries(params).filter(([k]) => !k.endsWith('_err')));
        for (const product of Object.values(products)) Object.assign(product, { run_id: id, params });
        Object.assign(image, { results, products, profile, geometry, analysis: { id, params, created_at } });
        Object.assign(task, { status: 'completed', result: { image_id, profile, geometry, fit: null, products: Object.keys(results), productMetadata: products, analysis: image.analysis } });
      } catch (e) { Object.assign(task, { status: 'failed', error: e.message }); }
      tasks.set(id, task);
      return { ...task, status: 'running', progress: 0, result: undefined };
    },
  };
  const patterns = [
    [/^GET \/api\/tiles\/([^/]+)\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/, async ([id, product, ...place]) => {
      const image = await find(id), array = raster(image, product), [z, tx, ty] = place.map(Number);
      return floats(image, array, blocks(array, 2 ** z, tx * TILE, ty * TILE, TILE, TILE), 2 ** z, { TileX: tx, TileY: ty });
    }],
    [/^GET \/api\/v2\/tasks\/(.+)$/, ([id]) => tasks.get(id)],
    [/^DELETE \/api\/v2\/tasks\/(.+)$/, ([id]) => ({ ...tasks.get(id), status: 'cancelled' })],
    [/^POST \/api\/v2\/images\/([^/]+)\/params$/, async ([id], { params }) => { (await find(id)).params = params; return { params }; }],
  ];

  return async function answer(url, { method = 'GET', body, signal } = {}) {
    const key = `${method} ${url.pathname}`, data = typeof body === 'string' ? JSON.parse(body) : {};
    let response;
    try {
      let result, handler = routes[key];
      if (handler) result = await handler(url.searchParams, data);
      else {
        const pattern = patterns.find(([shape]) => shape.test(key));
        if (!pattern) throw new Refusal(501, 'This needs DISCO itself.');
        result = await pattern[1](key.match(pattern[0]).slice(1).map(decodeURIComponent), data);
      }
      response = result instanceof Response ? result : json(result);
    } catch (e) { response = json({ detail: e.message }, e.status || 500); }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return response;
  };
}
