import type { Vec3 } from "./math/camera";

export interface ModelInfo {
  id: string;
  name: string;
  nodes: number;
  elements: Record<string, number>;
  solid: boolean;
  bounds: [Vec3, Vec3];
  fields: { name: string; scalars: string[]; steps: { step: number; time: number }[] }[];
  metrics: { name: string; label: string }[];
  warnings: string[];
}

export interface Surface {
  points: Float32Array;
  nodeIds: Int32Array;
  triangles: Uint32Array;
  /** Element number of each triangle. */
  elements: Int32Array;
  edges: Uint32Array;
}

export interface Extreme {
  node: number;
  value: number;
  position: Vec3;
}

export interface ScalarField {
  values: Float32Array;
  min: Extreme;
  max: Extreme;
}

export interface Quality {
  /** One value per triangle. */
  values: Float32Array;
  label: string;
  limit: number;
  low_is_bad: boolean;
  beyond_limit: number;
  counts: number[];
  edges: number[];
  worst: { element: number; value: number | null }[];
}

export function bytes(text: string): ArrayBuffer {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out.buffer;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new Error("The server cannot be reached.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    throw new Error(typeof body?.detail === "string" ? body.detail : `The request failed with status ${response.status}.`);
  }
  return (await response.json()) as T;
}

type Raw<T> = { [K in keyof T]: T[K] extends ArrayBufferView ? string : T[K] };

export const api = {
  upload: (file: File) => request<ModelInfo>(`/api/models?name=${encodeURIComponent(file.name.slice(0, 200))}`, { method: "POST", body: file }),

  async surface(id: string): Promise<Surface> {
    const raw = await request<Omit<Raw<Surface>, "nodeIds"> & { node_ids: string }>(`/api/models/${id}/surface`);
    return {
      points: new Float32Array(bytes(raw.points)),
      nodeIds: new Int32Array(bytes(raw.node_ids)),
      triangles: new Uint32Array(bytes(raw.triangles)),
      elements: new Int32Array(bytes(raw.elements)),
      edges: new Uint32Array(bytes(raw.edges)),
    };
  },

  async scalar(id: string, field: string, component: string, step: number, signal?: AbortSignal): Promise<ScalarField> {
    const query = new URLSearchParams({ field, component, step: String(step) });
    const raw = await request<Raw<ScalarField>>(`/api/models/${id}/scalar?${query}`, { signal });
    return { ...raw, values: new Float32Array(bytes(raw.values)) };
  },

  async displacement(id: string, step: number, signal?: AbortSignal): Promise<{ values: Float32Array; largest: number }> {
    const raw = await request<{ values: string; largest: number }>(`/api/models/${id}/displacement?step=${step}`, { signal });
    return { largest: raw.largest, values: new Float32Array(bytes(raw.values)) };
  },

  async quality(id: string, metric: string, signal?: AbortSignal): Promise<Quality> {
    const raw = await request<Raw<Quality>>(`/api/models/${id}/quality/${metric}`, { signal });
    return { ...raw, values: new Float32Array(bytes(raw.values)) };
  },
};
