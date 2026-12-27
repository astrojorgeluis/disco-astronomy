"""Physical correctness and end-to-end contracts for the deprojection workflow."""

import base64
import io

import numpy as np
import pytest
from astropy.io import fits
from fastapi.testclient import TestClient
from scipy.ndimage import gaussian_filter1d

from disco.core.science import DiskFrame, analysis_state, analyze, fit_profile, unit_contract
from disco.server.app import create_app
from disco.server.session import ImageEntry, store


def header(rotated=False):
    h = fits.Header(
        dict(
            CTYPE1="RA---TAN",
            CTYPE2="DEC--TAN",
            CRPIX1=128,
            CRPIX2=128,
            CRVAL1=359.999,
            CRVAL2=-32.0,
            BUNIT="mJy/beam",
            BMAJ=0.2 / 3600,
            BMIN=0.15 / 3600,
            BPA=20.0,
            RESTFRQ=230e9,
        )
    )
    if rotated:
        angle = np.deg2rad(37)
        h.update(
            dict(
                CD1_1=-0.04 * np.cos(angle) / 3600,
                CD1_2=0.08 * np.sin(angle) / 3600,
                CD2_1=0.04 * np.sin(angle) / 3600,
                CD2_2=0.08 * np.cos(angle) / 3600,
            )
        )
    else:
        h.update(dict(CDELT1=-0.05 / 3600, CDELT2=0.05 / 3600))
    return h


def disk(h=None, center=(137.25, 119.6), incl=55, pa=38):
    h = header() if h is None else h
    frame = DiskFrame(h, *center, incl, pa)
    y, x = np.mgrid[:256, :256]
    e, n = frame.pixels_to_sky(x, y)
    minor, major = frame.sky_to_disk(e, n)
    radius = np.hypot(minor, major)
    values = (3 * np.exp(-0.5 * ((radius - 1.2) / 0.14) ** 2) + 0.1).astype(np.float32)
    return values, h, frame


@pytest.mark.parametrize("rotated", [False, True])
def test_world_geometry_circularizes_rotated_non_square_image(rotated):
    data, h, frame = disk(header(rotated))
    result = analyze(data, h, frame.cx, frame.cy, frame.incl, frame.pa, 2)
    assert abs(result["profile"]["radius"][np.argmax(result["profile"]["native"])] - 1.2) < frame.scale
    polar = result["results"]["polar"]
    peak = np.nanargmax(polar.mean(axis=0))
    assert np.nanstd(polar[:, peak]) / np.nanmean(polar[:, peak]) < 0.03
    descriptor = result["products"]["deproj"]
    assert descriptor["center"] == [descriptor["width"] / 2, descriptor["height"] / 2]
    ax = descriptor["axes"][0]
    assert (descriptor["center"][0] - ax["reference_pixel"]) * ax["increment"] == 0


def test_pa_east_of_north_and_subpixel_inverse():
    frame = DiskFrame(header(True), 127.125, 130.625, 60, 0)
    e, n = frame.disk_to_sky(0, 1)
    assert e == 0 and n == 1
    e, n = frame.disk_to_sky(1, 0)
    assert abs(e + 0.5) < 1e-12 and n == 0
    x, y = frame.sky_to_pixels(np.array([0, 0.2, -0.3]), np.array([0, -0.5, 0.8]))
    e, n = frame.pixels_to_sky(x, y)
    np.testing.assert_allclose(e, [0, 0.2, -0.3], atol=1e-7)
    np.testing.assert_allclose(n, [0, -0.5, 0.8], atol=1e-7)
    assert abs(x[0] - frame.cx) < 1e-6 and abs(y[0] - frame.cy) < 1e-6


