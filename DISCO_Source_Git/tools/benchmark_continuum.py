"""Reproducible local continuum I/O benchmark (no writes to source files).

Usage: python tools/benchmark_continuum.py image.fits [...] --output result.json
Reports warm-cache latency; it never flushes the machine's filesystem caches.
"""

import argparse
import json
import platform
import resource
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from disco.core.fits_io import open_continuum
from disco.server.pyramid import ensure_pyramid, extract_tile, overview, pyramid_meta
from disco.server.session import ImageEntry


def measure(fn, repeats):
    fn()
    elapsed = []
    for _ in range(repeats):
        started = time.perf_counter()
        fn()
        elapsed.append((time.perf_counter() - started) * 1000)
    return dict(
        median_ms=statistics.median(elapsed),
        p95_ms=sorted(elapsed)[min(len(elapsed) - 1, int(0.95 * len(elapsed)))],
        n=repeats,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+")
    parser.add_argument("--output")
    parser.add_argument("--repeats", type=int, default=10)
    args = parser.parse_args()
    result = dict(
        platform=platform.platform(),
        python=platform.python_version(),
        filesystem_cache="warm; not flushed",
        measurements=[],
    )
    for path in args.files:
        source = open_continuum(path)
        img = ImageEntry(
            id="benchmark",
            filename=source["filename"],
            path=source["path"],
            data=source["data"],
            header=source["header"],
            pixel_scale=source["pixel_scale"],
        )
        row = dict(filename=source["filename"], shape=source["shape"], file_bytes=Path(path).stat().st_size)
        row["open_metadata"] = measure(lambda: open_continuum(path), args.repeats)
        row["raster_metadata"] = measure(lambda: pyramid_meta(img), args.repeats)
        row["preview_512"] = measure(lambda: overview(img, max_size=512), args.repeats)
        levels = ensure_pyramid(img)
        row["tile_256_warm"] = measure(
            lambda: extract_tile(levels[0], max(0, img.data.shape[1] // 512), max(0, img.data.shape[0] // 512)),
            args.repeats,
        )
        result["measurements"].append(row)
    result["process_peak_rss_mib"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    result["reference_comparison"] = (
        "Not measured: installed reference viewer frontend could not establish its WebSocket session in this environment."
    )
    text = json.dumps(result, indent=2)
    if args.output:
        Path(args.output).write_text(text + "\n")
    else:
        print(text)


if __name__ == "__main__":
    main()
