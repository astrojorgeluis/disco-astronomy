"""Continuum workflow regressions, including source preservation and bounded reads."""

import base64
import io
import time

import numpy as np
import pytest
from astropy.io import fits
from fastapi.testclient import TestClient

from disco.core.fits_io import FitsSource
from disco.server.app import create_app
from disco.server.pyramid import PyramidLevel, _compute_stats, extract_tile
from disco.server.session import store


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "upload_dir", str(tmp_path / "uploads"))
    store.clear(wipe_disk=False)
    with TestClient(create_app()) as client:
        yield client


def image(tmp_path, data=None, name="image.fits", header=None):
    path = tmp_path / name
    data = np.arange(64 * 64, dtype=np.float32).reshape(64, 64) if data is None else data
    fits.PrimaryHDU(data=data, header=header).writeto(path, overwrite=True)
    return path


def open_image(client, path):
    response = client.post("/api/v2/images/open", json={"path": str(path)})
    assert response.status_code == 200, response.text
    return response.json()


def test_close_and_reset_never_delete_sources(client, tmp_path):
    path = image(tmp_path)
    before = path.read_bytes()
    entry = open_image(client, path)
    assert client.delete("/api/images/" + entry["id"]).status_code == 200
    assert path.read_bytes() == before
    open_image(client, path)
    client.post("/api/reset_session")
    assert path.read_bytes() == before


def test_many_images_are_not_evicted(client, tmp_path):
    path = image(tmp_path)
    ids = [open_image(client, path)["id"] for _ in range(8)]
    assert {i["id"] for i in client.get("/api/images").json()["images"]} == set(ids)
    assert all(isinstance(store.images[i].data, FitsSource) for i in ids)


def test_nan_survives_probe_tile_and_statistics(client, tmp_path):
    arr = np.full((32, 32), 3, dtype=np.float32)
    arr[2, 4] = np.nan
    entry = open_image(client, image(tmp_path, arr))
    probe = client.post("/api/probe", json={"image_id": entry["id"], "x": 4, "y": 2}).json()
    assert probe["value"] is None
    tile = client.get(f"/api/tiles/{entry['id']}/data/0/0/0")
    assert np.isnan(np.frombuffer(tile.content, dtype="<f4").reshape(256, 256)[2, 4])
    stats = client.post("/api/v2/statistics", json={"image_id": entry["id"]}).json()["stats"]
    assert stats["npix"] == 1023
    assert stats["mean"] == 3
    assert stats["flux"] is None  # Unknown beam: do not mislabel a sum as Jy.


def test_scaled_and_compressed_sections(tmp_path):
    path = image(tmp_path, np.arange(64, dtype=np.int16).reshape(8, 8))
    with fits.open(path, mode="update") as hdul:
        hdul[0].header["BSCALE"] = 2
        hdul[0].header["BZERO"] = 10
    source = FitsSource(path)
    np.testing.assert_array_equal(source[1:3, 2:5], np.arange(64).reshape(8, 8)[1:3, 2:5] * 2 + 10)
    compressed = tmp_path / "compressed.fits"
    fits.HDUList([fits.PrimaryHDU(), fits.CompImageHDU(data=np.arange(64, dtype=np.float32).reshape(8, 8))]).writeto(
        compressed
    )
    np.testing.assert_array_equal(FitsSource(compressed)[1:3, 2:5], np.arange(64).reshape(8, 8)[1:3, 2:5])


def test_image_extension_and_singleton_axes(tmp_path):
    path = tmp_path / "extension.fits"
    fits.HDUList([fits.PrimaryHDU(), fits.ImageHDU(data=np.ones((1, 1, 8, 8)))]).writeto(path)
    assert FitsSource(path).shape == (8, 8)
    tiny = image(tmp_path, np.ones((1, 8)), name="tiny.fits")
    assert FitsSource(tiny).shape == (1, 8)


def test_cubes_rejected_and_empty_hdu_rejected(client, tmp_path):
    cube = image(tmp_path, np.zeros((3, 8, 8)), name="cube.fits")
    assert client.post("/api/v2/images/open", json={"path": str(cube)}).status_code == 422
    path = tmp_path / "empty.fits"
    fits.PrimaryHDU().writeto(path)
    assert client.post("/api/v2/images/open", json={"path": str(path)}).status_code == 422


def test_lazy_pyramid_does_not_materialize_source():
    class Source:
        shape = (16385, 16385)

        def __array__(self, *args):
            raise AssertionError("Source materialized")

        def __getitem__(self, key):
            sy, sx = key
            ny = len(range(*sy.indices(self.shape[0])))
            nx = len(range(*sx.indices(self.shape[1])))
            assert ny * nx < 5_000_000
            return np.ones((ny, nx), dtype=np.float32)

    tile = extract_tile(PyramidLevel(Source(), 4), 0, 0)
    np.testing.assert_allclose(tile, 1)


def test_pyramid_nan_and_odd_edges():
    data = np.array([[1, np.nan, 3], [3, 5, 7], [9, 11, 13]], dtype=np.float32)
    level = PyramidLevel(data, 1)
    np.testing.assert_allclose(level[:, :], [[3, 5], [10, 13]])