def test_polar_axis_matches_asymmetric_feature():
    h = header()
    frame = DiskFrame(h, 128, 128, 40, 25)
    y, x = np.mgrid[:256, :256]
    e, n = frame.pixels_to_sky(x, y)
    minor, major = frame.sky_to_disk(e, n)
    data = np.exp(-((minor - 1) ** 2 + major**2) / 0.015).astype(np.float32)
    result = analyze(data, h, 128, 128, 40, 25, 2)
    row, col = np.unravel_index(np.nanargmax(result["results"]["polar"]), result["results"]["polar"].shape)
    axes = result["products"]["polar"]["axes"]
    assert abs(axes[0]["reference_value"] + col * axes[0]["increment"] - 1) < 0.06
    assert axes[1]["reference_value"] + row * axes[1]["increment"] == 90


def test_cumulative_flux_is_native_aperture_sum_and_keeps_negative_noise():
    h = header(True)
    frame = DiskFrame(h, 128.2, 127.7, 50, 31)
    data = np.full((256, 256), 2, dtype=np.float32)
    data[123:128, 125:130] = -3
    result = analyze(data, h, frame.cx, frame.cy, 50, 31, 1.5)
    p = result["profile"]
    radius = p["radius"][-1]
    y, x = np.mgrid[:256, :256]
    e, n = frame.pixels_to_sky(x, y)
    minor, major = frame.sky_to_disk(e, n)
    selected = np.hypot(minor, major) <= radius
    expected = float(data[selected].sum()) * p["units"]["flux_factor"]
    assert np.isclose(p["cumulative"]["flux_jy"][-1], expected, rtol=1e-7)
    assert expected < float(np.maximum(data, 0)[selected].sum()) * p["units"]["flux_factor"]
    assert p["cumulative"]["unit"] == "Jy"


@pytest.mark.parametrize(
    "remove,flux,tb", [(["BUNIT"], False, False), (["BMAJ", "BMIN"], False, False), (["RESTFRQ"], True, False)]
)
def test_missing_metadata_never_invents_kelvin_or_flux(remove, flux, tb):
    data, h, f = disk()
    for k in remove:
        del h[k]
    p = analyze(data, h, f.cx, f.cy, f.incl, f.pa, 2)["profile"]
    assert p["cumulative"]["available"] is flux
    assert p["tb_available"] is tb
    if not tb:
        assert all(v is None for v in p["tb"])
    if not flux:
        assert p["cumulative"]["reason"]


def test_gaussian_curve_exactly_includes_fitted_background():
    r = np.linspace(0, 3, 301)
    y = 4 * np.exp(-0.5 * ((r - 1.3) / 0.18) ** 2) - 0.2
    fit = fit_profile(r, y, 0.6, 2.0)
    assert fit["status"] == "success"
    assert abs(fit["background"] + 0.2) < 1e-6
    expected = fit["amplitude"] * np.exp(-0.5 * ((r - fit["peak_radius"]) / fit["sigma"]) ** 2) + fit["background"]
    np.testing.assert_allclose(fit["model"], expected, rtol=1e-12)
    assert fit_profile(r, y, 0, 0)["status"] == "not_requested"
    assert fit_profile(r, y, 1.3, 1.31)["status"] == "insufficient_data"


def test_number_of_gaussians_is_found_from_the_profile():
    r = np.linspace(0, 2, 401)
    rings = [(5, 0.4, 0.06), (2, 0.62, 0.06), (1, 1.3, 0.12)]
    clean = sum(a * np.exp(-0.5 * ((r - c) / s) ** 2) for a, c, s in rings) + 0.1
    for level in (0, 0.05, 0.2):
        noise = gaussian_filter1d(np.random.default_rng(3).normal(size=len(r)), 4)
        y = clean + level * noise / noise.std()
        fit = fit_profile(r, y, 0, 2, components=0, resolution=0.047)
        assert fit["status"] == "success" and fit["automatic"]
        assert [round(c["peak_radius"], 1) for c in fit["components"]] == [0.4, 0.6, 1.3]
    np.testing.assert_allclose(
        fit["model"],
        fit["background"]
        + sum(
            c["amplitude"] * np.exp(-0.5 * ((r - c["peak_radius"]) / c["sigma"]) ** 2) for c in fit["components"]
        ),
    )
    assert fit["amplitude"] == max(c["amplitude"] for c in fit["components"])
    assert len(fit_profile(r, clean, 0, 2, components=2)["components"]) == 2
    single = fit_profile(r, clean, 0.2, 0.5)
    assert len(single["components"]) == 1 and not single["automatic"]


