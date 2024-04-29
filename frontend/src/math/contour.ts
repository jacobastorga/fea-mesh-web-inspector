/** Filled contours on triangles with linear interpolation. */

export interface Scale {
  min: number;
  max: number;
  bands: number;
}

/** Band of a value. The maximum belongs to the last band. */
export function bandOf(value: number, { min, max, bands }: Scale): number {
  if (!(max > min)) return 0;
  return Math.min(bands - 1, Math.max(0, Math.floor(((value - min) / (max - min)) * bands)));
}

/** Polygon as flat x, y pairs. */
export interface Piece {
  band: number;
  polygon: number[];
}

type Corner = readonly [x: number, y: number, value: number];

/** Keep the part of a polygon where sign * (value - level) >= 0. */
function clip(polygon: readonly Corner[], level: number, sign: 1 | -1): Corner[] {
  const out: Corner[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const da = sign * (a[2] - level);
    const db = sign * (b[2] - level);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), level]);
    }
  }
  return out;
}

/** Cut a triangle along the band limits. Values outside the scale go to the end bands. */
export function splitTriangle(a: Corner, b: Corner, c: Corner, scale: Scale): Piece[] {
  if (![a[2], b[2], c[2]].every(Number.isFinite)) return [];
  const first = bandOf(Math.min(a[2], b[2], c[2]), scale);
  const last = bandOf(Math.max(a[2], b[2], c[2]), scale);
  if (first === last) return [{ band: first, polygon: [a[0], a[1], b[0], b[1], c[0], c[1]] }];
  const step = (scale.max - scale.min) / scale.bands;
  const pieces: Piece[] = [];
  let rest: Corner[] = [a, b, c];
  for (let band = first; band <= last; band++) {
    const limit = scale.min + (band + 1) * step;
    const part = band === last ? rest : clip(rest, limit, -1);
    if (part.length >= 3) pieces.push({ band, polygon: part.flatMap((p) => [p[0], p[1]]) });
    if (band !== last) rest = clip(rest, limit, 1);
  }
  return pieces;
}

/** Round limits outwards to readable numbers, so that legend steps are readable too. */
export function niceScale(min: number, max: number, bands: number): Scale {
  if (!(max > min)) {
    const pad = Math.abs(min) * 0.01 || 1;
    return { min: min - pad, max: min + pad, bands };
  }
  const raw = (max - min) / bands;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 1.2, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10, 12, 15, 20]) {
    const step = factor * magnitude;
    const low = Math.floor(min / step + 1e-9) * step;
    if (low + step * bands >= max - step * 1e-9) return { min: low, max: low + step * bands, bands };
  }
  return { min, max, bands };
}
