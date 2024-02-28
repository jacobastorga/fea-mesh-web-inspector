"""HTTP API. Models live in memory and are dropped when newer ones need the room."""

from __future__ import annotations

import asyncio
import base64
import threading
from collections import OrderedDict
from dataclasses import dataclass
from functools import cached_property
from typing import Annotated
from uuid import uuid4

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request

from . import derived, quality
from .frd import parse_frd
from .gmsh import parse_gmsh
from .mesh import Field, Mesh, ParseError
from .surface import Surface, extract_surface

MAX_BYTES = 200_000_000
MAX_MODELS = 8


@dataclass
class Model:
    id: str
    name: str
    mesh: Mesh

    @cached_property
    def surface(self) -> Surface:
        return extract_surface(self.mesh)


class Store:
    def __init__(self, capacity: int):
        self.capacity = capacity
        self._models: OrderedDict[str, Model] = OrderedDict()
        self._lock = threading.Lock()

    def add(self, model: Model) -> None:
        with self._lock:
            self._models[model.id] = model
            while len(self._models) > self.capacity:
                self._models.popitem(last=False)

    def get(self, model_id: str) -> Model:
        with self._lock:
            if model_id not in self._models:
                raise HTTPException(404, "This model is not loaded. It may have been replaced by newer ones.")
            self._models.move_to_end(model_id)
            return self._models[model_id]


def parse(name: str, content: bytes) -> Mesh:
    """Choose the parser by content. File extensions are not reliable."""
    if content.startswith(b"    1C"):
        return parse_frd(content)
    if b"$MeshFormat" in content[:4096]:
        return parse_gmsh(content)
    raise ParseError(f"{name} is neither a Gmsh mesh (.msh) nor a CalculiX result (.frd)")


def pack(array: np.ndarray, kind: str) -> str:
    """Little-endian base64, which the client can view as a typed array."""
    return base64.b64encode(np.ascontiguousarray(array, dtype=kind).tobytes()).decode()


def describe(model: Model) -> dict:
    mesh = model.mesh
    fields: dict[str, dict] = {}
    for f in mesh.fields:
        entry = fields.setdefault(f.name, {"name": f.name, "scalars": derived.scalars(f), "steps": []})
        entry["steps"].append({"step": f.step, "time": f.time})
    low, high = mesh.points.min(axis=0), mesh.points.max(axis=0)
    return {
        "id": model.id,
        "name": model.name,
        "nodes": len(mesh.points),
        "elements": {b.type: len(b.ids) for b in mesh.blocks},
        "solid": mesh.dimension == 3,
        "bounds": [low.tolist(), high.tolist()],
        "fields": list(fields.values()),
        "metrics": [{"name": k, "label": m.label} for k, m in quality.METRICS.items()],
        "warnings": mesh.warnings,
    }


def _find(model: Model, name: str, index: int) -> Field:
    matching = [f for f in model.mesh.fields if f.name == name]
    if not matching:
        raise HTTPException(404, f"no field named {name}")
    if index >= len(matching):
        raise HTTPException(404, f"{name} has {len(matching)} steps")
    return matching[index]


def _extreme(model: Model, values: np.ndarray, row: int) -> dict:
    return {
        "node": int(model.mesh.node_ids[row]),
        "value": float(values[row]),
        "position": model.mesh.points[row].tolist(),
    }


def create_app(capacity: int = MAX_MODELS, max_bytes: int = MAX_BYTES) -> FastAPI:
    app = FastAPI(title="Mesh inspector")
    store = Store(capacity)

    @app.post("/api/models", status_code=201)
    async def upload(request: Request, name: Annotated[str, Query(min_length=1, max_length=200)]) -> dict:
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > max_bytes:
                raise HTTPException(413, f"files may have at most {max_bytes // 1_000_000} MB")

        def work() -> dict:
            model = Model(uuid4().hex, name, parse(name, bytes(body)))
            # Compute it now, so a file that cannot be shown fails on upload.
            model.surface
            store.add(model)
            return describe(model)

        try:
            return await asyncio.to_thread(work)
        except ParseError as error:
            raise HTTPException(422, str(error)) from error

    @app.get("/api/models/{model_id}")
    def info(model_id: str) -> dict:
        return describe(store.get(model_id))

    @app.get("/api/models/{model_id}/surface")
    def surface(model_id: str) -> dict:
        model = store.get(model_id)
        s = model.surface
        return {
            "points": pack(model.mesh.points[s.nodes], "<f4"),
            "node_ids": pack(model.mesh.node_ids[s.nodes], "<i4"),
            "triangles": pack(s.triangles, "<u4"),
            "elements": pack(s.elements, "<i4"),
            "edges": pack(s.edges, "<u4"),
        }

    @app.get("/api/models/{model_id}/scalar")
    def scalar(
        model_id: str, field: str, component: str, step: Annotated[int, Query(ge=0)] = 0
    ) -> dict:
        model = store.get(model_id)
        found = _find(model, field, step)
        try:
            values = derived.scalar(found, component)
        except KeyError:
            raise HTTPException(404, f"{field} has no component {component}") from None
        if not np.isfinite(values).any():
            raise HTTPException(422, f"{field} {component} has no values")
        # The extremes are those of the whole model. They can lie inside.
        return {
            "values": pack(values[model.surface.nodes], "<f4"),
            "min": _extreme(model, values, int(np.nanargmin(values))),
            "max": _extreme(model, values, int(np.nanargmax(values))),
        }

    @app.get("/api/models/{model_id}/displacement")
    def displacement(model_id: str, step: Annotated[int, Query(ge=0)] = 0) -> dict:
        model = store.get(model_id)
        values = np.nan_to_num(_find(model, "Displacement", step).values[:, :3])
        return {
            "values": pack(values[model.surface.nodes], "<f4"),
            "largest": float(np.linalg.norm(values, axis=1).max()),
        }

    @app.get("/api/models/{model_id}/quality/{metric}")
    def quality_of(model_id: str, metric: str) -> dict:
        model = store.get(model_id)
        if metric not in quality.METRICS:
            raise HTTPException(404, f"no metric named {metric}")
        ids, values = quality.compute(model.mesh, metric)
        order = np.argsort(ids)
        per_triangle = values[order][np.searchsorted(ids[order], model.surface.elements)]
        return {"values": pack(per_triangle, "<f4"), **quality.summarize(ids, values, metric)}

    return app