def test_gaussians_describe_structures_and_not_the_shape_of_one_ring():
    r = np.linspace(0, 1.2, 401)

    def bump(a, c, s):
        return a * np.exp(-0.5 * ((r - c) / s) ** 2)

    # One ring with a slow outer wing is not a stack of rings at the same place.
    wing = np.where(r < 0.4, bump(1, 0.4, 0.06), bump(1, 0.4, 0.11))
    fit = fit_profile(r, wing, 0, 1.2, components=0, resolution=0.05)
    centres = [c["peak_radius"] for c in fit["components"]]
    assert len(centres) <= 2 and all(np.diff(centres) > 0.05)
    # A shoulder without its own maximum is a ring of its own.
    shoulder = bump(1, 0.35, 0.06) + bump(0.35, 0.52, 0.06)
    fit = fit_profile(r, shoulder, 0, 1.2, components=0, resolution=0.05)
    np.testing.assert_allclose([c["peak_radius"] for c in fit["components"]], [0.35, 0.52], atol=0.02)
    # Peak at the centre over a smooth disk: named for what they are.
    fit = fit_profile(r, bump(1, 0, 0.04) + bump(0.4, 0, 0.35), 0, 1.2, components=0, resolution=0.05)
    assert sorted(c["kind"] for c in fit["components"]) == ["centre", "extended"]


def test_automatic_noise_ignores_the_disk():
    from disco.core.science import background_noise

    rng = np.random.default_rng(5)
    data, h, f = disk()
    y, x = np.indices(data.shape)
    source = np.exp(-0.5 * (np.hypot(x - f.cx, y - f.cy) * f.scale / 0.3) ** 2)
    noisy = source + rng.normal(0.01, 0.02, data.shape)
    found = background_noise(noisy, h, f.cx, f.cy, f.incl, f.pa, 1.0)
    assert abs(found["stddev"] - 0.02) < 0.002 and abs(found["mean"] - 0.01) < 0.003
    assert background_noise(np.full(data.shape, np.nan), h, f.cx, f.cy, 0, 0, 1.0) is None


def test_automatic_noise_does_not_depend_on_the_starting_radius():
    """An outline still smaller than the disk must not measure the disk."""
    from disco.core.science import background_noise
    from tests.conftest import make_synthetic_disk

    data, h = make_synthetic_disk(size=512, cx=256, cy=256, incl=48, pa=27, noise=0.05)
    whole = background_noise(data, h, 256, 256, 48, 27, 4.0)
    small = background_noise(data, h, 256, 256, 48, 27, 1.0)
    for found in (whole, small):
        assert abs(found["rms"] - 0.05) < 0.005
        assert found["rms"] == pytest.approx(np.hypot(found["mean"], found["stddev"]))


@pytest.mark.parametrize("incl,pa", [(40, 90), (55, 27), (30, 150)])
def test_find_disk_recovers_the_outline(incl, pa):
    from disco.core.science import find_disk
    from tests.conftest import make_synthetic_disk

    data, h = make_synthetic_disk(cx=120, cy=133, incl=incl, pa=pa)
    found = find_disk(data, h)
    assert abs(found["cx"] - 120) < 1 and abs(found["cy"] - 133) < 1
    assert abs(found["incl"] - incl) < 4
    assert abs((found["pa"] - pa + 90) % 180 - 90) < 4
    assert 2.0 < found["rout"] < 4.5  # ring at 1.65 arcsec, sigma 0.54


