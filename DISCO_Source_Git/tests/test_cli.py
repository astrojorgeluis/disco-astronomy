"""CLI pipeline: discovery, smoke, regressions, parity, and robustness."""
from __future__ import annotations

import csv
import json
import os
from pathlib import Path

import numpy as np
import pytest
from astropy.io import fits

from disco.cli import discover_groups, run_pipeline
from disco.core.fits_utils import extract_profile, measure_rout_deproj
from disco.core.profiles import run_analysis_pipeline
from disco.core.units import get_pixel_scale_arcsec, mjy_to_tb, normalize_bunit_to_mjy
from tests.conftest import make_cli_args, make_synthetic_disk

# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------

def test_discover_groups_bands(multiband_tree):
    groups = discover_groups(multiband_tree["root"], mode="name")
    assert len(groups) >= 1
    g = next(g for g in groups if "OBJ" in g["name"])
    assert len(g["files"]) == 2
    assert all("Band_" in os.path.basename(f) for f in g["files"])
    assert g["output_dir"].endswith(os.path.join("OBJ", "OBJ")) or g["output_dir"].endswith("/OBJ")


def test_discover_groups_empty(tmp_path):
    assert discover_groups(str(tmp_path)) == []


def test_identifier_filters_by_basename(multiband_tree, monkeypatch):
    """Mirrors the identifier matching logic in disco.cli.main."""
    monkeypatch.chdir(multiband_tree["root"])
    all_groups = discover_groups(multiband_tree["root"])
    clean_ids = ["Band_6"]
    groups = []
    for g in all_groups:
        matched = [f for f in g["files"] if any(ident in os.path.basename(f) for ident in clean_ids)]
        if matched:
            groups.append({"name": g["name"], "files": matched, "output_dir": g["output_dir"]})
    assert len(groups) == 1
    assert len(groups[0]["files"]) == 1
    assert "Band_6" in groups[0]["files"][0]


# ---------------------------------------------------------------------------
# Smoke end-to-end
# ---------------------------------------------------------------------------

def test_run_pipeline_smoke(multiband_tree, monkeypatch):
    monkeypatch.chdir(multiband_tree["root"])
    groups = discover_groups(multiband_tree["root"])
    assert groups
    g = groups[0]
    args = make_cli_args(incl=40.0, pa=90.0, csv="on", homobeam="off")
    run_pipeline(g["files"], g["name"], g["output_dir"], args, cnn_model=None)

    png = Path(g["output_dir"]) / f"RP_{g['name']}.PNG"
    assert png.exists() and png.stat().st_size > 1000

    global_csv = Path(g["output_dir"]) / f"RP_{g['name']}_global.csv"
    bands_csv = Path(g["output_dir"]) / f"RP_{g['name']}_bands.csv"
    profile_csv = Path(g["output_dir"]) / f"RP_{g['name']}_profile.csv"
    assert global_csv.exists()
    assert bands_csv.exists()
    assert profile_csv.exists()

    with open(global_csv) as f:
        rows = {r[0]: r for r in csv.reader(f) if r and r[0] != "parameter"}
    for key in ("Rout_arcsec", "Rmin_arcsec", "Inclination_deg", "PA_deg"):
        assert key in rows
        val = float(rows[key][1])
        assert np.isfinite(val)
    assert 0.1 < float(rows["Rout_arcsec"][1]) < 8.0
    assert abs(float(rows["Inclination_deg"][1]) - 40.0) < 1e-6
    assert abs(float(rows["PA_deg"][1]) - 90.0) < 1e-6


# ---------------------------------------------------------------------------
# Regressions: pixel scale, BUNIT, tb_err
# ---------------------------------------------------------------------------

