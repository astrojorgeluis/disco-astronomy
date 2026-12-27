"""Large images are smoothed by strips and read around the disk, with the same result as whole."""

import numpy as np
import pytest
from conftest import make_synthetic_disk
from scipy.signal import fftconvolve

from disco.core.beams import make_gaussian_kernel_casa, smooth_image
from disco.core.profiles import extract_profile
from disco.core.units import normalize_flux_units


@pytest.mark.parametrize("rows", (7, 50, 64, 1000))
def test_strips_give_the_same_as_the_whole_image(rows):
    image = np.random.default_rng(2).normal(size=(150, 130)).astype(np.float32)
    kernel = make_gaussian_kernel_casa(0.5, 0.3, 30.0, 0.05)
    whole = fftconvolve(image.astype(float), kernel, mode="same") * 3
    np.testing.assert_allclose(smooth_image(image, kernel, 3.0, rows), whole, atol=2e-6)


def test_a_wide_field_does_not_change_the_profile():
    data, header = make_synthetic_disk(size=256, cx=128, cy=128, noise=0.1)
    wide = np.random.default_rng(1).normal(size=(1200, 1200))
    wide[500:756, 400:656] = data
    small = extract_profile(data, header, 40.0, 90.0, 0.05, 128.0, 128.0, 3.0)
    large = extract_profile(wide, header, 40.0, 90.0, 0.05, 528.0, 628.0, 3.0)
    for a, b in zip(small, large):
        np.testing.assert_allclose(a, b, rtol=1e-6, atol=1e-6)


def test_units_keep_single_precision():
    single = np.ones((4, 4), dtype=np.float32)
    assert normalize_flux_units(single, {"BUNIT": "Jy/beam"})[0].dtype == np.float32
    assert normalize_flux_units(single.astype(float), {"BUNIT": "Jy/beam"})[0].dtype == np.float64
