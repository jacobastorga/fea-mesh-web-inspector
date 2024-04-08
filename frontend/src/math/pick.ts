import type { Surface } from "../api";

export interface Hit {
  triangle: number;
  /** Weights of the three corners. They add up to one. */
  weights: [number, number, number];
}

/** Frontmost triangle under a screen position. `screen` comes from `project`. */
export function pick(screen: Float32Array, triangles: Uint32Array, x: number, y: number): Hit | null {
  let best: Hit | null = null;
  let depth = -Infinity;
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t]! * 3, triangles[t + 1]! * 3, triangles[t + 2]! * 3];
    const [ax, ay, bx, by, cx, cy] = [screen[a]!, screen[a + 1]!, screen[b]!, screen[b + 1]!, screen[c]!, screen[c + 1]!];
    if (x < Math.min(ax, bx, cx) || x > Math.max(ax, bx, cx) || y < Math.min(ay, by, cy) || y > Math.max(ay, by, cy)) continue;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    const v = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
    const w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
    const u = 1 - v - w;
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
    const z = u * screen[a + 2]! + v * screen[b + 2]! + w * screen[c + 2]!;
    if (z > depth) {
      depth = z;
      best = { triangle: t / 3, weights: [u, v, w] };
    }
  }
  return best;
}

export interface Probe {
  element: number;
  node: number;
  value: number | null;
  position: [number, number, number];
}

/** What is at a hit: element, nearest node, interpolated value and undeformed position. */
export function probe(surface: Surface, hit: Hit, values: Float32Array | null, perTriangle: boolean): Probe {
  const corners = [0, 1, 2].map((i) => surface.triangles[hit.triangle * 3 + i]!);
  const mix = (at: (node: number) => number) => corners.reduce((sum, n, i) => sum + hit.weights[i]! * at(n), 0);
  const value = values === null ? null : perTriangle ? values[hit.triangle]! : mix((n) => values[n]!);
  const nearest = corners[hit.weights.indexOf(Math.max(...hit.weights))]!;
  return {
    element: surface.elements[hit.triangle]!,
    node: surface.nodeIds[nearest]!,
    value: value === null || !Number.isFinite(value) ? null : value,
    position: [0, 1, 2].map((axis) => mix((n) => surface.points[n * 3 + axis]!)) as [number, number, number],
  };
}
