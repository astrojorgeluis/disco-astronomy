"""Cancellable analysis in isolated processes; no science runs in HTTP workers."""

from __future__ import annotations

import multiprocessing as mp
import threading
import time
import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from disco.server.session import store
from disco.worker import run_job

router = APIRouter(prefix="/api/v2/tasks", tags=["tasks"])
_jobs = {}
_lock = threading.RLock()


class TaskRequest(BaseModel):
    image_id: str
    kind: str = "pipeline"
    params: dict


def _collect(job, pipe, image):
    try:
        status, result = pipe.recv()
        with _lock:
            if job["status"] == "cancelled":
                return
            job["status"] = status
            if status == "failed":
                job["error"] = result
            elif store.images.get(image.id) is not image or image.__dict__.get("_task_id") != job["id"]:
                job["status"] = "superseded"
            elif job["kind"] == "geometry":
                job["result"] = result
            else:
                image.results = result["results"]
                image.extents = result["extents"]
                image.profile_data = result["profile"]
                image.geometry = result["geometry"]
                image.fit = result["fit"]
                image.analysis = dict(id=job["id"], params=dict(job["params"]), created_at=time.time())
                image.product_metadata = result["products"]
                for metadata in image.product_metadata.values():
                    metadata["run_id"] = job["id"]
                    metadata["params"] = dict(job["params"])
                image.pyramid = None
                image.pyramid_stats = None
                job["result"] = dict(
                    image_id=image.id,
                    profile=image.profile_data,
                    geometry=image.geometry,
                    fit=image.fit,
                    products=list(image.results),
                    productMetadata=image.product_metadata,
                    analysis=image.analysis,
                )
                store.trim_cache()
                store.log("run_pipeline", dict(image_id=image.id, params=image.params))
            job["progress"] = 1
    except (EOFError, OSError):
        with _lock:
            if job["status"] == "running":
                job.update(status="failed", error="Analysis worker exited unexpectedly")
    finally:
        pipe.close()
        job["_process"].join(timeout=2)


@router.post("")
def submit(params: TaskRequest):
    from disco.server.schemas import OptimizeParams, PipelineParams

    image = store.images.get(params.image_id)
    if image is None:
        raise HTTPException(404, "Image not found")
    if params.kind not in ("pipeline", "geometry"):
        raise HTTPException(422, "Unknown task kind")
    schema = PipelineParams if params.kind == "pipeline" else OptimizeParams
    try:
        validated = schema(**{**params.params, "image_id": params.image_id}).model_dump(exclude={"image_id"})
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    with _lock:
        for key, job in list(_jobs.items()):
            if job["status"] != "running" and time.time() - job["created_at"] > 3600:
                del _jobs[key]
        # Results live in their image: a few finished jobs are enough to answer polls.
        for key in [k for k, j in _jobs.items() if j["status"] != "running"][:-8]:
            del _jobs[key]
        if sum(j["status"] == "running" for j in _jobs.values()) >= 2:
            raise HTTPException(429, "Two analyses are already running; cancel one before starting another")
        context = mp.get_context("spawn")
        recv, send = context.Pipe(duplex=False)
        task_id = uuid.uuid4().hex
        process = context.Process(
            target=run_job, args=(send, params.kind, image.path, image.id, validated), daemon=True
        )
        job = dict(
            id=task_id,
            image_id=image.id,
            kind=params.kind,
            params=validated,
            status="running",
            progress=0,
            stage="Computing geometry" if params.kind == "geometry" else "Computing disk products",
            created_at=time.time(),
            _process=process,
        )
        image.__dict__["_task_id"] = task_id
        _jobs[task_id] = job
        process.start()
        send.close()
        threading.Thread(target=_collect, args=(job, recv, image), daemon=True).start()
    return task(task_id)


@router.get("/{task_id}")
def task(task_id: str):
    with _lock:
        job = _jobs.get(task_id)
        if not job:
            raise HTTPException(404, "Task not found")
        return {k: v for k, v in job.items() if not k.startswith("_")}


@router.delete("/{task_id}")
def cancel(task_id: str):
    with _lock:
        job = _jobs.get(task_id)
        if not job:
            raise HTTPException(404, "Task not found")
        if job["status"] == "running":
            job["status"] = "cancelled"
            job["_process"].terminate()
    return task(task_id)


def shutdown():
    for task_id in list(_jobs):
        cancel(task_id)
