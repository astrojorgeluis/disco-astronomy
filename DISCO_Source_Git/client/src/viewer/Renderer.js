import { pixelScreen } from './scienceCoords.js';
/** WebGL2 tiled float image renderer (R32F + LUT).
 * Image coords: FITS array space (origin bottom-left, y north).
 */

import { getColormapLUT } from './colormaps.js';
import { record } from './metrics.js';
import { TILE_SIZE } from './TileCache.js';

const VERT = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_image;
uniform sampler2D u_lut;
uniform float u_vmin;
uniform float u_vmax;
uniform int u_stretch;
uniform float u_bias;
uniform float u_contrast;
uniform vec4 u_nan;
in vec2 v_uv;
out vec4 outColor;

float stretch(float t) {
  t = clamp(t, 0.0, 1.0);
  if (u_stretch == 1) return t;
  if (u_stretch == 2) return log(1.0 + 9.0 * t) / log(10.0);
  if (u_stretch == 3) return sqrt(t);
  if (u_stretch == 4) return t*t;
  if (u_stretch == 5) return (pow(10.0,t)-1.0)/9.0;
  if (u_stretch == 6) return pow(t, 1.0/2.2);
  float a = 0.1;
  return asinh(t / a) / asinh(1.0 / a);
}

void main() {
  float v = texture(u_image, v_uv).r;
  if (isnan(v) || isinf(v)) { outColor = u_nan; return; }
  float t = (v - u_vmin) / max(u_vmax - u_vmin, 1e-12);
  t = clamp((stretch(t) - u_bias) * u_contrast + 0.5, 0.0, 1.0);
  outColor = texture(u_lut, vec2(t, 0.5));
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const msg = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(msg);
  }
  return s;
}

