"""Scientific figures use the same product coordinate and unit descriptors as the GUI."""

from __future__ import annotations

import base64
import io

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import ListedColormap, Normalize
from matplotlib.patches import Ellipse

from disco.core.science import DiskFrame, sample_source


def _colormap(params):
    t = np.linspace(0, 1, 256)
    stretch = params.stretch
    if stretch == "log":
        t = np.log1p(9 * t) / np.log(10)
    elif stretch == "sqrt":
        t = np.sqrt(t)
    elif stretch == "square":
        t = t * t
    elif stretch == "power":
        t = (10**t - 1) / 9
    elif stretch == "gamma":
        t = t ** (1 / 2.2)
    elif stretch == "asinh":
        t = np.arcsinh(t / 0.1) / np.arcsinh(10)
    t = np.clip((t - getattr(params, "bias", 0.5)) * getattr(params, "contrast", 1) + 0.5, 0, 1)
    if getattr(params, "invert", False):
        t = 1 - t
    cmap = ListedColormap(plt.get_cmap(params.cmap)(t))
    cmap.set_bad(getattr(params, "nan_color", "#242a30"))
    return cmap


def _source_display(img):
    p = img.params
    frame = DiskFrame(
        img.header,
        p.get("cx", img.data.shape[1] / 2),
        p.get("cy", img.data.shape[0] / 2),
        p.get("incl", 0),
        p.get("pa", 0),
    )
    fov = p.get("fov_arcsec") or max(128 * frame.scale, 2.3 * p.get("rout", 1))
    n = min(1536, max(128, int(np.ceil(fov / frame.scale))))
    axis = (np.arange(n) - (n - 1) / 2) * (fov / n)
    west, north = np.meshgrid(axis, axis)
    x, y = frame.sky_to_pixels(-west, north)
    return (
        sample_source(img.data, x, y),
        [fov / 2, -fov / 2, -fov / 2, fov / 2],
        ("East offset [arcsec]", "North offset [arcsec]"),
    )


def gaussian_label(fit):
    count = len(fit.get("components") or [0])
    return "Gaussian + background" if count == 1 else f"{count} Gaussians + background"