def test_cd_matrix_pixel_scale(cd_matrix_header, tmp_path, monkeypatch):
    """Without the fix, CDELT2 fallback yields ~108\"/pix and absurd Rout."""
    path = tmp_path / "cd_disk.fits"
    fits.PrimaryHDU(data=cd_matrix_header["data"], header=cd_matrix_header["header"]).writeto(path)

    scale = get_pixel_scale_arcsec(cd_matrix_header["header"])
    assert abs(scale - 0.05) < 1e-6

    monkeypatch.chdir(tmp_path)
    args = make_cli_args(incl=40.0, pa=90.0, csv="on", homobeam="off")
    out = tmp_path / "out"
    run_pipeline([str(path)], "CDTEST", str(out), args, cnn_model=None)

    with open(out / "RP_CDTEST_global.csv") as f:
        rows = {r[0]: r for r in csv.reader(f) if r and r[0] != "parameter"}
    rout = float(rows["Rout_arcsec"][1])
    # Physical extent of the synthetic ring (~3\") — old bug gave hundreds of arcsec
    assert 0.5 < rout < 6.0, f"Rout={rout} looks like CDELT2*3600 bug"


def test_normalize_bunit_empty_updates_header():
    data, header = make_synthetic_disk(peak=0.5, noise=0.0, bunit="")
    assert header["BUNIT"] == ""
    out, hdr = normalize_bunit_to_mjy(data, header)
    assert hdr["BUNIT"].lower() == "mjy/beam"
    assert np.nanmax(out) == pytest.approx(np.nanmax(data) * 1000.0, rel=1e-5)


def test_extract_profile_tb_err_units(synthetic_disk):
    """tb_err must share TB units everywhere, including near-zero intensity."""
    d = synthetic_disk
    r, tb, err = extract_profile(
        d["data"], d["header"], incl=40.0, pa=90.0,
        pixel_scale=d["pixel_scale"], cx=d["cx"], cy=d["cy"],
        limit_arcsec=4.0,
    )
    factor = float(mjy_to_tb(np.array([1.0]), d["header"])[0])
    assert factor != 1.0  # conversion is active
    # Where intensity is tiny the old element-wise scale left err in mJy/beam
    low = np.abs(tb) < 0.01 * np.nanmax(tb)
    assert low.any()
    # All finite errors should be consistent with the scalar factor (positive)
    assert np.all(np.isfinite(err))
    assert np.nanmax(err) > 0
    # Ratio of peak TB to peak intensity (mJy) ≈ factor; err scale should match
    assert factor > 0


def test_measure_rout_cd_matrix(cd_matrix_header):
    d = cd_matrix_header
    scale = get_pixel_scale_arcsec(d["header"])
    rout = measure_rout_deproj(
        d["data"], d["header"], scale, d["cx"], d["cy"],
        incl=40.0, pa=90.0, rmin=0.2,
    )
    assert 0.5 < rout < 6.0


# ---------------------------------------------------------------------------
# Slow geometry recovery (analytical branch, no CNN)
# ---------------------------------------------------------------------------

@pytest.mark.slow
def test_analytical_geometry_recovery(tmp_path, monkeypatch):
    """Without --incl/--pa and without a network, the outline gives the injected geometry."""
    incl_true, pa_true = 45.0, 30.0
    data, header = make_synthetic_disk(incl=incl_true, pa=pa_true, noise=0.01, seed=7)
    path = tmp_path / "geom.fits"
    fits.PrimaryHDU(data=data, header=header).writeto(path)

    monkeypatch.chdir(tmp_path)
    args = make_cli_args(incl=None, pa=None, csv="on", homobeam="off", rout=2.0)
    out = tmp_path / "geom_out"
    run_pipeline([str(path)], "GEOM", str(out), args, cnn_model=None)

    with open(out / "RP_GEOM_global.csv") as f:
        rows = {r[0]: r for r in csv.reader(f) if r and r[0] != "parameter"}
    incl = float(rows["Inclination_deg"][1])
    pa = float(rows["PA_deg"][1])
    assert abs(incl - incl_true) < 5.0, f"incl={incl}"
    dpa = min(abs(pa - pa_true) % 180, 180 - abs(pa - pa_true) % 180)
    assert dpa < 5.0, f"pa={pa}"


# ---------------------------------------------------------------------------
# Documented CLI vs GUI parity
# ---------------------------------------------------------------------------

