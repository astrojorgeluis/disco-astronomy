"""Noise and revision-frozen viewer export contracts."""

import io

import numpy as np
import pytest
from astropy.io import fits
from astropy.wcs import WCS
from fastapi.testclient import TestClient
from test_scientific_workflow import header, setup_entry

from disco.server.app import create_app
from disco.server.session import store


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "upload_dir", str(tmp_path / "uploads"))
    store.clear(wipe_disk=False)
    with TestClient(create_app()) as client:
        yield client


def load(client, tmp_path, data, h=None):
    path = tmp_path / "source.fits"
    fits.PrimaryHDU(data, h).writeto(path, overwrite=True)
    entry = client.post("/api/v2/images/open", json={"path": str(path)}).json()
    return path, entry["id"]


def snapshot(image_id, **patch):
    return dict(
        image_id=image_id,
        source_revision=store.images[image_id].created_at,
        product="data",
        scope="visible",
        bounds=[3, 4, 12, 15],
        **patch,
    )


@pytest.mark.parametrize("values", [[8, 10, 12, np.nan], [3, 3, 3, np.nan], [np.nan] * 4, [np.nan, 5, np.nan, np.nan]])
def test_noise_and_rms_are_distinct(client, tmp_path, values):
    _, image_id = load(client, tmp_path, np.asarray(values, dtype="f4").reshape(2, 2))
    result = client.post("/api/v2/statistics", json={"image_id": image_id}).json()
    assert result["statistics_version"] == 2
    assert result["source_revision"] == store.images[image_id].created_at
    stats = result["stats"]
    valid = np.asarray(values)[np.isfinite(values)]
    assert stats["npix"] == valid.size
    if valid.size:
        assert stats["stddev"] == pytest.approx(np.std(valid))
        assert stats["rms"] == pytest.approx(np.sqrt(np.mean(valid**2)))
        assert stats["sumsq"] == pytest.approx(np.sum(valid**2))
    else:
        assert stats["stddev"] is None and stats["rms"] is None


def test_visible_source_preserves_native_units_nan_and_rotated_wcs(client, tmp_path):
    data = np.arange(32 * 32, dtype="f4").reshape(32, 32) / 1000
    data[7, 8] = np.nan
    h = header(True)
    h["BUNIT"] = "Jy/beam"
    path, image_id = load(client, tmp_path, data, h)
    before = path.read_bytes()
    response = client.post("/api/v2/exports/fits", json=snapshot(image_id))
    assert response.status_code == 200, response.text
    with fits.open(io.BytesIO(response.content)) as hdul:
        np.testing.assert_allclose(hdul[0].data, data[4:15, 3:12], equal_nan=True)
        out = hdul[0].header
        assert out["BUNIT"] == "Jy/beam"
        assert out["BMAJ"] == pytest.approx(h["BMAJ"])
        assert hdul[0].data.shape == (11, 9)
        world = WCS(h).celestial.pixel_to_world_values([3, 8], [4, 7])
        cropped = WCS(out).celestial.pixel_to_world_values([0, 5], [0, 3])
        np.testing.assert_allclose(world, cropped, atol=1e-10)
    full = {**snapshot(image_id), "scope": "full"}
    assert client.post("/api/v2/exports/fits", json=full).content == before
    assert path.read_bytes() == before


def test_stale_or_empty_snapshot_never_exports_other_data(client, tmp_path):
    _, image_id = load(client, tmp_path, np.ones((32, 32), dtype="f4"))
    frozen = snapshot(image_id)
    assert client.post("/api/v2/exports/fits", json={**frozen, "bounds": [99, 99, 101, 101]}).status_code == 422
    assert client.post("/api/v2/exports/fits", json={**frozen, "product": "deproj", "run_id": "old"}).status_code == 409
    store.images[image_id].created_at += 1
    assert client.post("/api/v2/exports/validate", json=frozen).status_code == 409
    assert client.post("/api/v2/exports/fits", json=frozen).status_code == 409