def test_find_disk_warns_when_the_outline_is_unreliable():
    from disco.core.science import find_disk
    from tests.conftest import make_synthetic_disk

    data, h = make_synthetic_disk()
    assert find_disk(data, h)["warning"] is None
    y, x = np.indices(data.shape)
    assert "lopsided" in find_disk(data * np.where(x > 128, 1, 0.1), h)["warning"]
    # A second disk is announced; an outer ring of the same disk is not.
    pair = make_synthetic_disk(size=512, cx=130, cy=250, noise=0.05)[0]
    second = make_synthetic_disk(size=512, cx=390, cy=250, noise=0, peak=4, incl=20, pa=10)[0]
    assert find_disk(pair, h)["warning"] is None
    assert "another source" in find_disk(pair + second, h)["warning"]
    outer = make_synthetic_disk(size=512, cx=130, cy=250, noise=0, rout_pix=30)[0]
    y, x = np.indices(pair.shape)
    tilted = np.hypot(x - 130, (y - 250) / np.cos(np.deg2rad(40)))
    ringed = outer + 3 * np.exp(-0.5 * ((tilted - 80) / 5) ** 2) + np.random.default_rng(3).normal(0, 0.05, pair.shape)
    assert find_disk(ringed, h)["warning"] is None
    data, h = make_synthetic_disk(cx=20)
    assert "edge" in find_disk(data, h)["warning"]


def test_find_disk_declines_an_empty_field():
    from disco.core.science import find_disk
    from tests.conftest import make_synthetic_disk

    data, h = make_synthetic_disk(peak=0.0)
    assert find_disk(data, h) is None


def test_cut_profile_does_not_sink_the_background():
    """A fit window ending on the disk used to add wide Gaussians over a negative sky."""
    r = np.arange(0, 0.59, 0.003)
    y = 0.8 * np.exp(-0.5 * ((r - 0.26) / 0.05) ** 2) + 0.55 * np.exp(-0.5 * ((r - 0.42) / 0.08) ** 2)
    fit = fit_profile(r, y, 0, 0.59, components=0, resolution=0.031)
    assert fit["background"] > -0.05 and len(fit["components"]) == 2
    assert all(c["amplitude"] < 1.0 for c in fit["components"])


def test_default_field_covers_the_upright_view():
    data, h, f = disk()
    for pa in (0, 45, 80):
        out = analyze(data, h, f.cx, f.cy, 30, pa, 1.0)
        meta = out["products"]["deproj"]
        side = meta["width"] * meta["pixel_scale"] / (abs(np.cos(np.deg2rad(pa))) + abs(np.sin(np.deg2rad(pa))))
        assert side >= 2 * 1.0 * 1.2
        assert len(out["profile"]["radius"]) == int(1.0 / meta["pixel_scale"] + 1e-9) + 1
    assert analyze(data, h, f.cx, f.cy, 30, 45, 1.0, fov_arcsec=2.4)["geometry"]["fov_cartesian"] < 2.5


def test_nan_coverage_is_not_zero_and_fov_not_silently_truncated():
    data, h, f = disk(center=(15.25, 17.5))
    data[10:16, 12:18] = np.nan
    result = analyze(data, h, f.cx, f.cy, f.incl, f.pa, 2)
    assert np.isnan(result["results"]["deproj"]).any()
    assert np.isfinite(result["results"]["deproj"]).any()
    assert min(result["profile"]["coverage"]) < 1
    with pytest.raises(ValueError, match="twice"):
        analyze(data, h, f.cx, f.cy, f.incl, f.pa, 2, fov_arcsec=3)
    with pytest.raises(ValueError, match="4096"):
        analyze(data, h, f.cx, f.cy, f.incl, f.pa, 2, fov_arcsec=1000)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "upload_dir", str(tmp_path / "uploads"))
    store.clear(wipe_disk=False)
    with TestClient(create_app()) as c:
        yield c


def setup_entry(tmp_path):
    data, h, f = disk()
    path = tmp_path / "science.fits"
    fits.PrimaryHDU(data=data, header=h).writeto(path)
    params = dict(cx=f.cx, cy=f.cy, incl=f.incl, pa=f.pa, rout=2, fit_rmin=0.6, fit_rmax=1.8, fov_arcsec=None)
    result = analyze(data, h, **params)
    entry = ImageEntry("science", "science.fits", str(path), data, h, f.scale, params=params)
    entry.results = result["results"]
    entry.profile_data = result["profile"]
    entry.fit = result["fit"]
    entry.geometry = result["geometry"]
    entry.product_metadata = result["products"]
    entry.analysis = dict(id="run-1", params=dict(params), created_at=1)
    for descriptor in entry.product_metadata.values():
        descriptor["run_id"] = "run-1"
    store.add_image(entry)
    return entry


