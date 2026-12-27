"""Automatic geometry and size: network, frame of the sky and radii."""

import csv

import numpy as np
import pytest
from astropy.io import fits
from fastapi.testclient import TestClient

from disco.cli import run_pipeline
from disco.core.cnn_inference import load_model, predict, tilt_between
from disco.core.disk_measure import disk_radii, measure_disk
from disco.core.optimization import estimate_geometry_errors, geometric_loss
from disco.server.app import create_app
from tests.conftest import make_cli_args, make_synthetic_disk


def disk(incl, pa, radius=0.6, beam=(0.12, 0.07, 40.0), size=301, scale=0.01, matrix=None, noise=0.01, shift=(0.0, 0.0)):
    """A ring and a core with a real elongated beam, in any orientation of the pixel grid."""
    matrix = np.diag([-scale, scale]) if matrix is None else np.asarray(matrix, float)
    y, x = np.indices((size, size)) - size // 2
    east, north = np.tensordot(matrix, np.stack([x, y]), axes=1)
    east, north = east - shift[0], north - shift[1]
    p = np.radians(pa)
    along = east * np.sin(p) + north * np.cos(p)
    across = (east * np.cos(p) - north * np.sin(p)) / np.cos(np.radians(incl))
    r = np.hypot(along, across)
    model = np.exp(-0.5 * (r / 0.2 / radius) ** 2) + 0.7 * np.exp(-0.5 * ((r - 0.75 * radius) / 0.08 / radius) ** 2)
    order = np.argsort(r.ravel())
    growth = np.cumsum(model.ravel()[order])
    truth = {f"r{level}": r.ravel()[order][np.searchsorted(growth, level / 100 * growth[-1])] for level in (68, 90)}
    fy, fx = np.meshgrid(np.fft.fftfreq(size), np.fft.rfftfreq(size), indexing="ij")
    fe, fn = np.tensordot(np.linalg.inv(matrix).T, np.stack([fx, fy]), axes=1)
    b = np.radians(beam[2])
    parts = (beam[0] * (fe * np.sin(b) + fn * np.cos(b))) ** 2 + (beam[1] * (fe * np.cos(b) - fn * np.sin(b))) ** 2
    kernel = np.exp(-2 * np.pi**2 * parts / 2.3548**2)
    image = np.fft.irfft2(np.fft.rfft2(model) * kernel, s=model.shape)
    sky = np.fft.irfft2(np.fft.rfft2(np.random.default_rng(4).normal(size=image.shape)) * kernel, s=image.shape)
    image = image / image.max() + noise * sky / sky.std()
    header = fits.Header(dict(CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CUNIT1="deg", CUNIT2="deg", CRVAL1=240.0, CRVAL2=-24.0))
    header["CRPIX1"] = header["CRPIX2"] = size // 2 + 1
    for (i, j), value in np.ndenumerate(matrix):
        header[f"CD{i + 1}_{j + 1}"] = value / 3600
    header.update(BMAJ=beam[0] / 3600, BMIN=beam[1] / 3600, BPA=beam[2], BUNIT="mJy/beam", RESTFRQ=230e9)
    return image.astype(np.float32), header, truth


@pytest.fixture(scope="module")
def network():
    model = load_model()
    assert model is not None, "the packaged weights are missing"
    return model


def test_faint_halo_around_a_bright_core_is_part_of_the_disk():
    """Like IM Lup: a third of the flux under 1% of the peak, but well detected."""
    data, header, _ = disk(0, 0, noise=0)
    y, x = np.indices(data.shape) - 150
    r = np.hypot(x, y) * 0.01
    halo = 0.006 * (r < 1.0)
    data = (np.exp(-0.5 * (r / 0.1) ** 2) + halo + np.random.default_rng(1).normal(0, 0.001, r.shape)).astype("f4")
    found = disk_radii(data, header, 150, 150, 0, 0, 0.6, noise={"mean": 0.0, "stddev": 0.001})
    assert found["rout"] == pytest.approx(1.0, abs=0.08) and found["r90"] > 0.6