@pytest.mark.parametrize("version", [3, 4, 5])
def test_workspace_versions_preserve_viewer_settings(client, tmp_path, version):
    _, image_id = load(client, tmp_path, np.ones((32, 32), dtype="f4"))
    state = client.get("/api/session").json()
    assert state["version"] == 5
    state.update(
        version=version,
        cameras={"v": {"cx": 1.5, "cy": 3.5, "k": 2}},
        noise={"r": {"stddev": 2}},
        layout={"imported": True},
    )
    response = client.post("/api/v2/workspace/restore", json={"state": state})
    assert response.status_code == 200, response.text
    restored = response.json()
    for key in ("cameras", "noise", "layout"):
        assert restored[key] == state[key]


@pytest.mark.parametrize("product", ["deproj", "polar", "model", "residuals"])
def test_derived_crop_retains_product_calibration_and_checks_run(client, tmp_path, product):
    entry = setup_entry(tmp_path)
    payload = {**snapshot(entry.id), "product": product, "run_id": "run-1"}
    response = client.post("/api/v2/exports/fits", json=payload)
    assert response.status_code == 200, response.text
    with fits.open(io.BytesIO(response.content)) as hdul:
        np.testing.assert_allclose(hdul[0].data, entry.results[product][4:15, 3:12], equal_nan=True)
        for axis, offset in [(1, 3), (2, 4)]:
            description = entry.product_metadata[product]["axes"][axis - 1]
            assert hdul[0].header[f"CRPIX{axis}"] == pytest.approx(description["reference_pixel"] + 1 - offset)
            assert hdul[0].header[f"CUNIT{axis}"] == description["unit"]
        assert hdul[0].header["DISCORUN"] == "run-1"
        assert "BMAJ" not in hdul[0].header
    entry.analysis = {**entry.analysis, "id": "run-2"}
    assert client.post("/api/v2/exports/fits", json=payload).status_code == 409


def test_modified_source_file_rejects_frozen_export(client, tmp_path):
    path, image_id = load(client, tmp_path, np.ones((32, 32), dtype="f4"))
    payload = snapshot(image_id)
    fits.PrimaryHDU(np.zeros((32, 32), dtype="f4")).writeto(path, overwrite=True)
    assert client.post("/api/v2/exports/validate", json=payload).status_code == 409
    assert client.post("/api/v2/exports/fits", json=payload).status_code == 409


def test_source_crop_preserves_float64_precision(client, tmp_path):
    data = 1 + np.arange(32 * 32, dtype="f8").reshape(32, 32) * 1e-12
    _, image_id = load(client, tmp_path, data)
    response = client.post("/api/v2/exports/fits", json=snapshot(image_id))
    with fits.open(io.BytesIO(response.content)) as hdul:
        np.testing.assert_array_equal(hdul[0].data, data[4:15, 3:12])
        assert hdul[0].data.dtype.itemsize == 8


def test_scaled_integer_crop_is_not_scaled_twice(client, tmp_path):
    path = tmp_path / "scaled.fits"
    fits.PrimaryHDU(np.arange(32 * 32, dtype="i2").reshape(32, 32)).writeto(path)
    with fits.open(path, mode="update") as hdul:
        hdul[0].header["BSCALE"] = 2
        hdul[0].header["BZERO"] = 10
    image_id = client.post("/api/v2/images/open", json={"path": str(path)}).json()["id"]
    response = client.post("/api/v2/exports/fits", json=snapshot(image_id))
    with fits.open(io.BytesIO(response.content)) as hdul, fits.open(path) as original:
        np.testing.assert_array_equal(hdul[0].data, original[0].data[4:15, 3:12])


def test_noise_source_fingerprint_survives_reopening_unchanged_file(client, tmp_path):
    path, image_id = load(client, tmp_path, np.arange(32 * 32, dtype="f4").reshape(32, 32))
    first = client.post("/api/v2/statistics", json={"image_id": image_id}).json()
    assert first["source_file_revision"]
    client.post("/api/v2/images/open", json={"path": str(path), "image_id": image_id}).raise_for_status()
    second = client.post("/api/v2/statistics", json={"image_id": image_id}).json()
    assert first["source_revision"] != second["source_revision"]
    assert first["source_file_revision"] == second["source_file_revision"]
    assert (
        client.get(f"/api/raster/meta?image_id={image_id}").json()["source_file_revision"]
        == second["source_file_revision"]
    )
