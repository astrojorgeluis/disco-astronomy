"""Reading Gaia: nearest star, unreliable parallaxes and an archive out of service."""

import numpy as np
import pytest

from disco.core import fits_io

NAN = np.ma.masked
NEAR = [240.0, -24.0 + 0.1 / 3600, -7.0, -25.0, 8.0, 0.05, 1.8]
FAR = [240.0, -24.0 + 2 / 3600, 1.0, 1.0, 2.0, 0.01, 1.0]
NO_MOTION = [240.0, -24.0, NAN, NAN, NAN, NAN, NAN]


@pytest.fixture
def archive(monkeypatch):
    monkeypatch.setattr(fits_io, "_ASTROQUERY_AVAILABLE", True)

    monkeypatch.setattr(fits_io, "GAIA_RETRIES", (0, 0))

    def serve(*answers):
        left = list(answers)

        def query(*_):
            answer = left.pop(0) if len(left) > 1 else left[0]
            if isinstance(answer, Exception):
                raise answer
            return answer

        monkeypatch.setattr(fits_io, "_gaia_rows", query)
        return fits_io.query_gaia_source(240.0, -24.0)

    return serve


def test_nearest_star_with_proper_motion(archive):
    star = archive([FAR, NO_MOTION, NEAR])
    assert (star["pmra"], star["pmdec"]) == (-7, -25) and star["separation"] == pytest.approx(0.1, abs=1e-3)
    assert star["distance"] == pytest.approx(125) and star["distance_err"] == pytest.approx(125 * 0.05 / 8)


def test_uncertain_or_missing_parallax_gives_no_distance(archive):
    for parallax in ([8.0, 1.0, 1.0], [-1.0, 0.05, 1.0], [NAN, NAN, NAN], [10.0, 0.23, 8.2]):
        star = archive([[*NEAR[:4], *parallax]])
        assert star["pmra"] == -7 and star["distance"] is None


def test_no_star_is_not_a_failure(archive, monkeypatch):
    assert archive([]) is None and archive([NO_MOTION]) is None
    assert archive(OSError("down"), [NEAR])["pmra"] == -7
    with pytest.raises(ConnectionError, match="did not answer"):
        archive(OSError("down"))
    monkeypatch.setattr(fits_io, "_ASTROQUERY_AVAILABLE", False)
    with pytest.raises(ConnectionError, match="not installed"):
        fits_io.query_gaia_source(1, 1)


def test_the_request_is_the_one_astroquery_expects(monkeypatch):
    """Runs the real query up to the point of sending it."""
    import astropy.units as u
    from astropy.coordinates import SkyCoord

    gaia = pytest.importorskip("astroquery.gaia")
    sent = []

    class Job:
        def get_results(self):
            return [dict(ra=1, dec=2, pmra=3, pmdec=4, parallax=5, parallax_error=6, ruwe=7)]

    monkeypatch.setattr(gaia.GaiaClass, "launch_job", lambda self, query: sent.append(query) or Job())
    rows = fits_io._gaia_rows(SkyCoord(240 * u.deg, -24 * u.deg), 3 * u.arcsec)
    assert rows == [[1, 2, 3, 4, 5, 6, 7]] and "CIRCLE(240.00000000, -24.00000000, 0.00083333)" in sent[0]
