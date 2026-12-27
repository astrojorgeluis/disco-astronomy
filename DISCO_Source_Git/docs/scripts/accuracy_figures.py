"""The figures of the Accuracy page, from the numbers that ``accuracy.py`` keeps."""

import re

import matplotlib
import numpy as np

matplotlib.use("agg")
import matplotlib.pyplot as plt
from accuracy import CASES, IMAGES, SIDE, STEP, case, load
from matplotlib.lines import Line2D
from matplotlib.patches import Ellipse

NIGHT, INK, SOFT, GRID = "#130d1f", "#ffffff", "#cfc6de", "#3a3150"
SURE, WARNED = "#9a6bf2", "#d97a1e"


def tidy(ax, title, x, y=None, grid="y"):
    ax.set_facecolor(NIGHT)
    ax.set_title(title, color=INK, fontsize=13, fontweight="bold", loc="left", pad=10)
    ax.set_xlabel(x, color=SOFT), ax.set_ylabel(y or "", color=SOFT)
    ax.tick_params(colors=SOFT, length=0), ax.grid(axis=grid, color=GRID, lw=0.7), ax.set_axisbelow(True)
    for side, spine in ax.spines.items():
        spine.set_visible(side == "bottom"), spine.set_color(GRID)


def keep(fig, name):
    IMAGES.mkdir(parents=True, exist_ok=True)
    fig.savefig(IMAGES / f"{name}.webp", dpi=130, bbox_inches="tight", facecolor=NIGHT, pad_inches=0.2, pil_kwargs=dict(quality=90))  # fmt: skip


def column(rows, key):
    return np.array([np.nan if r.get(key) is None else r[key] for r in rows], float)


def real(rows):
    fig, axes = plt.subplots(1, 3, figsize=(13, 4.3), facecolor=NIGHT, gridspec_kw=dict(wspace=0.24))
    ax = axes[0]
    ax.plot([0, 80], [0, 80], color=SOFT, lw=1, ls="--")
    ax.errorbar(column(rows, "incl"), column(rows, "found_incl"), column(rows, "error"), fmt="o", color=SURE, ms=8, mec=NIGHT, mew=1.2, elinewidth=1.5)  # fmt: skip
    for r in rows:
        if abs(r["incl"] - r["found_incl"]) > 4:
            above = r["found_incl"] > r["incl"]
            ax.annotate(r["name"], (r["incl"], r["found_incl"]), (-8 if above else 9, 6 if above else -12), textcoords="offset points", ha="right" if above else "left", color=SOFT)  # fmt: skip
    ax.text(75, 70, "equal", color=SOFT, fontsize=9, ha="left", va="top")
    ax.set(xlim=(0, 84), ylim=(0, 84), xticks=range(0, 81, 20), yticks=range(0, 81, 20))
    tidy(ax, "Inclination", "Published (°)", "DISCO (°)", "both")
    ax, tilt = axes[1], column(rows, "tilt")
    ax.hist(tilt, np.arange(0, 14.1, 1), color=SURE, edgecolor=NIGHT, lw=2)
    ax.axvline(np.median(tilt), color=INK, lw=1.5), ax.text(np.median(tilt) + 0.25, ax.get_ylim()[1] * 0.98, f"half are below {np.median(tilt):.1f}°", color=INK, va="top")  # fmt: skip
    worst = max(rows, key=lambda r: r["tilt"])
    ax.annotate(worst["name"], (worst["tilt"], 1), (0, 5), textcoords="offset points", ha="center", color=SOFT)
    tidy(ax, "Orientation", "Angle between the two disk planes (°)", "Disks")
    ax, jitter = axes[2], np.linspace(-0.22, 0.22, len(rows))
    for at, key in ((1, "size"), (0, "flux")):
        ax.scatter(100 * (column(rows, key) - 1), at + jitter, s=64, color=SURE, edgecolor=NIGHT, lw=1.2, zorder=3)
    ax.axvline(0, color=SOFT, lw=1, ls="--")
    ax.set(yticks=(0, 1), yticklabels=("Flux", "Radius\nR95"), ylim=(-0.6, 1.6), xlim=(-14, 14))
    tidy(ax, "Size and flux", "DISCO minus published (%)", None, "x")
    keep(fig, "dsharp")