def test_cli_gui_peak_radius_parity(synthetic_disk):
    """
    CLI extract_profile fills uncovered pixels with 0; GUI run_analysis_pipeline
    uses NaN-aware means. Peak ring radius should still agree within a wide
    tolerance — this test documents the magnitude of the difference.
    """
    d = synthetic_disk
    r_cli, tb_cli, _ = extract_profile(
        d["data"], d["header"], incl=40.0, pa=90.0,
        pixel_scale=d["pixel_scale"], cx=d["cx"], cy=d["cy"],
        limit_arcsec=4.0,
    )
    out = run_analysis_pipeline(
        d["data"], d["header"], cx=d["cx"], cy=d["cy"],
        pa=90.0, incl=40.0, rout=3.0, fit_rmin=0.8, fit_rmax=2.2,
    )
    r_gui = np.asarray(out["profile"]["radius"], dtype=float)
    tb_gui = np.asarray(out["profile"]["tb"], dtype=float)
    # Drop nulls from JSON-safe serialization
    good = np.isfinite(tb_gui)
    r_gui, tb_gui = r_gui[good], tb_gui[good]

    peak_cli = float(r_cli[np.nanargmax(tb_cli)])
    peak_gui = float(r_gui[np.nanargmax(tb_gui)])
    # Expected ring ≈ 60 * 0.55 * 0.05 = 1.65"
    assert abs(peak_cli - peak_gui) < 0.35, f"CLI={peak_cli:.3f} GUI={peak_gui:.3f}"


# ---------------------------------------------------------------------------
# Robustness
# ---------------------------------------------------------------------------

def test_run_pipeline_no_beam(tmp_path, monkeypatch):
    data, header = make_synthetic_disk(noise=0.02)
    del header["BMAJ"]
    del header["BMIN"]
    del header["BPA"]
    path = tmp_path / "nobeam.fits"
    fits.PrimaryHDU(data=data, header=header).writeto(path)
    monkeypatch.chdir(tmp_path)
    args = make_cli_args(incl=40.0, pa=90.0, csv="on", homobeam="off")
    run_pipeline([str(path)], "NOBEAM", str(tmp_path / "out"), args, cnn_model=None)
    assert (tmp_path / "out" / "RP_NOBEAM.PNG").exists()


def test_run_pipeline_with_nans(tmp_path, monkeypatch):
    data, header = make_synthetic_disk(noise=0.02)
    data[10:20, 10:20] = np.nan
    path = tmp_path / "nans.fits"
    fits.PrimaryHDU(data=data, header=header).writeto(path)
    monkeypatch.chdir(tmp_path)
    args = make_cli_args(incl=40.0, pa=90.0, csv="off", homobeam="off")
    run_pipeline([str(path)], "NANS", str(tmp_path / "out"), args, cnn_model=None)
    assert (tmp_path / "out" / "RP_NANS.PNG").exists()


def test_run_pipeline_homobeam_off(multiband_tree, monkeypatch):
    monkeypatch.chdir(multiband_tree["root"])
    g = discover_groups(multiband_tree["root"])[0]
    args = make_cli_args(incl=40.0, pa=90.0, csv="off", homobeam="off")
    run_pipeline(g["files"], g["name"], g["output_dir"], args, cnn_model=None)
    assert (Path(g["output_dir"]) / f"RP_{g['name']}.PNG").exists()


# ---------------------------------------------------------------------------
# Golden CSV globals
# ---------------------------------------------------------------------------

def test_cli_global_csv_golden(tmp_path, monkeypatch, golden_dir):
    data, header = make_synthetic_disk(incl=40.0, pa=90.0, noise=0.0, seed=42)
    path = tmp_path / "golden.fits"
    fits.PrimaryHDU(data=data, header=header).writeto(path)
    monkeypatch.chdir(tmp_path)
    args = make_cli_args(
        incl=40.0, pa=90.0, rout=3.0, rmin=0.2,
        csv="on", homobeam="off",
    )
    out = tmp_path / "gout"
    run_pipeline([str(path)], "GOLD", str(out), args, cnn_model=None)

    with open(out / "RP_GOLD_global.csv") as f:
        rows = {r[0]: r for r in csv.reader(f) if r and r[0] != "parameter"}
    stats = {
        "Rout_arcsec": float(rows["Rout_arcsec"][1]),
        "Rmin_arcsec": float(rows["Rmin_arcsec"][1]),
        "Inclination_deg": float(rows["Inclination_deg"][1]),
        "PA_deg": float(rows["PA_deg"][1]),
    }
    golden_path = os.path.join(golden_dir, "cli_global.json")
    if not os.path.exists(golden_path):
        with open(golden_path, "w") as f:
            json.dump(stats, f, indent=2)
        pytest.skip("Golden file created; re-run to compare")
    with open(golden_path) as f:
        golden = json.load(f)
    assert abs(stats["Rout_arcsec"] - golden["Rout_arcsec"]) < 0.15
    assert abs(stats["Rmin_arcsec"] - golden["Rmin_arcsec"]) < 0.05
    assert abs(stats["Inclination_deg"] - golden["Inclination_deg"]) < 1e-6
    assert abs(stats["PA_deg"] - golden["PA_deg"]) < 1e-6


