"""Measure how often and by how much DISCO is wrong, and draw the figures of the Accuracy page.

    python scripts/accuracy.py simulate SEED COUNT   # disks with a known answer
    python scripts/accuracy.py cases                 # a few difficult ones
    python scripts/accuracy.py dsharp FOLDER         # the public DSHARP images
    python scripts/accuracy.py time FOLDER           # seconds for each step
    python scripts/accuracy.py survey FOLDER         # seconds for all of them
    python scripts/accuracy.py draw

Each one keeps its numbers in ``scripts/accuracy/``. The disks are not made with
the generator that trained the network (``training/disks.py``).
"""

import json
import re
import subprocess
import sys
import tempfile
import time
import warnings
from pathlib import Path

import numpy as np
from astropy.io import fits

from disco.core.cnn_inference import load_model, tilt_between
from disco.core.disk_measure import measure_disk
from disco.core.fits_io import open_continuum
from disco.core.profiles import run_measured_analysis

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
DATA, IMAGES = HERE / "accuracy", HERE.parent / "public" / "images" / "accuracy"
PAGE = HERE.parent / "content" / "docs" / "science" / "validation.mdx"
SIDE, STEP = 480, 0.01  # Pixels, and arcsec for each.


def draw_disk(rng, incl, pa, radius, beam, snr, rings=(), body=(0.5, 3, 0.7), cavity=0, lopsided=0, spiral=0, height=0, shift=(0, 0), other=None):  # fmt: skip
    """An image of a disk with noise, its header, and the radii with 68% and 90% of its flux."""
    major, minor, angle = beam
    y, x = (np.indices((SIDE, SIDE)) - SIDE // 2) * STEP

    def light(r):
        slope, edge, scale = body
        v = (r + 0.05) ** -slope * np.exp(-((r / scale) ** edge))
        for at, width, power in rings:
            bump = np.exp(-((r - at) ** 2) / 2 / width**2)
            v = v * (1 + power * bump) if power < 0 else v + power * bump
        return v / (1 + np.exp((cavity - r) / 0.03)) if cavity else v

    def seen(incl, pa, radius, shift):
        east, north, p, i = -x - shift[0], y - shift[1], np.radians(pa), np.radians(incl)
        along, across = east * np.sin(p) + north * np.cos(p), east * np.cos(p) - north * np.sin(p)
        # A thick disk is a pile of layers, each one shifted along the minor axis.
        layers = np.linspace(-2, 2, 21) if height else [0]
        total = 0
        for z in layers:
            moved = (across - z * height * radius * np.sin(i)) / np.cos(i)
            r, turn = np.hypot(along, moved) / radius, np.arctan2(moved, along)
            total = total + np.exp(-z * z / 2) * light(r) * (1 + lopsided * np.cos(turn - 1)) * (1 + spiral * np.cos(2 * turn - 5 * np.log(r + 0.05)))  # fmt: skip
        return total / len(layers)

    image = seen(incl, pa, radius, shift)
    if other:
        image = image + other[0] * seen(*other[1:])
    fy, fx = np.meshgrid(np.fft.fftfreq(SIDE, STEP), np.fft.rfftfreq(SIDE, STEP), indexing="ij")
    b, fe = np.radians(angle), -fx
    kernel = np.exp(-2 * np.pi**2 / 2.3548**2 * ((major * (fe * np.sin(b) + fy * np.cos(b))) ** 2 + (minor * (fe * np.cos(b) - fy * np.sin(b))) ** 2))  # fmt: skip
    blur = lambda v: np.fft.irfft2(np.fft.rfft2(v) * kernel, s=v.shape)  # noqa: E731
    image, sky = blur(image), blur(rng.normal(size=image.shape))
    image = image / image.max() + sky / sky.std() / snr
    header = fits.Header(dict(CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CRVAL1=240.0, CRVAL2=-24.0, CDELT1=-STEP / 3600, CDELT2=STEP / 3600, CRPIX1=SIDE // 2 + 1, CRPIX2=SIDE // 2 + 1, BMAJ=major / 3600, BMIN=minor / 3600, BPA=angle, BUNIT="Jy/beam"))  # fmt: skip
    q = np.linspace(0, 3, 6001)
    inside = np.cumsum(light(q) * q)
    sizes = {f"r{n}": float(q[np.searchsorted(inside, n / 100 * inside[-1])] * radius) for n in (68, 90)}
    return image.astype("f4"), header, sizes


def random_disk(rng):
    """Any orientation, from 1.5 to 40 beams across and from 5 to 600 times the noise."""
    radius, across = rng.uniform(0.5, 1.1), np.exp(rng.uniform(np.log(1.5), np.log(40)))
    major = max(0.025, 2 * radius / across)
    if major > 0.4:
        radius, major = radius * 0.4 / major, 0.4
    kind = rng.random()
    about = dict(
        incl=float(np.degrees(np.arccos(rng.uniform(0.1, 1)))),
        pa=rng.uniform(0, 180),
        radius=radius,
        beam=(major, max(0.02, major * rng.uniform(0.5, 1)), rng.uniform(0, 180)),
        snr=10 ** rng.uniform(0.7, 2.8),
        rings=[
            (rng.uniform(0.2, 0.95), rng.uniform(0.02, 0.12), rng.uniform(-0.8, 1)) for _ in range(rng.integers(0, 5))
        ],  # fmt: skip
        body=(rng.uniform(0, 1), rng.uniform(1, 8), rng.uniform(0.4, 0.9)),
        cavity=rng.uniform(0.1, 0.5) * (rng.random() < 0.25),
        lopsided=rng.uniform(0.05, 0.5) if kind < 0.25 else 0,
        spiral=rng.uniform(0.1, 0.5) if 0.25 <= kind < 0.5 else 0,
        shift=tuple(rng.uniform(-0.1, 0.1, 2)),
    )
    return about, *draw_disk(rng, **about)


def plain(value):
    return round(float(value), 5) if isinstance(value, (float, np.floating)) else value


def save(name, rows):
    DATA.mkdir(exist_ok=True)
    (DATA / f"{name}.json").write_text("[\n" + ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n]\n")


def load(pattern):
    return [row for path in sorted(DATA.glob(pattern)) for row in json.loads(path.read_text())]


def simulate(seed, count):
    rng, network, rows = np.random.default_rng(seed), load_model(), []
    for _ in range(count):
        about, image, header, sizes = random_disk(rng)
        found = measure_disk(image, header, network)
        row = dict(incl=about["incl"], pa=about["pa"], beams=2 * sizes["r90"] / about["beam"][0], snr=about["snr"], asymmetry=max(about["lopsided"], about["spiral"]), **sizes)  # fmt: skip
        if found:
            row |= dict(tilt=tilt_between(found["incl"], found["pa"], about["incl"], about["pa"]), found_incl=found["incl"], found_pa=found["pa"], error=found["incl_err"], found_r68=found["r68"], found_r90=found["r90"], r68_err=found["r68_err"], r90_err=found["r90_err"], warning=found["warning"])  # fmt: skip
        rows.append({k: plain(v) for k, v in row.items()})
    save(f"simulated-{seed}", rows)


CASES = [
    ("A good image", dict(incl=50, pa=40, radius=0.9, beam=(0.06, 0.05, 80), snr=150)),
    ("Two beams across", dict(incl=50, pa=40, radius=0.3, beam=(0.36, 0.24, 120), snr=60)),
    ("Lost in the noise", dict(incl=50, pa=40, radius=0.9, beam=(0.06, 0.05, 80), snr=4.5)),
    ("One side much brighter", dict(incl=50, pa=40, radius=0.9, beam=(0.1, 0.08, 80), snr=100, lopsided=0.85, cavity=0.45)),
    ("Nearly edge-on and thick", dict(incl=84, pa=40, radius=1.0, beam=(0.08, 0.06, 80), snr=100, height=0.12)),
    ("Two disks that overlap", dict(incl=50, pa=40, radius=0.65, beam=(0.08, 0.06, 80), snr=120, other=(0.8, 40, 120, 0.5, (0.85, 0.3)))),
]  # fmt: skip


def case(about):
    rings = [(0.45, 0.05, -0.8), (0.65, 0.05, 0.6)]
    return draw_disk(np.random.default_rng(7), **{"rings": rings, "body": (0.5, 4, 0.8), **about})


def cases():
    network, rows = load_model(), []
    for name, about in CASES:
        image, header, sizes = case(about)
        found = measure_disk(image, header, network) or {}
        off = tilt_between(found["incl"], found["pa"], about["incl"], about["pa"]) if found else None
        rows.append(
            {
                k: plain(v)
                for k, v in dict(
                    name=name, tilt=off, r90=sizes["r90"], **{"found_" + k: v for k, v in found.items()}
                ).items()
            }
        )
        print(name, off, found.get("incl"), found.get("pa"), found.get("incl_err"), found.get("warning"))
    save("cases", rows)


def published():
    """The table of the page: published / DISCO."""
    for line in PAGE.read_text().splitlines():
        cells = [c.strip() for c in line.strip("|").split("|")]
        if len(cells) == 5 and re.match(r"[\d.]+ / [\d.]+$", cells[1]):
            yield cells[0], *([float(v) for v in c.split(" / ")] for c in cells[1:])


def dsharp(folder):
    network, rows = load_model(), []
    for name, (incl, _), (pa, _), size, flux in published():
        image = open_continuum(str(Path(folder) / f"{name}_continuum.fits"))
        found = measure_disk(image["data"], image["header"], network)
        rows.append({k: plain(v) for k, v in dict(name=name, incl=incl, pa=pa, found_incl=found["incl"], found_pa=found["pa"], error=found["incl_err"], tilt=tilt_between(found["incl"], found["pa"], incl, pa), size=size[1] / size[0], flux=flux[1] / flux[0]).items()})  # fmt: skip
    save("dsharp", rows)


# The Gaia archive may answer in one second or in fifteen, so its wait is left out.
COMMAND = "import disco.cli, disco.main; disco.cli.query_gaia_source = lambda *a, **k: None; disco.main.run()"


def command(where, *what):
    start = time.perf_counter()
    subprocess.run([sys.executable, "-c", COMMAND, *what, "--csv", "on", "--yes"], check=True, capture_output=True, cwd=where)  # fmt: skip
    return plain(time.perf_counter() - start)


def seconds(folder):
    """AS 209 with fewer and more pixels."""
    rows, name = [], "AS209_continuum.fits"
    with tempfile.TemporaryDirectory() as temporary:
        with fits.open(Path(folder) / name) as hdus:
            header, data = hdus[0].header, np.squeeze(hdus[0].data)
        for pixels in (1500, 3000, 6000):
            factor, head = data.shape[0] / pixels, header.copy()
            shown = data.reshape(pixels, 2, pixels, 2).mean((1, 3)) if factor == 2 else np.repeat(np.repeat(data, round(1 / factor), 0), round(1 / factor), 1)  # fmt: skip
            for axis in "12":
                head["CDELT" + axis] *= factor
                head["CRPIX" + axis] = (head["CRPIX" + axis] - 0.5) / factor + 0.5
            path = Path(temporary) / f"p{pixels}" / name
            path.parent.mkdir()
            fits.writeto(path, shown.astype("f4"), head)
            network, times = load_model(), []
            for _ in range(3):
                marks = [time.perf_counter()]
                image = open_continuum(str(path))
                marks.append(time.perf_counter())
                found = measure_disk(image["data"], image["header"], network)
                marks.append(time.perf_counter())
                run_measured_analysis(image["data"], image["header"], **{k: found[k] for k in ("cx", "cy", "incl", "pa", "rout", "incl_err", "pa_err", "centre_err")})  # fmt: skip
                marks.append(time.perf_counter())
                times.append(np.diff(marks))
            rows.append(dict(pixels=pixels, **dict(zip(("open", "find", "deproject"), map(plain, np.median(times, 0)))), command=command(temporary, str(path))))  # fmt: skip
            print(rows[-1], flush=True)
    save("time", rows)


def survey(folder):
    """Every image of the folder from the command line, as one survey."""
    with tempfile.TemporaryDirectory() as temporary:
        files = sorted(Path(folder).glob("*_continuum.fits"))
        for file in files:
            (Path(temporary) / file.name).symlink_to(file.resolve())
        save("survey", [dict(images=len(files), command=command(temporary, "."))])


if __name__ == "__main__":
    what, *rest = sys.argv[1:]
    if what == "simulate":
        simulate(*map(int, rest))
    elif what == "draw":
        from accuracy_figures import draw

        draw()
    else:
        dict(cases=cases, dsharp=dsharp, time=seconds, survey=survey)[what](*rest)
