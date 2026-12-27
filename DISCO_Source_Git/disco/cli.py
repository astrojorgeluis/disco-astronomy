import os
import sys

os.environ["QT_QPA_PLATFORM"] = "offscreen"
import argparse
import csv
import re
import threading
import time
import warnings
from concurrent.futures import Future
from concurrent.futures import TimeoutError as Unanswered

import matplotlib
import numpy as np

matplotlib.use('Agg')
import astropy.units as u
import matplotlib.pyplot as plt
from astropy.coordinates import SkyCoord
from astropy.io import fits
from astropy.wcs import FITSFixedWarning

from disco import __version__
from disco.core.beams import smooth_image
from disco.core.cnn_inference import load_model
from disco.core.disk_measure import disk_radii, measure_disk
from disco.core.dust import KAPPA, TEMPERATURE, dust_mass, dust_mass_error
from disco.core.fits_io import default_rmin
from disco.core.fits_utils import (
    apply_proper_motion_correction,
    auto_detect_parameters,
    deconvolve_beams,
    extract_profile,
    find_center_robust,
    get_obs_epoch,
    icrs_to_pixel,
    make_gaussian_kernel_casa,
    normalize_flux_units,
    pixel_to_icrs,
    query_gaia_source,
    resolve_restfrq,
    save_debug_deproj_center,
)
from disco.core.science import (
    DiskFrame,
    add_flux_noise,
    background_noise,
    cumulative_apertures,
    fit_profile,
    geometry_error,
    unit_contract,
)
from disco.core.units import get_pixel_scale_arcsec, mjy_to_tb
from disco.report import HelpfulParser, Report, duration, plus_minus, two_figures

warnings.filterwarnings("ignore", category=FITSFixedWarning)

GAIA_TIMEOUT = 60


def in_background(function, *values):
    """Run a query in a thread that never keeps the program from ending."""
    future = Future()

    def work():
        try:
            future.set_result(function(*values))
        except Exception as exc:
            future.set_exception(exc)

    threading.Thread(target=work, daemon=True).start()
    return future


def discover_groups(base_dir, mode="file"):
    """Discover FITS groups under ``base_dir``.

    Parameters
    ----------
    mode : {"file", "dir", "name"}
        ``file`` — each FITS file is its own group (default; safest).
        ``dir`` — all FITS sitting directly in the same folder are one group
        (nested folders remain separate groups).
        ``name`` — legacy split on ``BandN`` / ``_Band6`` in the filename.
    """
    if mode not in ("file", "dir", "name"):
        raise ValueError(f"Unknown grouping mode: {mode!r}")

    groups = []
    for root, _, files in os.walk(os.path.abspath(os.path.expanduser(base_dir))):
        fits_files = sorted(os.path.join(root, f) for f in files if f.lower().endswith((".fits", ".fit")))
        if fits_files:
            groups.extend(group_files(root, fits_files, mode))
    return groups


def group_files(root, fits_files, mode="file"):
    """Groups of the files of one folder; see :func:`discover_groups`."""
    def stem(path):
        return os.path.splitext(os.path.basename(path))[0]

    if mode == "file":
        return [{"name": stem(f), "files": [f], "output_dir": os.path.join(root, stem(f))} for f in fits_files]
    if mode == "dir":
        label = os.path.basename(root.rstrip(os.sep)) or "group"
        return [{"name": label, "files": fits_files, "output_dir": os.path.join(root, label)}]
    grouped = {}
    for path in fits_files:
        parts = re.split(r'_?[Bb]and_?\d+', stem(path), maxsplit=1)
        grouped.setdefault(parts[0].rstrip('_') if parts[0] else stem(path), []).append(path)
    parent = os.path.basename(os.path.dirname(root))
    return [{
        "name": f"{parent}_{prefix}" if parent else prefix,
        "files": sorted(files),
        "output_dir": os.path.join(root, prefix),
    } for prefix, files in grouped.items()]


def resolve_geometry_ref(temp_data, ref):
    """Return the unique index in ``temp_data`` matching ``--ref``.

    ``ref`` may be a full path, a basename, or a unique substring of the
    filename. Raises ``ValueError`` if zero or more than one file matches.
    """
    ref_n = os.path.expanduser(str(ref)).strip()
    if not ref_n:
        raise ValueError("--ref is empty")
    ref_abs = os.path.abspath(ref_n)
    ref_base = os.path.basename(ref_n)
    exact, subst = [], []
    for i, item in enumerate(temp_data):
        fp = os.path.abspath(item.get("filepath") or item["filename"])
        fn = item["filename"]
        if fp == ref_abs or fn == ref_base:
            exact.append(i)
        elif ref_n.lower() in fn.lower() or ref_n.lower() in fp.lower():
            subst.append(i)
    hits = exact if exact else subst
    if len(hits) != 1:
        names = [t["filename"] for t in temp_data]
        raise ValueError(
            f"--ref {ref!r} matched {len(hits)} file(s) in this group "
            f"(need exactly 1). Files: {names}"
        )
    return hits[0]


def measure_flux(item, incl, pa, rout):
    """Flux inside growing ellipses, as measured in the interactive analysis."""
    frame = DiskFrame(item["header"], item["cx"], item["cy"], incl, pa)
    radius = np.arange(int(np.floor(rout / frame.scale)) + 1) * frame.scale
    flux = cumulative_apertures(item["data"], frame, radius, unit_contract(item["header"], frame.area))
    return add_flux_noise(flux, item["header"], frame, item["noise"])


def _number(value, spec):
    return "" if value is None or not np.isfinite(value) else format(value, spec)


FLUXCAL = 10.0  # percent, the uncertainty of the flux scale usual for ALMA
SUMMARY = "DISCO_summary.csv"
SUMMARY_COLUMNS = [
    "group", "filename", "method", "inclination_deg", "inclination_err", "pa_deg", "pa_err",
    "center_ra_deg", "center_dec_deg", "center_err_arcsec", "bmaj_arcsec", "bmin_arcsec", "bpa_deg", "snr",
    "rout_arcsec", "r68_arcsec", "r68_err", "r90_arcsec", "r90_err", "flux_jy", "flux_noise", "flux_err",
    "freq_ghz", "freq_source",
    "distance_pc", "distance_err", "distance_source", "r68_au", "r68_au_err", "r90_au", "r90_au_err",
    "dust_mass_mearth", "dust_mass_err", "dust_mass_cooler", "dust_mass_warmer",
    "dust_temperature_k", "dust_kappa_cm2_g", "warning", "file",
]  # fmt: skip