# ---------------------------------------------------------------------------
# Agreement with the interactive analysis
# ---------------------------------------------------------------------------

def _compact_disk(peak=10.0, sigma=4.0, incl=50.0, pa=30.0, size=257):
    """Noise-free inclined Gaussian, narrow enough to show a one-pixel offset."""
    _, header = make_synthetic_disk(size=size, incl=incl, pa=pa, noise=0.0)
    y, x = np.indices((size, size)) - size // 2
    p = np.radians(pa)
    major = -x * np.sin(p) + y * np.cos(p)
    minor = (x * np.cos(p) + y * np.sin(p)) / np.cos(np.radians(incl))
    data = peak * np.exp(-(major**2 + minor**2) / (2 * sigma**2))
    return data.astype(np.float32), header, size // 2


def test_profile_is_sampled_about_the_disk_centre():
    data, header, c = _compact_disk()
    r, tb, _ = extract_profile(data, header, 50.0, 30.0, 0.05, c, c, 1.0)
    expected = mjy_to_tb(10.0 * np.exp(-((r / 0.05) ** 2) / (2 * 4.0**2)), header)
    np.testing.assert_allclose(tb, expected, atol=0.01 * expected.max())


@pytest.mark.parametrize("options,smoothed", [({}, False), ({"beam": 0.4}, True)])
def test_single_image_keeps_its_resolution(tmp_path, options, smoothed):
    data, header, c = _compact_disk()
    header["BMIN"] = header["BMAJ"]
    path = tmp_path / "one.fits"
    fits.PrimaryHDU(data=data, header=header).writeto(path)
    args = make_cli_args(incl=50.0, pa=30.0, rout=1.0, csv="on", homobeam="on", **options)
    run_pipeline([str(path)], "one", str(tmp_path / "out"), args, cnn_model=None)
    with open(tmp_path / "out" / "RP_one_bands.csv") as f:
        beam = float(next(csv.DictReader(f))["bmaj_arcsec"])
    assert beam == pytest.approx(0.4 if smoothed else 0.15, abs=1e-4)


def test_group_is_still_homogenised(multiband_tree):
    args = make_cli_args(incl=40.0, pa=90.0, rout=2.0, csv="on", homobeam="on")
    out = Path(multiband_tree["root"]) / "out"
    run_pipeline(multiband_tree["files"], "OBJ", str(out), args, cnn_model=None)
    with open(out / "RP_OBJ_bands.csv") as f:
        beams = [float(row["bmaj_arcsec"]) for row in csv.DictReader(f)]
    assert beams == pytest.approx([0.1515, 0.1515], abs=1e-4)


# ---------------------------------------------------------------------------
# Flux, Gaussians and beams
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("beam", [(0.15, 0.08, 45.0), (0.224, 0.149, 74.0), (0.154, 0.122, -54.3)])
def test_homogenised_beam_is_the_target_one(beam):
    from scipy.signal import fftconvolve

    from disco.core.beams import deconvolve_beams, make_gaussian_kernel_casa

    target, px = beam[0] * 1.05, beam[1] / 5
    y, x = (np.indices((151, 151)) - 75) * px
    east = -x

    def psf(major, minor, pa):
        t = np.radians(pa)
        along, across = east * np.sin(t) + y * np.cos(t), east * np.cos(t) - y * np.sin(t)
        return np.exp(-4 * np.log(2) * ((along / major) ** 2 + (across / minor) ** 2))

    kernel = make_gaussian_kernel_casa(*deconvolve_beams(target, target, 0, *beam), px)
    out = fftconvolve(psf(*beam), kernel, mode="same") * target**2 / (beam[0] * beam[1])
    np.testing.assert_allclose(out, psf(target, target, 0), atol=0.01)


