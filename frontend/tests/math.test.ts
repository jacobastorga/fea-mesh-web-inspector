import { bytes } from "../src/api";
import { formatNumber } from "../src/format";
import { fitCamera, orbit, pan, project, VIEWS, zoomAt, type Rotation, type Vec3 } from "../src/math/camera";
import { bandColors } from "../src/math/colors";
import { bandOf, niceScale, splitTriangle } from "../src/math/contour";
import { pick, probe } from "../src/math/pick";
import { drawOrder, edgesByTriangle } from "../src/render";
import { cube, encode, info } from "./fixtures";

const W = 400;
const area = (p: readonly number[]) => {
  let sum = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    sum += p[i]! * p[j + 1]! - p[j]! * p[i + 1]!;
  }
  return Math.abs(sum / 2);
};
const camera = (view: string) => fitCamera(info.bounds, VIEWS[view]!, W, W);

describe("camera", () => {
  const determinant = ([a, b, c]: Rotation) =>
    a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

  it("has proper rotations for all views", () => {
    for (const view of Object.values(VIEWS)) expect(determinant(view)).toBeCloseTo(1);
  });

  it("stays a rotation after many drags", () => {
    let r = VIEWS.Isometric!;
    for (let i = 0; i < 5000; i++) r = orbit(r, Math.sin(i) * 9, Math.cos(i * 1.7) * 9);
    expect(determinant(r)).toBeCloseTo(1, 10);
    for (const row of r) expect(Math.hypot(...row)).toBeCloseTo(1, 10);
  });

  it("moves the near side with the pointer", () => {
    const near: Vec3 = [0, 0, 1];
    const [right, up] = orbit(VIEWS.Top!, 10, 0);
    expect(right[2]).toBeGreaterThan(0);
    expect(up[2]).toBeCloseTo(0);
    const [, tilted] = orbit(VIEWS.Top!, 0, 10);
    // Dragging down moves it down, which is negative on the up axis.
    expect(tilted[0] * near[0] + tilted[1] * near[1] + tilted[2] * near[2]).toBeLessThan(0);
  });

  it("fits the model into the canvas", () => {
    for (const view of Object.keys(VIEWS)) {
      const screen = project(cube.points, camera(view), W, W);
      for (let i = 0; i < screen.length; i += 3) {
        expect(screen[i]).toBeGreaterThan(39);
        expect(screen[i]).toBeLessThan(361);
      }
    }
    expect(Number.isFinite(fitCamera([[1, 1, 1], [1, 1, 1]], VIEWS.Top!, W, W).scale)).toBe(true);
  });

  it("zooms around the cursor", () => {
    const before = camera("Isometric");
    const corner = new Float32Array([1, 0, 1]);
    const [x, y] = project(corner, before, W, W) as unknown as [number, number];
    const after = project(corner, zoomAt(before, 2.5, x, y, W, W), W, W);
    expect(after[0]).toBeCloseTo(x, 3);
    expect(after[1]).toBeCloseTo(y, 3);
  });

  it("pans by the pointer distance", () => {
    const before = camera("Isometric");
    const a = project(cube.points, before, W, W);
    const b = project(cube.points, pan(before, 12, -7), W, W);
    expect(b[0]! - a[0]!).toBeCloseTo(12, 3);
    expect(b[1]! - a[1]!).toBeCloseTo(-7, 3);
  });
});

