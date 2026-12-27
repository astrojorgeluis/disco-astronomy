import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBackend } from '../demo/backend.js';

const read = (path) => readFileSync(new URL(path, import.meta.url));
const index = JSON.parse(read('../demo/images/index.json')), reference = JSON.parse(read('./demo-reference.json'));
const load = async (id) => { const file = read(`../demo/images/${id}.bin`); return file.buffer.slice(file.byteOffset, file.byteOffset + file.length); };
const some = (values, count = 24) => Array.from({ length: count }, (_, i) => values[Math.trunc((i * (values.length - 1)) / (count - 1) + 1e-9)]);
/** `share` of the largest expected value. */
function near(found, wanted, share, what) {
  const scale = Math.max(...wanted.map((v) => Math.abs(v ?? 0)));
  wanted.forEach((v, i) => {
    const got = found[i];
    if (v === null) assert.ok(got === null || Number.isNaN(got), `${what} ${i}: ${got} should be blank`);
    else assert.ok(Math.abs(got - v) <= share * scale, `${what} ${i}: ${got} is not ${v}`);
  });
}
const ask = (answer) => async (method, path, body) => {
  const response = await answer(new URL(path, 'http://demo'), { method, body: body && JSON.stringify(body) });
  return response.headers.get('content-type') === 'application/json' ? { status: response.status, ...(await response.json()) } : new Float32Array(await response.arrayBuffer());
};

for (const { id } of index) test(`the demo gives the numbers of DISCO for ${id}`, async () => {
  const api = ask(createBackend(index, load)), wanted = reference[id];
  const { id: run } = await api('POST', '/api/v2/tasks', { image_id: id, kind: 'pipeline', params: wanted.params });
  const { status, result } = await api('GET', `/api/v2/tasks/${run}`);
  assert.equal(result?.image_id, id, status);
  for (const [product, [height, width]] of Object.entries(wanted.shapes)) {
    assert.deepEqual([result.productMetadata[product].height, result.productMetadata[product].width], [height, width]);
    const whole = await api('GET', `/api/raster?image_id=${id}&product=${product}&max_size=4096`);
    near(some(whole), wanted.products[product], 2e-3, product);
  }
  const { profile } = result, flux = profile.cumulative;
  for (const [key, share] of [['radius', 1e-6], ['native', 1e-3], ['native_error', 1e-3], ['tb', 1e-3], ['geometry_error', 5e-3]]) near(some(profile[key]), wanted.profile[key], share, key);
  near(some(flux.flux_jy), wanted.flux.flux_jy, 1e-3, 'flux');
  near(some(flux.npix), wanted.flux.npix, 1e-3, 'pixels');
  near(some(flux.flux_noise_jy), wanted.flux.flux_noise_jy, 0.02, 'noise of the flux');
  for (const key of ['ra_deg', 'dec_deg']) assert.ok(Math.abs(result.productMetadata.deproj.disk[key] - wanted.disk[key]) < 1e-7, key);
  const { stats } = await api('GET', `/api/raster/meta?image_id=${id}`);
  for (const [key, value] of Object.entries(wanted.stats)) assert.ok(Math.abs(stats[key] - value) < 1e-4 * wanted.stats.max, key);
});

test('the demo refuses what it cannot do, with a reason', async () => {
  const api = ask(createBackend(index, load));
  assert.match((await api('POST', '/api/v2/gaia', {})).detail, /needs DISCO/);
  const failed = await api('POST', '/api/v2/tasks', { image_id: index[0].id, kind: 'pipeline', params: { ...reference[index[0].id].params, rout: 0 } });
  assert.equal((await api('GET', `/api/v2/tasks/${failed.id}`)).status, 'failed');
});
