import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ModelInfo, type Quality, type ScalarField, type Surface } from "./api";
import { Legend } from "./components/Legend";
import { QualityPanel } from "./components/QualityPanel";
import { Viewer } from "./components/Viewer";
import { formatNumber } from "./format";
import { bandColors } from "./math/colors";
import { niceScale } from "./math/contour";

type Selection = { kind: "result"; field: string; component: string; step: number } | { kind: "quality"; metric: string } | { kind: "none" };
type Loaded = { kind: "result"; selection: Selection; data: ScalarField } | { kind: "quality"; selection: Selection; data: Quality };

const BANDS = 12;
const control = "w-full rounded border border-line bg-surface px-2 py-1";
const NOTHING: ReadonlySet<number> = new Set();

function initialSelection(info: ModelInfo): Selection {
  const field = info.fields.find((f) => f.name === "Stress") ?? info.fields[0];
  if (field) return { kind: "result", field: field.name, component: field.scalars[0]!, step: field.steps.length - 1 };
  return info.metrics[0] ? { kind: "quality", metric: info.metrics[0].name } : { kind: "none" };
}

/** A factor that makes the largest displacement a twentieth of the model size. */
export function autoFactor(info: ModelInfo, largest: number): number {
  const [low, high] = info.bounds;
  const size = Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
  return largest > 0 ? Number((size / 20 / largest).toPrecision(2)) : 1;
}

