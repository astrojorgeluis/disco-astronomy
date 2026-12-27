"""The fast coordinate transform must agree with the exact one, or not be used."""

import numpy as np
import pytest

from disco.core.science import DiskFrame, sample_source, smooth_map


def header(projection="SIN", ra=0.0001, dec=-24.0, step=0.01):
    return dict(
        NAXIS=2, NAXIS1=1200, NAXIS2=1200, CTYPE1=f"RA---{projection}", CTYPE2=f"DEC--{projection}",
        CRVAL1=ra, CRVAL2=dec, CRPIX1=601.0, CRPIX2=601.0, CDELT1=-step / 3600, CDELT2=step / 3600,
        CUNIT1="deg", CUNIT2="deg",
    )


@pytest.mark.parametrize("projection", ["SIN", "TAN"])
@pytest.mark.parametrize("dec,step", [(-24.0, 0.01), (89.99, 0.01), (30.0, 1.0)])
def test_fast_transform_matches_the_exact_one(projection, dec, step):
    from astropy.io import fits

    frame = DiskFrame(fits.Header(header(projection, dec=dec, step=step)), 610.3, 590.7, 50, 30)
    offsets = np.linspace(-600, 600, 240) * step
    east, north = np.meshgrid(offsets, offsets)
    x, y = frame.sky_to_pixels(east, north)
    ex, ey = frame._sky_to_pixels(east, north)
    assert max(np.abs(x - ex).max(), np.abs(y - ey).max()) < 2e-5
    e, n = frame.pixels_to_sky(x, y)
    assert max(np.abs(e - east).max(), np.abs(n - north).max()) < 1e-4 * step


def test_a_transform_that_is_not_smooth_stays_exact():
    a, b = np.meshgrid(np.linspace(-3, 3, 200), np.linspace(-3, 3, 200))
    bend = lambda p, q: (np.sin(5 * p), np.abs(q))  # noqa: E731
    np.testing.assert_array_equal(smooth_map(bend, a, b, 1e-5), bend(a, b))


def test_shared_rows_sample_like_a_single_pass():
    image = np.random.default_rng(1).normal(size=(300, 300)).astype(np.float32)
    image[40:50, 60:70] = np.nan
    y, x = np.mgrid[-5:305:600j, -5:305:600j]
    whole = sample_source(image, x, y)
    parts = np.concatenate([sample_source(image, x[k : k + 100], y[k : k + 100]) for k in range(0, 600, 100)])
    np.testing.assert_array_equal(whole, parts)
    assert np.isnan(whole[0]).all() and np.isfinite(whole[300, 300])
