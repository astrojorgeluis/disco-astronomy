"""Entry point of the analysis processes.

It lives outside ``disco.server`` so that a new process does not load the web server.
"""

from __future__ import annotations


def run_job(pipe, kind, path, image_id, params):
    try:
        from disco.core.fits_io import open_continuum

        loaded = open_continuum(path)
        if kind == "geometry":
            from disco.server.routers.analysis import optimize_geometry
            from disco.server.schemas import OptimizeParams
            from disco.server.session import ImageEntry, store

            image = ImageEntry(
                id=image_id,
                filename=loaded["filename"],
                path=path,
                data=loaded["data"],
                header=loaded["header"],
                pixel_scale=loaded["pixel_scale"],
            )
            store.images = {image_id: image}
            result = optimize_geometry(OptimizeParams(image_id=image_id, **params))
        else:
            from disco.core.profiles import run_measured_analysis

            result = run_measured_analysis(loaded["data"], loaded["header"], **params)
        pipe.send(("completed", result))
    except Exception as exc:
        pipe.send(("failed", str(exc)))
    finally:
        pipe.close()