def legend(fig, y=1.0):
    marks = [Line2D([], [], marker="o", ls="", ms=9, color=c, label=t) for c, t in ((SURE, "No warning"), (WARNED, "DISCO gave a warning"))]  # fmt: skip
    fig.legend(
        handles=marks, loc="lower center", bbox_to_anchor=(0.5, y), ncols=2, frameon=False, labelcolor=INK, fontsize=12
    )


def histograms(rows):
    """How large the errors are, on disks with a known answer."""
    warned = np.array([doubtful(r) for r in rows])
    fig, axes = plt.subplots(1, 3, figsize=(13, 4.1), facecolor=NIGHT, gridspec_kw=dict(wspace=0.2))
    panels = (
        ("Orientation", "Angle between the two planes (°)", column(rows, "tilt"), np.arange(0, 15.1, 1)),
        (
            "Radius R68",
            "DISCO minus true (%)",
            100 * (column(rows, "found_r68") / column(rows, "r68") - 1),
            np.arange(-30, 30.1, 4),
        ),  # fmt: skip
        (
            "Radius R90",
            "DISCO minus true (%)",
            100 * (column(rows, "found_r90") / column(rows, "r90") - 1),
            np.arange(-30, 30.1, 4),
        ),  # fmt: skip
    )
    for ax, (title, label, values, edges) in zip(axes, panels):
        values = np.clip(values, edges[0] + 1e-6, edges[-1] - 1e-6)
        ax.hist([values[~warned & np.isfinite(values)], values[warned & np.isfinite(values)]], edges, stacked=True, color=[SURE, WARNED], edgecolor=NIGHT, lw=1.5)  # fmt: skip
        tidy(ax, title, label, "Disks" if ax is axes[0] else None)
        ticks = [0, 3, 6, 9, 12, 15] if title == "Orientation" else [-30, -15, 0, 15, 30]
        names = [str(t).replace("-", "−") for t in ticks]
        names[-1] = f"≥{ticks[-1]}" if title == "Orientation" else "≥30"
        if ticks[0]:
            names[0] = "≤−30"
        ax.set_xticks(ticks, names)
    legend(fig)
    keep(fig, "histograms")


def doubtful(row):
    """Warned about the measurement. The note for disks almost edge-on is about their thickness."""
    return bool(re.sub(r"Seen almost edge-on[^.]*\.", "", row.get("warning") or "").strip())


def limits(rows):
    """How often the orientation is wrong by more than 5 degrees, and whether DISCO says so."""
    warned, tilt = np.array([doubtful(r) for r in rows]), column(rows, "tilt")
    fig, axes = plt.subplots(2, 2, figsize=(13, 7.4), facecolor=NIGHT, sharey=True, gridspec_kw=dict(wspace=0.06, hspace=0.42))  # fmt: skip
    panels = (
        ("beams", "Beams across the disk", [0, 2, 4, 8, 16, 99], ["under 2", "2–4", "4–8", "8–16", "over 16"]),
        ("snr", "Peak over noise", [5, 10, 20, 50, 150, 999], ["5–10", "10–20", "20–50", "50–150", "over 150"]),
        ("incl", "Inclination", [0, 20, 35, 50, 65, 90], ["0–20°", "20–35°", "35–50°", "50–65°", "65–85°"]),
        ("asymmetry", "Asymmetry", [-1, 0.01, 0.2, 0.35, 1], ["none", "5–20%", "20–35%", "35–50%"]),
    )
    for ax, (key, title, edges, names) in zip(axes.flat, panels):
        x, base = column(rows, key), 0
        groups = [(x >= low) & (x < high) & np.isfinite(tilt) for low, high in zip(edges, edges[1:])]
        for which, colour in ((~warned, SURE), (warned, WARNED)):
            share = np.array([100 * np.sum(g & which & (tilt > 5)) / g.sum() for g in groups])
            ax.bar(range(len(names)), share, 0.6, bottom=base, color=colour, edgecolor=NIGHT, lw=2)
            base = base + share
        for i, total in enumerate(base):
            ax.text(i, total + 1.5, f"{total:.0f}%", color=INK, ha="center", fontsize=11)
        ax.set_xticks(range(len(names)), names), ax.set_ylim(0, 75), ax.set_yticks([0, 25, 50, 75], ["0", "25%", "50%", "75%"])  # fmt: skip
        tidy(ax, title, "", "Disks wrong by over 5°" if ax in axes[:, 0] else None)
        print(title, [int(g.sum()) for g in groups], np.round(base))
    legend(fig, 0.94)
    keep(fig, "limits")