@pytest.mark.parametrize("incl,pa", [(35, 20), (50, 160), (72, 95)])
def test_measured_geometry_errors_and_size(network, incl, pa):
    data, header, truth = disk(incl, pa)
    found = measure_disk(data, header, network)
    apart = tilt_between(found["incl"], found["pa"], incl, pa)
    assert found["method"] == "network" and apart < 2.5
    assert np.hypot(found["cx"] - 150, found["cy"] - 150) < 1
    assert 0 < found["incl_err"] < 4 and found["pa_err"] >= found["incl_err"]
    assert found["r68"] == pytest.approx(truth["r68"], rel=0.1)
    assert found["r90"] == pytest.approx(truth["r90"], rel=0.15)
    assert found["rout"] > found["r90"]  # the emission reaches further than the disk
    assert found["warning"] is None if incl < 68 else "edge-on" in found["warning"]
    assert abs(found["r90"] - truth["r90"]) < 3 * found["r90_err"] and 0 < found["r68_err"] < 0.1 * found["r68"]
    assert np.hypot(found["cx"] - 150, found["cy"] - 150) * 0.01 < 3 * found["centre_err"] < 0.05


def test_warns_about_a_disk_that_touches_this_one(network):
    """The neighbour joins the outline, so only the uneven reach gives it away."""
    data, header, _ = disk(45, 30)
    assert measure_disk(data, header, network)["warning"] is None
    other = disk(35, 120, radius=0.35, noise=0, shift=(0.6, 0.35))[0]
    assert "another disk may touch" in measure_disk(data + 0.6 * other, header, network)["warning"]


def test_geometry_does_not_depend_on_the_pixel_grid(network):
    """Position angles are on the sky: a rotated or mirrored image has the same ones."""
    c, s = 0.01 * np.cos(np.radians(35)), 0.01 * np.sin(np.radians(35))
    grids = dict(rotated=[[-c, s], [s, c]], mirrored=[[0.01, 0], [0, 0.01]], upside_down=[[-0.01, 0], [0, -0.01]])
    for name, matrix in grids.items():
        data, header, _ = disk(55, 30, matrix=matrix, shift=(0.05, -0.08))
        found = measure_disk(data, header, network)
        assert tilt_between(found["incl"], found["pa"], 55, 30) < 2.5, name
        x, y = np.linalg.inv(matrix) @ [0.05, -0.08] + 150
        assert np.hypot(found["cx"] - x, found["cy"] - y) < 1, name


def test_the_beam_position_angle_reaches_the_network(network):
    """A nearly round disk smeared by the beam is not mistaken for an inclined one."""
    data, header, _ = disk(20, 60, radius=0.35, beam=(0.25, 0.12, 60.0), noise=0.003)
    right = measure_disk(data, header, network)
    header["BPA"] = -30.0
    wrong = measure_disk(data, header, network)
    good, bad = (tilt_between(f["incl"], f["pa"], 20, 60) for f in (right, wrong))
    assert good < 8 and bad > good + 5


def test_small_disks_have_no_size(network):
    data, header, _ = disk(40, 70, radius=0.12, beam=(0.2, 0.18, 10.0))
    found = measure_disk(data, header, network)
    assert found["r68"] is None and found["r90"] is None and found["rout"] > 0


def test_without_network_or_beam_the_outline_is_used(network):
    data, header, _ = disk(50, 120)
    found = measure_disk(data, header, None)
    assert found["method"] == "outline" and found["incl_err"] is None and found["r90"] > 0
    for key in ("BMAJ", "BMIN", "BPA"):
        header.remove(key)
    found = measure_disk(data, header, network)
    assert found["method"] == "outline" and found["r90"] is None


def test_blank_pixels_and_empty_fields(network):
    data, header, _ = disk(50, 120, size=401)
    y, x = np.indices(data.shape) - 200
    data[np.hypot(x, y) > 170] = np.nan
    assert tilt_between(*(measure_disk(data, header, network)[k] for k in ("incl", "pa")), 50, 120) < 2.5
    empty = np.random.default_rng(0).normal(size=(300, 300)).astype(np.float32)
    assert measure_disk(empty, header, network) is None


def test_radius_follows_the_emission():
    data, header, _ = disk(30, 0, noise=0.002)
    radii = disk_radii(data, header, 150, 150, 30, 0, 0.8)
    assert 0.5 < radii["r90"] < radii["rout"] < 0.9


