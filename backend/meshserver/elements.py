"""Element topology in one node order, the one CalculiX uses in input files.

Corner nodes come first, then one mid-side node per edge in the order of `edges`.
Parsers reorder their input to this.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Topology:
    name: str
    dimension: int
    corners: int
    edges: tuple[tuple[int, int], ...]
    # Corner indices, counter-clockwise when seen from outside.
    faces: tuple[tuple[int, ...], ...]
    quadratic: bool

    @property
    def nodes(self) -> int:
        return self.corners + (len(self.edges) if self.quadratic else 0)

    def middle(self, a: int, b: int) -> int:
        """Local index of the node between two corners."""
        for i, edge in enumerate(self.edges):
            if {a, b} == set(edge):
                return self.corners + i
        raise ValueError(f"{self.name} has no edge {a}-{b}")


def _pair(name: str, dimension: int, corners: int, edges, faces) -> dict[str, Topology]:
    linear = Topology(f"{name}{corners}", dimension, corners, edges, faces, False)
    full = corners + len(edges)
    return {linear.name: linear, f"{name}{full}": Topology(f"{name}{full}", dimension, corners, edges, faces, True)}


TOPOLOGY: dict[str, Topology] = {
    **_pair("tri", 2, 3, ((0, 1), (1, 2), (2, 0)), ((0, 1, 2),)),
    **_pair("quad", 2, 4, ((0, 1), (1, 2), (2, 3), (3, 0)), ((0, 1, 2, 3),)),
    **_pair(
        "tet", 3, 4,
        ((0, 1), (1, 2), (2, 0), (0, 3), (1, 3), (2, 3)),
        ((0, 2, 1), (0, 1, 3), (1, 2, 3), (2, 0, 3)),
    ),
    **_pair(
        "wedge", 3, 6,
        ((0, 1), (1, 2), (2, 0), (3, 4), (4, 5), (5, 3), (0, 3), (1, 4), (2, 5)),
        ((0, 2, 1), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)),
    ),
    **_pair(
        "hex", 3, 8,
        ((0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)),
        ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)),
    ),
}
