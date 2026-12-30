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
  localStorage.clear();
  vi.mocked(request).mockReset();
});
const file = (name: string) => ({
  path: `/demo/${name}`,
  name,
  extension: name.split(".").at(-1),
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
  await click(button(ui.container, "输入路径 (Ctrl+L)"));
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
      await click(button(container, "输入路径 (Ctrl+L)"));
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
  await click(button(container, "输入路径 (Ctrl+L)"));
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

function folderTree() {
  const tree: Record<string, string[]> = {
    "/": ["demo/"],
    "/demo": ["reports/", "work/", "one.txt"],
    "/demo/reports": ["two.txt"],
    "/demo/work": ["files/", "three.txt"],
    "/demo/work/files": [],
  };
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") throw new Error(op);
    const path = String(args?.path);
    const entries = tree[path].map((item) => {
      const is_dir = item.endsWith("/");
      const name = item.replace(/\/$/, "");
      return {
        ...file(name),
        is_dir,
        kind: is_dir ? "folder" : "text",
        path: (path === "/" ? "" : path) + "/" + name,
      };
    });
    return {
      path,
      entries,
      total: entries.length,
      parent: path === "/" ? null : path.slice(0, path.lastIndexOf("/")) || "/",
    };
  });
}

async function key(key: string, options: KeyboardEventInit = {}) {
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
  });
  await settle();
}

it("keeps selection across layouts, parent columns and breadcrumb jumps", async () => {
  folderTree();
  const memory = new ViewMemory();
  const done = vi.fn();
  const open = () =>
    mount(
      providers(
        memory,
        <FilePicker initial="/demo" filesOnly multiple done={done} />,
      ),
    );
  const { container, unmount } = await open();
  const row = (name: string) =>
    container.querySelector(`[role="option"][title="${name}"]`);
  await click(row("one.txt"));
  await click(button(container, "图标视图"));
  expect(row("one.txt")?.getAttribute("aria-selected")).toBe("true");
  expect(row("one.txt")?.querySelector(".document-icon.large")).toBeTruthy();
  await click(button(container, "分栏视图"));
  await click(row("reports"));
  await click(row("two.txt"));
  await click(button(container.querySelector(".picker-columns")!, "work"));
  expect(row("three.txt")).toBeTruthy();
  await click(button(container.querySelector(".breadcrumbs")!, "demo"));
  expect(row("one.txt")?.getAttribute("aria-selected")).toBe("true");
  await click(button(container, "选择 2 项"));
  expect(done).toHaveBeenCalledWith(["/demo/one.txt", "/demo/reports/two.txt"]);
  await unmount();
  const other = await open();
  expect(button(other.container, "分栏视图").getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(other.container.querySelector(".selection-strip")).toBeNull();
});

it("restores the canceled picker's layout without restoring paths, selection or history", async () => {
  folderTree();
  const previous = new ViewMemory();
  previous.set("picker:view", "icons");
  const done = vi.fn();
  const open = (memory = new ViewMemory(undefined, false)) =>
    mount(
      providers(memory, <FilePicker initial="/demo" filesOnly done={done} />),
    );
  const first = await open(previous);
  expect(button(first.container, "图标视图").getAttribute("aria-pressed")).toBe(
    "true",
  );
  await click(button(first.container, "分栏视图"));
  await click(first.container.querySelector('[title="one.txt"]'));
  await click(first.container.querySelector('[title="reports"]'));
  await click(button(first.container, "展开对话框"));
  await click(button(first.container, "取消"));
  expect(done).toHaveBeenCalledWith([]);
  await first.unmount();

  const second = await open();
  expect(
    button(second.container, "分栏视图").getAttribute("aria-pressed"),
  ).toBe("true");
  expect(second.container.querySelector(".file-picker.expanded")).toBeTruthy();
  expect(button(second.container, "后退").disabled).toBe(true);
  expect(second.container.querySelector(".selection-strip")).toBeNull();
  expect(second.container.querySelector('[title="one.txt"]')).toBeTruthy();
  await click(second.container.querySelector("header h2"), "dblclick");
  await click(button(second.container, "列表视图"));
  await second.unmount();
  const third = await open();
  expect(third.container.querySelector(".file-picker.expanded")).toBeNull();
  expect(button(third.container, "列表视图").getAttribute("aria-pressed")).toBe(
    "true",
  );
});

it("moves through picker history and drops the forward branch on a new visit", async () => {
  folderTree();
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple done={done} />,
    ),
  );
  const current = () =>
    container.querySelector(".breadcrumbs [aria-current]")?.textContent;
  const back = button(container, "后退");
  const forward = button(container, "前进");
  expect(back.disabled && forward.disabled).toBe(true);
  await click(container.querySelector('[title="one.txt"]'));
  await click(button(container, "打开 work"));
  await click(button(container, "打开 files"));
  await click(button(container.querySelector(".breadcrumbs")!, "demo"));
  await click(back);
  expect(current()).toBe("files");
  await key("ArrowLeft", { altKey: true });
  expect(current()).toBe("work");
  await click(forward);
  expect(current()).toBe("files");
  await key("ArrowRight", { altKey: true });
  expect(current()).toBe("demo");
  expect(forward.disabled).toBe(true);
  await click(back);
  await click(button(container, "上级目录"));
  expect(current()).toBe("work");
  expect(forward.disabled).toBe(true);
  await click(back);
  expect(current()).toBe("files");
  await click(button(container, "选择 1 项"));
  expect(done).toHaveBeenCalledWith(["/demo/one.txt"]);
});

