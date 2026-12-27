"""Draw the figures of the site from the public DSHARP continuum images.

python scripts/figures.py FOLDER
"""

import sys
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("agg")
import matplotlib.pyplot as plt
from PIL import Image

from disco.core.cnn_inference import load_model
from disco.core.disk_measure import measure_disk
from disco.core.fits_io import open_continuum
from disco.core.profiles import run_measured_analysis
from disco.core.science import DiskFrame, sample_source

OUT = Path(__file__).resolve().parents[1] / "public" / "images"
# Disk, colours, half of the side in arcsec, and the intensities of the faint end and of the brightest colour.
VIEWS = [
    ("DoAr25", "inferno", 1.5, 0.06, 0.8),
    ("HD163296", "viridis", 1.45, 0.25, 2.1),
    ("AS209", "afmhot", 1.35, 0.06, 0.75),
]
NIGHT, PAPER = "#130d1f", "#cfc6de"


def picture(name, data, cmap="magma", low=None, high=None):
    """Only the pixels: the site adds the words."""
    colours = plt.get_cmap(cmap).with_extremes(bad=NIGHT)
    pixels = colours(plt.Normalize(low, high)(np.ma.masked_invalid(data)), bytes=True)[::-1, :, :3]
    Image.fromarray(pixels).save(OUT / f"{name}.webp", quality=88)


def products(result, rout, limit=0.12):
    """Everything that Deproject gives, in one figure."""
    views, profile = result["results"], result["profile"]
    fig, axes = plt.subplots(2, 3, figsize=(12, 8.3), facecolor=NIGHT, gridspec_kw=dict(hspace=0.24, wspace=0.12))
    panels = (
        ("deproj", "Deprojected disk"),
        ("model", "Axisymmetric model"),
        ("residuals", "Residuals"),
        ("polar", "Polar map"),
    )
    for ax, (key, title) in zip(axes.flat, panels):
        data = np.asarray(views[key], float)
        if key == "residuals":
            ax.imshow(data, origin="lower", cmap="PuOr_r", vmin=-limit, vmax=limit)
        else:
            ax.imshow(
                np.arcsinh(data / 0.1),
                origin="lower",
                cmap="magma",
                vmin=0,
                vmax=np.arcsinh(0.5 / 0.1),
                aspect="auto" if key == "polar" else "equal",
            )
        if key != "polar":
            middle, reach = len(data) / 2, np.isfinite(views["model"][len(data) // 2]).sum() / 2 * 1.02
            ax.set(xlim=(middle - reach, middle + reach), ylim=(middle - reach, middle + reach))
        ax.set_title(title), ax.set_xticks([]), ax.set_yticks([])
    radius = np.asarray(profile["radius"])
    for ax, values, title in (
        (axes[1, 1], profile["native"], "Radial profile"),
        (axes[1, 2], profile["cumulative"]["flux_jy"], "Flux inside each radius"),
    ):
        ax.plot(radius, values, color="#f5a545", lw=2)
        ax.set_title(title), ax.set_xlabel("Radius (arcsec)"), ax.set_yticks([]), ax.set_xlim(0, rout)
        ax.tick_params(colors=PAPER), ax.xaxis.label.set_color(PAPER)
    for ax in axes.flat:
        ax.set_facecolor(NIGHT), ax.title.set(color="white", fontsize=13, fontweight="bold")
        for side in ax.spines.values():
            side.set_color("#4a4060")
    fig.savefig(
        OUT / "products.webp",
        dpi=130,
        bbox_inches="tight",
        facecolor=NIGHT,
        pad_inches=0.18,
        pil_kwargs=dict(quality=88),
    )


def before_and_after(name, source, header, disk, cmap, field, faint, bright):
    """The disk as observed and as seen from above, both with North up."""
    axis = np.linspace(-field, field, 900)
    west, north = np.meshgrid(axis, axis)
    sky = DiskFrame(header, disk["cx"], disk["cy"], 0, 0)
    turned = DiskFrame(header, *(disk[k] for k in ("cx", "cy", "incl", "pa")))
    p = np.deg2rad(disk["pa"])
    e, n = -west, north
    # Rings are round in the disk plane, whatever direction is up.
    major, minor = e * np.sin(p) + n * np.cos(p), e * np.cos(p) - n * np.sin(p)
    e, n = turned.disk_to_sky(minor, major)
    for kind, place in (("sky", sky.sky_to_pixels(-west, north)), ("face", turned.sky_to_pixels(e, n))):
        picture(
            f"disks/{name}-{kind}",
            np.arcsinh(sample_source(source, *place) / faint),
            cmap,
            0,
            np.arcsinh(bright / faint),
        )


def wrong(source, header, place, scale):
    """What a wrong geometry looks like."""
    cases = [("Right geometry", {}), ("Inclination 6° too high", {"incl": 6}), ("PA 8° off", {"pa": 8}), ("Centre 0.04″ off", {"cx": 0.04 / scale})]  # fmt: skip
    fig, axes = plt.subplots(2, 4, figsize=(12, 6.1), facecolor=NIGHT, gridspec_kw=dict(hspace=0.12, wspace=0.06))
    for column, (title, change) in enumerate(cases):
        moved = {k: v + change.get(k, 0) for k, v in place.items()}
        result = run_measured_analysis(source, header, **moved, rout=1.25)
        for row, (product, cmap) in enumerate((("polar", "inferno"), ("residuals", "RdBu_r"))):
            data = np.asarray(result["results"][product], float)
            ax = axes[row, column]
            ax.set_facecolor(NIGHT)
            limits = dict(vmin=0, vmax=0.5) if row == 0 else dict(vmin=-0.12, vmax=0.12)
            if row == 0:
                ax.imshow(data, origin="lower", aspect="auto", extent=(0, 1.25, -180, 180), cmap=cmap, **limits)
                ax.set_title(title, color="white", fontsize=12, fontweight="bold", pad=9)
            else:
                ax.imshow(data, origin="lower", cmap=cmap, **limits)
                middle, reach = len(data) / 2, np.isfinite(data[len(data) // 2]).sum() / 2 * 1.02
                ax.set(xlim=(middle - reach, middle + reach), ylim=(middle - reach, middle + reach))
            ax.set_xticks([]), ax.set_yticks([])
            for side in ax.spines.values():
                side.set_visible(False)
            if column == 0:
                ax.set_ylabel(("Polar map", "Residuals")[row], color=PAPER, fontsize=12)
    fig.savefig(
        OUT / "wrong-geometry.webp",
        dpi=130,
        pil_kwargs=dict(quality=88),
        bbox_inches="tight",
        facecolor=NIGHT,
        pad_inches=0.15,
    )


def main(folder):
    network = load_model()
    (OUT / "disks").mkdir(parents=True, exist_ok=True)

    def measure(name):
        image = open_continuum(str(Path(folder) / f"{name}_continuum.fits"))
        source, header = image["data"], image["header"]
        disk = measure_disk(source, header, network)
        return source, header, disk, {k: disk[k] for k in ("cx", "cy", "incl", "pa")}

    source, header, disk, place = measure("HD143006")
    products(run_measured_analysis(source, header, **place, rout=disk["rout"]), disk["rout"])
    for name, *look in VIEWS:
        source, header, disk, place = measure(name)
        before_and_after(name, source, header, disk, *look)
        if name == "AS209":
            wrong(source, header, place, DiskFrame(header, disk["cx"], disk["cy"]).scale)


if __name__ == "__main__":
    plt.rcParams["font.family"] = ["Noto Sans", "DejaVu Sans"]
    main(sys.argv[1])