def test_workspace_roundtrip_and_missing_file(client, tmp_path):
    path = image(tmp_path)
    entry = open_image(client, path)
    state = client.get("/api/session").json()
    state.update(layout={"example": True}, regions=[{"id": "r", "type": "point", "cx": 1, "cy": 1}])
    restored = client.post("/api/v2/workspace/restore", json={"state": state}).json()
    assert restored["images"][0]["id"] == entry["id"]
    assert restored["layout"] == state["layout"]
    assert restored["regions"] == state["regions"]
    assert restored["missing"] == []
    moved = tmp_path / "moved.fits"
    path.rename(moved)
    missing = client.post("/api/v2/workspace/restore", json={"state": state}).json()
    assert missing["missing"][0]["id"] == entry["id"]
    located = client.post("/api/v2/images/open", json={"path": str(moved), "image_id": entry["id"]}).json()
    assert located["id"] == entry["id"]


def test_invalid_workspace_does_not_clear_images(client, tmp_path):
    entry = open_image(client, image(tmp_path))
    assert client.post("/api/v2/workspace/restore", json={"state": {"version": 99}}).status_code == 422
    assert entry["id"] in store.images


def test_profile_uses_one_batch_and_preserves_gaps(client, tmp_path):
    arr = np.arange(64, dtype=np.float32).reshape(8, 8)
    arr[3, 3] = np.nan
    entry = open_image(client, image(tmp_path, arr))
    response = client.post(
        "/api/v2/spatial-profile", json={"image_id": entry["id"], "x0": 0, "y0": 0, "x1": 7, "y1": 7, "samples": 8}
    )
    samples = response.json()["samples"]
    assert samples[3]["I"] is None
    assert samples[7]["I"] == 63


def test_upload_is_non_destructive_and_validation(client, tmp_path):
    path = image(tmp_path, np.zeros((4, 8, 8)))
    response = client.post(
        "/api/upload", files={"file": ("cube.fits", io.BytesIO(path.read_bytes()), "application/fits")}
    )
    assert response.status_code == 422
    assert not list((tmp_path / "uploads").iterdir())


def test_unknown_product_and_image_fail_explicitly(client, tmp_path):
    entry = open_image(client, image(tmp_path))
    assert client.get(f"/api/raster?image_id={entry['id']}&product=not-a-product").status_code == 404
    assert client.get("/api/v2/images/no-such-image/state").status_code == 404


def test_jobs_complete_without_blocking_health(client, tmp_path):
    from tests.conftest import make_synthetic_disk

    data, header = make_synthetic_disk()
    entry = open_image(client, image(tmp_path, data, header=header))
    params = dict(cx=128, cy=128, incl=40, pa=90, rout=3)
    response = client.post("/api/v2/tasks", json=dict(image_id=entry["id"], kind="pipeline", params=params))
    assert response.status_code == 200, response.text
    task = response.json()
    assert client.get("/api/health").status_code == 200
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        task = client.get("/api/v2/tasks/" + task["id"]).json()
        if task["status"] != "running":
            break
        time.sleep(0.05)
    assert task["status"] == "completed", task
    assert "deproj" in task["result"]["products"]
    assert client.get("/api/v2/images/" + entry["id"] + "/state").json()["hasRunPipeline"]


def test_jobs_cancel_and_invalid_requests(client, tmp_path):
    entry = open_image(client, image(tmp_path))
    invalid = client.post(
        "/api/v2/tasks",
        json=dict(image_id=entry["id"], kind="pipeline", params=dict(cx=0, cy=0, incl=90, pa=0, rout=1)),
    )
    assert invalid.status_code == 422
    task = client.post(
        "/api/v2/tasks",
        json=dict(image_id=entry["id"], kind="geometry", params=dict(cx=32, cy=32, incl=30, pa=0, rout=1)),
    ).json()
    cancelled = client.delete("/api/v2/tasks/" + task["id"]).json()
    assert cancelled["status"] == "cancelled"
    assert client.get("/api/health").status_code == 200


def test_region_point_and_rotated_rectangle(client, tmp_path):
    data = np.arange(4096, dtype=np.float32).reshape(64, 64)
    entry = open_image(client, image(tmp_path, data))
    point = client.post(
        "/api/v2/statistics", json=dict(image_id=entry["id"], region=dict(type="point", cx=4, cy=2))
    ).json()["stats"]
    assert point["npix"] == 1 and point["mean"] == data[2, 4]
    from disco.core.regions import region_mask

    horizontal = region_mask((64, 64), dict(type="rectangle", x0=22, y0=30, x1=42, y1=34, rotation=0))
    vertical = region_mask((64, 64), dict(type="rectangle", x0=22, y0=30, x1=42, y1=34, rotation=90))
    assert horizontal[32, 40] and not vertical[32, 40]
    assert vertical[40, 32] and not horizontal[40, 32]


