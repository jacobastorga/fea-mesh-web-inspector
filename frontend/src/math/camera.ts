export type Vec3 = readonly [number, number, number];
/** Row-major rotation. Rows are the screen axes right, up and towards the viewer. */
export type Rotation = readonly [Vec3, Vec3, Vec3];

export interface Camera {
  rotation: Rotation;
  /** Model units at the center of the canvas. */
  target: Vec3;
  /** Pixels per model unit. */
  scale: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(...v);
  return length === 0 ? [1, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

/** Rebuild an exact rotation. Thousands of small drags add up to visible skew otherwise. */
function orthonormal([right, up]: Rotation): Rotation {
  const r = normalize(right);
  const shear = dot(r, up);
  const u = normalize([up[0] - shear * r[0], up[1] - shear * r[1], up[2] - shear * r[2]]);
  return [r, u, cross(r, u)];
}

/** Turn the model as if dragging its front side by dx, dy pixels. */
export function orbit(rotation: Rotation, dx: number, dy: number, speed = 0.008): Rotation {
  const [cy, sy] = [Math.cos(dx * speed), Math.sin(dx * speed)];
  const [cx, sx] = [Math.cos(dy * speed), Math.sin(dy * speed)];
  const [r, u, f] = rotation;
  const mix = (a: Vec3, b: Vec3, s: number, t: number): Vec3 => [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t];
  const right = mix(r, f, cy, sy);
  const front = mix(f, r, cy, -sy);
  return orthonormal([right, mix(u, front, cx, -sx), front]);
}

export const VIEWS: Record<string, Rotation> = {
  Isometric: orthonormal([[Math.SQRT1_2, -Math.SQRT1_2, 0], [-0.40825, -0.40825, 0.8165], [0, 0, 1]]),
  Front: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  Right: [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  Top: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
};

export function fitCamera(bounds: readonly [Vec3, Vec3], rotation: Rotation, width: number, height: number, padding = 40): Camera {
  const [low, high] = bounds;
  const target: Vec3 = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2];
  // Half extent of the box along a screen axis.
  const reach = (axis: Vec3) => axis.reduce((sum, a, i) => sum + (Math.abs(a) * (high[i]! - low[i]!)) / 2, 0);
  const scale = Math.min((width / 2 - padding) / (reach(rotation[0]) || 1), (height / 2 - padding) / (reach(rotation[1]) || 1));
  return { rotation, target, scale: Math.max(scale, 1e-9) };
}

/** Screen x, y in pixels and depth (larger is closer) for each point. */
export function project(points: Float32Array, camera: Camera, width: number, height: number): Float32Array {
  const out = new Float32Array(points.length);
  const { rotation: [r, u, f], target: t, scale } = camera;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i]! - t[0];
    const y = points[i + 1]! - t[1];
    const z = points[i + 2]! - t[2];
    out[i] = width / 2 + scale * (r[0] * x + r[1] * y + r[2] * z);
    out[i + 1] = height / 2 - scale * (u[0] * x + u[1] * y + u[2] * z);
    out[i + 2] = f[0] * x + f[1] * y + f[2] * z;
  }
  return out;
}

/** Zoom by a factor while the model point under the cursor stays put. */
export function zoomAt(camera: Camera, factor: number, x: number, y: number, width: number, height: number): Camera {
  const scale = camera.scale * factor;
  const shift = 1 / camera.scale - 1 / scale;
  return { ...pan(camera, -(x - width / 2) * shift * camera.scale, -(y - height / 2) * shift * camera.scale), scale };
}

export function pan(camera: Camera, dx: number, dy: number): Camera {
  const [r, u] = camera.rotation;
  const a = -dx / camera.scale;
  const b = dy / camera.scale;
  return {
    ...camera,
    target: [camera.target[0] + a * r[0] + b * u[0], camera.target[1] + a * r[1] + b * u[1], camera.target[2] + a * r[2] + b * u[2]],
  };
}
