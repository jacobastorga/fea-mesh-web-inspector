"""Write a CalculiX job for a quarter plate with a hole, pulled along x.

    gmsh -3 -order 2 -format msh41 plate.geo -o plate.msh
    python make_job.py            # needs the backend package installed
    ccx plate                     # writes plate.frd
"""

from pathlib import Path

import numpy as np

from meshserver.gmsh import parse_gmsh
from meshserver.surface import extract_surface

TRACTION = 100.0  # MPa on the edge x = 30


def nodes(ids) -> str:
    ids = list(map(str, ids))
    return ",\n".join(", ".join(ids[i : i + 10]) for i in range(0, len(ids), 10))


here = Path(__file__).parent
mesh = parse_gmsh((here / "plate.msh").read_bytes())
points, ids = mesh.points, mesh.node_ids
block = mesh.blocks[0]

# Equivalent nodal loads for a uniform traction on six-node triangles: each middle
# node takes a third of the face, the corners take nothing.
force = np.zeros(len(points))
surface = extract_surface(mesh, subdivide=False)
for corners, middles in zip(surface.face_corners, surface.face_middles):
    p = points[list(corners)]
    if np.allclose(p[:, 0], 30.0):
        area = np.linalg.norm(np.cross(p[1] - p[0], p[2] - p[0])) / 2
        force[list(middles)] += TRACTION * area / 3
assert np.isclose(force.sum(), TRACTION * 30 * 2)

lines = ["*NODE, NSET=ALL"]
lines += [f"{i}, {p[0]:.9g}, {p[1]:.9g}, {p[2]:.9g}" for i, p in zip(ids, points)]
lines.append("*ELEMENT, TYPE=C3D10, ELSET=PLATE")
lines += [f"{e}, " + ", ".join(str(ids[n]) for n in row) for e, row in zip(block.ids, block.nodes)]
for name, axis in (("SX", 0), ("SY", 1), ("SZ", 2)):
    lines += [f"*NSET, NSET={name}", nodes(ids[np.abs(points[:, axis]) < 1e-6])]
lines += [
    "*MATERIAL, NAME=STEEL", "*ELASTIC", "210000, 0.3",
    "*SOLID SECTION, ELSET=PLATE, MATERIAL=STEEL",
    "*STEP", "*STATIC", "*BOUNDARY", "SX, 1, 1", "SY, 2, 2", "SZ, 3, 3", "*CLOAD",
]
lines += [f"{ids[i]}, 1, {force[i]:.9g}" for i in np.flatnonzero(force)]
lines += ["*NODE FILE", "U", "*EL FILE", "S", "*END STEP", ""]
(here / "plate.inp").write_text("\n".join(lines))
