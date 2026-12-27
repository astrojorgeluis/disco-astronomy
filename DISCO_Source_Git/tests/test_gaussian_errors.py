"""The errors of fitted rings say how much noise with a beam really moves them."""

import numpy as np
import pytest
from scipy.ndimage import gaussian_filter, gaussian_filter1d

from disco.core.gaussians import FWHM, fit_profile
from disco.core.science import DiskFrame, independent_samples, ring_error, sample_source

STEP = 0.01
RADIUS = np.arange(0, 1.5, STEP)
CLEAN = np.exp(-0.5 * ((RADIUS - 0.5) / 0.08) ** 2) + 0.5 * np.exp(-0.5 * ((RADIUS - 1.0) / 0.1) ** 2)
GUESSES = [dict(amplitude=1, peak_radius=0.5, fwhm=0.19), dict(amplitude=0.5, peak_radius=1.0, fwhm=0.24)]
NAMES = ("amplitude", "peak_radius", "fwhm")


def values(fit, errors=False):
    return [[(c["errors"] if errors else c)[name] for name in NAMES] for c in fit["components"]]


@pytest.mark.parametrize("beam", (0.04, 0.12))
@pytest.mark.parametrize("measured", (True, False))
def test_two_thirds_of_the_fits_fall_within_one_error(beam, measured):
    rng = np.random.default_rng(4)
    noise = gaussian_filter1d(rng.normal(size=(120, len(RADIUS) + 200)), beam / FWHM / STEP, axis=1)[:, 100:-100]
    noise *= 0.02 / noise.std()
    given = np.full(len(RADIUS), 0.02) if measured else None
    fits = [fit_profile(RADIUS, CLEAN + n, 0, 1.5, 0, beam, given, GUESSES) for n in noise]
    truth = np.array([[1, 0.5, 0.08 * FWHM], [0.5, 1.0, 0.1 * FWHM]])
    pull = np.abs(np.array([values(f) for f in fits]) - truth) / np.array([values(f, True) for f in fits])
    assert 0.6 < np.mean(pull < 1) < 0.88
    assert np.mean(pull < 2) > 0.9


def test_a_shape_that_is_not_gaussian_has_larger_errors():
    given = np.full(len(RADIUS), 1e-4)
    box = np.clip(1.5 - np.abs(RADIUS - 0.5) / 0.1, 0, 1) + 0.5 * np.exp(-0.5 * ((RADIUS - 1.0) / 0.1) ** 2)
    good, bad = (values(fit_profile(RADIUS, y, 0, 1.5, 0, 0.05, given, GUESSES), True) for y in (CLEAN, box))
    assert bad[0][1] > 5 * good[0][1]


def test_a_value_that_is_held_has_no_error():
    held = [dict(GUESSES[0], fixed=["peak_radius"]), GUESSES[1]]
    errors = fit_profile(RADIUS, CLEAN, 0, 1.5, 0, 0.05, np.full(len(RADIUS), 0.01), held)["components"][0]["errors"]
    assert errors["peak_radius"] is None and errors["fwhm"] > 0


@pytest.mark.parametrize("incl, major, minor", ((0, 0.08, 0.08), (60, 0.1, 0.06)))
def test_the_error_of_a_ring_is_the_real_scatter_of_its_mean(incl, major, minor):
    pixel, size = 0.02, 161
    header = dict(CDELT1=-pixel / 3600, CDELT2=pixel / 3600, BMAJ=major / 3600, BMIN=minor / 3600, BPA=0)
    frame = DiskFrame(header, 80, 80, incl, 30)
    radius, angle = np.arange(60) * pixel, np.deg2rad(np.arange(-180, 180, 2))
    r, a = np.meshgrid(radius, angle)
    where = frame.sky_to_pixels(*frame.disk_to_sky(r * np.sin(a), r * np.cos(a)))
    rng = np.random.default_rng(8)
    width = (major / FWHM / pixel, minor / FWHM / pixel)
    noise = [gaussian_filter(rng.normal(size=(size, size)), width) for _ in range(200)]
    level = np.std(noise)
    rings = [sample_source(n, *where) for n in noise]
    independent = independent_samples(radius, header, incl, 30, len(angle))
    declared = np.median([ring_error(np.var(p, axis=0), independent, dict(stddev=level)) for p in rings], axis=0)
    ratio = np.std([p.mean(axis=0) for p in rings], axis=0) / declared
    for part in (slice(0, 5), slice(5, 20), slice(20, 60)):
        assert 0.8 < np.median(ratio[part]) < 1.2
