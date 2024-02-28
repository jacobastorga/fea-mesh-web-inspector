"""Scalars computed from result fields."""

from __future__ import annotations

import numpy as np

from .mesh import Field

_TENSOR = ("XX", "YY", "ZZ", "XY", "YZ", "ZX")


def _tensor(field: Field) -> np.ndarray | None:
    """Columns in the order of _TENSOR, or None if the field is not a tensor."""
    names = list(field.components)
    if set(_TENSOR) <= set(names):
        return field.values[:, [names.index(c) for c in _TENSOR]]
    return None


def von_mises(s: np.ndarray) -> np.ndarray:
    xx, yy, zz, xy, yz, zx = s.T
    return np.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy**2 + yz**2 + zx**2))


def principal(s: np.ndarray) -> np.ndarray:
    """Eigenvalues in descending order. Rows with missing values stay NaN."""
    xx, yy, zz, xy, yz, zx = s.T
    matrix = np.stack([xx, xy, zx, xy, yy, yz, zx, yz, zz], axis=1).reshape(-1, 3, 3)
    out = np.full((len(s), 3), np.nan)
    valid = np.isfinite(s).all(axis=1)
    if valid.any():
        out[valid] = np.linalg.eigvalsh(matrix[valid])[:, ::-1]
    return out


def scalars(field: Field) -> list[str]:
    """Names that `scalar` accepts for this field, the most useful one first."""
    if _tensor(field) is not None:
        extra = ["max principal", "mid principal", "min principal"]
        # Equivalent and Tresca values as defined here only make sense for stress.
        return (["von Mises", "Tresca", *extra] if field.name == "Stress" else extra) + field.components
    if field.components == ["X", "Y", "Z"]:
        return ["magnitude", *field.components]
    return list(field.components)


def scalar(field: Field, name: str) -> np.ndarray:
    if name not in scalars(field):
        raise KeyError(name)
    if name in field.components:
        return field.values[:, field.components.index(name)]
    if name == "magnitude":
        return np.linalg.norm(field.values, axis=1)
    tensor = _tensor(field)
    assert tensor is not None
    if name == "von Mises":
        return von_mises(tensor)
    values = principal(tensor)
    if name == "Tresca":
        return values[:, 0] - values[:, 2]
    return values[:, ("max principal", "mid principal", "min principal").index(name)]
