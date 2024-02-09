"""Mesh container shared by the parsers and the analysis code."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .elements import TOPOLOGY, Topology


class ParseError(ValueError):
    pass


@dataclass
class Block:
    """Elements of one type. `nodes` holds row indices into `Mesh.points`."""

    type: str
    ids: np.ndarray
    nodes: np.ndarray

    @property
    def topology(self) -> Topology:
        return TOPOLOGY[self.type]


@dataclass
class Field:
    name: str
    components: list[str]
    # One row per mesh node, NaN where the file has no value.
    values: np.ndarray
    step: int
    time: float


@dataclass
class Mesh:
    node_ids: np.ndarray
    points: np.ndarray
    blocks: list[Block]
    fields: list[Field] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def elements(self) -> int:
        return sum(len(b.ids) for b in self.blocks)

    @property
    def dimension(self) -> int:
        return max((b.topology.dimension for b in self.blocks), default=0)


class NodeIndex:
    """Maps node numbers from the file to row indices."""

    def __init__(self, ids: np.ndarray):
        self.order = np.argsort(ids, kind="stable")
        self.sorted = ids[self.order]
        if (np.diff(self.sorted) == 0).any():
            raise ParseError("the same node number appears twice")

    def __call__(self, ids: np.ndarray) -> np.ndarray:
        position = np.searchsorted(self.sorted, ids)
        position = np.minimum(position, len(self.sorted) - 1)
        if len(self.sorted) == 0 or (self.sorted[position] != ids).any():
            raise ParseError("an element or a result refers to a node that is not in the file")
        return self.order[position]


def assemble(
    node_ids: np.ndarray, points: np.ndarray, elements: dict[str, tuple[list[int], list[list[int]]]],
    skipped: dict[str, int],
) -> tuple[Mesh, NodeIndex]:
    """Build a mesh from element lists that still use the file's node numbers."""
    if len(node_ids) == 0:
        raise ParseError("the file has no nodes")
    if not np.isfinite(points).all():
        raise ParseError("a node has a coordinate that is not a number")
    index = NodeIndex(node_ids)
    blocks = [
        Block(kind, np.array(ids, dtype=np.int64), index(np.array(nodes, dtype=np.int64)))
        for kind, (ids, nodes) in elements.items()
        if ids
    ]
    # Volume meshes usually list their boundary faces as elements as well. Those
    # would hide the surface computed from the volume, so only the highest
    # dimension is kept.
    top = max((b.topology.dimension for b in blocks), default=0)
    if top == 0:
        raise ParseError("the file has no surface or volume elements that can be shown")
    mesh = Mesh(node_ids, points, [b for b in blocks if b.topology.dimension == top])
    mesh.warnings = [f"skipped {count} elements of unsupported type {kind}" for kind, count in skipped.items()]
    return mesh, index
