"""Declared errors of the flux and of the dust mass."""

import numpy as np
import pytest
from scipy.ndimage import gaussian_filter

from disco.core.dust import dust_mass_error
from disco.core.profiles import run_measured_analysis
from disco.core.science import DiskFrame, add_flux_noise, unit_contract

HEADER = dict(CDELT1=-0.01 / 3600, CDELT2=0.01 / 3600, BMAJ=0.08 / 3600, BMIN=0.08 / 3600, BPA=0, BUNIT="Jy/beam")


def test_flux_noise_is_the_scatter_of_empty_apertures():
    """The noise is correlated over the beam: counting pixels as independent would be far too small."""
    sky = gaussian_filter(np.random.default_rng(0).normal(size=(1200, 1200)), 8 / 2.3548, mode="wrap")
    sky /= sky.std()
    frame = DiskFrame(HEADER, 600, 600, 0, 0)
    sums = sky.reshape(20, 60, 20, 60).sum(axis=(1, 3)) * unit_contract(HEADER, frame.area)["flux_factor"]
    flux = add_flux_noise(dict(available=True, npix=[3600]), HEADER, frame, dict(stddev=1.0))
    assert np.std(sums) == pytest.approx(flux["flux_noise_jy"][0], rel=0.15)


def test_analysis_gives_the_noise_of_every_aperture():
    y, x = np.indices((400, 400)) - 200
    image = np.exp(-np.hypot(x, y) / 20) + np.random.default_rng(1).normal(0, 0.01, (400, 400))
    flux = run_measured_analysis(image, HEADER, cx=200, cy=200, incl=0, pa=0, rout=0.8)["profile"]["cumulative"]
    noise = np.array(flux["flux_noise_jy"])
    assert len(noise) == len(flux["flux_jy"]) and (np.diff(noise) >= 0).all() and 0 < noise[-1] < flux["flux_jy"][-1]


def test_mass_error_adds_flux_and_distance():
    assert dust_mass_error(100, 0.2, 0.02, 100, 1) == pytest.approx(np.hypot(10, 2))
    assert dust_mass_error(100, 0.2, 0.02, 100) == pytest.approx(10)
    assert dust_mass_error(None, 0.2, 0.02, 100) is None and dust_mass_error(100, 0.2, None, 100) is None


def ringed(incl, pa, cx=200.0, cy=200.0):
    """A sharp ring at 1.0 arcsec on the sky."""
    frame = DiskFrame(HEADER, cx, cy, incl, pa)
    minor, major = frame.sky_to_disk(*frame.pixels_to_sky(*np.meshgrid(np.arange(400.0), np.arange(400.0))))
    return np.exp(-((np.hypot(minor, major) - 1.0) ** 2) / 2 / 0.05**2)


def test_geometry_error_predicts_a_wrong_geometry():
    """The profile measured with a geometry off by one error differs by about the declared amount."""
    image, place = ringed(45, 30), dict(cx=200, cy=200, rout=1.4)
    right = run_measured_analysis(image, HEADER, incl=45, pa=30, incl_err=3, pa_err=4, centre_err=0.03, **place)
    declared = np.array(right["profile"]["geometry_error"])
    mean = np.array(right["profile"]["native"])
    peak = int(np.argmax(mean))
    wrong = np.array(run_measured_analysis(image, HEADER, incl=48, pa=34, **place)["profile"]["native"])
    assert declared[peak] > 0.05 and declared[: peak // 3].max() < 0.01
    assert 0.4 < abs(wrong - mean)[peak] / declared[peak] < 2.5


def test_geometry_set_by_hand_declares_no_error():
    result = run_measured_analysis(ringed(20, 10), HEADER, cx=200, cy=200, incl=20, pa=10, rout=1.4)
    assert result["profile"]["geometry_error"] is None


def test_region_flux_has_the_noise_of_its_pixels(tmp_path):
    from astropy.io import fits
    from fastapi.testclient import TestClient

    from disco.server.app import create_app

    sky = gaussian_filter(np.random.default_rng(2).normal(size=(600, 600)), 8 / 2.3548, mode="wrap")
    header = fits.Header({**HEADER, "CTYPE1": "RA---SIN", "CTYPE2": "DEC--SIN", "CUNIT1": "deg", "CUNIT2": "deg"})
    fits.writeto(tmp_path / "sky.fits", (sky / sky.std()).astype(np.float32), header)
    client = TestClient(create_app())
    entry = client.post("/api/v2/images/open", json={"path": str(tmp_path / "sky.fits")}).json()

    def flux(x, y):
        region = dict(type="rectangle", x0=x, y0=y, x1=x + 60, y1=y + 60)
        return client.post("/api/v2/statistics", json={"image_id": entry["id"], "region": region}).json()["stats"]

    found = [flux(x, y) for x in range(0, 600, 60) for y in range(0, 600, 60)]
    client.post("/api/reset_session")
    assert np.std([f["flux"] for f in found]) == pytest.approx(found[0]["flux_noise"], rel=0.25)
