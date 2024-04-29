import type { ModelInfo, Surface } from "../src/api";

/** Unit cube with corners numbered 101 to 108, two triangles per face, elements 1 to 6. */
export const cube: Surface = {
  points: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
  nodeIds: new Int32Array([101, 102, 103, 104, 105, 106, 107, 108]),
  triangles: new Uint32Array([
    0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
  ]),
  elements: new Int32Array([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]),
  edges: new Uint32Array([0, 1, 1, 2, 2, 3, 0, 3, 4, 5, 5, 6, 6, 7, 4, 7, 0, 4, 1, 5, 2, 6, 3, 7]),
};

export const info: ModelInfo = {
  id: "m1",
  name: "cube.frd",
  nodes: 8,
  elements: { hex8: 6 },
  solid: true,
  bounds: [
    [0, 0, 0],
    [1, 1, 1],
  ],
  fields: [
    { name: "Displacement", scalars: ["magnitude", "X", "Y", "Z"], steps: [{ step: 1, time: 0.5 }, { step: 2, time: 1 }] },
    { name: "Stress", scalars: ["von Mises", "XX"], steps: [{ step: 1, time: 0.5 }, { step: 2, time: 1 }] },
  ],
  metrics: [{ name: "scaled_jacobian", label: "Scaled Jacobian" }],
  warnings: ["skipped 2 elements of unsupported type 21"],
};

export const encode = (array: ArrayBufferView) => Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString("base64");
