/** Viridis, sampled at nine points. Ordered by lightness, so it also works in gray. */
const SEQUENTIAL = ["#440154", "#472d7b", "#3b528b", "#2c728e", "#21918c", "#28ae80", "#5ec962", "#addc30", "#fde725"];
/** Blue to red through gray, for fields where the sign matters. */
const DIVERGING = ["#0f4a96", "#2370cd", "#6aabf1", "#b6d5f8", "#e4e4e4", "#f7c4c0", "#ee8580", "#d03f3c", "#8f1d1f"];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function sample(stops: readonly string[], t: number): string {
  const at = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(at));
  const [a, b] = [channels(stops[i]!), channels(stops[i + 1]!)];
  return `#${a.map((v, k) => Math.round(v + (b[k]! - v) * (at - i)).toString(16).padStart(2, "0")).join("")}`;
}

export type Palette = "sequential" | "diverging";

export const bandColors = (palette: Palette, bands: number): string[] =>
  Array.from({ length: bands }, (_, i) =>
    sample(palette === "diverging" ? DIVERGING : SEQUENTIAL, bands === 1 ? 0.5 : i / (bands - 1)),
  );
