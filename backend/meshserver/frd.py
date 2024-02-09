"""Reader for ASCII CalculiX result files (.frd).

Columns have a fixed width. Values may touch each other, as in
"-1.23456E+00-7.89012E+00", so splitting at spaces does not work.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .mesh import Field, Mesh, ParseError, assemble

# FRD lists the mid-side nodes of the vertical edges before those of the top face.
_TYPES: dict[int, tuple[str, tuple[int, ...]]] = {
    1: ("hex8", tuple(range(8))),
    2: ("wedge6", tuple(range(6))),
    3: ("tet4", tuple(range(4))),
    4: ("hex20", (*range(12), 16, 17, 18, 19, 12, 13, 14, 15)),
    5: ("wedge15", (*range(9), 12, 13, 14, 9, 10, 11)),
    6: ("tet10", tuple(range(10))),
    7: ("tri3", tuple(range(3))),
    8: ("tri6", tuple(range(6))),
    9: ("quad4", tuple(range(4))),
    10: ("quad8", tuple(range(8))),
}
_BEAMS = {11, 12}
_NAMES = {"DISP": "Displacement", "STRESS": "Stress", "TOSTRAIN": "Strain", "NDTEMP": "Temperature", "FORC": "Reaction force"}


@dataclass
class _Result:
    step: int
    time: float
    name: str = ""
    components: list[str] = field(default_factory=list)
    ids: list[int] = field(default_factory=list)
    values: list[list[float]] = field(default_factory=list)


def _reals(line: str, start: int) -> list[float]:
    body = line[start:].rstrip()
    return [float(body[i : i + 12]) for i in range(0, len(body), 12)]


def parse_frd(content: bytes) -> Mesh:
    lines = content.decode("latin-1").splitlines()
    if not lines or not lines[0].startswith("    1C"):
        raise ParseError("not a CalculiX result file")

    ids: list[int] = []
    points: list[list[float]] = []
    elements: dict[str, tuple[list[int], list[list[int]]]] = {}
    skipped: dict[str, int] = {}
    results: list[_Result] = []
    section = ""
    width = 10
    number, kind, collected = 0, 0, []

    def finish_element() -> None:
        nonlocal collected
        if not collected:
            return
        if kind in _TYPES:
            name, order = _TYPES[kind]
            if len(collected) != len(order):
                raise ParseError(f"element {number} has {len(collected)} nodes, a {name} needs {len(order)}")
            out = elements.setdefault(name, ([], []))
            out[0].append(number)
            out[1].append([collected[i] for i in order])
        elif kind not in _BEAMS:
            skipped[str(kind)] = skipped.get(str(kind), 0) + 1
        collected = []

    at = 0
    try:
        for at, line in enumerate(lines, 1):
            key = line[:6].strip()
            if key in ("2C", "3C") or key == "100C":
                # The last number of a block header is its format.
                layout = line.split()[-1]
                if layout not in ("0", "1"):
                    raise ParseError("binary result files are not supported, use *NODE FILE, not a binary output")
                width = 10 if layout == "1" else 5
                section = {"2C": "nodes", "3C": "elements", "100C": "result"}[key]
                if section == "result":
                    # "  100CL  101 1.000000000        1331  0  1 1"
                    results.append(_Result(step=int(line[58:63]), time=float(line[12:24])))
                continue
            record = line[:3]
            if record == " -3":
                finish_element()
                section = ""
            elif section == "nodes" and record == " -1":
                ids.append(int(line[3 : 3 + width]))
                points.append(_reals(line, 3 + width))
            elif section == "elements" and record == " -1":
                finish_element()
                number, kind = int(line[3 : 3 + width]), int(line[3 + width : 8 + width])
            elif section == "elements" and record == " -2":
                body = line[3:].rstrip()
                collected += [int(body[i : i + width]) for i in range(0, len(body), width)]
            elif section == "result" and record == " -4":
                results[-1].name = line[5:13].strip()
            elif section == "result" and record == " -5":
                parts = line.split()
                # An existence flag of 1 marks a component that is not in the file,
                # such as the vector sum that CalculiX announces as "ALL".
                if parts[1] != "ALL":
                    results[-1].components.append(parts[1])
            elif section == "result" and record == " -1":
                results[-1].ids.append(int(line[3 : 3 + width]))
                results[-1].values.append(_reals(line, 3 + width))
            elif section == "result" and record == " -2":
                results[-1].values[-1] += _reals(line, 3 + width)
    except (ValueError, IndexError) as error:
        if isinstance(error, ParseError):
            raise
        raise ParseError(f"line {at}: {error}") from error

    if any(len(p) != 3 for p in points):
        raise ParseError("a node does not have three coordinates")
    mesh, index = assemble(np.array(ids, dtype=np.int64), np.array(points, dtype=float).reshape(-1, 3), elements, skipped)
    for result in results:
        count = len(result.components)
        if count == 0 or not result.ids:
            continue
        values = np.full((len(mesh.points), count), np.nan)
        values[index(np.array(result.ids, dtype=np.int64))] = np.array([row[:count] for row in result.values])
        components = [_component(result.name, c) for c in result.components]
        mesh.fields.append(Field(_NAMES.get(result.name, result.name.capitalize()), components, values, result.step, result.time))
    return mesh


def _component(name: str, component: str) -> str:
    """Uniform names: D1 to X, SXX to XX, SZX to ZX."""
    if name in ("DISP", "FORC") and component[-1] in "123":
        return "XYZ"["123".index(component[-1])]
    if len(component) == 3 and component[0] in "SE":
        return component[1:]
    return component