it("cancels an in-flight path lookup and clears a single selection when stepping back", async () => {
  folderTree();
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple={false} done={done} />,
    ),
  );
  await click(button(container, "打开 reports"));
  await click(container.querySelector('[title="two.txt"]'));
  await click(button(container, "输入路径 (Ctrl+L)"));
  await input(container.querySelector("input[name=path]")!, "/demo/one.txt");
  let finish!: (entry: ReturnType<typeof file>) => void;
  vi.mocked(request).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await click(button(container, "前往"));
  await key("ArrowLeft", { altKey: true });
  await act(async () => finish(file("one.txt")));
  expect(done).not.toHaveBeenCalled();
  expect(button(container, "选择文件").disabled).toBe(true);
  expect(button(container, "后退").disabled).toBe(true);
  expect(button(container, "前进").disabled).toBe(false);
});

it("does not accept a file under the second click when a column opens", async () => {
  folderTree();
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple={false} done={done} />,
    ),
  );
  await click(button(container, "分栏视图"));
  async function press(name: string, detail: number) {
    const row = container.querySelector(`[role="option"][title="${name}"]`)!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
      if (detail === 2)
        row.dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true, detail }),
        );
    });
    await settle();
  }
  await press("reports", 1);
  await press("two.txt", 2);
  expect(done).not.toHaveBeenCalled();
  expect(button(container, "选择文件").disabled).toBe(true);
  await press("two.txt", 1);
  await press("two.txt", 2);
  expect(done).toHaveBeenCalledWith(["/demo/reports/two.txt"]);
});

it("separates folder selection from entering columns, excluding files from directory pickers", async () => {
  folderTree();
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" directories multiple done={done} />,
    ),
  );
  await click(button(container, "分栏视图"));
  expect(container.querySelector('[title="one.txt"]')).toBeNull();
  await click(container.querySelector('[aria-label="选择 reports"]'));
  await click(container.querySelector('[role="option"][title="work"]'));
  await click(button(container, "全选可见项"));
  await click(button(container, "选择 2 项"));
  expect(done).toHaveBeenCalledWith(["/demo/reports", "/demo/work/files"]);
});

it("keeps keyboard shortcuts active after canceling path editing and entering a folder", async () => {
  folderTree();
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly done={done} />,
    ),
  );
  const edit = () =>
    container.querySelector<HTMLInputElement>("input[name=path]");
  await key("l", { ctrlKey: true });
  expect(edit()?.value).toBe("/demo");
  await input(edit()!, "/other");
  await key("Escape");
  expect(edit()).toBeNull();
  expect(done).not.toHaveBeenCalled();
  await key("l", { ctrlKey: true });
  expect(edit()?.value).toBe("/demo");
  await key("Escape");
  await key("ArrowDown");
  await key("Enter");
  expect(document.activeElement?.getAttribute("title")).toBe("two.txt");
  await key("ArrowUp", { altKey: true });
  expect(document.activeElement?.getAttribute("title")).toBe("reports");
});

it("keeps the focused row in the tab order and history available after a refresh", async () => {
  folderTree();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly done={vi.fn()} />,
    ),
  );
  await key("ArrowDown");
  await key("ArrowDown");
  expect(document.activeElement?.getAttribute("title")).toBe("work");
  expect(
    container.querySelectorAll('[role="option"][tabindex="0"]'),
  ).toHaveLength(1);
  expect(document.activeElement?.getAttribute("tabindex")).toBe("0");
  await key("Enter");
  await key("F5");
  expect(document.activeElement?.getAttribute("title")).toBe("files");
  await key("h", { ctrlKey: true });
  await key("ArrowLeft", { altKey: true });
  expect(document.activeElement?.getAttribute("title")).toBe("reports");
});
