from pathlib import Path

import numpy as np
import pytest

from meshserver.derived import scalar
from meshserver.frd import parse_frd
from meshserver.gmsh import parse_gmsh
from meshserver.mesh import ParseError

DATA = Path(__file__).parent / "data"
PLATE = Path(__file__).parents[2] / "examples" / "plate_with_hole"


def read(name: str):
    path = PLATE / name if name.startswith("plate") else DATA / name
    return (parse_frd if path.suffix == ".frd" else parse_gmsh)(path.read_bytes())


def middle_error(mesh) -> float:
    """Largest distance of a mid-side node from the middle of its edge."""
    worst = 0.0
    for block in mesh.blocks:
        t = block.topology
        for a, b in t.edges:
            straight = (mesh.points[block.nodes[:, a]] + mesh.points[block.nodes[:, b]]) / 2
            worst = max(worst, np.abs(mesh.points[block.nodes[:, t.middle(a, b)]] - straight).max())
    return worst


@pytest.mark.parametrize(
    ("name", "kind", "count"),
    [("hex20.msh", "hex20", 4), ("wedge15_v2.msh", "wedge15", 8), ("hex.frd", "hex20", 4), ("wedge.frd", "wedge15", 8)],
)
def test_node_order_puts_middles_on_their_edges(name, kind, count):
    mesh = read(name)
    assert [(b.type, len(b.ids)) for b in mesh.blocks] == [(kind, count)]
    assert middle_error(mesh) < 1e-5


def test_boundary_elements_in_the_file_are_dropped():
    mesh = read("hex8.msh")
    assert [b.type for b in mesh.blocks] == ["hex8"]
    assert mesh.elements == 4


def test_gmsh_and_calculix_agree_on_the_plate():
    mesh, result = read("plate.msh"), read("plate.frd")
    assert mesh.elements == result.elements == 1163
    order = np.argsort(mesh.node_ids)
    np.testing.assert_array_equal(mesh.node_ids[order], result.node_ids)
    np.testing.assert_allclose(mesh.points[order], result.points, atol=2e-4)


def test_plate_matches_the_handbook_stress_concentration():
    """Heywood for a finite plate: K = (2 + (1 - d/w)^3) / (1 - d/w), here 3.09."""
    result = read("plate.frd")
    stress = next(f for f in result.fields if f.name == "Stress")
    sigma = scalar(stress, "XX")
    x, y, _ = result.points.T
    ratio = 10 / 60
    expected = 100 * (2 + (1 - ratio) ** 3) / (1 - ratio)
    top_of_hole = (np.abs(x) < 1e-6) & (np.abs(y - 5) < 1e-6)
    assert sigma[top_of_hole].mean() == pytest.approx(expected, rel=0.06)
    # Mean stress on the loaded edge is the applied traction.
    assert np.median(sigma[np.abs(x - 30) < 1e-6]) == pytest.approx(100, rel=0.05)


def test_uniform_stretch():
    result = read("hex.frd")
    displacement, stress = result.fields[:2]
    assert displacement.components == ["X", "Y", "Z"]
    np.testing.assert_allclose(displacement.values[:, 2], 0.01 * result.points[:, 2], atol=1e-6)
    np.testing.assert_allclose(scalar(stress, "ZZ"), 10, rtol=1e-3)


FRD = """\
    1C
    2C                             4                                     1
 -1         1 0.00000E+00 0.00000E+00 0.00000E+00
 -1         2 1.00000E+00 0.00000E+00 0.00000E+00
 -1         3 0.00000E+00 1.00000E+00 0.00000E+00
 -1         9 0.00000E+00 0.00000E+00 1.00000E+00
 -3
    3C                             1                                     1
 -1         1    3    0    1
 -2         1         2         3         9
 -3
    1PSTEP                         1           1           1
  100CL  101 2.500000000           2                     0    4           1
 -4  STRESS      6    1
 -5  SXX         1    4    1    1
 -5  SYY         1    4    2    2
 -5  SZZ         1    4    3    3
 -5  SXY         1    4    1    2
 -5  SYZ         1    4    2    3
 -5  SZX         1    4    3    1
 -1         1-1.00000E+00-2.00000E+00-3.00000E+00-4.00000E+00-5.00000E+00-6.00000E+00
 -1         9 1.00000E+01 2.00000E+01 3.00000E+01 4.00000E+01 5.00000E+01 6.00000E+01
 -3
 9999
"""


def test_frd_values_that_touch_and_nodes_without_values():
    mesh = parse_frd(FRD.encode())
    (stress,) = mesh.fields
    assert (stress.step, stress.time) == (4, 2.5)
    assert stress.values[0].tolist() == [-1, -2, -3, -4, -5, -6]
    assert stress.values[3, 0] == 10
    assert np.isnan(stress.values[1:3]).all()


MSH = """\
$MeshFormat
2.2 0 8
$EndMeshFormat
$Nodes
4
10 0 0 0
20 1 0 0
30 1 1 0
40 0 1 0
$EndNodes
$Elements
4
1 15 2 0 1 10
2 2 2 0 1 10 20 30
3 2 2 0 1 10 30 40
4 21 2 0 1 10 20 30 40 10 20 30 40 10 20
$EndElements
$NodeData
1
"load case"
1
0.5
3
2
1
3
10 1
30 3
40 4
$EndNodeData
"""


def test_gmsh_shell_with_node_data():
    mesh = parse_gmsh(MSH.encode())
    assert mesh.dimension == 2 and mesh.elements == 2
    assert mesh.warnings == ["skipped 1 elements of unsupported type 21"]
    (field,) = mesh.fields
    assert (field.name, field.step, field.time) == ("load case", 2, 0.5)
    np.testing.assert_array_equal(field.values[:, 0], [1, np.nan, 3, 4])


@pytest.mark.parametrize(
    ("parser", "content", "message"),
    [
        (parse_gmsh, "hello", "MeshFormat is missing"),
        (parse_gmsh, MSH.replace("2.2 0 8", "4.1 1 8"), "binary"),
        (parse_gmsh, MSH.replace("2.2 0 8", "4.0 0 8"), "4.0 is not supported"),
        (parse_gmsh, MSH.replace("10 30 40\n", "10 30 99\n"), "not in the file"),
        (parse_gmsh, MSH.replace("20 1 0 0", "10 1 0 0"), "twice"),
        (parse_gmsh, MSH.replace("20 1 0 0", "20 1 zero 0"), "line 7"),
        (parse_gmsh, MSH.replace("20 1 0 0", "20 1 0"), "three coordinates"),
        (parse_gmsh, MSH.replace("20 1 0 0", "20 1 nan 0"), "not a number"),
        (parse_gmsh, MSH.split("3 2 2 0")[0], "ends in the middle"),
        (parse_frd, "nope", "not a CalculiX"),
        (parse_frd, FRD.replace("         3         9\n", "         3\n"), "3 nodes, a tet4 needs 4"),
        (parse_frd, FRD.replace("-2.00000E+00", "-2.0000xE+00"), "line 21"),
        (parse_frd, FRD.replace("                1\n -1         1    3", "                2\n -1         1    3"), "binary"),
    ],
)
def test_bad_files_get_a_useful_message(parser, content, message):
    with pytest.raises(ParseError, match=message):
        parser(content.encode())