describe("contours", () => {
  const scale = { min: 0, max: 10, bands: 5 };

  it("puts limits and outliers into a band", () => {
    expect([-5, 0, 1.99, 2, 10, 99].map((v) => bandOf(v, scale))).toEqual([0, 0, 0, 1, 4, 4]);
    expect(bandOf(3, { min: 3, max: 3, bands: 5 })).toBe(0);
  });

  it.each([
    [[0, 5, 10]], [[10, 0, 5]], [[1, 1, 9]], [[2, 4, 6]], [[-3, 14, 5]], [[3, 3, 3]], [[0, 0, 10]],
  ])("covers the triangle exactly for %j", ([a, b, c]) => {
    const pieces = splitTriangle([0, 0, a!], [10, 0, b!], [2, 8, c!], scale);
    expect(pieces.reduce((sum, p) => sum + area(p.polygon), 0)).toBeCloseTo(40);
    expect(new Set(pieces.map((p) => p.band)).size).toBe(pieces.length);
  });

  it("puts the border where the value is reached", () => {
    const [low] = splitTriangle([0, 0, 0], [10, 0, 10], [0, 10, 0], { min: 0, max: 10, bands: 2 });
    // x equals the value here, so the first half ends at x = 5.
    const xs = low!.polygon.filter((_, i) => i % 2 === 0);
    expect(Math.max(...xs)).toBeCloseTo(5);
  });

  it("leaves out triangles without a value", () => {
    expect(splitTriangle([0, 0, NaN], [1, 0, 1], [0, 1, 1], scale)).toEqual([]);
  });

  it.each([[0.1912, 0.9465], [6.7, 328.8], [-10.84, 334.6], [-3e-6, 8e-6], [1e7, 1.0001e7], [0, 12]])(
    "rounds %d to %d outwards without wasting bands", (min, max) => {
      const s = niceScale(min, max, 12);
      expect(s.min).toBeLessThanOrEqual(min + 1e-9 * Math.abs(min));
      expect(s.max).toBeGreaterThanOrEqual(max - 1e-9 * Math.abs(max));
      expect(s.max - s.min).toBeLessThan(1.35 * (max - min));
    });

  it("gives a constant field some width", () => {
    expect(niceScale(5, 5, 12).max).toBeGreaterThan(5);
    expect(niceScale(0, 0, 12)).toMatchObject({ min: -1, max: 1 });
  });
});

describe("drawing order", () => {
  const screen = project(cube.points, camera("Top"), W, W);

  it("drops faces that point away", () => {
    expect([...drawOrder(screen, cube.triangles, true)].map((t) => cube.elements[t])).toEqual([2, 2]);
  });

  it("paints far triangles first", () => {
    const order = [...drawOrder(screen, cube.triangles, false)];
    expect(order).toHaveLength(12);
    expect(order.slice(0, 2).map((t) => cube.elements[t])).toEqual([1, 1]);
    expect(order.slice(-2).map((t) => cube.elements[t])).toEqual([2, 2]);
  });

  it("knows which triangle sides are element edges", () => {
    const flags = edgesByTriangle(cube);
    // Each half of a square has two real sides and the diagonal.
    for (const f of flags) expect([3, 5, 6]).toContain(f);
  });
});

describe("picking", () => {
  const screen = project(cube.points, camera("Top"), W, W);

  it("finds the front face and interpolates", () => {
    const values = cube.points.filter((_, i) => i % 3 === 0); // value = x
    const c = camera("Top");
    const hit = pick(screen, cube.triangles, W / 2 + 0.25 * c.scale, W / 2)!;
    const found = probe(cube, hit, values, false);
    expect(found.element).toBe(2);
    expect(found.value).toBeCloseTo(0.75);
    expect(found.position.map((v) => Number(v.toFixed(3)))).toEqual([0.75, 0.5, 1]);
    expect(hit.weights.reduce((a, b) => a + b)).toBeCloseTo(1);
  });

  it("reads element values without interpolating", () => {
    const values = Float32Array.from(cube.elements);
    expect(probe(cube, pick(screen, cube.triangles, 200, 200)!, values, true).value).toBe(2);
  });

  it("finds nothing beside the model", () => {
    expect(pick(screen, cube.triangles, 5, 5)).toBeNull();
  });
});

it("decodes typed arrays", () => {
  const values = new Float32Array([1.5, -2, NaN]);
  expect([...new Float32Array(bytes(encode(values)))]).toEqual([1.5, -2, NaN]);
});

it("formats numbers", () => {
  expect([0, 328.8138, -0.012345, 2.1e11, 3e-7, NaN, null].map(formatNumber)).toEqual([
    "0", "328.8", "-0.01235", "2.10e+11", "3.00e-7", "n/a", "n/a",
  ]);
});

it("runs sequential colors from dark to light", () => {
  const light = bandColors("sequential", 12).map((hex) => [1, 3, 5].reduce((sum, i, k) => sum + [0.21, 0.72, 0.07][k]! * parseInt(hex.slice(i, i + 2), 16), 0));
  expect(light).toEqual([...light].sort((a, b) => a - b));
  expect(bandColors("diverging", 1)).toEqual(["#e4e4e4"]);
});
