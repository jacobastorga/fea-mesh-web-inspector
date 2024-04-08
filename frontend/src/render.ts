import type { Surface } from "./api";
import { bandOf, splitTriangle, type Scale } from "./math/contour";

export interface Scene {
  surface: Surface;
  /** Output of `project`. */
  screen: Float32Array;
  values: Float32Array | null;
  /** Values belong to triangles (quality) and not to nodes (results). */
  perTriangle: boolean;
  scale: Scale;
  colors: string[];
  showEdges: boolean;
  /** Skip faces that point away. Only valid for closed surfaces. */
  cull: boolean;
  highlight: ReadonlySet<number>;
  edgeColor: string;
  plainColor: string;
}

/**
 * Triangles from back to front.
 *
 * Sorting by the middle of each triangle can go wrong for long triangles that overlap
 * in depth. On finite element surfaces, neighbors have similar sizes and it holds up.
 */
export function drawOrder(screen: Float32Array, triangles: Uint32Array, cull: boolean): Uint32Array {
  const count = triangles.length / 3;
  const depth = new Float32Array(count);
  const order = new Uint32Array(count);
  let used = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [triangles[t * 3]! * 3, triangles[t * 3 + 1]! * 3, triangles[t * 3 + 2]! * 3];
    if (cull) {
      // Screen y points down, so front faces have a negative area here.
      const area =
        (screen[b]! - screen[a]!) * (screen[c + 1]! - screen[a + 1]!) - (screen[c]! - screen[a]!) * (screen[b + 1]! - screen[a + 1]!);
      if (area >= 0) continue;
    }
    depth[t] = screen[a + 2]! + screen[b + 2]! + screen[c + 2]!;
    order[used++] = t;
  }
  return order.subarray(0, used).sort((p, q) => depth[p]! - depth[q]!);
}

function outline(context: CanvasRenderingContext2D, polygon: readonly number[]) {
  context.moveTo(polygon[0]!, polygon[1]!);
  for (let i = 2; i < polygon.length; i += 2) context.lineTo(polygon[i]!, polygon[i + 1]!);
  context.closePath();
}

/** Edges by triangle, so they are painted with their face and hidden with it. */
export function edgesByTriangle(surface: Surface): Uint8Array {
  const count = surface.points.length / 3;
  const known = new Set<number>();
  const key = (a: number, b: number) => (a < b ? a * count + b : b * count + a);
  for (let i = 0; i < surface.edges.length; i += 2) known.add(key(surface.edges[i]!, surface.edges[i + 1]!));
  const flags = new Uint8Array(surface.triangles.length / 3);
  flags.forEach((_, t) => {
    const [a, b, c] = [surface.triangles[t * 3]!, surface.triangles[t * 3 + 1]!, surface.triangles[t * 3 + 2]!];
    flags[t] = (known.has(key(a, b)) ? 1 : 0) | (known.has(key(b, c)) ? 2 : 0) | (known.has(key(c, a)) ? 4 : 0);
  });
  return flags;
}

export function render(context: CanvasRenderingContext2D, scene: Scene, edgeFlags: Uint8Array): void {
  const { surface, screen, values, scale, colors } = scene;
  context.lineJoin = "round";
  for (const t of drawOrder(screen, surface.triangles, scene.cull)) {
    const nodes = [surface.triangles[t * 3]!, surface.triangles[t * 3 + 1]!, surface.triangles[t * 3 + 2]!] as const;
    const [a, b, c] = nodes.map((n) => [screen[n * 3]!, screen[n * 3 + 1]!, values && !scene.perTriangle ? values[n]! : 0] as const);
    const flat = [a![0], a![1], b![0], b![1], c![0], c![1]];

    const paint = (color: string, polygon: readonly number[]) => {
      context.beginPath();
      outline(context, polygon);
      context.fillStyle = color;
      context.fill();
      // A hairline in the same color closes the gaps that antialiasing leaves.
      context.strokeStyle = color;
      context.lineWidth = 0.7;
      context.stroke();
    };
    const value = scene.perTriangle ? values?.[t] : undefined;
    if (values === null || (scene.perTriangle && !Number.isFinite(value))) {
      paint(scene.plainColor, flat);
    } else if (scene.perTriangle) {
      paint(colors[bandOf(value!, scale)]!, flat);
    } else {
      const pieces = splitTriangle(a!, b!, c!, scale);
      if (pieces.length === 0) paint(scene.plainColor, flat);
      for (const piece of pieces) paint(colors[piece.band]!, piece.polygon);
    }

    const marked = scene.highlight.has(surface.elements[t]!);
    if (scene.showEdges || marked) {
      const flags = edgeFlags[t]!;
      context.beginPath();
      [a!, b!, c!].forEach((p, i) => {
        if (!(flags & (1 << i))) return;
        const q = [b!, c!, a!][i]!;
        context.moveTo(p[0], p[1]);
        context.lineTo(q[0], q[1]);
      });
      context.strokeStyle = marked ? "#ff2d78" : scene.edgeColor;
      context.lineWidth = marked ? 2.5 : 0.6;
      context.stroke();
    }
  }
}

/** Coordinate axes in the corner. */
export function renderAxes(context: CanvasRenderingContext2D, rotation: readonly (readonly number[])[], x: number, y: number, ink: string): void {
  context.font = "12px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const axes = ["X", "Y", "Z"].map((name, i) => ({ name, dx: rotation[0]![i]!, dy: -rotation[1]![i]!, depth: rotation[2]![i]! }));
  for (const { name, dx, dy } of axes.sort((p, q) => p.depth - q.depth)) {
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + dx * 28, y + dy * 28);
    context.strokeStyle = ink;
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = ink;
    // An axis that points at the viewer has no length. Keep its letter off the others.
    if (Math.hypot(dx, dy) > 0.15) context.fillText(name, x + dx * 38, y + dy * 38);
  }
}
