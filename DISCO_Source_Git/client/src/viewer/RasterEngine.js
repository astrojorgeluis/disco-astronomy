import { glColor } from '../theme/palettes.js';
import { Renderer } from './Renderer.js';
import { TileCache } from './TileCache.js';
import { screenPixel } from './scienceCoords.js';
import { record } from './metrics.js';
import { api } from '../api/client.js';
/** Choose an isotropic tile level from the most magnified native direction. */
export function rasterLevel(view, levels, dpr=1) {
  const [a,b,c,d]=view.basis || [1,0,0,-1];
  const trace=a*a+b*b+c*c+d*d, det=(a*d-b*c)**2;
  const norm=Math.sqrt((trace+Math.sqrt(Math.max(0,trace*trace-4*det)))/2);
  const density=Math.max(1e-12,view.k*norm*dpr);
  return Math.max(0,Math.min(levels-1,Math.round(Math.log2(Math.max(1,1/density)))));
}
/** Owns GPU resources, loading and tile scheduling outside React. */
export class RasterEngine {
  constructor(canvas) {
    this.renderer = new Renderer(canvas);
    this.generation = 0;
  }
  async load(imageId, product, options) {
    this.abort?.abort();
    this.cache?.clear();
    this.renderer.clearAll();
    const generation = ++this.generation;
    this.abort = new AbortController();
    this.ready = false;
    if (!imageId) return null;
    const [meta, overview] = await Promise.all([api.rasterMeta(product, imageId), api.fetchRaster(product, imageId, 512, this.abort.signal)]);
    if (generation !== this.generation) return null;
    this.renderer.setImageSize(meta.full_width, meta.full_height);
    this.renderer.uploadOverview(overview.data, overview.meta.width, overview.meta.height);
    this.meta = meta;
    this.cache = new TileCache({
      maxBytes: options.tileBudgetMB * 1048576,
      concurrency: options.requestLimit,
      onEvict: key => this.renderer.removeTile(key),
      fetchTile: async (z, x, y, signal) => (await api.fetchTile(imageId, product, z, x, y, signal)).data
    });
    this.ready = true;
    return meta;
  }
  present(scene) {
    this.scene = scene;
    if (this.frame) return;
    const start = performance.now();
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      record('visual_frame_scheduling', performance.now() - start);
      this.draw();
    });
  }
  draw() {
    if (!this.ready || !this.scene) return;
    const {
      plot,
      view,
      viz,
      limits,
      clip,
      background
    } = this.scene;
    this.renderer.setClearColor(...glColor(viz.nanBackground || background));
    this.renderer.resize(plot.width, plot.height);
    this.renderer.setLut(viz.cmap, viz.invert);
    const level = rasterLevel(view,this.meta.n_levels,this.renderer._dpr || 1);
    this.renderer.render({
      level,
      ...viz,
      ...limits,
      transform: view,
      clip
    });
    // Tile requests depend only on camera/size, never on cursor or contrast.
    const key = JSON.stringify([view, plot.width, plot.height, level, this.generation]);
    if (key === this.tileKey) return;
    this.tileKey = key;
    const {
      full_width: width,
      full_height: height
    } = this.meta;
    const corners = [[0, 0], [plot.width, 0], [0, plot.height], [plot.width, plot.height]].map(([x, y]) => screenPixel(x, y, view, height));
    this.cache.requestVisible({
      z: level,
      imgW: width,
      imgH: height,
      x0: Math.min(...corners.map(p => p.x)),
      x1: Math.max(...corners.map(p => p.x)),
      y0: Math.min(...corners.map(p => p.y)),
      y1: Math.max(...corners.map(p => p.y)),
      onTile: (z, x, y, data) => {
        this.renderer.uploadTile(z, x, y, data);
        this.present(this.scene);
      }
    });
  }
  resources() {
    return {
      cache_bytes: this.cache?.bytes || 0,
      cache_budget_bytes: this.cache?.maxBytes || 0,
      gpu_tile_bytes: [...this.renderer._tiles.values()].reduce((sum,tile)=>sum+tile.w*tile.h*4,0),
      gpu_tiles: this.renderer._tiles.size,
    };
  }
  unload() {
    ++this.generation;
    this.ready = false;
    this.abort?.abort();
    this.cache?.clear();
    this.tileKey = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.renderer.clearAll();
  }
  destroy() {
    this.unload();
    this.renderer.destroy();
  }
}
