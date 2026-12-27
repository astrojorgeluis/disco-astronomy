"""Prepare the image of the demo from the public DSHARP continuum images.

    python scripts/demo_images.py FOLDER [FOLDER FOR THE SMALL FITS FILES]

It is averaged in blocks to about 470 pixels and saved as 16-bit integers,
with everything that DISCO says about it in ``index.json``.
"""

import json
import sys
import tempfile
from pathlib import Path

import numpy as np
from astropy.io import fits

from disco.core.cnn_inference import load_model
from disco.core.disk_measure import measure_disk
from disco.core.fits_io import header_to_list, open_continuum
from disco.core.profiles import run_measured_analysis
from disco.core.science import DiskFrame, background_noise, safe, unit_contract
from disco.core.units import header_frequency
from disco.server.pyramid import _compute_stats

OUT = Path(__file__).resolve().parents[2] / "client" / "demo" / "images"
REFERENCE = OUT.parents[1] / "tests" / "demo-reference.json"
# Name, blocks and side in arcsec.
DISKS = [("AS209", 3, 4.2)]


def reduce(path, block, side):
    with fits.open(path, memmap=False) as hdus:
        header, data = hdus[0].header.copy(), np.squeeze(hdus[0].data).astype("f8")
    step = abs(header["CDELT2"]) * 3600
    half = int(side / step / 2 / block) * block
    y, x = np.unravel_index(np.nanargmax(data), data.shape)
    x0, y0 = int(x) - half, int(y) - half
    crop = data[y0 : y0 + 2 * half, x0 : x0 + 2 * half]
    n = 2 * half // block
    small = crop.reshape(n, block, n, block).mean(axis=(1, 3))
    out = fits.Header()
    for key in (
        "OBJECT",
        "TELESCOP",
        "BUNIT",
        "BMAJ",
        "BMIN",
        "BPA",
        "CTYPE1",
        "CTYPE2",
        "CRVAL1",
        "CRVAL2",
        "CUNIT1",
        "CUNIT2",
        "RADESYS",
        "EQUINOX",
    ):
        if key in header:
            out[key] = header[key]
    # The small image has no frequency axis.
    out["RESTFRQ"] = header_frequency(header)[0]
    for axis, start in (("1", x0), ("2", y0)):
        out["CDELT" + axis] = header["CDELT" + axis] * block
        out["CRPIX" + axis] = (header["CRPIX" + axis] - start - 0.5) / block + 0.5
    return small, out


def some(values, count=24):
    """A few values spread over an array, for the test."""
    flat = np.asarray(values, float).ravel()
    return safe(flat[np.linspace(0, flat.size - 1, count).astype(int)])


def expected(data, header, found):
    """What DISCO computes on the same image: client/tests/demo.test.js asks the demo for the same."""
    geometry = {k: found[k] for k in ("cx", "cy", "incl", "pa", "rout")}
    errors = {k: found[k] for k in ("incl_err", "pa_err", "centre_err")}
    out = run_measured_analysis(data, header, **geometry, **errors)
    profile, flux = out["profile"], out["profile"]["cumulative"]
    return dict(
        params={**geometry, **errors},
        shapes={k: list(v.shape) for k, v in out["results"].items() if k != "data"},
        products={k: some(v) for k, v in out["results"].items() if k != "data"},
        profile={k: some(profile[k]) for k in ("radius", "native", "native_error", "tb", "geometry_error")},
        flux={k: some(flux[k]) for k in ("flux_jy", "flux_noise_jy", "npix")},
        stats={
            k: v
            for k, v in _compute_stats(
                data[:: max(1, -(-max(data.shape) // 512)), :: max(1, -(-max(data.shape) // 512))]
            ).items()
            if k in ("min", "max", "p995", "median", "stddev")
        },
        disk=out["products"]["deproj"]["disk"],
    )


def main(folder, keep):
    OUT.mkdir(parents=True, exist_ok=True)
    network, index, reference = load_model(), [], {}
    for name, block, side in DISKS:
        data, header = reduce(Path(folder) / f"{name}_continuum.fits", block, side)
        sky = background_noise(data, header, data.shape[1] / 2, data.shape[0] / 2, 0, 0, side * 0.42)
        # Read back as DISCO does, in mJy/beam. Twenty steps for each sigma, unless the peak needs a coarser scale.
        unit = float(max(sky["stddev"] / 20, np.nanmax(np.abs(data)) / 32000))
        stored = np.round(data / unit).astype("<i2")
        stored.tofile(OUT / f"{name}.bin")
        path = Path(keep) / f"{name}_continuum.fits"
        fits.writeto(path, stored.astype("f4") * np.float32(unit), header, overwrite=True)
        image = open_continuum(str(path))
        data, header = np.asarray(image["data"][:, :]), image["header"]
        unit *= image["data"].factor
        frame = DiskFrame(header, data.shape[1] / 2, data.shape[0] / 2)
        found = measure_disk(data, header, network)
        print(name, data.shape, {k: round(float(found[k]), 3) for k in ("incl", "pa", "rout")})
        index.append(
            dict(
                id=name,
                filename=f"{name}.fits",
                width=data.shape[1],
                height=data.shape[0],
                unit=unit,
                header=header_to_list(header),
                pixel_scale=frame.scale,
                matrix=frame.matrix.tolist(),
                sky=[frame.cx, frame.cy, float(frame.center.ra.deg), float(frame.center.dec.deg)],
                beam=[header["BMAJ"] * 3600, header["BMIN"] * 3600],
                units=unit_contract(header, frame.area),
                found={k: safe([v])[0] if isinstance(v, (float, np.floating)) else v for k, v in found.items()},
            )
        )
        reference[name] = expected(data, header, found)
    REFERENCE.write_text(json.dumps(reference, separators=(",", ":")))
    (OUT / "index.json").write_text(json.dumps(index, separators=(",", ":")))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temporary:
        main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else temporary)