def draw_product(ax, img, p):
    if p.type == "profile":
        profile = img.profile_data
        if not profile:
            raise ValueError("Deproject the image before exporting a radial profile.")
        x = np.asarray(profile["radius"], float)
        y = np.asarray(profile["native"], float)
        error = np.asarray(profile["native_error"], float)
        ax.plot(x, y, color="black", lw=1.3, label="Measured")
        ax.fill_between(x, y - error, y + error, color="gray", alpha=0.2, label="Estimated standard error")
        if profile.get("geometry_error"):
            moved = np.asarray(profile["geometry_error"], float)
            ax.fill_between(x, y - moved, y + moved, color="darkorange", alpha=0.25, label="Geometry error")
            ax.legend(fontsize=9)
        if img.fit and img.fit.get("status") == "success":
            ax.plot(x, np.asarray(img.fit["model"], float), color="crimson", label=gaussian_label(img.fit))
            ax.legend(fontsize=9)
        ax.set_xlabel("Radius [arcsec]")
        ax.set_ylabel(f"Intensity [{profile['native_unit']}]")
        ax.set_title(p.title or "Radial intensity")
        if getattr(p, "show_grid", False):
            ax.grid(alpha=0.25)
        return dict(min=float(np.nanmin(y)), max=float(np.nanmax(y)), unit=profile["native_unit"])
    if p.type == "data":
        data, extent, labels = _source_display(img)
        unit = str(img.header.get("BUNIT", "unknown"))
    else:
        if p.type not in img.results or p.type not in img.product_metadata:
            raise ValueError("Product unavailable. Run Deproject first.")
        data = img.results[p.type]
        meta = img.product_metadata[p.type]
        extent = []
        for axis, length in zip(meta["axes"], [data.shape[1], data.shape[0]]):
            extent.extend(
                [
                    axis["reference_value"] + (-0.5 - axis["reference_pixel"]) * axis["increment"],
                    axis["reference_value"] + (length - 0.5 - axis["reference_pixel"]) * axis["increment"],
                ]
            )
        labels = tuple(f"{axis['label']} [{axis['unit']}]" for axis in meta["axes"])
        unit = meta["unit"]
        # Products reach beyond the disk to fill wide panels; figures frame it.
        rout = ((img.analysis or {}).get("params") or {}).get("rout")
        if p.type != "polar" and rout:
            inside = [
                np.flatnonzero(
                    np.abs(axis["reference_value"] + (np.arange(n) - axis["reference_pixel"]) * axis["increment"])
                    <= 1.15 * rout
                )
                for axis, n in zip(meta["axes"], [data.shape[1], data.shape[0]])
            ]
            if all(len(i) > 1 for i in inside):
                (x0, x1), (y0, y1) = [(i[0], i[-1] + 1) for i in inside]
                data = data[y0:y1, x0:x1]
                extent = [
                    axis["reference_value"] + (edge - 0.5 - axis["reference_pixel"]) * axis["increment"]
                    for axis, edges in zip(meta["axes"], [(x0, x1), (y0, y1)])
                    for edge in edges
                ]
    finite = data[np.isfinite(data)]
    if not finite.size:
        raise ValueError("The product has no finite image coverage.")
    vmin = getattr(p, "vmin", None)
    vmax = getattr(p, "vmax", None)
    if p.type == "residuals" and vmin is None and vmax is None:
        bound = max(float(np.percentile(np.abs(finite), 99.5)), 1e-12)
        vmin, vmax = -bound, bound
    else:
        if vmin is None:
            vmin = float(finite.min())
        if vmax is None:
            vmax = float(np.percentile(finite, getattr(p, "vmax_percentile", None) or 99.9))
    if vmax <= vmin:
        vmax = vmin + 1e-10
    cmap = _colormap(p)
    image = ax.imshow(
        data,
        origin="lower",
        extent=extent,
        aspect="auto" if p.type == "polar" else "equal",
        cmap=cmap,
        norm=Normalize(vmin, vmax),
        interpolation="nearest",
    )
    if p.show_axes:
        ax.set_xlabel(labels[0])
        ax.set_ylabel(labels[1])
        ax.set_title(
            p.title
            or {
                "data": "Original",
                "deproj": "Deprojected",
                "polar": "Polar: 0° = +major, positive towards +minor",
                "model": "Axisymmetric model",
                "residuals": "Residuals",
            }.get(p.type, p.type)
        )
        if getattr(p, "show_grid", False):
            ax.grid(alpha=0.3, color="white")
    else:
        ax.axis("off")
    if p.show_colorbar:
        ax.figure.colorbar(image, ax=ax, fraction=0.046, pad=0.04).set_label(f"Intensity [{unit}]")
    if getattr(p, "contours", False):
        ax.contour(data, origin="lower", extent=extent, levels=p.contour_levels, colors="white", linewidths=0.6)
    if (
        p.type == "data"
        and p.show_axes
        and p.show_beam
        and float(img.header.get("BMAJ", 0)) > 0
        and float(img.header.get("BMIN", 0)) > 0
    ):
        x = extent[0] + 0.12 * (extent[1] - extent[0])
        y = extent[2] + 0.12 * (extent[3] - extent[2])
        ax.add_patch(
            Ellipse(
                (x, y),
                width=img.header["BMIN"] * 3600,
                height=img.header["BMAJ"] * 3600,
                angle=-float(img.header.get("BPA", 0)),
                facecolor="white",
                edgecolor="black",
            )
        )
    return dict(
        min=float(finite.min()), max=float(finite.max()), vmin_used=vmin, vmax_used=vmax, cmap_used=p.cmap, unit=unit
    )


def _encoded(fig, fmt, stats=None):
    fmt = fmt if fmt in ("png", "pdf", "svg") else "png"
    stream = io.BytesIO()
    fig.savefig(stream, format=fmt, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    mime = {"png": "image/png", "pdf": "application/pdf", "svg": "image/svg+xml"}[fmt]
    return dict(image=f"data:{mime};base64," + base64.b64encode(stream.getvalue()).decode(), format=fmt, stats=stats)


def render_scientific_plot(img_entry, params):
    fig, ax = plt.subplots(figsize=(10, 5) if params.type in ("polar", "profile") else (7, 7), dpi=params.dpi)
    try:
        stats = draw_product(ax, img_entry, params)
        return _encoded(fig, params.format, stats)
    except Exception:
        plt.close(fig)
        raise


def render_multi_panel(img_entry, panels, ncols=2, dpi=150, fmt="png", title=""):
    fig, axes = plt.subplots(
        int(np.ceil(len(panels) / max(1, ncols))),
        max(1, ncols),
        figsize=(6 * max(1, ncols), 5 * np.ceil(len(panels) / max(1, ncols))),
        dpi=dpi,
    )
    try:
        for i, ax in enumerate(np.atleast_1d(axes).ravel()):
            if i < len(panels):
                draw_product(ax, img_entry, panels[i])
            else:
                ax.axis("off")
        if title:
            fig.suptitle(title)
        fig.tight_layout()
        return _encoded(fig, fmt)
    except Exception:
        plt.close(fig)
        raise


def array_to_base64(data_array, cmap="magma", stretch_val=0.03):
    del stretch_val
    fig, ax = plt.subplots(figsize=(5, 5))
    ax.axis("off")
    ax.imshow(data_array, origin="lower", cmap=cmap)
    result = _encoded(fig, "png")
    return result["image"].split(",", 1)[1]
