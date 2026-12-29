// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { FilePicker } from "./FilePicker";
import { request } from "../api";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
  settle,
} from "../test/view-ui";
import { ViewMemory } from "../lib/view-memory";
vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});
const file = (name: string) => ({
  path: `/demo/${name}`,
  name,
  kind: "text",
  is_dir: false,
  is_symlink: false,
  size: 1,
});
it("loads later files from a scoped page and permits selecting the result", async () => {
  const done = vi.fn();
  vi.mocked(request).mockImplementation(
    async (_op, args) =>
      ({
        path: "/demo",
        entries: [file(args?.offset ? "late.theme.json" : "a.txt")],
        total: 2,
        snapshot: "picker",
        next_offset: args?.offset ? 2 : 1,
      }) as any,
  );
  const ui = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple={false} done={done} />,
    ),
  );
  expect(button(ui.container, "选择文件").disabled).toBe(true);
  await click(button(ui.container, "载入更多"));
  const row = [...ui.container.querySelectorAll('[role="option"]')].find((v) =>
    v.textContent?.includes("late.theme.json"),
  )!;
  await click(row, "dblclick");
  expect(done).toHaveBeenCalledWith(["/demo/late.theme.json"]);
  expect(request).toHaveBeenCalledWith(
    "list_directory",
    expect.objectContaining({ snapshot: "picker", offset: 1, paged: true }),
  );
});
it("accepts an explicit file path even when the file is outside the visible page", async () => {
  const done = vi.fn();
  vi.mocked(request).mockImplementation(async (op) =>
    op === "file_info"
      ? (file("SHA256SUMS") as any)
      : ({ path: "/demo", entries: [], total: 0 } as any),
  );
  const ui = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple={false} done={done} />,
      appContext(),
    ),
  );
  await input(
    ui.container.querySelector('input[name="path"]')!,
    "/demo/SHA256SUMS",
  );
  await act(async () => {
    ui.container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
  expect(done).toHaveBeenCalledWith(["/demo/SHA256SUMS"]);
});

it.each(["double click", "typed path"])(
  "waits for confirmation after adding another file via %s",
  async (action) => {
    const done = vi.fn();
    vi.mocked(request).mockImplementation(async (op) =>
      op === "file_info"
        ? file("b.txt")
        : { path: "/demo", entries: [file("a.txt"), file("b.txt")], total: 2 },
    );
    const { container } = await mount(
      providers(
        new ViewMemory(),
        <FilePicker initial="/demo" multiple filesOnly done={done} />,
      ),
    );
    await click(container.querySelector('[title="a.txt"]'));
    if (action === "double click")
      await click(container.querySelector('[title="b.txt"]'), "dblclick");
    else {
      await input(container.querySelector("input[name=path]")!, "/demo/b.txt");
      await click(button(container, "前往"));
    }
    expect(done).not.toHaveBeenCalled();
    await click(button(container, "选择 2 项"));
    expect(done).toHaveBeenCalledWith(["/demo/a.txt", "/demo/b.txt"]);
  },
);

it("does not include the parent in an upload when double-clicking into it", async () => {
  const folder = (path: string) => ({
    name: path.split("/").pop(),
    path,
    is_dir: true,
    kind: "folder",
  });
  const done = vi.fn();
  vi.mocked(request).mockImplementation(async (_op, args) => ({
    path: args?.path,
    total: 1,
    entries: [folder(args?.path === "/demo" ? "/demo/root" : "/demo/root/sub")],
  }));
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" multiple directories done={done} />,
    ),
  );
  const row = container.querySelector('[role="option"]')!;
  for (const [type, detail] of [
    ["click", 1],
    ["click", 2],
    ["dblclick", 2],
  ] as const) {
    await act(async () => {
      row.dispatchEvent(new MouseEvent(type, { bubbles: true, detail }));
    });
  }
  await settle();
  await click(container.querySelector('[title="sub"]'));
  await click(button(container, "选择 1 项"));
  expect(done).toHaveBeenCalledWith(["/demo/root/sub"]);
});

it("keeps the existing selection when a filtered batch or typed path exceeds the caller's limit", async () => {
  const done = vi.fn();
  const app = appContext();
  vi.mocked(request).mockImplementation(async (op) =>
    op === "file_info"
      ? file("c.txt")
      : { path: "/demo", entries: [file("a.txt"), file("b.txt")], total: 2 },
  );
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple limit={1} done={done} />,
      app,
    ),
  );
  await click(container.querySelector('[title="a.txt"]'));
  await input(container.querySelector('[aria-label="筛选当前目录"]')!, "b");
  await click(button(container, "全选可见项"));
  await click(container.querySelector('[title="b.txt"]'));
  await input(container.querySelector("input[name=path]")!, "/demo/c.txt");
  await click(button(container, "前往"));
  expect(app.notify).toHaveBeenCalledTimes(3);
  expect(done).not.toHaveBeenCalled();
  await input(container.querySelector("input[name=path]")!, "/demo");
  await click(button(container, "选择 1 项"));
  expect(done).toHaveBeenCalledWith(["/demo/a.txt"]);
});

it("does not block or notify the new directory when the old continuation fails", async () => {
  const app = appContext();
  let fail!: (e: Error) => void;
  vi.mocked(request).mockImplementation(async (_op, args) => {
    if (args?.offset && args.path === "/demo") {
      return new Promise((_resolve, reject) => {
        fail = reject;
      });
    }
    return {
      path: args?.path,
      snapshot: args?.path,
      next_offset: args?.offset ? 2 : 1,
      total: 2,
      entries: [file(args?.offset ? "next.txt" : "first.txt")],
    };
  });
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly done={vi.fn()} />,
      app,
    ),
  );
  await click(button(container, "载入更多"));
  await click(button(container, "主目录"));
  expect(button(container, "载入更多").disabled).toBe(false);
  await click(button(container, "载入更多"));
  await act(async () => fail(new Error("old folder inaccessible")));
  expect(app.notify).not.toHaveBeenCalled();
  expect(container.textContent).toContain("next.txt");
});