def test_source_fits_export_is_byte_exact(client, tmp_path):
    entry = setup_entry(tmp_path)
    response = client.get("/api/download_fits?type=data&image_id=science")
    assert response.content == open(entry.path, "rb").read()


def test_product_fits_axes_and_probe_agree(client, tmp_path):
    entry = setup_entry(tmp_path)
    for product in ("deproj", "polar", "residuals"):
        metadata = entry.product_metadata[product]
        response = client.get(f"/api/download_fits?type={product}&image_id=science")
        with fits.open(io.BytesIO(response.content)) as hdul:
            assert hdul[0].header["CRPIX1"] == metadata["axes"][0]["reference_pixel"] + 1
            assert hdul[0].header["BUNIT"] == "mJy/beam"
            assert "BMAJ" not in hdul[0].header
        x = metadata["width"] // 2
        y = metadata["height"] // 2
        probe = client.post("/api/probe", json=dict(image_id="science", product=product, x=x, y=y)).json()
        assert probe["unit"] == "mJy/beam" and probe["run_id"] == "run-1"
        if product != "polar":
            assert abs(probe["radius"]) < 1e-6
        else:
            assert abs(probe["azimuth"]) < 1e-6


def test_refit_does_not_recompute_products_and_checks_revision(client, tmp_path):
    entry = setup_entry(tmp_path)
    arrays = dict(entry.results)
    response = client.post("/api/v2/images/science/refit", json=dict(run_id="run-1", rmin=0.8, rmax=1.6))
    assert response.status_code == 200, response.text
    assert response.json()["fit"]["status"] == "success"
    assert all(entry.results[k] is array for k, array in arrays.items())
    automatic = client.post(
        "/api/v2/images/science/refit", json=dict(run_id="run-1", rmin=0.8, rmax=1.6, components=0)
    ).json()
    assert automatic["fit"]["automatic"] and automatic["analysis"]["params"]["fit_components"] == 0
    assert not automatic["analysis"]["fit_outdated"]
    assert (
        client.post("/api/v2/images/science/refit", json=dict(run_id="old-run", rmin=0.8, rmax=1.6)).status_code == 409
    )
    entry.params["incl"] = 60
    assert analysis_state(entry)["status"] == "outdated"
    assert entry.analysis["params"]["incl"] == 55


def test_csv_and_svg_exports_have_physical_axes_and_negative_values(client, tmp_path):
    setup_entry(tmp_path)
    csv = client.get("/api/v2/images/science/profile.csv").text
    assert "radius_arcsec" in csv and "intensity_mJy/beam" in csv and "flux_Jy" in csv and "run-1" in csv
    assert "aperture_coverage" in csv and "background" in csv and "Rayleigh-Jeans" in csv
    response = client.post(
        "/api/render_plot", json=dict(image_id="science", type="deproj", format="svg", stretch="linear")
    )
    assert response.status_code == 200, response.text
    svg = base64.b64decode(response.json()["image"].split(",", 1)[1]).decode()
    assert "Disk minor-axis offset" in svg and "mJy/beam" in svg
    assert "RA Offset" not in svg


def test_statistics_flux_unit_uses_native_conversion(client, tmp_path):
    entry = setup_entry(tmp_path)
    values = entry.data[np.isfinite(entry.data)]
    frame = DiskFrame(entry.header, 0, 0)
    response = client.post("/api/v2/statistics", json={"image_id": entry.id}).json()
    assert response["unit"] == "mJy/beam"
    assert response["flux_unit"] == "Jy"
    assert response["stats"]["flux"] == pytest.approx(
        float(values.astype(float).sum()) * unit_contract(entry.header, frame.area)["flux_factor"]
    )
    derived = client.post("/api/v2/statistics", json={"image_id": entry.id, "product": "deproj"}).json()
    assert derived["stats"]["flux"] is None


