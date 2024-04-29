import "@testing-library/jest-dom";

// jsdom has no layout and no canvas. Drawing is recorded by the tests that need it.
globalThis.ResizeObserver = class {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() {
    this.callback([], this as unknown as ResizeObserver);
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

Object.defineProperty(HTMLElement.prototype, "clientWidth", { get: () => 400 });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { get: () => 400 });
HTMLElement.prototype.setPointerCapture = () => {};
HTMLElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400 }) as DOMRect;

HTMLCanvasElement.prototype.getContext = (() =>
  new Proxy({}, { get: () => () => undefined, set: () => true })) as unknown as HTMLCanvasElement["getContext"];

if (typeof globalThis.PointerEvent === "undefined") {
  globalThis.PointerEvent = class extends MouseEvent {} as unknown as typeof PointerEvent;
}