def difficult(rows):
    """The same disk in good and bad conditions."""
    fig, axes = plt.subplots(2, 3, figsize=(12, 9.2), facecolor=NIGHT, gridspec_kw=dict(wspace=0.05, hspace=0.3))
    half = SIDE * STEP / 2
    for ax, (name, about), row in zip(axes.flat, CASES, rows):
        image, _, _ = case(about)
        ax.imshow(np.arcsinh(image / 0.15), origin="lower", cmap="inferno", vmin=0, vmax=np.arcsinh(1 / 0.15), extent=(half, -half, -half, half))  # fmt: skip
        long = 2 * row["r90"] * 1.2
        # Matplotlib counts from the horizontal axis, here with East to the left.
        shape = lambda incl, pa, **look: ax.add_patch(Ellipse((0, 0), long, long * max(0.03, np.cos(np.radians(incl))), angle=90 - pa, fill=False, lw=2.2, **look))  # noqa: E731, B023  # fmt: skip
        (
            shape(about["incl"], about["pa"], color="white", ls="--"),
            shape(row["found_incl"], row["found_pa"], color="#5ce1e6"),
        )
        reach = {"Two beams across": 0.85, "Nearly edge-on and thick": 1.35}.get(name, 1.35)
        ax.set(xlim=(reach, -reach), ylim=(-reach, reach), xticks=[], yticks=[])
        for spine in ax.spines.values():
            spine.set_color(GRID)
        ax.set_title(name, color=INK, fontsize=13, fontweight="bold", loc="left", pad=8)
        ax.text(0, -0.05, f"{row['tilt']:.1f}° away" if row["tilt"] >= 0.1 else "less than 0.1° away", transform=ax.transAxes, color=INK, va="top", fontsize=12)  # fmt: skip
        ax.text(1, -0.05, "warned" if row.get("found_warning") else "no warning", transform=ax.transAxes, color=SOFT, va="top", ha="right", fontsize=12)  # fmt: skip
    lines = [Line2D([], [], color="white", ls="--", lw=2.2, label="True orientation"), Line2D([], [], color="#5ce1e6", lw=2.2, label="Measured by DISCO")]  # fmt: skip
    fig.legend(handles=lines, loc="lower center", bbox_to_anchor=(0.5, 0.93), ncols=2, frameon=False, labelcolor=INK, fontsize=12)  # fmt: skip
    keep(fig, "cases")


def report(rows):
    """The numbers that the page quotes."""
    warned, tilt, beams = np.array([doubtful(r) for r in rows]), column(rows, "tilt"), column(rows, "beams")
    print(len(rows), "disks,", int(np.isnan(tilt).sum()), "not found,", int(warned.sum()), "with a warning")
    for name, which in (("all", np.isfinite(tilt)), ("no warning", ~warned & np.isfinite(tilt)), ("warned", warned & np.isfinite(tilt)), ("over 3 beams", (beams > 3) & np.isfinite(tilt)), ("under 3 beams", (beams <= 3) & np.isfinite(tilt))):  # fmt: skip
        t = tilt[which]
        print(
            f"{name}: {which.sum()} median {np.median(t):.2f} p90 {np.percentile(t, 90):.1f} >5 {np.sum(t > 5)} >10 {np.sum(t > 10)}"
        )
    for key in ("r68", "r90"):
        ratio = column(rows, "found_" + key) / column(rows, key)
        for name, which in (("all", np.isfinite(ratio)), ("no warning", ~warned & np.isfinite(ratio))):
            print(key, name, which.sum(), np.round(np.percentile(ratio[which], [10, 50, 90]), 3), "off by more than 15%:", int(np.sum(abs(ratio[which] - 1) > 0.15)))  # fmt: skip
    print("silent and beyond 5:", [(r["incl"], round(r["beams"], 1), round(r["snr"]), r["asymmetry"], r["tilt"], r["error"]) for r, w in zip(rows, warned) if not w and (r.get("tilt") or 0) > 5])  # fmt: skip


def draw():
    plt.rcParams["font.family"] = ["Noto Sans", "DejaVu Sans"]
    rows = load("simulated-*.json")
    real(load("dsharp.json")), histograms(rows), limits(rows), difficult(load("cases.json")), report(rows)
