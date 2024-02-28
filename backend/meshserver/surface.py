"""Outer surface of a mesh as triangles."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .mesh import Mesh


@dataclass
class Surface:
    # Rows of Mesh.points that are used, in the order the triangles refer to.
    nodes: np.ndarray
    triangles: np.ndarray
    # Element number of each triangle.
    elements: np.ndarray
    # Element edges on the surface as pairs, without the inner lines from splitting.
    edges: np.ndarray
    # Faces in terms of Mesh.points rows, before splitting.
    face_corners: list[tuple[int, ...]]
    face_middles: list[tuple[int, ...]]


def _split(corners: int, quadratic: bool) -> tuple[tuple[int, int, int], ...]:
    """Triangles of one face. Local nodes: corners, then the middles between them."""
    if corners == 3:
        return ((0, 3, 5), (3, 1, 4), (5, 4, 2), (3, 4, 5)) if quadratic else ((0, 1, 2),)
    if quadratic:
        return ((0, 4, 7), (4, 1, 5), (5, 2, 6), (6, 3, 7), (4, 5, 6), (4, 6, 7))
    return ((0, 1, 2), (0, 2, 3))


def extract_surface(mesh: Mesh, subdivide: bool = True) -> Surface:
    """Faces that belong to exactly one element. For shells, that is every face.

    With `subdivide`, faces of quadratic elements are split at their middle nodes, so
    curved edges and the field between corners are visible.
    """
    solid = mesh.dimension == 3
    faces, keys = [], []
    for block in mesh.blocks:
        topology = block.topology
        for face in topology.faces:
            pairs = list(zip(face, face[1:] + face[:1]))
            corners = block.nodes[:, face]
            middles = (
                block.nodes[:, [topology.middle(a, b) for a, b in pairs]]
                if topology.quadratic
                else np.empty((len(block.ids), 0), dtype=np.int64)
            )
            faces.append((corners, middles, block.ids))
            # Pad to four columns, so triangles and quads can be compared together.
            key = np.full((len(corners), 4), -1, dtype=np.int64)
            key[:, : corners.shape[1]] = np.sort(corners, axis=1)
            keys.append(key)

    if solid:
        _, inverse, count = np.unique(np.vstack(keys), axis=0, return_inverse=True, return_counts=True)
        outer = count[inverse.reshape(-1)] == 1
    else:
        outer = np.ones(sum(len(k) for k in keys), dtype=bool)

    triangles, elements, edges = [], [], []
    face_corners: list[tuple[int, ...]] = []
    face_middles: list[tuple[int, ...]] = []
    start = 0
    for corners, middles, ids in faces:
        keep = outer[start : start + len(corners)]
        start += len(corners)
        corners, middles, ids = corners[keep], middles[keep], ids[keep]
        face_corners += map(tuple, corners.tolist())
        face_middles += map(tuple, middles.tolist())
        n = corners.shape[1]
        quadratic = subdivide and middles.shape[1] > 0
        local = np.hstack([corners, middles]) if quadratic else corners
        for triangle in _split(n, quadratic):
            triangles.append(local[:, triangle])
            elements.append(ids)
        for i in range(n):
            a, b = local[:, i], local[:, (i + 1) % n]
            if quadratic:
                middle = local[:, n + i]
                edges += [np.column_stack([a, middle]), np.column_stack([middle, b])]
            else:
                edges.append(np.column_stack([a, b]))

    all_triangles = np.vstack(triangles)
    all_edges = np.unique(np.sort(np.vstack(edges), axis=1), axis=0)
    nodes, compact = np.unique(all_triangles, return_inverse=True)
    return Surface(
        nodes=nodes,
        triangles=compact.reshape(all_triangles.shape),
        elements=np.concatenate(elements),
        edges=np.searchsorted(nodes, all_edges),
        face_corners=face_corners,
        face_middles=face_middles,
    )