def undetected_row(group, item):
    """Summary of an image in which no disk was found: only what the file says."""
    return {
        **dict.fromkeys(SUMMARY_COLUMNS, ""), "group": group, "filename": item["filename"], "method": "not detected",
        "bmaj_arcsec": f"{item['bmaj']:.4f}", "bmin_arcsec": f"{item['bmin']:.4f}",
        "warning": "No emission stands out from the noise.", "file": os.path.abspath(item["filepath"]),
    }  # fmt: skip


def _degrees(value, error):
    return f"{value:.1f}°" + (f" ± {error:.1f}°" if error is not None else "")


def update_summary(path, rows):
    """One row per image. Rows of images that were not processed again are kept."""
    new = {row["file"]: {key: "" if value is None else value for key, value in row.items()} for row in rows}
    kept = []
    if os.path.exists(path):
        with open(path, newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames != SUMMARY_COLUMNS:
                raise ValueError(f"{path} has other columns. Rename or move it to write a new summary.")
            kept = [new.pop(row["file"], row) for row in reader]
    with open(path + ".tmp", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, SUMMARY_COLUMNS)
        writer.writeheader()
        writer.writerows([*kept, *new.values()])
    os.replace(path + ".tmp", path)


def parse_frequencies(values):
    """``--freq 225`` for every image, or ``--freq Band_6=225 --freq Band_8=405`` by file name."""
    parsed = []
    for value in values or []:
        name, _, number = value.rpartition("=")
        try:
            ghz = float(number)
        except ValueError:
            ghz = 0.0
        if not 1 <= ghz <= 20000:
            raise ValueError(f"--freq expects GHz or NAME=GHz, not {value!r}")
        parsed.append((name.lower(), ghz * 1e9))
    return parsed


def frequency_for(filename, frequencies):
    """The frequency given for an image, by the longest name found in its file name.

    Numbers match whole: ``Band_1`` is not found in ``Band_10``.
    """
    def found(name):
        before = r"(?<!\d)" if name[:1].isdigit() else ""
        after = r"(?!\d)" if name[-1:].isdigit() else ""
        return re.search(before + re.escape(name) + after, filename.lower())

    given = [(len(name), hz) for name, hz in frequencies if found(name)]
    return max(given, key=lambda item: item[0])[1] if given else None


def write_flux_csv(path, bands):
    """Intensity in image units and cumulative flux at every radius."""
    with open(path, mode="w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        header = []
        for label, d in bands.items():
            header += [f"R_{label}_arcsec", f"I_{label}_{d['unit']}", f"IErr_{label}_{d['unit']}", f"Flux_{label}_Jy",
                       f"IGeoErr_{label}_{d['unit']}"]
        writer.writerow(header)
        for i in range(max((len(d["r"]) for d in bands.values()), default=0)):
            row = []
            for d in bands.values():
                if i >= len(d["r"]):
                    row += [""] * 5
                    continue
                flux = d["flux"]["flux_jy"]
                row += [
                    f"{d['r'][i]:.6f}",
                    _number(d["native"][i], ".6e"),
                    _number(d["native_err"][i], ".6e"),
                    _number(flux[i], ".6e") if i < len(flux) else "",
                    _number(d["geometry_err"][i], ".6e") if d["geometry_err"] is not None else "",
                ]
            writer.writerow(row)


def write_gaussians_csv(path, bands):
    """Gaussian components of each profile; their number is found automatically."""
    with open(path, mode="w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow([
            "filename", "component", "kind", "unit", "amplitude", "amplitude_err", "peak_radius_arcsec",
            "peak_radius_err", "fwhm_arcsec", "fwhm_err", "background", "status",
        ])
        for d in bands.values():
            fit = d["fit"]
            if fit["status"] != "success":
                writer.writerow([d["filename"], *[""] * 10, fit["reason"]])
                continue
            for n, c in enumerate(fit["components"], 1):
                e = c["errors"]
                writer.writerow([
                    d["filename"], n, c["kind"], d["unit"],
                    _number(c["amplitude"], ".6e"), _number(e["amplitude"], ".2e"),
                    _number(c["peak_radius"], ".5f"), _number(e["peak_radius"], ".5f"),
                    _number(c["fwhm"], ".5f"), _number(e["fwhm"], ".5f"),
                    _number(fit["background"], ".6e"), "success",
                ])


def run_pipeline(files_to_process, group_name, output_dir, args, cnn_model, report=None):
    report = report or Report()
    count = len(files_to_process)
    report.heading(group_name, " · ".join(filter(None, [report.position, f"{count} images" if count > 1 else ""])))
    report.working("Reading the image and looking for the disk" if count == 1 else f"Reading {count} images and looking for the disk")
    frequencies = parse_frequencies(getattr(args, "freq", None))
    temp_data     = []
    unknown_frequency = []
    max_auto_rout = 0.0

    for filepath in files_to_process:
        filename = os.path.basename(filepath)
        try:
            with fits.open(filepath, memmap=True) as hdul:
                raw = None
                header = None
                for hdu in hdul:
                    if hdu.data is None:
                        continue
                    arr = np.squeeze(hdu.data)
                    while getattr(arr, "ndim", 0) > 2:
                        arr = arr[0]
                    if getattr(arr, "ndim", 0) == 2:
                        raw = arr
                        header = hdu.header
                        break
                if raw is None:
                    raise ValueError("No 2D image HDU found")
                raw = np.asarray(raw, dtype=np.float32)
                # Before blank pixels become zeros: those are not sky.
                try:
                    found = measure_disk(raw, header, cnn_model)
                except ValueError as exc:
                    found = None
                    report.warning(f"{filename}: the disk could not be measured ({exc})")
                # The noise and the image must be in the same units from here on.
                raw, header, unit_warns = normalize_flux_units(raw, header)
                for msg in unit_warns:
                    report.warning(f"{filename}: {msg}")

                _rf, rf_fallback, rf_src = resolve_restfrq(header)
                if rf_fallback:
                    given = frequency_for(filename, frequencies)
                    if given:
                        header["RESTFRQ"] = given
                        _rf, rf_fallback, rf_src = given, False, "--freq"
                if rf_fallback:
                    unknown_frequency.append(os.path.splitext(filename)[0])

                pixel_scale = get_pixel_scale_arcsec(header)
                if found:
                    cx, cy = found["cx"], found["cy"]
                    noise  = background_noise(raw, header, cx, cy, found["incl"], found["pa"], found["rout"])
                data = np.nan_to_num(raw, copy=False)
                raw = None
                if not found:
                    cx, cy = find_center_robust(data, pixel_scale, header)
                    noise  = None

                bmaj = header.get('BMAJ', 0) * 3600
                bmin = header.get('BMIN', 0) * 3600
                if found:
                    auto_rmin, auto_rout = default_rmin(header), found["rout"]
                else:
                    auto_rmin, auto_rout, bmaj = auto_detect_parameters(data, header, pixel_scale, cx, cy)
                max_auto_rout = max(max_auto_rout, auto_rout)

                temp_data.append({
                    "filename": filename, "filepath": filepath,
                    "data": data, "header": header,
                    "pixel_scale": pixel_scale, "cx": cx, "cy": cy,
                    "auto_rmin": auto_rmin, "auto_rout": auto_rout,
                    "bmaj": bmaj, "bmin": bmin,
                    "found": found, "noise": noise,
                    "obs_epoch": get_obs_epoch(header),
                    "freq": _rf, "freq_source": "assumed" if rf_fallback else rf_src,
                })
        except Exception as e:
            # Astropy adds advice for programmers after the reason.
            report.error(f"{filename} could not be read: {str(e).split(' If this is really')[0]}")
            report.failed += 1

    if unknown_frequency:
        report.warning(
            f"There is no frequency in the header of {', '.join(unknown_frequency)}. Brightness temperatures assume "
            "230 GHz, and there is no dust mass. Give it with --freq."
        )

    if not temp_data:
        report.rest()
        return []

    best_score   = -1
    best_img_idx = 0

    for i, item in enumerate(temp_data):
        d    = item["data"]
        edge = np.concatenate([d[:10, :].ravel(), d[-10:, :].ravel(),
                               d[:, :10].ravel(), d[:, -10:].ravel()]).astype(np.float64)
        rms  = np.nanstd(edge)
        if item["noise"]:
            # The border may be blank: the sky around the disk gives the real noise.
            rms = item["noise"]["stddev"]
        snr  = np.nanmax(d) / rms if rms > 0 else 0
        item["snr"] = snr

        bmaj_as  = item["bmaj"]
        bmin_as  = item["bmin"] if item["bmin"] > 0 else bmaj_as
        beam_area = bmaj_as * bmin_as
        score = snr / (beam_area ** 1.5) if beam_area > 0 and snr > 3.0 else 0.0
        if not item["found"]:
            score = min(score, 0.0)  # An image without a disk cannot give the geometry.

        if score > best_score:
            best_score   = score
            best_img_idx = i

    if getattr(args, "ref", None):
        try:
            best_img_idx = resolve_geometry_ref(temp_data, args.ref)
        except ValueError as e:
            report.error(str(e))
            report.failed += len(temp_data)
            report.rest()
            return []

    best_item    = temp_data[best_img_idx]
    unified_rout = args.rout if args.rout is not None else max_auto_rout
    final_rmin   = args.rmin if args.rmin > 0.0 else best_item["auto_rmin"]

    ref_ra, ref_dec = None, None
    star, gaia_problem, asked = None, None, None

    def gaia():
        """The star, waiting for the query the first time it is needed."""
        nonlocal star, gaia_problem, asked
        if asked is not None:
            try:
                star = asked.result(timeout=GAIA_TIMEOUT)
            except ConnectionError as exc:
                gaia_problem = str(exc)
            except Unanswered:
                gaia_problem = f"Gaia did not answer in {GAIA_TIMEOUT} s"
            asked = None
        return star

    def has_own_centre(item):
        own = item["found"]
        return bool(own) and own["method"] == "network" and own["incl_err"] < 6

    def place_on(ra, dec):
        """Centre the images that have no centre of their own on a position of the reference.

        Between bands the pointing can be off by more than the star moves, so the
        centre measured in each image comes first, and Gaia only fills in.
        """
        best_epoch = best_item.get("obs_epoch", None)
        for item in temp_data:
            if item is best_item or has_own_centre(item):
                continue
            try:
                apply_ra, apply_dec = ra, dec
                item_epoch = item.get("obs_epoch", None)
                if best_epoch is not None and item_epoch is not None and gaia():
                    dt_yr = item_epoch.jyear - best_epoch.jyear
                    apply_ra, apply_dec = apply_proper_motion_correction(ra, dec, star["pmra"], star["pmdec"], dt_yr)
                item["cx"], item["cy"] = icrs_to_pixel(item["header"], apply_ra, apply_dec)
            except Exception:
                pass

    ra_vals, dec_vals, snr_weights = [], [], []
    for item in temp_data:
        try:
            ra_i, dec_i = pixel_to_icrs(item["header"], item["cx"], item["cy"])
            ra_vals.append(ra_i)
            dec_vals.append(dec_i)
            snr_weights.append(max(item.get("snr", 1.0), 0.01))
        except Exception:
            pass

    if ra_vals:
        w = np.array(snr_weights, dtype=float)
        w /= w.sum()
        ra_rad = np.radians(ra_vals)
        ref_ra  = float(np.degrees(np.arctan2(
            np.sum(np.sin(ra_rad) * w),
            np.sum(np.cos(ra_rad) * w)
        )) % 360.0)
        ref_dec = float(np.sum(np.array(dec_vals) * w))

        if best_item["found"]:
            try:
                ref_ra, ref_dec = pixel_to_icrs(best_item["header"], best_item["cx"], best_item["cy"])
            except Exception:
                pass
        # Gaia may take long to answer: ask now and go on.
        asked = in_background(query_gaia_source, ref_ra, ref_dec)
        place_on(ref_ra, ref_dec)

    found = best_item["found"]
    forced = args.incl is not None and args.pa is not None
    if (args.incl is None) ^ (args.pa is None):
        report.warning("--incl and --pa only work together. The one you gave is ignored and both are measured.")
    if forced:
        master_incl, master_pa, err_incl, err_pa = args.incl, args.pa, None, None
    else:
        if found:
            incl, pa = found["incl"], found["pa"]
        else:
            report.warning(
                f"{best_item['filename']}: no emission stands out from the noise, so there is no disk to measure. "
                "Give --incl, --pa and --rout to extract its profile anyway."
            )
            report.empty += len(temp_data)
            report.rest()
            return [undetected_row(group_name, item) for item in temp_data] if args.csv == "on" else []

        master_incl, master_pa = float(incl), float(pa)

    if not forced and found and found["incl_err"] is not None:
        err_incl, err_pa = found["incl_err"], found["pa_err"]
    elif not forced:
        err_incl = err_pa = None  # The outline does not know its errors.

    # Images centred on their own: say how far that is from the position of the reference.
    for item in temp_data:
        if item is best_item or not has_own_centre(item) or ref_ra is None:
            continue
        try:
            x, y = icrs_to_pixel(item["header"], *pixel_to_icrs(best_item["header"], best_item["cx"], best_item["cy"]))
        except Exception:
            continue
        apart = np.hypot(item["cx"] - x, item["cy"] - y) * item["pixel_scale"]
        if apart > 0.3 * item["bmaj"]:
            report.note(
                f"{item['filename']}: the disk is {apart:.3f}\" from its position in "
                f"{best_item['filename']}. Each image is measured about its own centre."
            )

    # Every image in the common geometry, before any smoothing.
    for item in temp_data:
        item["radii"] = item["noise"] and disk_radii(
            item["data"], item["header"], item["cx"], item["cy"], master_incl, master_pa,
            item["auto_rout"], item["noise"],
        )
    if args.rout is None:
        reached = [item["radii"]["rout"] for item in temp_data if item["radii"]]
        unified_rout = max(max(reached, default=max_auto_rout), best_item["bmaj"] * 1.5)

    report.working("Asking Gaia for the star")
    distance, distance_err, distance_source = getattr(args, "distance", None), None, "--distance"
    if gaia() and distance is None:
        distance, distance_err = star["distance"], star["distance_err"]
    if getattr(args, "distance", None) is None:
        distance_source = "Gaia DR3 parallax" if distance else None

    several = len(temp_data) > 1
    report.row("Measured in" if several else "Image", best_item["filename"] if several else
               f"SNR {best_item['snr']:.1f}, beam {best_item['bmaj']:.3f}\"",
               note=f"SNR {best_item['snr']:.1f}, beam {best_item['bmaj']:.3f}\"" if several else "")  # fmt: skip
    given = "set by you" if forced else ""
    report.row("Inclination", _degrees(master_incl, err_incl), note=given)
    report.row("Position angle", _degrees(master_pa, err_pa), note=given)
    if not forced:
        report.row("Method", "DiscoNet" if found["method"] == "network" else "outline of the emission")
    size = best_item["radii"]
    if size and size["r90"]:
        def reach(key):
            radius, error = size[key], size[f"{key}_err"]
            text = f"{key.upper()} = {radius:.3f} ± {error:.3f}\""
            if distance:
                text += f"  =  {plus_minus(radius * distance, np.hypot(error * distance, radius * (distance_err or 0)))} au"
            return text

        report.row("Disk size", reach("r68"), reach("r90"), note="68% and 90% of the flux, without the beam")
    elif size:
        report.row("Disk size", "not measured", note="under three beams across")
    report.row("Outer radius", f"{unified_rout:.3f}\"", note="set by you" if args.rout is not None else "")
    report.row("Inner radius", f"{final_rmin:.3f}\"", note="set by you" if args.rmin > 0 else "from the beam")
    if ref_ra is not None:
        center_coord = SkyCoord(ra=ref_ra * u.deg, dec=ref_dec * u.deg, frame='icrs')
        report.row("Centre", f"{center_coord.ra.to_string(unit=u.hour, sep=':', precision=3)}  "
                   f"{center_coord.dec.to_string(sep=':', precision=2, alwayssign=True)}", note="ICRS")  # fmt: skip
    if star:
        report.row("Proper motion", f"{star['pmra']:.3f}, {star['pmdec']:.3f} mas/yr",
                   note=f"RA and Dec, Gaia star at {star['separation']:.2f}\"")  # fmt: skip
    elif gaia_problem:
        report.row("Proper motion", f"not checked, {gaia_problem}")
    elif ref_ra is not None:
        report.row("Proper motion", "unknown", note="no Gaia star within 3\"")
    if distance:
        report.row("Distance", f"{plus_minus(distance, distance_err)} pc", note=distance_source)
    elif star:
        report.row("Distance", "unknown", note="the Gaia parallax is not reliable, give it with --distance")
    if not forced and found["warning"]:
        report.warning(f"{best_item['filename']}: {found['warning']}")

    if args.debug == 'on':
        debug_dir = os.path.join(output_dir, "debug_pipeline")
        os.makedirs(debug_dir, exist_ok=True)
        out_png = os.path.join(debug_dir, f"{group_name}_debug_center_rout.png")
        save_debug_deproj_center(
            best_item["data"], best_item["cx"], best_item["cy"],
            master_incl, master_pa, unified_rout, best_item["pixel_scale"],
            out_png, title=f"{group_name} | i={master_incl:.1f} PA={master_pa:.1f}"
        )

    report.working("Measuring the flux" if args.csv == "on" else "Extracting the profile")
    # Flux is measured on the images as they are, before any smoothing.
    if args.csv == 'on':
        for img in temp_data:
            img["flux"] = measure_flux(img, master_incl, master_pa, unified_rout)
        fluxes, masses = [], []
        rows, tdust, kappa = [], getattr(args, "tdust", TEMPERATURE), getattr(args, "kappa", KAPPA)
        fluxcal = getattr(args, "fluxcal", FLUXCAL)
        for img in temp_data:
            header, radii = img["header"], img["radii"] or {}
            flux = img["flux"]["flux_jy"][-1] if img["flux"]["flux_jy"] else None
            noise = img["flux"]["flux_noise_jy"][-1] if flux and img["flux"].get("flux_noise_jy") else None
            flux_err = img["flux_err"] = np.hypot(noise, fluxcal / 100 * flux) if noise is not None else None
            name = os.path.splitext(img["filename"])[0]
            if flux and flux_err:
                fluxes.append((name, f"{plus_minus(flux * 1e3, flux_err * 1e3)} mJy",
                               f"noise {two_figures(noise * 1e3)} mJy, calibration {fluxcal:g}%"))  # fmt: skip
            known = img["freq_source"] != "assumed"
            mass = img["dust_mass"] = dust_mass(flux, distance, img["freq"], tdust, kappa) if known else None
            mass_err = img["dust_mass_err"] = dust_mass_error(mass, flux, flux_err, distance, distance_err)
            # The temperature is assumed: what the mass would be with others as likely.
            cooler, warmer = (dust_mass(flux, distance, img["freq"], tdust * k, kappa) if mass else None for k in (0.75, 1.5))
            if mass:
                masses.append((name, f"{plus_minus(mass, mass_err, '.3g')} Earth masses",
                               f"at {tdust:g} K, if optically thin; {cooler:.3g} at {tdust * 0.75:g} K, {warmer:.3g} at {tdust * 1.5:g} K"))
            try:
                ra, dec = pixel_to_icrs(header, img["cx"], img["cy"])
            except Exception:
                ra = dec = None
            own = img["found"] or {}
            rows.append({
                "group": group_name, "filename": img["filename"],
                "method": "forced" if forced else {"network": "DiscoNet", "outline": "outline"}[found["method"]],
                "inclination_deg": f"{master_incl:.3f}", "inclination_err": "" if forced else _number(err_incl, ".3f"),
                "pa_deg": f"{master_pa:.3f}", "pa_err": "" if forced else _number(err_pa, ".3f"),
                "center_ra_deg": _number(ra, ".8f"), "center_dec_deg": _number(dec, ".8f"),
                "center_err_arcsec": _number(own.get("centre_err"), ".4f") if has_own_centre(img) else "",
                "bmaj_arcsec": f"{img['bmaj']:.4f}", "bmin_arcsec": f"{img['bmin']:.4f}",
                "bpa_deg": _number(header.get("BPA"), ".2f"), "snr": f"{img['snr']:.1f}",
                "rout_arcsec": f"{unified_rout:.4f}",
                **{name: _number(radii.get(key), ".4f") for key, name in (
                    ("r68", "r68_arcsec"), ("r68_err", "r68_err"), ("r90", "r90_arcsec"), ("r90_err", "r90_err"))},
                "flux_jy": _number(flux, ".6e"), "flux_noise": _number(noise, ".2e"), "flux_err": _number(flux_err, ".2e"),
                "freq_ghz": f"{img['freq'] / 1e9:.4f}" if known else "", "freq_source": img["freq_source"] if known else "",
                "distance_pc": _number(distance, ".3f"), "distance_err": _number(distance_err, ".3f"),
                "distance_source": distance_source if distance else "",
                **{f"{key}_au": _number(radii[key] * distance, ".2f") if radii.get(key) and distance else ""
                   for key in ("r68", "r90")},
                **{f"{key}_au_err": _number(np.hypot(radii[f"{key}_err"] * distance, radii[key] * (distance_err or 0)), ".2f")
                   if radii.get(key) and distance else "" for key in ("r68", "r90")},
                "dust_mass_mearth": _number(mass, ".4g"), "dust_mass_err": _number(mass_err, ".2g"),
                "dust_mass_cooler": _number(cooler, ".4g"), "dust_mass_warmer": _number(warmer, ".4g"),
                "dust_temperature_k": f"{tdust:g}" if mass else "", "dust_kappa_cm2_g": f"{kappa:g}" if mass else "",
                "warning": own.get("warning"), "file": os.path.abspath(img["filepath"]),
            })
        report.per_image("Flux", fluxes, several)
        report.per_image("Dust mass", masses, several)

    # A single image has no other beam to match: smooth it only if asked to.
    if args.homobeam == 'on' and (len(temp_data) > 1 or args.beam is not None):
        try:
            if args.beam is not None:
                t_bmaj, t_bmin, t_bpa = args.beam, args.beam, 0.0
            else:
                max_bmaj = max(float(img["header"].get('BMAJ', 0)) for img in temp_data) * 3600.0
                t_bmaj, t_bmin, t_bpa = max_bmaj * 1.01, max_bmaj * 1.01, 0.0
        except Exception:
            t_bmaj, t_bmin, t_bpa = 0.0, 0.0, 0.0

        if t_bmaj > 0:
            report.working("Smoothing to the same beam" if several else "Smoothing to the beam you asked for")
            for img in temp_data:
                i_bmaj = img["header"].get('BMAJ', 0) * 3600.0
                i_bmin = img["header"].get('BMIN', 0) * 3600.0
                i_bpa  = img["header"].get('BPA', 0)

                if i_bmaj == 0 or i_bmin == 0 or (np.isclose(i_bmaj, t_bmaj) and np.isclose(i_bmin, t_bmin)):
                    continue

                bmaj_c, bmin_c, pa_c = deconvolve_beams(t_bmaj, t_bmin, t_bpa, i_bmaj, i_bmin, i_bpa)

                if bmaj_c is not None:
                    kernel = make_gaussian_kernel_casa(bmaj_c, bmin_c, pa_c, img["pixel_scale"])
                    scale_factor = (t_bmaj * t_bmin) / (i_bmaj * i_bmin)
                    img["data"] = smooth_image(img["data"], kernel, scale_factor)

                    img["header"]['BMAJ'] = t_bmaj / 3600.0
                    img["header"]['BMIN'] = t_bmin / 3600.0
                    img["header"]['BPA']  = t_bpa
                    if img["noise"]:
                        place = (img["cx"], img["cy"], master_incl, master_pa, unified_rout)
                        img["noise"] = background_noise(img["data"], img["header"], *place)
                    img["bmaj"] = t_bmaj
                    img["bmin"] = t_bmin

    plt.style.use('default')
    report.working("Drawing the profile" if args.csv != "on" else "Measuring the profile and its rings")
    fig, ax = plt.subplots(figsize=(10, 6), dpi=150)
    ax.set_facecolor('white')
    limit_plot = unified_rout

    def band_snr(item):
        d    = item["data"]
        edge = np.concatenate([d[:10, :].ravel(), d[-10:, :].ravel(),
                               d[:, :10].ravel(), d[:, -10:].ravel()]).astype(np.float64)
        rms  = np.nanstd(edge)
        return np.nanmax(d) / rms if rms > 0 else 0.0

    snr_map  = {img["filename"]: band_snr(img) for img in temp_data}
    csv_data = {}
    max_pts  = 0

    for img in sorted(temp_data, key=lambda x: snr_map[x["filename"]], reverse=True):

        lbl = img["filename"]
        m   = re.search(r'(Band_\d+)', lbl, re.IGNORECASE)
        if m:
            lbl = m.group(1).replace('_', ' ')

        r_arcsec, tb_prof, tb_err = extract_profile(
            img["data"], img["header"], master_incl, master_pa,
            img["pixel_scale"], img["cx"], img["cy"], limit_arcsec=limit_plot, noise=img["noise"],
        )

        limit_idx = min(np.searchsorted(r_arcsec, limit_plot), len(r_arcsec))
        r_plot    = r_arcsec[:limit_idx]
        y_plot    = tb_prof[:limit_idx]
        err_plot  = tb_err[:limit_idx]

        max_val = np.nanmax(y_plot)
        y_norm  = y_plot / max_val if max_val > 0 else y_plot
        e_norm  = err_plot / max_val if max_val > 0 else err_plot
        y_norm_clip = np.clip(y_norm, -0.05, 1.05)
        ax.plot(r_plot, y_norm_clip, lw=2.5, label=lbl)

        lbl_clean = lbl.replace(' ', '_')
        if lbl_clean in csv_data:
            # Two images of one band: name them by their files.
            lbl_clean = os.path.splitext(img["filename"])[0]
        factor = float(mjy_to_tb(np.array([1.0]), img["header"])[0])
        native, native_err = y_plot / factor, err_plot / factor
        moved = geometry_error(
            img["data"], img["header"], img["cx"], img["cy"], master_incl, master_pa, r_plot, native,
            err_incl, err_pa, (img.get("found") or {}).get("centre_err"),
        ) if args.csv == "on" and len(r_plot) else None
        csv_data[lbl_clean] = {
            'unit': re.sub(r'[^A-Za-z0-9]+', '_', str(img["header"].get("BUNIT", "") or "unknown")),
            'native': native,
            'native_err': native_err,
            'geometry_err': moved,
            'flux': img.get("flux"),
            'flux_err': img.get("flux_err"),
            'radii': img["radii"] or {},
            'fit': fit_profile(r_plot, native, 0.0, float(r_plot[-1]), 0, img["bmaj"], native_err)
            if args.csv == 'on' and len(r_plot) else None,
            'freq': img["freq"],
            'freq_source': img["freq_source"],
            'filename': img["filename"],
            'snr': snr_map[img["filename"]],
            'cx': img["cx"],
            'cy': img["cy"],
            'bmaj': img["bmaj"],
            'bmin': img.get("bmin", 0.0),
            'max_flux': max_val,
            'r': r_plot,
            'i_raw': y_plot,
            'e_raw': err_plot,
            'i_norm': y_norm_clip,
            'e_norm': e_norm
        }
        max_pts = max(max_pts, len(r_plot))

    report.working("Saving the results")
    ax.set_ylim(-0.05, 1.05)
    ax.set_xlim(0, limit_plot)
    ax.set_xlabel("r / arcsec", fontsize=12)
    ax.set_ylabel("Normalized Intensity", fontsize=12)
    ax.tick_params(direction='in', labelsize=10)
    ax.grid(True, which='both', color='gray', alpha=0.3, linestyle='--')
    ax.set_title(
        f"Radial Profiles — {group_name}\n"
        f"i = {_degrees(master_incl, err_incl)}   PA = {_degrees(master_pa, err_pa)}",
        fontweight='bold', fontsize=13
    )
    ax.legend(fontsize=10)

    os.makedirs(output_dir, exist_ok=True)
    output_png = os.path.join(output_dir, f"RP_{group_name}.PNG")
    plt.savefig(output_png, format='png', bbox_inches='tight', facecolor='white')
    plt.close(fig)

    if args.csv == 'on':
        try:
            ellipse_smaj = unified_rout
            ellipse_smin = unified_rout * np.cos(np.radians(master_incl))

            with open(os.path.join(output_dir, f"RP_{group_name}_global.csv"), mode='w', newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                writer.writerow(["parameter", "value", "uncertainty"])
                writer.writerow(["Rout_arcsec",         f"{unified_rout:.4f}",  ""])
                writer.writerow(["Rmin_arcsec",         f"{final_rmin:.4f}",   ""])
                writer.writerow(["Inclination_deg",     f"{master_incl:.3f}",  _number(err_incl, ".3f")])
                writer.writerow(["PA_deg",              f"{master_pa:.3f}",    _number(err_pa, ".3f")])
                writer.writerow(["Ellipse_smaj_arcsec", f"{ellipse_smaj:.4f}", ""])
                writer.writerow(["Ellipse_smin_arcsec", f"{ellipse_smin:.4f}", ""])
                if ref_ra is not None:
                    writer.writerow(["Center_RA_deg",  f"{ref_ra:.8f}",  ""])
                    writer.writerow(["Center_Dec_deg", f"{ref_dec:.8f}", ""])
                    if has_own_centre(best_item):
                        writer.writerow(["Center_err_arcsec", f"{best_item['found']['centre_err']:.4f}", ""])
                if star:
                    writer.writerow(["Gaia_pmRA_masyr",   f"{star['pmra']:.4f}",  ""])
                    writer.writerow(["Gaia_pmDec_masyr",  f"{star['pmdec']:.4f}", ""])
                    writer.writerow(["Gaia_match_arcsec", f"{star['separation']:.4f}",   ""])
                if distance:
                    writer.writerow(["Distance_pc", f"{distance:.3f}", _number(distance_err, ".3f")])

            with open(os.path.join(output_dir, f"RP_{group_name}_bands.csv"), mode='w', newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                writer.writerow(["filename", "snr", "cx_pix", "cy_pix", "bmaj_arcsec", "bmin_arcsec", "peak_Tb_K",
                                 "flux_Jy", "flux_err_Jy", "freq_GHz", "freq_source",
                                 "R68_arcsec", "R68_err", "R90_arcsec", "R90_err"])
                for d in csv_data.values():
                    writer.writerow([
                        d['filename'],
                        f"{d['snr']:.1f}",
                        f"{d['cx']:.2f}",
                        f"{d['cy']:.2f}",
                        f"{d['bmaj']:.4f}",
                        f"{d['bmin']:.4f}",
                        f"{d['max_flux']:.6e}",
                        _number(d['flux']['flux_jy'][-1], ".6e") if d['flux']['flux_jy'] else "",
                        _number(d['flux_err'], ".2e"),
                        f"{d['freq'] / 1e9:.4f}",
                        d['freq_source'],
                        *(_number(d['radii'].get(key), ".4f") for key in ("r68", "r68_err", "r90", "r90_err")),
                    ])

            write_flux_csv(os.path.join(output_dir, f"RP_{group_name}_flux.csv"), csv_data)
            write_gaussians_csv(os.path.join(output_dir, f"RP_{group_name}_gaussians.csv"), csv_data)

            with open(os.path.join(output_dir, f"RP_{group_name}_profile.csv"), mode='w', newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                header_row = []
                for lbl_clean in csv_data.keys():
                    header_row.extend([
                        f"R_{lbl_clean}_arcsec",
                        f"Tb_{lbl_clean}_K",
                        f"TbNorm_{lbl_clean}",
                        f"TbNormErr_{lbl_clean}"
                    ])
                writer.writerow(header_row)
                for i in range(max_pts):
                    row = []
                    for lbl_clean in csv_data.keys():
                        d = csv_data[lbl_clean]
                        if i < len(d['r']):
                            row.extend([
                                f"{d['r'][i]:.6f}",
                                f"{d['i_raw'][i]:.6e}",
                                f"{d['i_norm'][i]:.6f}",
                                f"{d['e_norm'][i]:.6f}"
                            ])
                        else:
                            row.extend(["", "", "", ""])
                    writer.writerow(row)
        except Exception as e:
            report.error(f"The tables could not be saved: {e}")

    for img in temp_data:
        radii = img["radii"] or {}
        flux = img["flux"]["flux_jy"][-1] if img.get("flux") and img["flux"]["flux_jy"] else None
        report.results.append([
            os.path.splitext(img["filename"])[0], plus_minus(master_incl, err_incl, ".1f"), plus_minus(master_pa, err_pa, ".1f"),
            f"{radii['r90']:.3f} ± {radii['r90_err']:.3f}" if radii.get("r90") else "",
            plus_minus(flux * 1e3, img["flux_err"] and img["flux_err"] * 1e3) if flux else "",
            plus_minus(img.get("dust_mass"), img.get("dust_mass_err"), ".3g"),
        ])

    report.row("Saved in", output_dir)
    report.rest()
    return rows if args.csv == 'on' else []


HELP = """\
Measure protoplanetary disks in continuum FITS images.

# Use
disco-start [images] [options]\tmeasure from the terminal
disco-start gui\topen the interface

# Images
(none)\tevery FITS file in this folder and below
AS209.fits  survey/\tfiles and folders
AS209  IMLup\tparts of a name, looked for in this folder
"""

EXAMPLES = """
# Examples
disco-start AS209.fits
disco-start survey/ --csv on
disco-start AS209/ --group dir --csv on --freq Band_6=225 --freq Band_8=405
disco-start AS209.fits --incl 35 --pa 86

Results go to a folder beside each image. The images are never changed.
Guide: https://astrojorgeluis.github.io/disco-astronomy/docs/cli/usage/
"""


def build_parser():
    """Each help text is what the option means and, after a tab, its value by default."""
    parser = HelpfulParser(prog="disco-start", description=HELP, epilog=EXAMPLES, add_help=False)
    parser.add_argument("identifier", nargs="*", help=argparse.SUPPRESS)

    geometry = parser.add_argument_group("Geometry")
    geometry.add_argument("--incl", type=float, metavar="DEG", help="inclination, together with --pa\tmeasured")
    geometry.add_argument("--pa", type=float, metavar="DEG", help="position angle, together with --incl\tmeasured")
    geometry.add_argument("--rout", type=float, metavar="ARCSEC", help="outer radius\tmeasured")
    geometry.add_argument("--rmin", type=float, default=0.0, metavar="ARCSEC", help="inner radius, only noted\tfrom the beam")

    several = parser.add_argument_group("Several images of one disk")
    several.add_argument("--group", choices=["file", "dir", "name"], default="file", metavar="HOW",
                         help="file: each image apart\tfile\ndir: those in one folder go together\n"
                              "name: those that differ in BandN go together")
    several.add_argument("--ref", metavar="IMAGE", help="the one that gives the orientation\tthe sharpest")
    several.add_argument("--homobeam", default="on", choices=["on", "off"], metavar="on|off", help="smooth them to one beam\ton")
    several.add_argument("--beam", type=float, metavar="ARCSEC", help="beam to smooth to, also a single image\tthe largest")

    physical = parser.add_argument_group("Flux and dust mass, with --csv on")
    physical.add_argument("--freq", action="append", metavar="GHZ", help="frequency, or NAME=GHZ for some images\tfrom the header")
    physical.add_argument("--distance", type=float, metavar="PC", help="distance\tfrom Gaia DR3")
    physical.add_argument("--fluxcal", type=float, default=FLUXCAL, metavar="PERCENT", help=f"error of the calibration\t{FLUXCAL:g}")
    physical.add_argument("--tdust", type=float, default=TEMPERATURE, metavar="K", help=f"dust temperature\t{TEMPERATURE:g}")
    physical.add_argument("--kappa", type=float, default=KAPPA, metavar="CM2/G", help=f"dust opacity at 230 GHz\t{KAPPA:g}")

    output = parser.add_argument_group("Output")
    output.add_argument("--csv", default="off", choices=["on", "off"], metavar="on|off", help="write the tables\toff")
    output.add_argument("--debug", default="off", choices=["on", "off"], metavar="on|off", help="save an image of the fit\toff")
    output.add_argument("-y", "--yes", action="store_true", help="start without asking")
    output.add_argument("--version", action="version", version=f"DISCO {__version__}", help="show the version")
    output.add_argument("-h", "--help", action="help", help="show this help")
    return parser


def main():
    parser = build_parser()
    args = parser.parse_args()
    try:
        parse_frequencies(args.freq)
    except ValueError as exc:
        parser.error(str(exc))
    if not 0 <= args.fluxcal <= 100:
        parser.error("--fluxcal must be between 0 and 100")
    for name in ("distance", "tdust", "kappa"):
        value = getattr(args, name)
        if value is not None and not (np.isfinite(value) and value > 0):
            parser.error(f"--{name} must be positive")

    report = Report()
    if not args.yes and not sys.stdin.isatty():
        report.error("There is nobody to ask here. Add --yes to start without a question.")
        sys.exit(1)
    try:
        measure(args, report)
    except (KeyboardInterrupt, EOFError):
        report.rest()
        report.say("", "Stopped. The disks already finished are saved.")
        sys.exit(130)


def choose_groups(args, report):
    """Groups of images named in the command, or all those of the current folder."""
    direct_groups = []
    name_ids = []
    given = {}  # Files named one by one, by folder: the shell expands patterns to them.
    if args.identifier:
        for ident in args.identifier:
            ident = ident.strip(",")
            abs_ident = os.path.abspath(os.path.expanduser(ident))
            if os.path.isfile(abs_ident) and abs_ident.lower().endswith((".fits", ".fit")):
                given.setdefault(os.path.dirname(abs_ident), []).append(abs_ident)
            elif os.path.isdir(abs_ident):
                found = discover_groups(abs_ident, mode=args.group)
                if found:
                    direct_groups.extend(found)
                else:
                    report.warning(f"There are no FITS files in {abs_ident}")
            else:
                name_ids.append(ident)
        for root, files in given.items():
            direct_groups.extend(group_files(root, sorted(set(files)), args.group))

    if direct_groups and not name_ids:
        groups = direct_groups
    else:
        base_dir = os.getcwd()
        all_groups = discover_groups(base_dir, mode=args.group)
        if not all_groups and not direct_groups:
            report.error(f"There are no FITS files in {base_dir} or below.")
            sys.exit(1)

        groups = list(direct_groups)
        if name_ids:
            for g in all_groups:
                path_parts_lower = [p.lower() for p in g['output_dir'].replace('\\', '/').split('/')]
                out_lower = g['output_dir'].replace('\\', '/').lower()
                if any(ident.lower() in path_parts_lower or ident.lower() in out_lower for ident in name_ids):
                    groups.append(g)
                else:
                    matched_files = [
                        f for f in g['files']
                        if any(ident.lower() in os.path.basename(f).lower() for ident in name_ids)
                    ]
                    if matched_files:
                        groups.append({
                            "name": g['name'],
                            "files": matched_files,
                            "output_dir": g['output_dir']
                        })
            if not groups:
                report.error(f"No FITS file in {base_dir} or below matches {', '.join(name_ids)}.")
                sys.exit(1)
        elif not groups:
            groups = all_groups

    return groups


def measure(args, report):
    """Ask, measure every group and end with a table."""
    report.say("", *report.title(), "")
    report.working("Looking for FITS images")
    try:
        groups = choose_groups(args, report)
    finally:
        report.rest()

    images = sum(len(group["files"]) for group in groups)
    report.row("To measure", f"{images} image{'s' * (images > 1)}" + (f" in {len(groups)} group{'s' * (len(groups) > 1)}" if len(groups) < images else ""))
    names = [group["name"] for group in groups[:8]]
    report.row("", *names, *([f"and {len(groups) - 8} more"] if len(groups) > 8 else []))
    report.row("Results", "in a folder beside each image")
    if args.csv == "on":
        report.row("Table", os.path.abspath(SUMMARY))
    if not args.yes:
        report.say("")
        if input("  Start? [y/N] ").strip().lower() not in ("y", "yes"):
            report.say("Nothing was done.")
            return

    cnn_model = None
    report.working("Loading DiscoNet")
    try:
        cnn_model = load_model()
        problem = "" if cnn_model else "its file is missing"
    except Exception as e:
        problem = str(e)
    if problem:
        report.warning(f"DiscoNet is not available ({problem}). The outline of each disk is used instead.")

    started, summarised = time.monotonic(), 0
    for n, group in enumerate(groups, 1):
        report.position = f"{n} of {len(groups)}" if len(groups) > 1 else ""
        try:
            rows = run_pipeline(group["files"], group["name"], group["output_dir"], args, cnn_model, report)
        except Exception as e:
            report.rest()
            report.error(f"{group['name']} could not be measured: {e}")
            report.failed += len(group["files"])
            continue
        if rows:
            # After every group, so that an interrupted run keeps what it measured.
            try:
                update_summary(SUMMARY, rows)
                summarised += len(rows)
            except (OSError, ValueError) as e:
                report.error(f"{SUMMARY} was not updated: {e}")

    measured = len(report.results)
    if measured > 1:
        report.heading("Summary")
        report.table(["Image", "Incl. (°)", "PA (°)", "R90 (\")", "Flux (mJy)", "Dust (Earth)"], report.results)
    counts = [f"{measured} image{'s' * (measured != 1)} measured"]
    if report.empty:
        counts.append(f"{report.empty} without a disk")
    if report.failed:
        counts.append(f"{report.failed} with an error")
    report.say("", f"{', '.join(counts)}, in {duration(time.monotonic() - started)}.")
    if summarised:
        report.say(f"Table: {os.path.abspath(SUMMARY)}")
    elif measured and args.csv == "off":
        report.say(report.style("Add --csv on to also get the flux, the rings, the dust mass and the tables.", "2"))
    report.say("")


if __name__ == "__main__":
    main()