export class Renderer {
  constructor(canvas, options = {}) {
    this.options = options;
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', {
      premultipliedAlpha: false,
      antialias: false,
      alpha: true,
      preserveDrawingBuffer: !!options.preserveDrawingBuffer,
    });
    if (!this.gl) throw new Error('WebGL2 not available');
    this._tiles = new Map();
    this._hasFloatLinear = !!this.gl.getExtension('OES_texture_float_linear');
    this._init();
    this.imgW = 0;
    this.imgH = 0;
  }

  _init() {
    const gl = this.gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog));
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.prog = prog;
    gl.useProgram(prog);

    this._buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this._buf);
    this.aPos = gl.getAttribLocation(prog, 'a_pos');
    this.aUv = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(this.aPos);
    gl.enableVertexAttribArray(this.aUv);

    this.uVmin = gl.getUniformLocation(prog, 'u_vmin');
    this.uVmax = gl.getUniformLocation(prog, 'u_vmax');
    this.uStretch = gl.getUniformLocation(prog, 'u_stretch');
    this.uBias = gl.getUniformLocation(prog, 'u_bias');
    this.uContrast = gl.getUniformLocation(prog, 'u_contrast');
    this.uNan = gl.getUniformLocation(prog, 'u_nan');
    this.uImage = gl.getUniformLocation(prog, 'u_image');
    this.uLut = gl.getUniformLocation(prog, 'u_lut');

    this.lutTex = gl.createTexture();
    this.setLut('inferno', false);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  setLut(cmap = 'inferno', invert = false) {
    if (this._lutKey === `${cmap}:${invert}`) return;
    this._lutKey = `${cmap}:${invert}`;
    const gl = this.gl;
    const lut = getColormapLUT(cmap, invert);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      256,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      lut,
    );
  }

  setImageSize(w, h) {
    this.imgW = w;
    this.imgH = h;
  }

  clearTiles() {
    const gl = this.gl;
    for (const [, t] of this._tiles) gl.deleteTexture(t.tex);
    this._tiles.clear();
  }

  clearAll() {
    this.clearTiles();
    if (this._overviewTex) {
      this.gl.deleteTexture(this._overviewTex);
      this._overviewTex = null;
      this._overview = null;
    }
  }

  _texFilter() {
    return this._hasFloatLinear ? this.gl.LINEAR : this.gl.NEAREST;
  }

  uploadTile(z, tx, ty, float32, tw = TILE_SIZE, th = TILE_SIZE) {
    const gl = this.gl;
    const key = `${z}/${tx}/${ty}`;
    let entry = this._tiles.get(key);
    if (!entry) {
      const tex = gl.createTexture();
      entry = { tex, w: tw, h: th };
      this._tiles.set(key, entry);
    }
    if (entry.data === float32) return;
    entry.data = float32;
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R32F,
      tw,
      th,
      0,
      gl.RED,
      gl.FLOAT,
      float32,
    );
    entry.w = tw;
    entry.h = th;
  }

  uploadOverview(float32, width, height) {
    const gl = this.gl;
    while (gl.getError() !== gl.NO_ERROR) {
      /* clear */
    }
    if (!this._overviewTex) this._overviewTex = gl.createTexture();
    const filter = this._texFilter();
    gl.bindTexture(gl.TEXTURE_2D, this._overviewTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MAG_FILTER,
      filter === gl.LINEAR ? gl.LINEAR : gl.NEAREST,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R32F,
      width,
      height,
      0,
      gl.RED,
      gl.FLOAT,
      float32,
    );
    this._overview = { width, height, data: float32 };
    return { width, height, hasFloatLinear: this._hasFloatLinear };
  }

  resize(cssW, cssH) {
    const dpr =
      this.options.pixelRatio || Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this._dpr = dpr;
    this._cssW = cssW;
    this._cssH = cssH;
  }

  /**
   * transform maps display-down pixels → CSS screen.
   * Array coords (iy) are flipped: displayY = imgH - arrayY.
   */
  render({
    vmin,
    vmax,
    stretch = 'asinh',
    bias = 0.5,
    contrast = 1,
    nanColor = '#242a30',
    transform,
    clip = null,
    preferTiles = false,
    level = 0,
  }) {
    const gl = this.gl;
    const started = performance.now();
    const cssW = this._cssW || this.canvas.clientWidth;
    const cssH = this._cssH || this.canvas.clientHeight;
    this.resize(cssW, cssH);
    const bg = this._clearColor || [0.9, 0.91, 0.93, 1];
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (clip) {
      const sx = this.canvas.width / cssW, sy = this.canvas.height / cssH;
      const left = Math.round(clip.x * sx), top = Math.round(clip.y * sy);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(left, this.canvas.height - top - Math.round(clip.height * sy), Math.round(clip.width * sx), Math.round(clip.height * sy));
    } else gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(this.prog);

    gl.uniform1f(this.uBias, bias);
    gl.uniform1f(this.uContrast, contrast);
    const rgb = [1, 3, 5].map(
      (i) => parseInt(nanColor.slice(i, i + 2), 16) / 255,
    );
    gl.uniform4f(this.uNan, ...rgb, 1);
    gl.uniform1f(this.uVmin, vmin);
    gl.uniform1f(this.uVmax, vmax);
    const stretchId =
      { asinh: 0, linear: 1, log: 2, sqrt: 3, square: 4, power: 5, gamma: 6 }[
        stretch
      ] ?? 0;
    gl.uniform1i(this.uStretch, stretchId);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.uniform1i(this.uLut, 1);

    const hasTiles = this._tiles.size > 0;
    void preferTiles;
    if (this._overview && this._overviewTex) {
      this._drawQuad(
        this._overviewTex,
        0,
        0,
        this.imgW,
        this.imgH,
        transform,
        cssW,
        cssH,
      );
    }

    if (hasTiles) {
      for (const [key, entry] of [...this._tiles].sort(
        (a, b) => Number(b[0].split('/')[0]) - Number(a[0].split('/')[0]),
      )) {
        const [zs, txs, tys] = key.split('/');
        const z = Number(zs);
        const tx = Number(txs);
        const ty = Number(tys);
        // A finer cached layer must not cover the zoomed-out, antialiased layer.
        if (!Number.isFinite(z) || z < level) continue;
        const scale = 2 ** z;
        const ix0 = tx * TILE_SIZE * scale;
        const iy0 = ty * TILE_SIZE * scale;
        const ix1 = ix0 + entry.w * scale;
        const iy1 = iy0 + entry.h * scale;
        this._drawQuad(entry.tex, ix0, iy0, ix1, iy1, transform, cssW, cssH);
      }
    }
    gl.disable(gl.SCISSOR_TEST);
    record('render_cpu', performance.now() - started);
  }

  setClearColor(r, g, b, a = 1) {
    this._clearColor = [r, g, b, a];
  }

  _drawQuad(tex, ix0, iy0, ix1, iy1, transform, cssW, cssH) {
    if (!tex) return;
    const gl = this.gl;
    // Boundary tiles are padded to their texture size. Clip the footprint and
    // UVs together so padding cannot paint beyond the scientific array.
    const x0 = Math.max(0, ix0), y0 = Math.max(0, iy0);
    const x1 = Math.min(this.imgW, ix1), y1 = Math.min(this.imgH, iy1);
    if (x1 <= x0 || y1 <= y0) return;
    const u0 = (x0-ix0)/(ix1-ix0), u1 = (x1-ix0)/(ix1-ix0);
    const v0 = (y0-iy0)/(iy1-iy0), v1 = (y1-iy0)/(iy1-iy0);
    const corners = [[x0-.5,y1-.5,u0,v1],[x1-.5,y1-.5,u1,v1],[x0-.5,y0-.5,u0,v0],[x1-.5,y0-.5,u1,v0]];
    const verts = new Float32Array(corners.flatMap(([x,y,u,v]) => {
      const p=pixelScreen(x,y,transform,this.imgH);
      return [p.x/cssW*2-1,1-p.y/cssH*2,u,v];
    }));
    gl.bindBuffer(gl.ARRAY_BUFFER, this._buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 16, 8);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.uImage, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  removeTile(key) {
    const tile = this._tiles.get(key);
    if (tile) {
      this.gl.deleteTexture(tile.tex);
      this._tiles.delete(key);
    }
  }
  destroy() {
    this.clearAll();
    this.gl.deleteTexture(this.lutTex);
    this.gl.deleteBuffer(this._buf);
    this.gl.deleteProgram(this.prog);
    // Browsers keep only a few WebGL contexts and drop the oldest live one:
    // a removed view must free its own or moving results blanks another image.
    const { gl, canvas } = this;
    setTimeout(() => { if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext(); });
  }
}