def test_eight_orientations_agree():
    model = load_model()
    image, one = np.random.default_rng(3).random((1, 128, 128)), np.ones(1)
    found = predict(model, image, 0.2 * one, 0.1 * one, 25 * one)
    turned = predict(model, np.rot90(image, 1, (1, 2)), 0.2 * one, 0.1 * one, -65 * one)
    assert tilt_between(found["incl"], found["pa"] - 90, turned["incl"], turned["pa"]) == pytest.approx(0, abs=0.05)
    assert found["cx"][0] == pytest.approx(-turned["cy"][0], abs=1e-5)


def test_find_disk_endpoint(tmp_path):
    data, header, _ = disk(50, 160)
    fits.writeto(tmp_path / "d.fits", data, header)
    client = TestClient(create_app())
    entry = client.post("/api/v2/images/open", json={"path": str(tmp_path / "d.fits")}).json()
    found = client.post("/api/v2/find-disk", json={"image_id": entry["id"]}).json()
    client.post("/api/reset_session")
    assert found["method"] == "network" and abs(found["incl"] - 50) < 3 and found["r90"] > 0


def test_cli_uses_the_network_and_reports_sizes(tmp_path, network):
    data, header, truth = disk(50, 160)
    fits.writeto(tmp_path / "d.fits", data, header)
    args = make_cli_args(incl=None, pa=None, rout=None, csv="on", homobeam="off")
    run_pipeline([str(tmp_path / "d.fits")], "D", str(tmp_path / "out"), args, network)
    with open(tmp_path / "out" / "RP_D_global.csv") as f:
        rows = {r[0]: r for r in csv.reader(f)}
    assert tilt_between(float(rows["Inclination_deg"][1]), float(rows["PA_deg"][1]), 50, 160) < 2.5
    assert 0 < float(rows["Inclination_deg"][2]) < 4
    with open(tmp_path / "out" / "RP_D_bands.csv") as f:
        assert float(next(csv.DictReader(f))["R90_arcsec"]) == pytest.approx(truth["r90"], rel=0.15)


def test_geometry_errors_without_a_network():
    data, header = make_synthetic_disk(size=120, cx=60, cy=60, incl=40, pa=70, rout_pix=40, noise=0.1, pixel_scale=0.01)
    errors = estimate_geometry_errors(data, 0.01, 60.0, 60.0, 40.0, 70.0, 0.05, 0.45)
    assert all(0.1 <= e <= 10 for e in errors)
    fit = (data, 60, 60, 60, 5.0, 45.0, 80, 1)
    assert geometric_loss([40, 70, 0, 0], *fit) < geometric_loss([70, 100, 0, 0], *fit)


def test_each_band_keeps_its_own_centre(tmp_path, network, monkeypatch, capsys):
    """A pointing error between bands does not smear the second profile; Gaia fills in without a network."""
    monkeypatch.setattr("disco.cli.query_gaia_source", lambda *a: None)
    for band, shift in ((6, (0.0, 0.0)), (8, (0.08, -0.05))):
        data, header, _ = disk(50, 160, shift=shift)
        fits.writeto(tmp_path / f"d_Band_{band}.fits", data, header)
    files = sorted(str(f) for f in tmp_path.glob("*.fits"))
    args = make_cli_args(incl=None, pa=None, rout=None, csv="on", homobeam="off", ref="Band_6")
    centres = {}
    for name, model in (("network", network), ("outline", None)):
        run_pipeline(files, name, str(tmp_path / name), args, model)
        with open(tmp_path / name / f"RP_{name}_bands.csv") as f:
            centres[name] = {r["filename"]: (float(r["cx_pix"]), float(r["cy_pix"])) for r in csv.DictReader(f)}
    assert centres["network"]["d_Band_8.fits"] == pytest.approx((142, 145), abs=1)
    assert centres["outline"]["d_Band_8.fits"] == pytest.approx(centres["outline"]["d_Band_6.fits"], abs=0.1)
    assert "its position in d_Band_6.fits" in capsys.readouterr().out