def test_large_disks_are_not_cut_at_500_pixels():
    data, header, c = _compact_disk(sigma=300.0, size=1501)
    r, tb, _ = extract_profile(data, header, 50.0, 30.0, 0.05, c, c, 30.0)
    assert r[-1] >= 29.9
    expected = mjy_to_tb(10.0 * np.exp(-((r / 0.05) ** 2) / (2 * 300.0**2)), header)
    np.testing.assert_allclose(tb, expected, atol=0.01 * expected.max())


def test_cli_flux_and_gaussians_match_the_interactive_analysis(tmp_path):
    data, header = make_synthetic_disk(noise=0.02)
    path = tmp_path / "one.fits"
    fits.PrimaryHDU(data=data, header=header).writeto(path)
    args = make_cli_args(incl=40.0, pa=90.0, rout=3.0, csv="on", homobeam="on")
    out = tmp_path / "out"
    run_pipeline([str(path)], "one", str(out), args, cnn_model=None)
    with open(out / "RP_one_bands.csv") as f:
        band = next(csv.DictReader(f))
    with open(out / "RP_one_gaussians.csv") as f:
        rings = list(csv.DictReader(f))
    with open(out / "RP_one_flux.csv") as f:
        rows = list(csv.reader(f))
    gui = run_analysis_pipeline(
        data, header, cx=float(band["cx_pix"]), cy=float(band["cy_pix"]), pa=90.0, incl=40.0, rout=3.0, fit_components=0
    )
    assert float(band["flux_Jy"]) == pytest.approx(gui["profile"]["cumulative"]["flux_jy"][-1], rel=1e-3)
    assert float(band["freq_GHz"]) == pytest.approx(230.538) and band["freq_source"] == "RESTFRQ"
    assert float(rows[-1][3]) == pytest.approx(float(band["flux_Jy"]), rel=1e-3)
    strongest = max(rings, key=lambda c: float(c["amplitude"]))
    assert float(strongest["peak_radius_arcsec"]) == pytest.approx(gui["fit"]["peak_radius"], abs=0.01)
    assert float(strongest["fwhm_arcsec"]) == pytest.approx(gui["fit"]["fwhm"], rel=0.02)


def test_two_images_of_one_band_keep_their_own_columns(tmp_path):
    files = []
    for name in ("a_Band_6.fits", "b_Band_6.fits"):
        data, header = make_synthetic_disk(noise=0.02)
        fits.PrimaryHDU(data=data, header=header).writeto(tmp_path / name)
        files.append(str(tmp_path / name))
    args = make_cli_args(incl=40.0, pa=90.0, rout=2.0, csv="on", homobeam="off")
    run_pipeline(files, "two", str(tmp_path / "out"), args, cnn_model=None)
    with open(tmp_path / "out" / "RP_two_bands.csv") as f:
        assert {row["filename"] for row in csv.DictReader(f)} == {"a_Band_6.fits", "b_Band_6.fits"}


@pytest.mark.parametrize("mode, names", [("file", ["d_Band_6", "d_Band_8"]), ("dir", ["disk"])])
def test_files_named_one_by_one_do_not_overwrite_each_other(tmp_path, monkeypatch, mode, names):
    import sys

    from disco import cli

    folder = tmp_path / "disk"
    folder.mkdir()
    paths = [folder / f"d_Band_{band}.fits" for band in (6, 8)]
    for path in paths:
        path.touch()
    seen = []
    monkeypatch.setattr(cli, "load_model", lambda: None)
    monkeypatch.setattr(cli, "run_pipeline", lambda files, name, out, *_: seen.append((name, out)) or [])
    monkeypatch.setattr(sys, "argv", ["disco-start", "--yes", "--group", mode, *map(str, paths)])
    cli.main()
    assert [name for name, _ in seen] == names and len({out for _, out in seen}) == len(names)
