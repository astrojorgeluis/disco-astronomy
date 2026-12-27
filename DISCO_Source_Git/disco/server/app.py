"""FastAPI application factory."""

from __future__ import annotations

import os
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from disco import __version__
from disco.server import jobs, presence
from disco.server.routers import analysis, catalogs, exports, images, render, session_api, tiles, workspace
from disco.server.session import store

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Tells an open page that DISCO was started again.
BOOT_ID = uuid.uuid4().hex
STATIC_DIR = os.path.join(BASE_DIR, "static")


@asynccontextmanager
async def lifespan(app: FastAPI):
    os.makedirs(store.upload_dir, exist_ok=True)
    yield
    jobs.shutdown()
    store.clear(wipe_disk=False)


def create_app() -> FastAPI:
    app = FastAPI(title="DISCO", version=__version__, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[
            "X-DISCO-X0",
            "X-DISCO-Y0",
            "X-DISCO-Width",
            "X-DISCO-Height",
            "X-DISCO-Min",
            "X-DISCO-Max",
            "X-DISCO-P995",
            "X-DISCO-P999",
            "X-DISCO-PixelScale",
            "X-DISCO-Decimation",
            "X-DISCO-FullWidth",
            "X-DISCO-FullHeight",
            "X-DISCO-TileSize",
            "X-DISCO-Level",
            "X-DISCO-TileX",
            "X-DISCO-TileY",
        ],
    )

    for r in (images.router, analysis.router, render.router, catalogs.router, session_api.router, tiles.router):
        app.include_router(r, prefix="/api")
        app.include_router(r)  # backward-compatible unprefixed routes

    app.include_router(workspace.router)
    app.include_router(exports.router)
    app.include_router(jobs.router)
    app.include_router(presence.router)

    assets = os.path.join(STATIC_DIR, "assets")
    if os.path.isdir(assets):
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/api/health")
    def health():
        return {"status": "ok", "images": len(store.images), "boot": BOOT_ID}

    @app.get("/{full_path:path}")
    async def serve_react_app(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        potential = os.path.join(STATIC_DIR, full_path) if full_path else ""
        if full_path and os.path.isfile(potential):
            response = FileResponse(potential)
        else:
            index = os.path.join(STATIC_DIR, "index.html")
            if not os.path.isfile(index):
                return JSONResponse(
                    {"detail": "GUI static assets not built. Run: cd client && npm run build:disco"},
                    status_code=503,
                )
            response = FileResponse(index)
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        return response

    return app


app = create_app()