export function App() {
  const [model, setModel] = useState<{ info: ModelInfo; surface: Surface } | null>(null);
  const [selection, setSelection] = useState<Selection>({ kind: "none" });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [movement, setMovement] = useState<{ step: number; values: Float32Array; largest: number } | null>(null);
  const [deformed, setDeformed] = useState(false);
  const [factor, setFactor] = useState<number | null>(null);
  const [showEdges, setShowEdges] = useState(true);
  const [marked, setMarked] = useState<ReadonlySet<number>>(NOTHING);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const open = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const info = await api.upload(file);
      const surface = await api.surface(info.id);
      setModel({ info, surface });
      setSelection(initialSelection(info));
      setLoaded(null);
      setMovement(null);
      setDeformed(false);
      setFactor(null);
      setMarked(NOTHING);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const id = model?.info.id;
  useEffect(() => {
    if (!id || selection.kind === "none") return;
    const abort = new AbortController();
    const load: Promise<Loaded> =
      selection.kind === "result"
        ? api.scalar(id, selection.field, selection.component, selection.step, abort.signal).then((data) => ({ kind: "result", selection, data }))
        : api.quality(id, selection.metric, abort.signal).then((data) => ({ kind: "quality", selection, data }));
    load.then(
      (result) => {
        if (abort.signal.aborted) return;
        setLoaded(result);
        setError(null);
      },
      (cause: Error) => {
        if (!abort.signal.aborted) setError(cause.message);
      },
    );
    return () => abort.abort();
  }, [id, selection]);

  const onSurface = useMemo(() => new Set(model?.surface.elements), [model]);
  const field = selection.kind === "result" ? model?.info.fields.find((f) => f.name === selection.field) : undefined;
  const motion = model?.info.fields.find((f) => f.name === "Displacement");
  // Follow the step of the result on screen, matched by time. Fields may be written
  // at different steps.
  const time = selection.kind === "result" ? field?.steps[selection.step]?.time : undefined;
  const motionStep = motion ? Math.max(0, time === undefined ? motion.steps.length - 1 : motion.steps.findIndex((s) => s.time === time)) : null;
  useEffect(() => {
    if (!id || !deformed || motionStep === null) return;
    const abort = new AbortController();
    api.displacement(id, motionStep, abort.signal).then(
      (data) => !abort.signal.aborted && setMovement({ step: motionStep, ...data }),
      (cause: Error) => !abort.signal.aborted && setError(cause.message),
    );
    return () => abort.abort();
  }, [id, deformed, motionStep]);

  const usedFactor = factor ?? (model && movement ? autoFactor(model.info, movement.largest) : 1);
  const points = useMemo(() => {
    if (!model) return null;
    if (!deformed || !movement) return model.surface.points;
    return model.surface.points.map((v, i) => v + usedFactor * movement.values[i]!);
  }, [model, deformed, movement, usedFactor]);

  const palette = useMemo(() => {
    if (!loaded) return { scale: { min: 0, max: 1, bands: BANDS }, colors: bandColors("sequential", BANDS) };
    if (loaded.kind === "quality") {
      return { scale: niceScale(loaded.data.edges[0]!, loaded.data.edges.at(-1)!, BANDS), colors: bandColors("sequential", BANDS) };
    }
    const { min, max } = loaded.data;
    // Tension and compression both present: center the colors on zero.
    if (min.value < 0 && max.value > 0 && Math.min(-min.value, max.value) > 0.1 * Math.max(-min.value, max.value)) {
      const half = niceScale(0, Math.max(-min.value, max.value), BANDS / 2);
      return { scale: { min: -half.max, max: half.max, bands: BANDS }, colors: bandColors("diverging", BANDS) };
    }
    return { scale: niceScale(min.value, max.value, BANDS), colors: bandColors("sequential", BANDS) };
  }, [loaded]);

  const label =
    loaded?.selection.kind === "result" ? `${loaded.selection.field} ${loaded.selection.component}` : loaded?.kind === "quality" ? loaded.data.label : "";

  return (
    <div
      className="flex h-dvh min-h-[36rem] flex-col"
      onDragOver={(event) => {
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDropping(false);
        void open(event.dataTransfer.files[0]);
      }}
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-3 py-2 text-sm">
        <h1 className="m-0 text-base font-semibold">Mesh inspector</h1>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="cursor-pointer rounded border border-line px-3 py-1 hover:bg-raised disabled:opacity-60">
          {busy ? "Reading file" : "Open file"}
        </button>
        <input
          ref={input}
          hidden
          type="file"
          accept=".msh,.frd"
          aria-label="Mesh or result file"
          onChange={(event) => {
            void open(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        {model && (
          <span className="text-muted">
            {model.info.name}, {model.info.nodes.toLocaleString("en-US")} nodes,{" "}
            {Object.entries(model.info.elements)
              .map(([kind, count]) => `${count.toLocaleString("en-US")} ${kind}`)
              .join(", ")}
          </span>
        )}
      </header>
      {error && (
        <p role="alert" className="m-0 border-b border-critical bg-surface px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {!model || !points ? (
        <main className={`flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center ${dropping ? "bg-raised" : ""}`}>
          <p className="m-0">Drop a Gmsh mesh (.msh) or a CalculiX result (.frd) here, or use Open file.</p>
          <p className="m-0 text-sm text-muted">There is a solved example in examples/plate_with_hole.</p>
        </main>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_19rem] max-md:grid-cols-1 max-md:grid-rows-[minmax(22rem,1fr)_auto] max-md:overflow-auto">
          <main className={`min-h-0 min-w-0 ${dropping ? "bg-raised" : ""}`}>
            <Viewer
              info={model.info}
              surface={model.surface}
              points={points}
              values={loaded?.data.values ?? null}
              perTriangle={loaded?.kind === "quality"}
              scale={palette.scale}
              colors={palette.colors}
              showEdges={showEdges}
              highlight={marked}
              valueLabel={label}
            />
          </main>
          <aside aria-label="Settings" className="overflow-y-auto border-l border-line bg-surface">
            <div className="space-y-3 p-3 text-sm">
              <label className="block">
                <span className="mb-1 block text-muted">Color by</span>
                <select
                  className={control}
                  value={selection.kind === "result" ? `result:${selection.field}` : selection.kind === "quality" ? `quality:${selection.metric}` : ""}
                  onChange={(event) => {
                    const [kind, name] = [event.target.value.split(":", 1)[0], event.target.value.slice(event.target.value.indexOf(":") + 1)];
                    setMarked(NOTHING);
                    if (kind === "quality") return setSelection({ kind, metric: name });
                    const next = model.info.fields.find((f) => f.name === name)!;
                    setSelection({ kind: "result", field: name, component: next.scalars[0]!, step: next.steps.length - 1 });
                  }}
                >
                  {model.info.fields.length > 0 && (
                    <optgroup label="Results">
                      {model.info.fields.map((f) => (
                        <option key={f.name} value={`result:${f.name}`}>
                          {f.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Mesh quality">
                    {model.info.metrics.map((m) => (
                      <option key={m.name} value={`quality:${m.name}`}>
                        {m.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              {selection.kind === "result" && field && (
                <>
                  <label className="block">
                    <span className="mb-1 block text-muted">Component</span>
                    <select className={control} value={selection.component} onChange={(e) => setSelection({ ...selection, component: e.target.value })}>
                      {field.scalars.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  {field.steps.length > 1 && (
                    <label className="block">
                      <span className="mb-1 block text-muted">Time {formatNumber(field.steps[selection.step]?.time)}</span>
                      <input
                        type="range"
                        className="w-full"
                        min={0}
                        max={field.steps.length - 1}
                        value={selection.step}
                        onChange={(e) => setSelection({ ...selection, step: Number(e.target.value) })}
                      />
                    </label>
                  )}
                </>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={showEdges} onChange={(e) => setShowEdges(e.target.checked)} />
                Element edges
              </label>
              {motion && (
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={deformed} onChange={(e) => setDeformed(e.target.checked)} />
                    Deformed shape
                  </label>
                  {deformed && (
                    <label className="flex items-center gap-1.5">
                      times
                      <input
                        type="number"
                        step="any"
                        value={usedFactor}
                        onChange={(e) => setFactor(e.target.value === "" ? null : Number(e.target.value))}
                        className="w-24 rounded border border-line bg-surface px-2 py-0.5"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
            {loaded && (
              <section aria-label="Legend" className="flex gap-3 border-t border-line p-3 text-sm">
                <div>
                  <h2 className="m-0 mb-1 text-sm font-medium">{label}</h2>
                  <Legend scale={palette.scale} colors={palette.colors} label={label} />
                </div>
                {loaded.kind === "result" && (
                  <dl className="m-0 mt-7 space-y-2 tabular-nums">
                    {(["max", "min"] as const).map((which) => (
                      <div key={which}>
                        <dt className="text-muted">{which === "max" ? "Highest" : "Lowest"}</dt>
                        <dd className="m-0">
                          {formatNumber(loaded.data[which].value)}
                          <span className="block text-xs text-muted">node {loaded.data[which].node}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
            )}
            {loaded?.kind === "quality" && (
              <QualityPanel
                quality={loaded.data}
                scale={palette.scale}
                colors={palette.colors}
                selected={marked}
                visible={onSurface}
                onSelect={(element) => setMarked(element === null ? NOTHING : new Set([element]))}
              />
            )}
            {model.info.warnings.length > 0 && (
              <section aria-label="Notes on this file" className="border-t border-line p-3 text-sm text-muted">
                {model.info.warnings.map((w) => (
                  <p key={w} className="m-0">
                    {w}
                  </p>
                ))}
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
