import base64
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from meshserver.api import create_app
from meshserver.derived import principal, scalar, scalars, von_mises
from meshserver.elements import TOPOLOGY
from meshserver.mesh import Block, Field, Mesh
from meshserver.quality import METRICS, compute, edge_ratio, min_angle, scaled_jacobian, summarize
from meshserver.surface import extract_surface
from test_parsers import FRD, MSH, PLATE, read

H = np.sqrt(3) / 2
IDEAL = {
    "tri3": [[0, 0, 0], [1, 0, 0], [0.5, H, 0]],
    "quad4": [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    "tet4": [[0, 0, 0], [1, 0, 0], [0.5, H, 0], [0.5, H / 3, np.sqrt(2 / 3)]],
    "wedge6": [[0, 0, 0], [1, 0, 0], [0.5, H, 0], [0, 0, 1], [1, 0, 1], [0.5, H, 1]],
    "hex8": [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
}


def single(kind: str) -> Mesh:
    points = np.array(IDEAL[kind], dtype=float)
    n = len(points)
    return Mesh(np.arange(1, n + 1), points, [Block(kind, np.array([1]), np.arange(n)[None, :])])


@pytest.mark.parametrize("kind", IDEAL)
def test_ideal_elements(kind):
    points, topology = np.array([IDEAL[kind]], dtype=float), TOPOLOGY[kind]
    assert scaled_jacobian(points, topology)[0] == pytest.approx(1)
    assert edge_ratio(points, topology)[0] == pytest.approx(1)
    assert min_angle(points, topology)[0] == pytest.approx(60 if kind in ("tri3", "tet4", "wedge6") else 90)


@pytest.mark.parametrize("kind", ["tet4", "wedge6", "hex8"])
def test_inverted_solids_are_negative(kind):
    points = np.array([IDEAL[kind]], dtype=float) * [1, 1, -1]
    assert scaled_jacobian(points, TOPOLOGY[kind])[0] == pytest.approx(-1)


def test_folded_quad_is_negative_and_orientation_does_not_matter():
    folded = np.array([[[0, 0, 0], [1, 0, 0], [0.2, 0.2, 0], [0, 1, 0]]], dtype=float)
    assert scaled_jacobian(folded, TOPOLOGY["quad4"])[0] < 0
    square = np.array([IDEAL["quad4"]], dtype=float)
    assert scaled_jacobian(square[:, ::-1], TOPOLOGY["quad4"])[0] == pytest.approx(1)


def test_collapsed_element_is_degenerate_not_nan():
    points = np.array([IDEAL["tet4"]], dtype=float)
    points[0, 1] = points[0, 0]
    assert scaled_jacobian(points, TOPOLOGY["tet4"])[0] == 0
    assert edge_ratio(points, TOPOLOGY["tet4"])[0] == np.inf


def volume(mesh: Mesh) -> float:
    """Enclosed volume by the divergence theorem. Positive if faces point outwards."""
    s = extract_surface(mesh)
    a, b, c = mesh.points[s.nodes][s.triangles].transpose(1, 0, 2)
    return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)


@pytest.mark.parametrize(
    ("kind", "expected"), [("tet4", np.sqrt(2) / 12), ("wedge6", H / 2), ("hex8", 1)]
)
def test_faces_point_outwards(kind, expected):
    assert volume(single(kind)) == pytest.approx(expected)


@pytest.mark.parametrize("name", ["hex8.msh", "hex20.msh", "wedge15_v2.msh", "hex.frd", "wedge.frd"])
def test_surface_is_closed(name):
    # Trapezoid with parallel sides 2 and 2.3, height 1, depth 1.
    assert volume(read(name)) == pytest.approx(2.15, rel=1e-5)


def test_curved_faces_follow_the_hole():
    mesh = read("plate.msh")
    exact = 30 * 30 * 2 - np.pi * 25 / 4 * 2
    assert volume(mesh) == pytest.approx(exact, rel=1e-4)


def test_shell_keeps_every_face():
    surface = extract_surface(read_shell())
    assert len(surface.triangles) == 2
    # The shared edge is listed once.
    assert len(surface.edges) == 5


def read_shell() -> Mesh:
    from meshserver.gmsh import parse_gmsh

    return parse_gmsh(MSH.encode())


def test_stress_invariants():
    uniaxial = np.array([[100.0, 0, 0, 0, 0, 0]])
    shear = np.array([[0.0, 0, 0, 50, 0, 0]])
    pressure = np.array([[-7.0, -7, -7, 0, 0, 0]])
    assert von_mises(uniaxial)[0] == pytest.approx(100)
    assert von_mises(shear)[0] == pytest.approx(50 * np.sqrt(3))
    assert von_mises(pressure)[0] == pytest.approx(0)
    np.testing.assert_allclose(principal(shear)[0], [50, 0, -50], atol=1e-12)


def test_scalars_by_component_name_not_position():
    rng = np.random.default_rng(0)
    names = ["XX", "YY", "ZZ", "XY", "YZ", "ZX"]
    values = rng.normal(size=(5, 6))
    values[2] = np.nan
    straight = Field("Stress", names, values, 1, 1.0)
    shuffled = Field("Stress", names[::-1], values[:, ::-1], 1, 1.0)
    for name in scalars(straight):
        np.testing.assert_allclose(scalar(straight, name), scalar(shuffled, name))
    assert np.isnan(scalar(straight, "Tresca")[2])
    with pytest.raises(KeyError):
        scalar(straight, "nope")


def test_summary_lists_the_worst_first():
    ids, values = np.arange(5), np.array([0.5, 0.1, 0.9, 0.05, 0.6])
    summary = summarize(ids, values, "scaled_jacobian", worst=2)
    assert [w["element"] for w in summary["worst"]] == [3, 1]
    assert summary["beyond_limit"] == 2
    assert sum(summary["counts"]) == 5
    stretched = summarize(ids, np.array([1, 2, np.inf, 9, 3]), "edge_ratio", worst=2)
    assert stretched["worst"] == [{"element": 2, "value": None}, {"element": 3, "value": 9.0}]


def test_metrics_cover_all_blocks():
    mesh = read("plate.msh")
    for metric in METRICS:
        ids, values = compute(mesh, metric)
        assert len(ids) == len(values) == mesh.elements
        assert np.isfinite(values).all()


@pytest.fixture
def client():
    return TestClient(create_app(capacity=2, max_bytes=1_000_000))


def upload(client, name="plate.frd", content=None):
    return client.post("/api/models", params={"name": name}, content=content or (PLATE / name).read_bytes())


def unpack(text: str, kind: str) -> np.ndarray:
    return np.frombuffer(base64.b64decode(text), dtype=kind)


def test_api_serves_consistent_arrays(client):
    model = upload(client).json()
    assert model["elements"] == {"tet10": 1163}
    assert [f["name"] for f in model["fields"]] == ["Displacement", "Stress", "Error"]
    base = f"/api/models/{model['id']}"
    surface = client.get(f"{base}/surface").json()
    points = unpack(surface["points"], "<f4").reshape(-1, 3)
    triangles = unpack(surface["triangles"], "<u4").reshape(-1, 3)
    assert triangles.max() == len(points) - 1
    assert len(unpack(surface["elements"], "<i4")) == len(triangles)

    result = client.get(f"{base}/scalar", params={"field": "Stress", "component": "von Mises"}).json()
    values = unpack(result["values"], "<f4")
    assert len(values) == len(points)
    assert result["max"]["value"] >= values.max() - 1e-3
    moved = client.get(f"{base}/displacement").json()
    assert len(unpack(moved["values"], "<f4")) == 3 * len(points)
    assert moved["largest"] > 0
    quality = client.get(f"{base}/quality/min_angle").json()
    assert len(unpack(quality["values"], "<f4")) == len(triangles)


def test_api_errors(client):
    assert upload(client, "a.stl", b"solid").status_code == 422
    assert "neither" in upload(client, "a.stl", b"solid").json()["detail"]
    assert upload(client, "big.msh", b"x" * 1_000_001).status_code == 413
    model = upload(client, "a.frd", FRD.encode()).json()["id"]
    for path in ("displacement", "quality/nope", "scalar?field=Stress&component=nope",
                 "scalar?field=Stress&component=XX&step=1", "scalar?field=Nope&component=XX"):
        assert client.get(f"/api/models/{model}/{path}").status_code == 404
    assert client.get("/api/models/unknown").status_code == 404


def test_api_drops_the_model_unused_for_longest(client):
    first = upload(client, "1.frd", FRD.encode()).json()["id"]
    second = upload(client, "2.frd", FRD.encode()).json()["id"]
    client.get(f"/api/models/{first}")
    upload(client, "3.frd", FRD.encode())
    assert client.get(f"/api/models/{first}").status_code == 200
    assert client.get(f"/api/models/{second}").status_code == 404
