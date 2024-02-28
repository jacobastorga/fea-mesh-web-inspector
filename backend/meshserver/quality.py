"""Element quality, computed from corner nodes."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .elements import Topology
from .mesh import Mesh

# For every corner, its neighbors in an order that gives a positive determinant.
_NEIGHBORS: dict[str, tuple[tuple[int, ...], ...]] = {
    "tri": ((1, 2), (2, 0), (0, 1)),
    "quad": ((1, 3), (2, 0), (3, 1), (0, 2)),
    "tet": ((1, 2, 3), (2, 0, 3), (0, 1, 3), (0, 2, 1)),
    "wedge": ((1, 2, 3), (2, 0, 4), (0, 1, 5), (5, 4, 0), (3, 5, 1), (4, 3, 2)),
    "hex": ((1, 3, 4), (2, 0, 5), (3, 1, 6), (0, 2, 7), (7, 5, 0), (4, 6, 1), (5, 7, 2), (6, 4, 3)),
}
# Value of the determinant at a corner of the ideal element, for unit edges.
_IDEAL = {"tri": np.sqrt(3) / 2, "quad": 1.0, "tet": np.sqrt(0.5), "wedge": np.sqrt(3) / 2, "hex": 1.0}


@dataclass(frozen=True)
class Metric:
    label: str
    # Whether small values are the bad ones.
    low_is_bad: bool
    # Beyond this, elements are worth a look. A rule of thumb, not a solver limit.
    limit: float


METRICS = {
    "scaled_jacobian": Metric("Scaled Jacobian", True, 0.2),
    "edge_ratio": Metric("Edge ratio", False, 5.0),
    "min_angle": Metric("Smallest face angle", True, 15.0),
}


def _family(topology: Topology) -> str:
    return topology.name.rstrip("0123456789")


def scaled_jacobian(points: np.ndarray, topology: Topology) -> np.ndarray:
    """Lowest corner determinant with edges scaled to length one, 1 for the ideal shape.

    Zero means flat and negative means inside out. Shells have no outside, so their
    sign is taken against the mean normal of the element: only a fold is negative.
    """
    family = _family(topology)
    values = []
    normal = None
    if topology.dimension == 2:
        a, b = (points[:, 1] - points[:, 0], points[:, 2] - points[:, 0]) if topology.corners == 3 else (
            points[:, 2] - points[:, 0], points[:, 3] - points[:, 1])
        normal = np.cross(a, b)
        normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-300)
    for corner, neighbors in enumerate(_NEIGHBORS[family]):
        edges = [points[:, n] - points[:, corner] for n in neighbors]
        length = np.prod([np.linalg.norm(e, axis=1) for e in edges], axis=0)
        third = edges[2] if normal is None else normal
        determinant = np.einsum("ij,ij->i", np.cross(edges[0], edges[1]), third)
        # Two nodes in the same place: treat as degenerate.
        values.append(np.where(length > 0, determinant / np.maximum(length, 1e-300), 0.0))
    return np.min(values, axis=0) / _IDEAL[family]


def edge_ratio(points: np.ndarray, topology: Topology) -> np.ndarray:
    lengths = np.stack([np.linalg.norm(points[:, a] - points[:, b], axis=1) for a, b in topology.edges], axis=1)
    shortest = lengths.min(axis=1)
    return np.where(shortest > 0, lengths.max(axis=1) / np.maximum(shortest, 1e-300), np.inf)


def min_angle(points: np.ndarray, topology: Topology) -> np.ndarray:
    smallest = np.full(len(points), 180.0)
    for face in topology.faces:
        n = len(face)
        for i in range(n):
            here = points[:, face[i]]
            a = points[:, face[(i + 1) % n]] - here
            b = points[:, face[i - 1]] - here
            # atan2 stays exact near 0 and 180 degrees, where arccos does not.
            angle = np.degrees(np.arctan2(np.linalg.norm(np.cross(a, b), axis=1), np.einsum("ij,ij->i", a, b)))
            smallest = np.minimum(smallest, angle)
    return smallest


_FUNCTIONS = {"scaled_jacobian": scaled_jacobian, "edge_ratio": edge_ratio, "min_angle": min_angle}


def compute(mesh: Mesh, metric: str) -> tuple[np.ndarray, np.ndarray]:
    """Element numbers and values, over all blocks."""
    function = _FUNCTIONS[metric]
    ids = np.concatenate([b.ids for b in mesh.blocks])
    values = np.concatenate([
        function(mesh.points[b.nodes[:, : b.topology.corners]], b.topology) for b in mesh.blocks
    ])
    return ids, values


def summarize(ids: np.ndarray, values: np.ndarray, metric: str, bins: int = 24, worst: int = 10) -> dict:
    info = METRICS[metric]
    finite = values[np.isfinite(values)]
    low, high = (float(finite.min()), float(finite.max())) if finite.size else (0.0, 1.0)
    if high - low < 1e-9:
        # Identical elements up to rounding. Give the one bar some width.
        low, high = low - 0.05, high + 0.05
    counts, edges = np.histogram(finite, bins=bins, range=(low, high))
    order = np.argsort(values if info.low_is_bad else -values, kind="stable")[:worst]
    bad = values < info.limit if info.low_is_bad else values > info.limit
    return {
        "metric": metric,
        "label": info.label,
        "limit": info.limit,
        "low_is_bad": info.low_is_bad,
        "beyond_limit": int(bad.sum()),
        "counts": counts.tolist(),
        "edges": edges.tolist(),
        "worst": [
            {"element": int(ids[i]), "value": float(values[i]) if np.isfinite(values[i]) else None} for i in order
        ],
    }
