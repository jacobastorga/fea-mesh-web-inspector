# fea-mesh-web-inspector

Browser viewer for finite element meshes and results. Opens Gmsh meshes (`.msh`) and CalculiX results (`.frd`), shows contours on the surface, the deformed shape and element quality.

- `backend/`: FastAPI service that parses files and computes the surface, derived stresses and quality metrics.
- `frontend/`: React app that draws the model on a 2D canvas.

## Setup

Python 3.11 or later and Node 20 or later.

    cd backend
    python -m venv .venv && . .venv/bin/activate
    pip install -e ".[dev]"
    uvicorn meshserver.api:create_app --factory

    cd frontend
    npm install
    npm run dev

Open http://localhost:5173 and drop in `examples/plate_with_hole/plate.frd`.

## File support

| | |
|---|---|
| Gmsh | ASCII, format 2.2 and 4.1, with `$NodeData` |
| CalculiX | ASCII `.frd` from `*NODE FILE` and `*EL FILE` |
| Elements | Triangles, quads, tetrahedra, wedges and hexahedra, first and second order |

Lines, points and beams are left out. If a file contains solids, the shell elements in it are left out as well, because mesh files usually repeat the boundary that way. Files stay in memory on the server, the last eight are kept, and there is no login, so run it locally or behind a proxy.

## Results

- Stress: von Mises, Tresca, principal values and components. All are computed from the averaged nodal values in the file. That is not the same as averaging von Mises values per element, and it hides jumps between materials.
- Displacement: magnitude and components, and the deformed shape with an adjustable factor.
- Highest and lowest values are for the whole model, also when the node is inside.

Faces of second-order elements are split at their middle nodes, so curved edges are drawn as such. Colors are interpolated linearly within each piece.

## Quality metrics

All of them use corner nodes only.

| Metric | Ideal | Flagged |
|---|---|---|
| Scaled Jacobian | 1 | below 0.2, negative means inverted |
| Edge ratio, longest to shortest | 1 | above 5 |
| Smallest face angle | 60 or 90 degrees | below 15 |

The limits are rules of thumb, set in `backend/meshserver/quality.py`.

## Example

`examples/plate_with_hole` is a quarter of a 60 x 60 x 2 mm steel plate with a 10 mm hole, pulled with 100 MPa. Heywood's formula gives a peak stress of 309 MPa at the hole. The CalculiX result there runs from 311 to 335 MPa through the thickness, on average about 6% higher on this fairly coarse mesh. A test checks the comparison. `make_job.py` lists the steps to solve it again.

## Tests

    cd backend && pytest
    cd frontend && npm test

The parsers are tested on files written by Gmsh 4.12 and CalculiX 2.21.

## Limits

- Drawing sorts triangles by depth. That is quick up to some ten thousand surface triangles and can show small errors where very long triangles overlap.
- A second-order mesh can have bad middle nodes that corner-based metrics do not see.