def test_unavailable_product_is_never_replaced_by_source(client, tmp_path):
    entry = setup_entry(tmp_path)
    entry.results.clear()
    response = client.post("/api/probe", json={"image_id": entry.id, "product": "deproj", "x": 4, "y": 5})
    assert response.status_code == 404
    assert client.get(f"/api/pixels?image_id={entry.id}&product=deproj").status_code == 404


def test_workspace_records_immutable_run_parameters(client, tmp_path):
    entry = setup_entry(tmp_path)
    entry.params["incl"] = 61
    state = store.export_state()
    row = next(i for i in state["images"] if i["id"] == entry.id)
    assert row["params"]["incl"] == 61
    assert row["analysis"]["params"]["incl"] == 55
    response = client.post("/api/v2/workspace/restore", json={"state": state})
    assert response.status_code == 200
    assert store.images[entry.id].params["incl"] == 61
    assert store.images[entry.id].analysis["params"]["incl"] == 55
    assert analysis_state(store.images[entry.id])["status"] == "unavailable"


def test_wcs_does_not_emit_observatory_fix_warnings_in_request_threads(monkeypatch):
    import warnings

    h = header()
    h["DATE-OBS"] = "2014-07-01T04:18:25.5"
    h["OBSGEO-X"] = 2225061.1636
    h["OBSGEO-Y"] = -5440057.36994
    h["OBSGEO-Z"] = -2481681.15054

    def no_warnings(*args, **kwargs):
        raise AssertionError("Request-time WCS construction must not enter Astropy's global warning logger")

    monkeypatch.setattr(warnings, "warn", no_warnings)
    frame = DiskFrame(h, 127.25, 127.5)
    east, north = frame.pixels_to_sky(127.25, 127.5)
    assert abs(east) < 1e-6 and abs(north) < 1e-6


def test_source_revision_changes_when_a_file_is_relocated(client, tmp_path):
    entry = setup_entry(tmp_path)
    first = client.get(f"/api/raster/meta?image_id={entry.id}").json()
    response = client.post("/api/v2/images/open", json={"path": entry.path, "image_id": entry.id})
    assert response.status_code == 200
    second = client.get(f"/api/raster/meta?image_id={entry.id}").json()
    assert first["source_revision"] != second["source_revision"]