def test_shared_science_reads_only_crop():
    from disco.core.profiles import run_analysis_pipeline

    class LargeSource:
        shape = (16000, 16000)

        def __array__(self, *args):
            raise AssertionError("Full source materialized")

        def __getitem__(self, key):
            sy, sx = key
            assert (sy.stop - sy.start) * (sx.stop - sx.start) < 100000
            return np.ones((sy.stop - sy.start, sx.stop - sx.start), dtype=np.float32)

    result = run_analysis_pipeline(
        LargeSource(),
        fits.Header({"CDELT1": -0.05 / 3600, "CDELT2": 0.05 / 3600}),
        cx=8000,
        cy=8000,
        incl=40,
        pa=90,
        rout=1,
    )
    assert result["results"]["deproj"].shape == (128, 128)


def test_disk_and_memory_tile_cache_budgets(tmp_path):
    from disco.server.tile_cache import TileCache

    cache = TileCache(tmp_path / "cache", memory_bytes=100, disk_bytes=1000)
    calls = []

    def compute():
        calls.append(1)
        return np.ones((4, 4), dtype=np.float32)

    cache.get("one", compute)
    cache.get("two", compute)
    assert cache.bytes <= 100
    cache.entries.clear()
    cache.bytes = 0
    cache.get("one", compute)
    assert len(calls) == 2
    for i in range(20):
        cache.get(str(i), compute)
    assert sum(p.stat().st_size for p in (tmp_path / "cache").glob("*.npy")) <= 1000


def test_profile_angular_distance_uses_non_square_wcs(client, tmp_path):
    header = fits.Header(
        dict(
            CTYPE1="RA---TAN",
            CTYPE2="DEC--TAN",
            CRPIX1=1,
            CRPIX2=1,
            CRVAL1=10.0,
            CRVAL2=-30.0,
            CDELT1=-1 / 3600,
            CDELT2=2 / 3600,
        )
    )
    entry = open_image(client, image(tmp_path, np.ones((16, 16)), header=header))

    def length(x, y):
        return client.post(
            "/api/v2/spatial-profile", json=dict(image_id=entry["id"], x0=0, y0=0, x1=x, y1=y, samples=16)
        ).json()["samples"][-1]["offset"]

    assert abs(length(0, 10) / length(10, 0) - 2) < 1e-4


@pytest.mark.parametrize("version", [3, 4, 5, 6])
def test_workspace_supported_versions(client, version):
    response = client.post("/api/v2/workspace/restore", json={"state": {"version": version, "images": []}})
    assert response.status_code == 200, response.text


def _cut(encoded):
    return np.frombuffer(base64.b64decode(encoded), dtype="<f4")


def test_cursor_returns_native_value_row_and_column(client, tmp_path):
    data = np.arange(35, dtype=np.float32).reshape(5, 7)
    data[2, 3] = np.nan
    image_id = open_image(client, image(tmp_path, data))["id"]
    row = dict(x0=0, y0=2, x1=6, y1=2, samples=7)
    column = dict(x0=4, y0=0, x1=4, y1=4, samples=5)
    result = client.post(
        "/api/v2/cursor",
        json={
            "items": [
                dict(image_id=image_id, x=4, y=2, cuts=[row, column]),
                dict(image_id=image_id, x=3, y=2),
                dict(image_id=image_id, x=1e300, y=-1e300),
            ]
        },
    )
    assert result.status_code == 200
    first, blank, outside = result.json()["items"]
    assert first["value"] == data[2, 4]
    np.testing.assert_array_equal(_cut(first["cuts"][0]), data[2])
    np.testing.assert_array_equal(_cut(first["cuts"][1]), data[:, 4])
    # Blank and distant positions are absent, never zero.
    assert blank["value"] is None and outside["value"] is None


def test_cursor_cut_outside_image_is_nan_and_requests_are_bounded(client, tmp_path):
    image_id = open_image(client, image(tmp_path, np.ones((5, 7), dtype=np.float32)))["id"]
    cut = dict(x0=-2, y0=1, x1=8, y1=1, samples=11)
    body = {"items": [dict(image_id=image_id, cuts=[cut])]}
    values = _cut(client.post("/api/v2/cursor", json=body).json()["items"][0]["cuts"][0])
    np.testing.assert_array_equal(np.isnan(values), [True] * 2 + [False] * 7 + [True] * 2)
    assert client.post("/api/v2/cursor", json={"items": []}).status_code == 422
    body["items"][0]["cuts"][0]["samples"] = 10**6
    assert client.post("/api/v2/cursor", json=body).status_code == 422


def test_statistics_percentiles_match_native_data():
    data = np.random.default_rng(3).normal(size=(80, 90)).astype(np.float32)
    data[0, :5] = np.nan
    stats = _compute_stats(data)
    finite = data[np.isfinite(data)]
    # Same nearest-rank convention as p001...p999: limits are values in the data.
    ordered, n = np.sort(finite), finite.size
    np.testing.assert_array_equal(stats["percentiles"]["95"], [ordered[int(0.05 * n)], ordered[int(0.95 * n)]])
    np.testing.assert_allclose([stats["mean"], stats["stddev"]], [finite.mean(), finite.std()], atol=1e-5)
