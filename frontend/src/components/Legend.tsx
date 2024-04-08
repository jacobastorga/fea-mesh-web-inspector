import { formatNumber } from "../format";
import type { Scale } from "../math/contour";

export function Legend({ scale, colors, label }: { scale: Scale; colors: string[]; label: string }) {
  const height = 18;
  const step = (scale.max - scale.min) / scale.bands;
  const total = height * scale.bands;
  return (
    <svg width={110} height={total + 14} role="img" aria-label={`${label} from ${formatNumber(scale.min)} to ${formatNumber(scale.max)}`}>
      {colors.map((color, i) => (
        <rect key={i} x={0} y={7 + total - (i + 1) * height} width={20} height={height} fill={color} />
      ))}
      {Array.from({ length: scale.bands + 1 }, (_, i) => (
        <text key={i} x={28} y={7 + total - i * height} dy="0.32em" fontSize={11} fill="var(--ink)">
          {/* Rounding errors would show up as 1.2e-17 instead of 0. */}
          {formatNumber(Math.abs(scale.min + i * step) < step * 1e-6 ? 0 : scale.min + i * step)}
        </text>
      ))}
    </svg>
  );
}