def test_a_failed_gaia_query_is_not_reported_as_no_match(tmp_path, network, monkeypatch, capsys):
    data, header, _ = disk(50, 160)
    fits.writeto(tmp_path / "d.fits", data, header)

    def offline(*_):
        raise ConnectionError("Gaia did not answer (HTTPError)")

    monkeypatch.setattr("disco.cli.query_gaia_source", offline)
    run_pipeline([str(tmp_path / "d.fits")], "D", str(tmp_path / "out"), make_cli_args(incl=None, pa=None, rout=None), network)
    printed = capsys.readouterr().out
    assert "not checked, Gaia did not answer" in printed and "no match" not in printed


def test_gaia_endpoint_says_what_happened(tmp_path, monkeypatch):
    data, header, _ = disk(50, 160)
    fits.writeto(tmp_path / "d.fits", data, header)
    client = TestClient(create_app())
    entry = client.post("/api/v2/images/open", json={"path": str(tmp_path / "d.fits")}).json()
    asked = []

    def answer(value):
        def query(ra, dec):
            asked.append((ra, dec))
            if isinstance(value, Exception):
                raise value
            return value

        monkeypatch.setattr("disco.core.fits_io.query_gaia_source", query)
        return client.post("/api/v2/gaia", json={"image_id": entry["id"], "x": 150, "y": 150})

    star = dict(pmra=1.0, pmdec=2.0, separation=0.1, distance=140.0, distance_err=1.0)
    assert answer(star).json()["distance"] == 140
    assert asked[0] == pytest.approx((240, -24), abs=1e-4)
    assert "no star" in answer(None).json()["reason"]
    assert "not reliable" in answer(dict(star, distance=None)).json()["reason"]
    failed = answer(ConnectionError("Gaia did not answer (HTTPError)"))
    assert failed.status_code == 503 and "did not answer" in failed.json()["detail"]
    client.post("/api/reset_session")


def test_cli_gives_the_same_radii_and_errors_in_jy_and_mjy(tmp_path, monkeypatch, network):
    monkeypatch.chdir(tmp_path)
    data, header, _ = disk(35, 20)
    rows = []
    for unit, factor in (("Jy/beam", 1e-3), ("mJy/beam", 1.0)):
        name = unit[0]
        fits.writeto(tmp_path / f"{name}.fits", (data * factor).astype("f4"), fits.Header({**header, "BUNIT": unit}))
        args = make_cli_args(incl=None, pa=None, rout=None, csv="on", homobeam="off")
        rows += run_pipeline([str(tmp_path / f"{name}.fits")], name, str(tmp_path / name), args, network)
    for key in ("rout_arcsec", "r68_arcsec", "r90_arcsec", "r90_err", "flux_jy", "flux_noise", "flux_err"):
        assert float(rows[0][key]) == pytest.approx(float(rows[1][key]), rel=1e-2), key
    # The aperture holds many beams of noise of 1% of the peak.
    assert float(rows[0]["flux_noise"]) > 1e-5


def test_compact_disk_in_a_wide_field(network):
    """A disk of a few pixels in a field of thousands is found, and peaks of the noise are not."""
    small, header, _ = disk(50, 120, radius=0.15, beam=(0.05, 0.04, 40.0), noise=0.0)
    field = np.random.default_rng(3).normal(scale=0.01, size=(4000, 4000)).astype(np.float32)
    assert measure_disk(field, header, network) is None
    field[2500:2801, 1200:1501] += small
    found = measure_disk(field, header, network)
    assert found["cx"] == pytest.approx(1350, abs=1) and found["cy"] == pytest.approx(2650, abs=1)
    assert found["rout"] > 0.1


def test_no_geometry_is_made_up_without_a_disk(tmp_path, network, monkeypatch, capsys):
    data = np.random.default_rng(1).normal(size=(300, 300)).astype(np.float32)
    fits.writeto(tmp_path / "e.fits", data, disk(50, 120)[1])
    monkeypatch.chdir(tmp_path)
    args = make_cli_args(incl=None, pa=None, csv="on")
    rows = run_pipeline([str(tmp_path / "e.fits")], "E", str(tmp_path / "out"), args, cnn_model=network)
    assert rows[0]["method"] == "not detected" and rows[0]["inclination_deg"] == "" and rows[0]["flux_jy"] == ""
    assert "no disk to measure" in capsys.readouterr().out
