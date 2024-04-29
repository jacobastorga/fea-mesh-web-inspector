import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App, autoFactor } from "../src/App";
import { cube, encode, info } from "./fixtures";

const extreme = (value: number, node: number) => ({ value, node, position: [0, 0, 0] });
let requests: string[] = [];

function serve(overrides: Record<string, () => { ok: boolean; status?: number; body: unknown }> = {}) {
  requests = [];
  globalThis.fetch = jest.fn(async (path: string) => {
    requests.push(path);
    const custom = Object.entries(overrides).find(([part]) => path.includes(part));
    const reply = custom?.[1]() ?? { ok: true, body: answer(path) };
    return { ok: reply.ok, status: reply.status ?? 200, json: async () => reply.body };
  }) as unknown as typeof fetch;
}

function answer(path: string): unknown {
  if (path.startsWith("/api/models?")) return info;
  if (path.endsWith("/surface")) {
    return {
      points: encode(cube.points), node_ids: encode(cube.nodeIds), triangles: encode(cube.triangles),
      elements: encode(cube.elements), edges: encode(cube.edges),
    };
  }
  if (path.includes("/scalar")) {
    return { values: encode(Float32Array.from({ length: 8 }, (_, i) => i * 10)), min: extreme(0, 101), max: extreme(70, 108) };
  }
  if (path.includes("/displacement")) return { values: encode(new Float32Array(24).fill(0.001)), largest: 0.00173 };
  return {
    values: encode(new Float32Array(12).fill(0.5)), label: "Scaled Jacobian", limit: 0.2, low_is_bad: true, beyond_limit: 1,
    counts: [1, 0, 5], edges: [0.1, 0.4, 0.7, 1], worst: [{ element: 3, value: 0.1 }, { element: 99, value: null }],
  };
}

async function open() {
  render(<App />);
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "cube.frd")] } });
  await screen.findByRole("img", { name: /^Stress von Mises/ });
}

it("opens a file and shows the last stress step", async () => {
  serve();
  await open();
  expect(screen.getByText(/8 nodes, 6 hex8/)).toBeInTheDocument();
  expect(screen.getByText("node 108")).toBeInTheDocument();
  expect(screen.getByText(/unsupported type 21/)).toBeInTheDocument();
  expect(requests.at(-1)).toContain("component=von+Mises&step=1");
});

it("reads out the value under the pointer", async () => {
  serve();
  await open();
  await userEvent.click(screen.getByRole("button", { name: "Top" }));
  fireEvent.pointerMove(screen.getByRole("application"), { clientX: 200, clientY: 200 });
  expect(screen.getByTestId("probe")).toHaveTextContent(/Element 2.*Stress von Mises 5\d/);
  fireEvent.pointerMove(screen.getByRole("application"), { clientX: 2, clientY: 2 });
  expect(screen.getByTestId("probe")).toHaveTextContent("Point at the model");
});

it("loads the displacement of the step on screen", async () => {
  serve();
  await open();
  fireEvent.change(screen.getByRole("slider"), { target: { value: "0" } });
  await userEvent.click(screen.getByLabelText("Deformed shape"));
  await waitFor(() => expect(requests).toContain("/api/models/m1/displacement?step=0"));
  await waitFor(() => expect(screen.getByLabelText("times")).toHaveValue(50));
});

it("marks bad elements and says which are inside", async () => {
  serve();
  await open();
  await userEvent.selectOptions(screen.getByLabelText("Color by"), "Scaled Jacobian");
  const list = await screen.findByRole("list");
  const [first, second] = within(list).getAllByRole("button");
  expect(second).toHaveTextContent("Element 99 (inside)collapsed");
  await userEvent.click(first!);
  expect(first).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("1 of 6 elements below 0.2")).toBeInTheDocument();
});

it("keeps the open model when another file is rejected", async () => {
  serve();
  await open();
  serve({ "/api/models?": () => ({ ok: false, status: 422, body: { detail: "a.stl is neither a Gmsh mesh nor a result" } }) });
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.stl")] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("a.stl is neither");
  expect(screen.getByText(/cube.frd/)).toBeInTheDocument();
});

it("chooses a readable deformation factor", () => {
  expect(autoFactor(info, 0.001)).toBe(87);
  expect(autoFactor(info, 0)).toBe(1);
});