def test_spatial_cut_uses_product_axes_not_the_original_wcs(client, tmp_path):
    entry = setup_entry(tmp_path)
    metadata = entry.product_metadata["deproj"]
    response = client.post(
        "/api/v2/spatial-profile",
        json={"image_id": entry.id, "product": "deproj", "x0": 10, "y0": 10, "x1": 40, "y1": 50, "samples": 2},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    expected = np.hypot(30 * metadata["axes"][0]["increment"], 40 * metadata["axes"][1]["increment"])
    assert result["samples"][-1]["offset"] == pytest.approx(expected)
    assert result["unit"] == "mJy/beam" and result["offset_unit"] == "arcsec"


def test_figure_beam_position_angle_is_east_of_north(tmp_path):
    import matplotlib.pyplot as plt

    from disco.server.render_utils import draw_product
    from disco.server.schemas import PlotParams

    entry = setup_entry(tmp_path)
    entry.header["BPA"] = 37
    figure, axes = plt.subplots()
    try:
        draw_product(axes, entry, PlotParams(type="data", show_beam=True))
        assert axes.patches[0].angle == -37
    finally:
        plt.close(figure)


def test_projected_region_paths():
    from disco.core.regions import region_mask

    def ring(r):
        t = np.linspace(0, 2 * np.pi, 200, endpoint=False)
        return [dict(x=float(50 + r * np.cos(a)), y=float(50 + r * np.sin(a))) for a in t]

    annulus = dict(type="annulus", cx=50, cy=50, r_in=10, r_out=30)
    path = dict(type="path", open=False, rings=[ring(30), ring(10)])
    exact, projected = region_mask((101, 101), annulus), region_mask((101, 101), path)
    assert not projected[50, 50]
    assert np.count_nonzero(exact ^ projected) < 0.02 * exact.sum()
    ends = [dict(x=5, y=5), dict(x=5, y=25)]
    line = region_mask((101, 101), dict(type="path", open=True, rings=[], lines=[ends]))
    np.testing.assert_array_equal(line, region_mask((101, 101), dict(type="line", x0=5, y0=5, x1=5, y1=25)))

    # Large images are read in strips; a path must not depend on where they end.
    from disco.server.routers.workspace import _region_values

    data = np.arange(300 * 100, dtype=float).reshape(300, 100)
    tall = dict(type="path", open=False, rings=[[dict(x=10, y=100), dict(x=60, y=100), dict(x=60, y=200), dict(x=10, y=200)]])
    values = np.concatenate(list(_region_values(data, tall)))
    assert np.sort(values).tolist() == np.sort(data[region_mask(data.shape, tall)]).tolist()


def test_health_identifies_the_running_server():
    from fastapi.testclient import TestClient

    from disco.server.app import BOOT_ID, app

    with TestClient(app) as client:
        assert client.get("/api/health").json()["boot"] == BOOT_ID


def test_faint_outer_rings_are_found_beside_a_bright_centre():
    r = np.arange(0, 2, 0.005)

    def bump(a, c, s):
        return a * np.exp(-0.5 * ((r - c) / s) ** 2)

    y = bump(4, 0, 0.06) + 0.8 * np.exp(-r / 0.25) + bump(0.3, 0.7, 0.05) + bump(0.03, 1.5, 0.08)
    fit = fit_profile(r, y, 0, 2, components=0, resolution=0.05, errors=np.full(len(r), 2e-3))
    rings = [c["peak_radius"] for c in fit["components"] if c["kind"] == "ring"]
    assert any(abs(c - 1.5) < 0.03 for c in rings) and any(abs(c - 0.7) < 0.02 for c in rings)
    # The slope of the disk is not turned into background.
    assert fit["background"] < 0.01


def test_a_fit_starts_from_the_given_gaussians_and_keeps_the_held_values(client, tmp_path):
    setup_entry(tmp_path)
    r = np.arange(0, 2, 0.01)
    y = 2 * np.exp(-0.5 * ((r - 0.5) / 0.08) ** 2) + np.exp(-0.5 * ((r - 1.2) / 0.1) ** 2) + 0.1 + 0.05 * r
    guesses = [
        dict(amplitude=1, peak_radius=0.55, fwhm=0.3),
        dict(amplitude=1, peak_radius=1.1, fwhm=0.2, fixed=["fwhm", "peak_radius"]),
    ]
    free = fit_profile(r, y, 0, 2, 0, guesses=[guesses[0], dict(guesses[1], fixed=[])], baseline="linear")
    np.testing.assert_allclose([c["peak_radius"] for c in free["components"]], [0.5, 1.2], atol=1e-4)
    np.testing.assert_allclose([free["background"], free["slope"]], [0.1, 0.05], atol=1e-3)
    held = fit_profile(r, y, 0, 2, 0, guesses=guesses)
    second = held["components"][1]
    assert abs(second["peak_radius"] - 1.1) < 1e-12 and abs(second["fwhm"] - 0.2) < 1e-12
    assert second["errors"]["fwhm"] is None and second["errors"]["amplitude"] > 0 and held["slope"] == 0
    window = dict(run_id="run-1", rmin=0.8, rmax=1.6, components=0, guesses=[guesses[1]], baseline="none")
    answer = client.post("/api/v2/images/science/refit", json=window).json()
    assert answer["fit"]["edited"] and answer["fit"]["background"] == 0
    assert answer["analysis"]["params"]["fit_guesses"][0]["fixed"] == ["fwhm", "peak_radius"]
    window["guesses"][0]["fwhm"] = 0
    assert client.post("/api/v2/images/science/refit", json=window).status_code == 422
