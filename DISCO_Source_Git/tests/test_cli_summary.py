"""Summary of many disks, distances, frequencies and dust masses."""

import csv
import sys

import astropy.constants as const
import numpy as np
import pytest
from astropy.io import fits

from disco import cli
from disco.core.dust import dust_mass
from tests.test_disk_measure import disk

STAR = dict(pmra=-7.0, pmdec=-25.0, separation=0.05, distance=140.0, distance_err=0.5)


def test_dust_mass_matches_a_direct_calculation():
    """0.1 Jy at 230 GHz, 140 pc and 20 K, in cgs."""
    nu, h, k, c = 230e9, const.h.cgs.value, const.k_B.cgs.value, const.c.cgs.value
    planck = 2 * h * nu**3 / c**2 / np.expm1(h * nu / k / 20)
    expected = 0.1e-23 * (140 * const.pc.cgs.value) ** 2 / (2.3 * planck) / const.M_earth.cgs.value
    assert dust_mass(0.1, 140, nu) == pytest.approx(expected, rel=1e-6)
    assert 40 < expected < 80  # the usual figure for such a disk
    assert dust_mass(0.1, 280, nu) == pytest.approx(4 * expected)
    assert dust_mass(0.1, 140, nu, kappa=4.6) == pytest.approx(expected / 2)
    for bad in ((-1, 140, nu), (0.1, None, nu), (0.1, 140, 0), (float("nan"), 140, nu)):
        assert dust_mass(*bad) is None


def test_frequencies_by_file_name():
    assert cli.parse_frequencies(["225"]) == [("", 225e9)]
    assert cli.parse_frequencies(["Band_6=225", "Band_8=405"]) == [("band_6", 225e9), ("band_8", 405e9)]
    for order in (1, -1):
        given = cli.parse_frequencies(["Band_1=40", "Band_10=870", "100"][::order])
        assert cli.frequency_for("Disk_Band_1.fits", given) == 40e9
        assert cli.frequency_for("Disk_Band_10.fits", given) == 870e9
        assert cli.frequency_for("Disk_Band_6.fits", given) == 100e9
    assert cli.frequency_for("Disk_Band_10.fits", cli.parse_frequencies(["Band_1=40"])) is None
    for bad in ("abc", "Band_6=", "0", "-3", "nan"):
        with pytest.raises(ValueError, match="--freq"):
            cli.parse_frequencies([bad])


def run(monkeypatch, *arguments):
    monkeypatch.setattr(sys, "argv", ["disco-start", *arguments, "--yes", "--csv", "on"])
    cli.main()
    with open(cli.SUMMARY, newline="") as f:
        return {row["filename"]: row for row in csv.DictReader(f)}


def write(path, *geometry, freq=230e9, **options):
    data, header, truth = disk(*geometry, **options)
    header.remove("RESTFRQ")
    if freq:
        header["RESTFRQ"] = freq
    fits.writeto(path, data, header)
    return truth


def test_summary_has_one_row_per_disk_and_is_updated(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(cli, "query_gaia_source", lambda *_: STAR)
    truth = write(tmp_path / "a.fits", 50, 160)
    write(tmp_path / "b.fits", 30, 40, freq=None)
    rows = run(monkeypatch)
    assert set(rows) == {"a.fits", "b.fits"}
    a, b = rows["a.fits"], rows["b.fits"]
    assert float(a["inclination_deg"]) == pytest.approx(50, abs=2.5) and a["method"] == "DiscoNet"
    assert float(a["r90_arcsec"]) == pytest.approx(truth["r90"], rel=0.15)
    assert float(a["r90_au"]) == pytest.approx(140 * float(a["r90_arcsec"]), abs=0.02)
    assert float(a["dust_mass_mearth"]) == pytest.approx(dust_mass(float(a["flux_jy"]), 140, 230e9), rel=1e-3)
    assert a["distance_source"] == "Gaia DR3 parallax"
    # Without a frequency there is no mass, and the assumed one is not shown as data.
    assert float(b["flux_jy"]) > 0 and b["dust_mass_mearth"] == b["freq_ghz"] == ""
    # One disk again, with the frequency and another distance: the other row stays.
    rows = run(monkeypatch, "b.fits", "--freq", "225", "--distance", "100")
    assert rows["a.fits"] == a and set(rows) == {"a.fits", "b.fits"}
    b = rows["b.fits"]
    assert b["freq_source"] == "--freq" and float(b["distance_pc"]) == 100
    assert float(b["dust_mass_mearth"]) == pytest.approx(dust_mass(float(b["flux_jy"]), 100, 225e9), rel=1e-3)


def test_a_foreign_summary_is_not_overwritten(tmp_path):
    path = tmp_path / cli.SUMMARY
    path.write_text("mine\n1\n")
    with pytest.raises(ValueError, match="other columns"):
        cli.update_summary(str(path), [dict.fromkeys(cli.SUMMARY_COLUMNS, "")])
    assert path.read_text() == "mine\n1\n"


def test_wrong_options_stop_before_any_work(monkeypatch, capsys):
    for option in (["--freq", "x"], ["--distance", "0"], ["--tdust", "-5"]):
        monkeypatch.setattr(sys, "argv", ["disco-start", *option])
        with pytest.raises(SystemExit):
            cli.main()
        assert option[0] in capsys.readouterr().err
