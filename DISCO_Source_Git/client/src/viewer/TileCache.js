/** Bounded LRU, viewport-priority scheduling and cancellation. */
const TILE = 256;
export class TileCache {
  constructor({ maxTiles = 128, maxBytes = maxTiles * TILE * TILE * 4, concurrency = 6, fetchTile, onEvict } = {}) {
    this.maxBytes = maxBytes; this.concurrency = concurrency; this.fetchTile = fetchTile; this.onEvict = onEvict;
    this._map = new Map(); this._inflight = new Map(); this._epoch = 0; this.bytes = 0; this._request = 0;
  }
  key(z, tx, ty) { return `${z}/${tx}/${ty}`; }
  clear() {
    this._epoch++; this._request++;
    for (const entry of this._inflight.values()) entry.ctrl.abort();
    this._inflight.clear();
    for (const key of this._map.keys()) this.onEvict?.(key);
    this._map.clear(); this.bytes = 0;
  }
  get(z, tx, ty) {
    const key = this.key(z, tx, ty), data = this._map.get(key);
    if (data) { this._map.delete(key); this._map.set(key, data); }
    return data || null;
  }
  async ensure(z, tx, ty) {
    const key = this.key(z, tx, ty), cached = this.get(z, tx, ty);
    if (cached) return cached;
    if (this._inflight.has(key)) return this._inflight.get(key).promise;
    const ctrl = new AbortController(), epoch = this._epoch;
    const promise = (async () => {
      try {
        const data = await this.fetchTile(z, tx, ty, ctrl.signal);
        if (epoch !== this._epoch || ctrl.signal.aborted) return null;
        this._map.set(key, data); this.bytes += data.byteLength;
        while (this.bytes > this.maxBytes && this._map.size) {
          const first = this._map.keys().next().value;
          this.bytes -= this._map.get(first).byteLength; this._map.delete(first); this.onEvict?.(first);
        }
        return data;
      } catch (e) { if (e.name === 'AbortError') return null; throw e; }
      finally { if (this._inflight.get(key)?.ctrl === ctrl) this._inflight.delete(key); }
    })();
    this._inflight.set(key, { ctrl, promise }); return promise;
  }
  async requestVisible({ z, imgW, imgH, x0, y0, x1, y1, onTile }) {
    const request = ++this._request;
    const scale = 2 ** z, nx = Math.ceil(imgW / scale / TILE), ny = Math.ceil(imgH / scale / TILE);
    const jobs = [];
    for (let ty = Math.max(0, Math.floor(y0 / scale / TILE)); ty <= Math.min(ny - 1, Math.floor(y1 / scale / TILE)); ty++)
      for (let tx = Math.max(0, Math.floor(x0 / scale / TILE)); tx <= Math.min(nx - 1, Math.floor(x1 / scale / TILE)); tx++) jobs.push({ tx, ty });
    const cx = (x0+x1)/2/scale/TILE, cy = (y0+y1)/2/scale/TILE;
    jobs.sort((a, b) => Math.hypot(a.tx-cx, a.ty-cy)-Math.hypot(b.tx-cx, b.ty-cy));
    const visible = new Set(jobs.map(j => this.key(z, j.tx, j.ty)));
    for (const [key, entry] of this._inflight) if (!visible.has(key)) { entry.ctrl.abort(); this._inflight.delete(key); }
    let index = 0;
    const worker = async () => {
      while (index < jobs.length && request === this._request) {
        const { tx, ty } = jobs[index++];
        try { const data = await this.ensure(z, tx, ty); if (data && request === this._request) onTile?.(z, tx, ty, data); }
        catch (e) { if (e.name !== 'AbortError') this.lastError = e; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, jobs.length) }, worker));
  }
}
export const TILE_SIZE = TILE;
