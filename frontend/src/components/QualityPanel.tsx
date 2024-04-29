import type { Quality } from "../api";
import { formatNumber } from "../format";
import { bandOf, type Scale } from "../math/contour";

interface Props {
  quality: Quality;
  scale: Scale;
  colors: string[];
  selected: ReadonlySet<number>;
  /** Elements with at least one face on the surface. */
  visible: ReadonlySet<number>;
  onSelect: (element: number | null) => void;
}

const WIDTH = 280;
const HEIGHT = 120;
const BASE = HEIGHT - 20;

export function QualityPanel({ quality, scale, colors, selected, visible, onSelect }: Props) {
  const { counts, edges } = quality;
  const total = counts.reduce((a, b) => a + b, 0);
  const tallest = Math.max(...counts, 1);
  const slot = WIDTH / counts.length;
  const [low, high] = [edges[0]!, edges.at(-1)!];
  const x = (value: number) => ((value - low) / (high - low)) * WIDTH;
  const limitVisible = quality.limit > low && quality.limit < high;
  return (
    <section aria-labelledby="quality" className="border-t border-line p-3 text-sm">
      <h2 id="quality" className="m-0 text-sm font-medium">
        {quality.label} by element
      </h2>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="mt-2 block w-full" role="img" aria-label={`Histogram of ${total} elements from ${formatNumber(low)} to ${formatNumber(high)}`}>
        {counts.map((count, i) => {
          const height = count === 0 ? 0 : Math.max(1.5, (count / tallest) * (BASE - 8));
          const middle = (edges[i]! + edges[i + 1]!) / 2;
          return (
            <rect key={i} x={i * slot + 1} y={BASE - height} width={slot - 2} height={height} fill={colors[bandOf(middle, scale)]}>
              <title>{`${formatNumber(edges[i])} to ${formatNumber(edges[i + 1])}: ${count} elements`}</title>
            </rect>
          );
        })}
        <line x1={0} x2={WIDTH} y1={BASE} y2={BASE} stroke="var(--line)" />
        {limitVisible && (
          <line x1={x(quality.limit)} x2={x(quality.limit)} y1={4} y2={BASE} stroke="var(--critical)" strokeDasharray="4 3">
            <title>Limit {formatNumber(quality.limit)}</title>
          </line>
        )}
        <text x={0} y={HEIGHT - 5} fontSize={11} fill="var(--muted)">
          {formatNumber(low)}
        </text>
        <text x={WIDTH} y={HEIGHT - 5} fontSize={11} fill="var(--muted)" textAnchor="end">
          {formatNumber(high)}
        </text>
      </svg>
      <p className="mt-2 mb-2 text-muted">
        {quality.beyond_limit} of {total} elements {quality.low_is_bad ? "below" : "above"} {formatNumber(quality.limit)}
      </p>
      <h3 className="m-0 mb-1 text-sm font-medium">Worst elements</h3>
      <ol className="m-0 list-none p-0">
        {quality.worst.map(({ element, value }) => (
          <li key={element}>
            <button
              type="button"
              aria-pressed={selected.has(element)}
              onClick={() => onSelect(selected.has(element) ? null : element)}
              className={`flex w-full cursor-pointer justify-between px-2 py-1 tabular-nums hover:bg-raised ${selected.has(element) ? "bg-raised font-medium" : ""}`}
            >
              <span>
                Element {element}
                {!visible.has(element) && <span className="font-normal text-muted"> (inside)</span>}
              </span>
              <span>{value === null ? "collapsed" : formatNumber(value)}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-2 mb-0 text-xs text-muted">Select one to mark it on the model. Those inside have no face to mark.</p>
    </section>
  );
}
