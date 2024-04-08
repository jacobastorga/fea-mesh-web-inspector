import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ModelInfo, Surface } from "../api";
import { formatNumber } from "../format";
import { fitCamera, orbit, pan, project, VIEWS, zoomAt, type Camera } from "../math/camera";
import type { Scale } from "../math/contour";
import { pick, probe, type Probe } from "../math/pick";
import { edgesByTriangle, render, renderAxes } from "../render";

interface Props {
  info: ModelInfo;
  surface: Surface;
  /** Positions to draw, deformed or not. */
  points: Float32Array;
  values: Float32Array | null;
  perTriangle: boolean;
  scale: Scale;
  colors: string[];
  showEdges: boolean;
  highlight: ReadonlySet<number>;
  valueLabel: string;
}

const MOVE: Record<string, [number, number]> = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] };

export function Viewer(props: Props) {
  const { info, surface, points, values, perTriangle, scale, colors, showEdges, highlight, valueLabel } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; pan: boolean } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const show = useCallback(
    (name: string) => setCamera(fitCamera(info.bounds, VIEWS[name]!, size.width, size.height)),
    [info.bounds, size],
  );
  const ready = size.width > 0;
  // Fit once per model. Resizing the window later keeps the current view.
  const latestShow = useRef(show);
  latestShow.current = show;
  useEffect(() => {
    if (ready) latestShow.current(info.solid ? "Isometric" : "Top");
  }, [ready, info]);

  const screen = useMemo(() => (camera ? project(points, camera, size.width, size.height) : null), [points, camera, size]);
  const flags = useMemo(() => edgesByTriangle(surface), [surface]);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !screen || !camera) return;
    // Several moves can come in per frame. Only the last one is worth painting.
    const frame = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1;
      target.width = Math.round(size.width * ratio);
      target.height = Math.round(size.height * ratio);
      const context = target.getContext("2d")!;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const style = getComputedStyle(target);
      const token = (name: string) => style.getPropertyValue(name).trim();
      const scene = {
        surface, screen, values, perTriangle, scale, colors, showEdges, highlight,
        cull: info.solid, edgeColor: token("--edge"), plainColor: token("--plain"),
      };
      render(context, scene, flags);
      renderAxes(context, camera.rotation, 52, size.height - 52, token("--ink"));
    });
    return () => cancelAnimationFrame(frame);
  }, [screen, camera, size, surface, values, perTriangle, scale, colors, showEdges, highlight, info.solid, flags]);

  useEffect(() => {
    const element = box.current!;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0015);
      setCamera((c) => c && zoomAt(c, factor, event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const found: Probe | null = useMemo(() => {
    if (!cursor || !screen) return null;
    const hit = pick(screen, surface.triangles, cursor.x, cursor.y);
    return hit && probe(surface, hit, values, perTriangle);
  }, [cursor, screen, surface, values, perTriangle]);

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const from = drag.current;
    if (!from) return setCursor(at);
    drag.current = { ...at, pan: from.pan };
    const [dx, dy] = [at.x - from.x, at.y - from.y];
    setCamera((c) => c && (from.pan ? pan(c, dx, dy) : { ...c, rotation: orbit(c.rotation, dx, dy) }));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const move = MOVE[event.key];
    const zoom = event.key === "+" || event.key === "=" ? 1.15 : event.key === "-" ? 1 / 1.15 : null;
    if (!move && !zoom) return;
    event.preventDefault();
    setCamera((c) => {
      if (!c) return c;
      if (zoom) return zoomAt(c, zoom, size.width / 2, size.height / 2, size.width, size.height);
      return event.shiftKey ? pan(c, ...move!) : { ...c, rotation: orbit(c.rotation, ...move!) };
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 text-sm">
        <span className="text-muted">View</span>
        {Object.keys(VIEWS).map((name) => (
          <button key={name} type="button" onClick={() => show(name)} className="cursor-pointer rounded border border-line px-2 py-0.5 hover:bg-raised">
            {name}
          </button>
        ))}
      </div>
      <div
        ref={box}
        tabIndex={0}
        role="application"
        aria-label="Model view. Arrow keys turn, Shift and arrow keys move, plus and minus zoom."
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden -outline-offset-2 active:cursor-grabbing"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX - rect.left, y: event.clientY - rect.top, pan: event.button !== 0 || event.shiftKey };
          setCursor(null);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => setCursor(null)}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      </div>
      <p className="m-0 min-h-9 border-t border-line bg-surface px-3 py-2 text-sm tabular-nums text-muted" data-testid="probe">
        {found
          ? `Element ${found.element}, nearest node ${found.node}, at ${found.position.map(formatNumber).join(", ")}${
              values ? `. ${valueLabel} ${formatNumber(found.value)}` : ""
            }`
          : "Point at the model to read values. Drag to turn, Shift and drag to move, scroll to zoom."}
      </p>
    </div>
  );
}
