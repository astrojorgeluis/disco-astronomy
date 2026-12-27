"""Lazy image pyramid for tiled raster delivery."""

from __future__ import annotations

import os
from typing import Any

from disco.server.tile_cache import TileCache

_TILE_CACHE = TileCache(os.path.join(os.getcwd(), ".disco_cache", "tiles"))

import numpy as np

from disco.server.session import ImageEntry

TILE_SIZE = 256
MIN_LEVEL_SIZE = 512
PIXELS_LEGACY_MAX = 1024 * 1024  # ~1M pixels for legacy /api/pixels


def _block_mean_downsample(arr: np.ndarray) -> np.ndarray:
    """
    Downsample by 2 using a 2x2 block mean, ignoring NaN (odd edges truncated).
    Blanked/uncovered pixels must not bleed into coarser levels.
    """
    a = np.asarray(arr, dtype=np.float32)
    ny, nx = a.shape
    ny2, nx2 = (ny // 2) * 2, (nx // 2) * 2
    a = a[:ny2, :nx2]
    blocks = (ny2 // 2, 2, nx2 // 2, 2)
    good = np.isfinite(a)
    if good.all():
        return a.reshape(blocks).mean(axis=(1, 3))
    total = np.where(good, a, 0.0).reshape(blocks).sum(axis=(1, 3))
    count = good.reshape(blocks).sum(axis=(1, 3))
    out = np.full(total.shape, np.nan, dtype=np.float32)
    np.divide(total, count, out=out, where=count > 0)
    return out


def _compute_stats(arr: np.ndarray) -> dict[str, float]:
    flat = np.asarray(arr, dtype=np.float32).ravel()
    finite = flat[np.isfinite(flat)]
    if finite.size == 0:
        return {
            "min": 0.0,
            "max": 1.0,
            "p001": 0.0,
            "p005": 0.0,
            "p995": 1.0,
            "p999": 1.0,
            "median": 0.0,
            "mean": 0.0,
            "stddev": 0.0,
            "percentiles": {},
            "histogram": {"counts": [], "edges": []},
        }
    # Sample for percentiles / histogram on large arrays
    if finite.size > 500_000:
        idx = np.linspace(0, finite.size - 1, 500_000, dtype=np.int64)
        sample = np.sort(finite[idx])
        hist_sample = finite[idx]
    else:
        sample = np.sort(finite)
        hist_sample = finite

    def pct(p):
        return float(sample[min(len(sample) - 1, int((p / 100.0) * len(sample)))])

    # Intensity histogram over [min, p999] so the stretch-relevant range is visible
    lo = float(sample[0])
    hi = pct(99.9)
    if not np.isfinite(hi) or hi <= lo:
        hi = float(sample[-1])
    if hi <= lo:
        hi = lo + 1.0
    counts, edges = np.histogram(hist_sample, bins=40, range=(lo, hi))
    return {
        "min": float(sample[0]),
        "max": float(sample[-1]),
        "p001": pct(0.1),
        "p005": pct(0.5),
        "p995": pct(99.5),
        "p999": pct(99.9),
        "median": pct(50),
        "mean": float(sample.mean(dtype=np.float64)),
        "stddev": float(sample.std(dtype=np.float64)),
        # Central clipping presets: [lower tail, upper tail] of the same sample.
        "percentiles": {str(p): [pct(100 - p), pct(p)] for p in (90, 95, 99, 99.5, 99.9, 99.95, 99.99)},
        "histogram": {
            "counts": [int(c) for c in counts.tolist()],
            "edges": [float(e) for e in edges.tolist()],
        },
    }


class PyramidLevel:
    """A virtual pyramid level: compute only the requested viewport tile."""

    def __init__(self, source, z):
        self.source, self.z = source, z
        self.factor = 2**z
        self.shape = tuple((n + self.factor - 1) // self.factor for n in source.shape)

    def __getitem__(self, key):
        sy, sx = key
        y0, y1, _ = sy.indices(self.shape[0])
        x0, x1, _ = sx.indices(self.shape[1])
        f = self.factor
        if f == 1:
            return np.asarray(self.source[y0:y1, x0:x1], dtype=np.float32)
        out = np.full((y1 - y0, x1 - x0), np.nan, dtype=np.float32)
        # Bound source reads to about 16 MiB regardless of zoom level.
        rows = max(1, (4 * 1024 * 1024) // max((x1 - x0) * f * f, 1))
        for row in range(y0, y1, rows):
            end = min(y1, row + rows)
            block = np.asarray(
                self.source[row * f : min(end * f, self.source.shape[0]), x0 * f : min(x1 * f, self.source.shape[1])],
                dtype=np.float32,
            )
            padded = np.full(((end - row) * f, (x1 - x0) * f), np.nan, dtype=np.float32)
            padded[: block.shape[0], : block.shape[1]] = block
            good = np.isfinite(padded)
            shape = (end - row, f, x1 - x0, f)
            total = np.where(good, padded, 0).reshape(shape).sum(axis=(1, 3), dtype=np.float64)
            count = good.reshape(shape).sum(axis=(1, 3))
            np.divide(total, count, out=out[row - y0 : end - y0], where=count > 0)
        return out


def resolve_array(img: ImageEntry, product: str = "data"):
    if product == "data":
        return img.data
    if product not in img.results:
        from fastapi import HTTPException

        raise HTTPException(404, "Product unavailable; run the disk analysis first")
    return img.results[product]


def ensure_pyramid(img: ImageEntry, product: str = "data"):
    import threading

    if img._pyramid_lock is None:
        img._pyramid_lock = threading.RLock()
    with img._pyramid_lock:
        if img.pyramid is None:
            img.pyramid = {}
        if img.pyramid_stats is None:
            img.pyramid_stats = {}
        if product in img.pyramid:
            return img.pyramid[product]
        source = resolve_array(img, product)
        levels = [PyramidLevel(source, 0)]
        while max(levels[-1].shape) > MIN_LEVEL_SIZE:
            levels.append(PyramidLevel(source, len(levels)))
        step = max(1, int(np.ceil(max(source.shape) / 512)))
        sample = source[::step, ::step]
        img.pyramid_stats[product] = _compute_stats(sample)
        img.pyramid[product] = levels
        return levels


def pyramid_meta(img: ImageEntry, product: str = "data") -> dict[str, Any]:
    levels = ensure_pyramid(img, product)
    stats = img.pyramid_stats.get(product, {})
    from disco.core.science import source_descriptor

    descriptor = source_descriptor(img) if product == "data" else img.product_metadata.get(product)
    return {
        "descriptor": descriptor,
        "image_id": img.id,
        "source_revision": img.created_at,
        "source_file_revision": ":".join(map(str, getattr(img.data, "file_revision", ()))) or None,
        "product": product,
        "full_width": int(levels[0].shape[1]),
        "full_height": int(levels[0].shape[0]),
        "tile_size": TILE_SIZE,
        "n_levels": len(levels),
        "levels": [{"z": i, "width": int(lv.shape[1]), "height": int(lv.shape[0])} for i, lv in enumerate(levels)],
        "pixel_scale": img.pixel_scale,
        "stats": stats,
    }


def _extract_tile(level: np.ndarray, tx: int, ty: int, tile_size: int = TILE_SIZE) -> np.ndarray:
    """Extract tile (ty, tx) as float32 C-order, padded with NaN to tile_size if needed."""
    ny, nx = level.shape
    y0 = ty * tile_size
    x0 = tx * tile_size
    if y0 >= ny or x0 >= nx or y0 < 0 or x0 < 0:
        return np.full((tile_size, tile_size), np.nan, dtype=np.float32)
    y1 = min(ny, y0 + tile_size)
    x1 = min(nx, x0 + tile_size)
    patch = level[y0:y1, x0:x1]
    if patch.shape == (tile_size, tile_size):
        return np.ascontiguousarray(patch, dtype=np.float32)
    out = np.full((tile_size, tile_size), np.nan, dtype=np.float32)
    out[: patch.shape[0], : patch.shape[1]] = patch
    return out


def extract_tile(level, tx: int, ty: int, tile_size: int = TILE_SIZE):
    source = getattr(level, "source", None)
    path = getattr(source, "path", None)
    if path:
        stat = os.stat(path)
        key = f"{path}:{stat.st_mtime_ns}:{stat.st_size}:{level.z}:{tx}:{ty}:{tile_size}"
        return _TILE_CACHE.get(key, lambda: _extract_tile(level, tx, ty, tile_size))
    return _extract_tile(level, tx, ty, tile_size)


def cutout(img: ImageEntry, product: str, bounds, max_size: int = 1024):
    """Block means of a native window, aligned to whole blocks."""
    source = resolve_array(img, product)
    ny, nx = source.shape
    x0, y0, x1, y1 = bounds
    x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(nx, int(x1)), min(ny, int(y1))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    z = max(0, int(np.ceil(np.log2(max(x1 - x0, y1 - y0) / max_size))))
    level = PyramidLevel(source, z)
    f = level.factor
    ax, ay = x0 // f, y0 // f
    arr = level[ay : min(level.shape[0], -(-y1 // f)), ax : min(level.shape[1], -(-x1 // f))]
    return np.ascontiguousarray(arr, dtype=np.float32), f, (ax * f, ay * f)


def overview(img: ImageEntry, product: str = "data", max_size: int = 2048):
    """Fast bounded preview; full-resolution/mean tiles refine it on zoom."""
    ensure_pyramid(img, product)
    source = resolve_array(img, product)
    z = max(0, int(np.ceil(np.log2(max(source.shape) / max_size))))
    factor = 2**z
    arr = np.asarray(source[::factor, ::factor], dtype=np.float32)
    return arr, factor, img.pyramid_stats[product]
