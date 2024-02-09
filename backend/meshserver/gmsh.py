"""Reader for ASCII Gmsh meshes, format 2.2 and 4.1."""

from __future__ import annotations

from collections.abc import Iterator

import numpy as np

from .mesh import Field, Mesh, NodeIndex, ParseError, assemble

# Gmsh type number: our name, and for each of our nodes its position in Gmsh.
_TYPES: dict[int, tuple[str, tuple[int, ...]]] = {
    2: ("tri3", (0, 1, 2)),
    3: ("quad4", (0, 1, 2, 3)),
    4: ("tet4", (0, 1, 2, 3)),
    5: ("hex8", tuple(range(8))),
    6: ("wedge6", tuple(range(6))),
    9: ("tri6", tuple(range(6))),
    16: ("quad8", tuple(range(8))),
    11: ("tet10", (0, 1, 2, 3, 4, 5, 6, 7, 9, 8)),
    17: ("hex20", (0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 9, 16, 18, 19, 17, 10, 12, 14, 15)),
    18: ("wedge15", (0, 1, 2, 3, 4, 5, 6, 9, 7, 12, 14, 13, 8, 10, 11)),
    # Second order with extra nodes on faces and inside. Those are dropped.
    10: ("quad8", tuple(range(8))),
    12: ("hex20", (0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 9, 16, 18, 19, 17, 10, 12, 14, 15)),
    13: ("wedge15", (0, 1, 2, 3, 4, 5, 6, 9, 7, 12, 14, 13, 8, 10, 11)),
}
# Points and lines carry nothing to look at here and are left out silently.
_SILENT = {1, 8, 15, 26}


class _Lines:
    def __init__(self, text: str):
        self._iterator = enumerate(text.splitlines(), 1)
        self.number = 0

    def next(self) -> str:
        for self.number, line in self._iterator:
            if line.strip():
                return line.strip()
        raise ParseError("the file ends in the middle of a section")

    def ints(self, count: int) -> list[int]:
        parts = self.next().split()
        if len(parts) < count:
            raise ParseError(f"line {self.number}: expected {count} numbers")
        return [int(p) for p in parts]

    def sections(self) -> Iterator[str]:
        for self.number, line in self._iterator:
            if line.startswith("$") and not line.startswith("$End"):
                yield line.strip()[1:]


class _Elements:
    def __init__(self) -> None:
        self.found: dict[str, tuple[list[int], list[list[int]]]] = {}
        self.skipped: dict[str, int] = {}

    def add(self, kind: int, number: int, nodes: list[int]) -> None:
        if kind in _SILENT:
            return
        if kind not in _TYPES:
            self.skipped[str(kind)] = self.skipped.get(str(kind), 0) + 1
            return
        name, order = _TYPES[kind]
        if len(nodes) <= max(order):
            raise ParseError(f"element {number} has too few nodes for a {name}")
        ids, rows = self.found.setdefault(name, ([], []))
        ids.append(number)
        rows.append([nodes[i] for i in order])


def _nodes_v2(lines: _Lines) -> tuple[list[int], list[list[float]]]:
    ids, points = [], []
    for _ in range(lines.ints(1)[0]):
        parts = lines.next().split()
        ids.append(int(parts[0]))
        points.append([float(v) for v in parts[1:4]])
    return ids, points


def _nodes_v4(lines: _Lines) -> tuple[list[int], list[list[float]]]:
    ids, points = [], []
    for _ in range(lines.ints(4)[0]):
        count = lines.ints(4)[3]
        ids += [lines.ints(1)[0] for _ in range(count)]
        # Parametric coordinates may follow x, y, z.
        points += [[float(v) for v in lines.next().split()[:3]] for _ in range(count)]
    return ids, points


def _elements_v2(lines: _Lines, out: _Elements) -> None:
    for _ in range(lines.ints(1)[0]):
        number, kind, tags, *rest = lines.ints(3)
        out.add(kind, number, rest[tags:])


def _elements_v4(lines: _Lines, out: _Elements) -> None:
    for _ in range(lines.ints(4)[0]):
        _, _, kind, count = lines.ints(4)[:4]
        for _ in range(count):
            number, *nodes = lines.ints(1)
            out.add(kind, number, nodes)


def _node_data(lines: _Lines) -> tuple[str, float, int, int, list[int], list[list[float]]]:
    names = [lines.next().strip('"') for _ in range(lines.ints(1)[0])]
    reals = [float(lines.next()) for _ in range(lines.ints(1)[0])]
    integers = [lines.ints(1)[0] for _ in range(lines.ints(1)[0])]
    if len(integers) < 3:
        raise ParseError(f"line {lines.number}: $NodeData needs step, components and count")
    ids, values = [], []
    for _ in range(integers[2]):
        parts = lines.next().split()
        ids.append(int(parts[0]))
        values.append([float(v) for v in parts[1 : 1 + integers[1]]])
    return names[0] if names else "field", reals[0] if reals else 0.0, integers[0], integers[1], ids, values


def _components(count: int) -> list[str]:
    if count == 3:
        return ["X", "Y", "Z"]
    if count == 9:
        return [a + b for a in "XYZ" for b in "XYZ"]
    return ["value"] if count == 1 else [str(i + 1) for i in range(count)]


def parse_gmsh(content: bytes) -> Mesh:
    if b"$MeshFormat" not in content[:4096]:
        raise ParseError("not a Gmsh mesh: $MeshFormat is missing")
    header = content.split(b"$MeshFormat", 1)[1].split(b"\n", 2)[1].split()
    if len(header) < 2 or header[1] != b"0":
        raise ParseError("binary Gmsh files are not supported, save the mesh as ASCII")
    version = header[0].decode()
    if version not in ("2", "2.1", "2.2", "4.1"):
        raise ParseError(f"Gmsh format {version} is not supported, use 2.2 or 4.1")

    lines = _Lines(content.decode("utf-8", errors="replace"))
    ids: list[int] = []
    points: list[list[float]] = []
    elements = _Elements()
    data = []
    warnings = []
    try:
        for section in lines.sections():
            if section == "Nodes":
                ids, points = _nodes_v4(lines) if version == "4.1" else _nodes_v2(lines)
            elif section == "Elements":
                (_elements_v4 if version == "4.1" else _elements_v2)(lines, elements)
            elif section == "NodeData":
                data.append(_node_data(lines))
            elif section in ("ElementData", "ElementNodeData"):
                warnings.append(f"skipped ${section}, only $NodeData is read")
    except (ValueError, IndexError) as error:
        if isinstance(error, ParseError):
            raise
        raise ParseError(f"line {lines.number}: {error}") from error

    if ids and any(len(p) != 3 for p in points):
        raise ParseError("a node does not have three coordinates")
    node_ids = np.array(ids, dtype=np.int64)
    mesh, index = assemble(node_ids, np.array(points, dtype=float).reshape(-1, 3), elements.found, elements.skipped)
    mesh.warnings += warnings
    for name, time, step, width, rows, values in data:
        mesh.fields.append(_field(mesh, index, name, _components(width), rows, values, step, time))
    return mesh


def _field(
    mesh: Mesh, index: NodeIndex, name: str, components: list[str],
    ids: list[int], values: list[list[float]], step: int, time: float,
) -> Field:
    array = np.full((len(mesh.points), len(components)), np.nan)
    if ids:
        array[index(np.array(ids, dtype=np.int64))] = np.array(values, dtype=float)
    return Field(name, components, array, step, time)
