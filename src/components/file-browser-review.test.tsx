// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { PreviewPane, Peek } from "./PreviewPane";
import { FileBrowser } from "./FileBrowser";
import { RecentFolders } from "../features/RecentFolders";
import { Shelf } from "../features/Shelf";
import { request } from "../api";
import { setLanguage } from "../i18n";
import { ViewMemory, viewKey } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  installViewDOM,
  mount,
  providers,
  settle,
  cleanupUI,
} from "../test/view-ui";
import { defaultSettings, type Entry } from "../types";
vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const entry = (name: string): Entry => ({
  name,
  path: `/files/${name}`,
  extension: "txt",
  kind: "text",
  is_dir: false,
  is_symlink: false,
  target_is_dir: false,
  hidden: name.startsWith("."),
  size: 1,
  modified: null,
  created: null,
  accessed: null,
  inode: 1,
  device: 1,
  writable: true,
});
const a = entry("a.txt"),
  b = entry("b.txt");
const props = {
  path: "/files",
  active: true,
  onNavigate: vi.fn(),
  onActivate: vi.fn(),
  onSelect: vi.fn(),
  showPreview: false,
  togglePreview: vi.fn(),
};
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  localStorage.setItem("filemanager-view", "list");
  setLanguage("zh-CN");
  vi.mocked(request).mockReset();
  props.onSelect.mockClear();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op === "list_directory")
      return {
        path: "/files",
        entries: args?.offset ? [b] : [a],
        total: 2,
        snapshot: "view",
        next_offset: args?.offset ? 2 : 1,
        warnings: [],
        writable: true,
      } as any;
    if (op === "file_info") return b as any;
    return {} as any;
  });
});
afterEach(async () => {
  await cleanupUI();
  vi.unstubAllGlobals();
  setLanguage("zh-CN");
});
it("drags exactly the effective selection after a paginated view refresh", async () => {
  const memory = new ViewMemory();
  const app = appContext();
  const ui = await mount(providers(memory, <FileBrowser {...props} />, app));
  await click(ui.container.querySelector(`[data-path="${a.path}"]`));
  await click(
    [...ui.container.querySelectorAll("button")].find((v) =>
      v.textContent?.includes("载入更多"),
    )!,
  );
  await act(async () => {
    ui.container
      .querySelector(`[data-path="${b.path}"]`)!
      .dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
  });
  await ui.render(
    providers(memory, <FileBrowser {...props} />, { ...app, refresh: 1 }),
  );
  await settle();
  const transfer = { setData: vi.fn(), effectAllowed: "" };
  const event = new Event("dragstart", { bubbles: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => {
    ui.container.querySelector(`[data-path="${a.path}"]`)!.dispatchEvent(event);
  });
  expect(transfer.setData).toHaveBeenCalledWith(
    "application/x-filemanager-paths",
    JSON.stringify([a.path]),
  );
});
it("keeps web folder highlighting between children and clears it after leaving the folder", async () => {
  const folder = {
    ...a,
    name: "folder",
    path: "/files/folder",
    kind: "folder",
    is_dir: true,
  };
  vi.mocked(request).mockImplementation(async (op) =>
    op === "list_directory"
      ? ({
          path: "/files",
          entries: [folder],
          total: 1,
          warnings: [],
          writable: true,
        } as any)
      : ({} as any),
  );
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />),
  );
  const node = ui.container.querySelector<HTMLElement>(
    `[data-path="${folder.path}"]`,
  )!;
  const icon = node.firstElementChild!;
  const name = node.querySelector(".file-name")!;
  const over = new MouseEvent("dragover", { bubbles: true });
  Object.defineProperty(over, "dataTransfer", {
    value: { dropEffect: "none" },
  });
  await act(async () => icon.dispatchEvent(over));
  expect(node.classList.contains("drop-target")).toBe(true);
  await act(async () =>
    icon.dispatchEvent(
      new MouseEvent("dragleave", { bubbles: true, relatedTarget: name }),
    ),
  );
  expect(node.classList.contains("drop-target")).toBe(true);
  const hit = vi.fn((): Element | null => name);
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: hit,
  });
  await act(async () =>
    icon.dispatchEvent(new MouseEvent("dragleave", { bubbles: true })),
  );
  expect(node.classList.contains("drop-target")).toBe(true);
  hit.mockReturnValue(null);
  await act(async () =>
    icon.dispatchEvent(new MouseEvent("dragleave", { bubbles: true })),
  );
  expect(node.classList.contains("drop-target")).toBe(false);
});
it("ignores unrelated Shelf drops after a cancelled web drag and preserves URI delimiters", async () => {
  const file = entry("plan #1?.txt");
  const app = appContext();
  app.catalog = { ...app.catalog, holding: [file.path] };
  vi.mocked(request).mockResolvedValue(file);
  const { container } = await mount(
    providers(new ViewMemory(), <Shelf close={() => {}} />, app),
  );
  const transfer = { setData: vi.fn(), getData: vi.fn(() => "") };
  const dispatch = async (selector: string, type: string) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      altKey: true,
    });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    await act(async () =>
      container.querySelector(selector)!.dispatchEvent(event),
    );
  };
  await dispatch(".holding-item", "dragstart");
  await dispatch(".holding-item", "dragend");
  await dispatch(".shelf-target", "drop");
  transfer.getData.mockReturnValue(JSON.stringify([null]));
  await dispatch(".shelf-target", "drop");
  expect(app.operate).not.toHaveBeenCalled();
  expect(app.navigate).not.toHaveBeenCalled();
  expect(transfer.setData).toHaveBeenCalledWith(
    "text/uri-list",
    "file:///files/plan%20%231%3F.txt",
  );
});
it("reveals a later file despite a remembered filter and uses bounded pages", async () => {
  const memory = new ViewMemory();
  memory.set(viewKey("folder", "main", "/files") + ":filter", "a.txt");
  const ui = await mount(
    providers(
      memory,
      <FileBrowser {...props} reveal={{ path: b.path, at: 1 }} />,
    ),
  );
  await settle();
  expect(ui.container.querySelector(`[data-path="${b.path}"]`)).not.toBeNull();
  expect(props.onSelect).toHaveBeenCalledWith([
    expect.objectContaining({ path: b.path }),
  ]);
  expect(
    vi
      .mocked(request)
      .mock.calls.find(
        ([op, args]) => op === "list_directory" && args?.offset,
      )?.[1]?.limit,
  ).toBe(1000);
});
it.each([false, true])(
  "reveals hidden files before selecting entries (mixed: %s)",
  async (mixed) => {
    const hidden = entry(".hidden.txt");
    const paths = mixed ? [a.path, hidden.path] : [hidden.path];
    vi.mocked(request).mockImplementation(async (op, args) =>
      op === "file_info"
        ? ((args?.path === a.path ? a : hidden) as any)
        : op === "list_directory"
          ? ({
              path: "/files",
              entries: args?.show_hidden ? [a, hidden] : [a],
              total: args?.show_hidden ? 2 : 1,
              snapshot: "hidden",
              next_offset: args?.show_hidden ? 2 : 1,
              warnings: [],
              writable: true,
            } as any)
          : ({} as any),
    );
    const memory = new ViewMemory();
    const ui = await mount(providers(memory, <FileBrowser {...props} />));
    await ui.render(
      providers(
        memory,
        <FileBrowser
          {...props}
          reveal={{ path: paths[0], at: 2, items: mixed ? paths : undefined }}
        />,
      ),
    );
    await settle();
    expect(
      ui.container.querySelector(`[data-path="${hidden.path}"]`),
    ).not.toBeNull();
    expect(props.onSelect.mock.lastCall?.[0]).toEqual(
      expect.arrayContaining(mixed ? [a, hidden] : [hidden]),
    );
    expect(props.onSelect.mock.lastCall?.[0]).toHaveLength(paths.length);
  },
);
it("translates plugin context labels while preserving plugin names", async () => {
  setLanguage("en");
  const app = appContext({
    plugins: [
      {
        enabled: true,
        manifest: { id: "demo", name: "用户插件", placements: ["context"] },
      } as any,
    ],
  });
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />, app),
  );
  await click(
    ui.container.querySelector(`[data-path="${a.path}"]`),
    "contextmenu",
  );
  expect(ui.container.textContent).toContain("Plugin · 用户插件");
});

it("does not record a directory that failed to open", async () => {
  vi.mocked(request).mockRejectedValue(new Error("Directory unavailable"));
  const app = appContext();
  await mount(providers(new ViewMemory(), <FileBrowser {...props} />, app));
  await settle();
  expect(app.rememberFolder).not.toHaveBeenCalled();
});

it("offers template creation in a submenu and favourites for the current folder on blank space", async () => {
  const app = appContext({
    settings: {
      ...defaultSettings,
      newFileTemplates: [...defaultSettings.newFileTemplates, "py"],
    },
  });
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />, app),
  );
  await click(ui.container.querySelector(`[data-path="${a.path}"]`));
  await click(ui.container.querySelector(".file-scroll"), "contextmenu");
  await click(button(ui.container.querySelector('[role="menu"]')!, "新建"));
  await click(
    button(ui.container.querySelectorAll('[role="menu"]')[1]!, "Python"),
  );
  const dialog = vi.mocked(app.showModal).mock.calls.at(-1)![0] as any;
  expect(dialog.props.directory).toBe("/files");
  expect(dialog.props.initialTemplate).toBe("py");
  await click(ui.container.querySelector(".file-scroll"), "contextmenu");
  await click(button(ui.container.querySelector('[role="menu"]')!, "加入收藏"));
  const update = vi.mocked(app.updateCatalog).mock.calls[0][0];
  const catalog = {
    ...app.catalog,
    favourites: [{ id: "old", name: "old", path: "/files" }],
  };
  expect(update(catalog)).toBe(catalog);
  expect(update(app.catalog).favourites).toEqual([
    { id: expect.any(String), name: "files", path: "/files" },
  ]);
});

it("matches imported home aliases in the folder menu and recent folders", async () => {
  const path = "/home/demo/Documents";
  const app = appContext({ recentFolders: [path, path + "-old"] });
  const other = { id: "other", name: "Other", path: "~/Other" };
  app.catalog = {
    ...app.catalog,
    favourites: [other, { id: "docs", name: "Docs", path: "~/Documents/./" }],
  };
  vi.mocked(app.confirm).mockResolvedValue(true);
  const memory = new ViewMemory();
  const ui = await mount(
    providers(memory, <FileBrowser {...props} path={path} />, app),
  );
  await click(ui.container.querySelector(".file-scroll"), "contextmenu");
  await click(button(ui.container.querySelector('[role="menu"]')!, "移除收藏"));
  const update = vi.mocked(app.updateCatalog).mock.calls[0][0];
  expect(update(app.catalog).favourites).toEqual([other]);

  await ui.render(providers(memory, <RecentFolders close={vi.fn()} />, app));
  const [docs, old] = ui.container.querySelectorAll(".workflow-row");
  expect(button(docs, "已收藏").disabled).toBe(true);
  expect(button(old, "收藏此目录").disabled).toBe(false);
});

it("shows office and text by default and keeps folder creation when all file types are disabled", async () => {
  const memory = new ViewMemory();
  const app = appContext();
  const ui = await mount(providers(memory, <FileBrowser {...props} />, app));
  await click(ui.container.querySelector(".file-scroll"), "contextmenu");
  await click(button(ui.container.querySelector('[role="menu"]')!, "新建"));
  const child = ui.container.querySelectorAll('[role="menu"]')[1]!;
  expect(
    child.querySelectorAll('button > svg[aria-hidden="true"]'),
  ).toHaveLength(1 + app.settings.newFileTemplates.length);
  expect(child.textContent).toContain("Word (.docx)");
  expect(child.textContent).not.toContain("Python");
  await ui.render(
    providers(memory, <FileBrowser {...props} />, {
      ...app,
      settings: { ...app.settings, newFileTemplates: [] },
    }),
  );
  expect(button(ui.container, "新建文件…").disabled).toBe(true);
  await click(ui.container.querySelector(".file-scroll"), "contextmenu");
  await click(button(ui.container.querySelector('[role="menu"]')!, "新建"));
  expect(
    [
      ...ui.container
        .querySelectorAll('[role="menu"]')[1]!
        .querySelectorAll("button"),
    ].map((button) => button.textContent),
  ).toEqual(["文件夹Ctrl N"]);
});

it("keeps the list interactive during slow reads and coalesces directory changes", async () => {
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />),
  );
  const list = ui.container.querySelector(".file-scroll");
  const change = (detail = props.path) =>
    window.dispatchEvent(
      new CustomEvent("filemanager-directory-change", { detail }),
    );
  let finish!: (data: unknown) => void;
  const reads = vi.mocked(request).mockClear();
  reads.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    change("/other");
  });
  expect(reads).not.toHaveBeenCalled();
  await act(async () => {
    change();
    change();
    change();
  });
  expect(reads).toHaveBeenCalledTimes(1);
  expect(ui.container.querySelector(".file-scroll")).toBe(list);
  await click(ui.container.querySelector('[data-path="/files/a.txt"]'));
  expect(props.onSelect).toHaveBeenLastCalledWith([a]);
  await act(async () => {
    change();
    change();
  });
  expect(reads).toHaveBeenCalledTimes(1);
  await act(async () => finish({ path: props.path, entries: [b], total: 1 }));
  await settle();
  expect(
    reads.mock.calls.filter(([op]) => op === "list_directory"),
  ).toHaveLength(2);
  expect(ui.container.querySelector(".file-scroll")).toBe(list);
  expect(ui.container.querySelector('[data-path="/files/a.txt"]')).toBeTruthy();
});

it("refreshes the open overview on a directory update", async () => {
  const reads = vi.mocked(request);
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />),
  );
  reads.mockResolvedValueOnce({ groups: [] });
  await click(ui.container.querySelector('[aria-label="目录容量与整理"]'));
  await settle();
  const before = reads.mock.calls.filter(([op]) => op === "insights").length;
  expect(before).toBe(1);
  reads
    .mockResolvedValueOnce({ path: props.path, entries: [b], total: 1 })
    .mockResolvedValueOnce({ groups: [] });
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("filemanager-directory-change", { detail: props.path }),
    );
  });
  await settle();
  expect(reads.mock.calls.filter(([op]) => op === "insights")).toHaveLength(2);
});

it("reloads details and quick look for a replacement with unchanged mtime", async () => {
  const memory = new ViewMemory();
  const reads = vi.mocked(request);
  const show = (entry: Entry) =>
    providers(
      memory,
      <>
        <PreviewPane entry={entry} close={vi.fn()} />
        <Peek
          entry={entry}
          entries={[entry]}
          change={vi.fn()}
          close={vi.fn()}
        />
      </>,
    );
  reads.mockResolvedValueOnce({ text: { text: "first", revision: "1" } });
  const ui = await mount(show(a));
  reads.mockResolvedValueOnce({ text: { text: "replacement", revision: "2" } });
  await ui.render(show({ ...a, inode: 2 }));
  expect(ui.container.querySelector(".preview-pane")?.textContent).toContain(
    "replacement",
  );
  expect(ui.container.querySelector(".peek-window")?.textContent).toContain(
    "replacement",
  );
});

it("keeps only visible rows mounted in a downloads-sized directory", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(620);
  const entries = Array.from({ length: 265 }, (_, i) => ({
    ...entry(i + ".txt"),
    modified: 1735000000,
  }));
  vi.mocked(request).mockResolvedValue({
    path: props.path,
    entries,
    total: entries.length,
  });
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />),
  );
  const items = ui.container.querySelectorAll(".file-item");
  expect(items.length).toBeGreaterThan(0);
  expect(items.length).toBeLessThan(60);
  expect(ui.container.textContent).toContain("265 个项目");
  const dates = vi.spyOn(Date.prototype, "toLocaleDateString");
  const scroll = ui.container.querySelector<HTMLElement>(".file-scroll")!;
  await act(async () => {
    scroll.scrollTop = 38 * 6;
    scroll.dispatchEvent(new Event("scroll"));
  });
  await settle();
  expect(ui.container.querySelector('[data-index="25"]')).toBeTruthy();
  expect(dates.mock.calls.length).toBeLessThanOrEqual(7);
  vi.restoreAllMocks();
});

it("keeps the last listing on a snapshot race but shows permission errors", async () => {
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />),
  );
  const list = ui.container.querySelector(".file-scroll");
  const failRefresh = async (message: string) => {
    vi.mocked(request).mockRejectedValueOnce(message);
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("filemanager-directory-change", { detail: props.path }),
      );
    });
  };
  await failRefresh("目录列表已过期或改变，请刷新后重试");
  expect(ui.container.querySelector(".file-scroll")).toBe(list);
  expect(button(ui.container, "刷新列表")).toBeTruthy();
  await failRefresh("Permission denied");
  expect(ui.container.querySelector(".file-scroll")).toBeNull();
  expect(ui.container.textContent).toContain("Permission denied");
});

it("keeps nested selection, preview, and drop operations scoped to their real parent", async () => {
  const folder = {
    ...entry("projects"),
    is_dir: true,
    size: null,
    kind: "folder",
  };
  const sub = { ...folder, name: "deep", path: folder.path + "/deep" };
  const child = { ...a, path: sub.path + "/a.txt" };
  const children = new Map([
    [props.path, [folder, b] as Entry[]],
    [folder.path, [sub]],
    [sub.path, [child]],
  ]);
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") return {};
    const entries = children.get(String(args?.path))!;
    return { path: args?.path, entries, total: entries.length, writable: true };
  });
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />, app),
  );
  const node = (e: Entry) =>
    container.querySelector<HTMLElement>(`.file-item[data-path="${e.path}"]`)!;
  const key = async (key: string, ctrlKey = false, shiftKey = false) => {
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key, ctrlKey, shiftKey, bubbles: true }),
      ),
    );
  };
  expect(
    vi.mocked(request).mock.calls.filter(([op]) => op === "list_directory"),
  ).toHaveLength(1);
  await click(button(container, "展开 projects"));
  await click(button(container, "展开 deep"));
  expect(
    node(child).closest("[data-drop-path]")?.getAttribute("data-drop-path"),
  ).toBe(sub.path);
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { getData: () => JSON.stringify(["/other/test"]) },
  });
  await act(async () => node(child).dispatchEvent(event));
  expect(app.operate).toHaveBeenCalledWith("move", ["/other/test"], sub.path);
  await click(node(child));
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent("filemanager-command", { detail: "peek" }),
    ),
  );
  expect(app.peek).toHaveBeenCalledWith(child, [folder, sub, child, b]);
  const command = (detail: string) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent("filemanager-command", { detail }));
    });
  await click(node(b));
  await command("copy");
  await click(node(child));
  await command("paste");
  expect(app.operate).toHaveBeenLastCalledWith("copy", [b.path], sub.path);
  await click(node(folder));
  for (let i = 0; i < 3; i++) await key("ArrowDown", false, true);
  expect(props.onSelect).toHaveBeenLastCalledWith([folder, b]);
  await key("a", true);
  expect(props.onSelect).toHaveBeenLastCalledWith([folder, b]);
  await act(async () =>
    node(folder).dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true }),
    ),
  );
  expect(props.onSelect).toHaveBeenLastCalledWith([b]);
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent("filemanager-command", { detail: "trash" }),
    ),
  );
  expect(app.operate).toHaveBeenLastCalledWith("trash", [b.path]);
  await click(node(child));
  await key("ArrowLeft");
  expect(props.onSelect).toHaveBeenLastCalledWith([sub]);
  await click(button(container, "收起 projects"));
  expect(node(child)).toBeNull();
  expect(props.onSelect).toHaveBeenLastCalledWith([]);
  await act(async () =>
    node(b).dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    ),
  );
  expect(props.onSelect).toHaveBeenLastCalledWith([b]);
});

it("does not revive a hidden child selection when adding its parent after refresh", async () => {
  const folder = { ...entry("nested"), kind: "folder", is_dir: true };
  const child = { ...a, path: folder.path + "/a.txt" };
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") return {};
    const entries = args?.path === props.path ? [folder] : [child];
    return { path: args?.path, entries, total: entries.length };
  });
  const app = appContext();
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <FileBrowser {...props} />, app));
  const row = (entry: Entry) =>
    ui.container.querySelector(`[data-path="${entry.path}"]`)!;
  await click(button(ui.container, "展开 nested"));
  await click(row(child));
  await ui.render(
    providers(memory, <FileBrowser {...props} />, { ...app, refresh: 1 }),
  );
  await act(async () =>
    row(folder).dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true }),
    ),
  );
  await click(button(ui.container, "展开 nested"));
  expect(props.onSelect).toHaveBeenLastCalledWith([folder]);
});

it("uses the displayed column for nested drop, paste and range selection", async () => {
  localStorage.setItem("filemanager-view", "columns");
  const folder = { ...entry("nested"), kind: "folder", is_dir: true };
  const children = [a, b].map((file) => ({
    ...file,
    path: folder.path + "/" + file.name,
  }));
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") return {};
    const entries = args?.path === props.path ? [folder, b] : children;
    return { path: args?.path, entries, total: entries.length };
  });
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />, app),
  );
  const row = (entry: Entry) =>
    container.querySelector(`[data-path="${entry.path}"]`)!;
  const command = (detail: string) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent("filemanager-command", { detail }));
    });
  await click(row(b));
  await command("copy");
  await click(row(folder));
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { getData: () => JSON.stringify(["/other/test"]) },
  });
  await act(async () => row(children[0]).dispatchEvent(drop));
  expect(app.operate).toHaveBeenCalledWith(
    "move",
    ["/other/test"],
    folder.path,
  );
  await act(async () =>
    row(children[0]).dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true }),
    ),
  );
  expect(props.onSelect).toHaveBeenLastCalledWith([folder]);
  await click(row(children[0]));
  await command("paste");
  expect(app.operate).toHaveBeenLastCalledWith("copy", [b.path], folder.path);
  await act(async () =>
    row(children[1]).dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    ),
  );
  expect(props.onSelect).toHaveBeenLastCalledWith(children);
  await command("paste");
  expect(app.operate).toHaveBeenLastCalledWith("copy", [b.path], folder.path);
  await command("peek");
  expect(app.peek).toHaveBeenCalledWith(children[0], children);
  await act(async () =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
    ),
  );
  expect(props.onSelect).toHaveBeenLastCalledWith([children[0]]);
  await act(async () =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true }),
    ),
  );
  await command("trash");
  expect(app.operate).toHaveBeenLastCalledWith(
    "trash",
    children.map((e) => e.path),
  );
});

it("discards a late child listing, retries after an error and pages within the expanded folder", async () => {
  const folder = { ...entry("nested"), kind: "folder", is_dir: true };
  const first = { ...a, path: folder.path + "/a.txt" };
  const next = { ...b, path: folder.path + "/b.txt" };
  let finish!: (result: unknown) => void;
  let count = 0;
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") return {};
    if (args?.path === props.path)
      return { path: props.path, entries: [folder], total: 1 };
    if (++count === 1)
      return new Promise((resolve) => {
        finish = resolve;
      });
    if (count === 2) throw new Error("Cannot read");
    return {
      path: folder.path,
      snapshot: "inner",
      total: 2,
      entries: args?.offset ? [next] : [first],
      next_offset: args?.offset ? 2 : 1,
    };
  });
  const { container } = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />),
  );
  await click(button(container, "展开 nested"));
  await click(button(container, "收起 nested"));
  await click(button(container, "展开 nested"));
  await act(async () =>
    finish({ path: folder.path, entries: [next], total: 1 }),
  );
  expect(container.querySelector(".tree-status")?.textContent).toContain(
    "Cannot read",
  );
  await click(button(container, "刷新列表"));
  expect(container.querySelector(".tree-status")?.textContent).toContain("1/2");
  await click(container.querySelector(".tree-status button"));
  expect(request).toHaveBeenCalledWith(
    "list_directory",
    expect.objectContaining({
      path: folder.path,
      snapshot: "inner",
      offset: 1,
    }),
  );
  expect(
    [...container.querySelectorAll(".file-item")].map((n) =>
      n.getAttribute("data-path"),
    ),
  ).toEqual([folder.path, first.path, next.path]);
  await click(button(container, "图标视图"));
  expect(container.querySelectorAll(".file-item.list")).toHaveLength(2);
  await click(button(container, "收起 nested"));
  expect(container.querySelectorAll(".file-item")).toHaveLength(1);
});

it("ignores stale page failures after switching folders and immediately lets the new one load more", async () => {
  const memory = new ViewMemory();
  const app = appContext();
  let reject!: (e: Error) => void;
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") return {};
    if (args?.path === "/files" && args.offset)
      return new Promise((_, no) => {
        reject = no;
      });
    const name = args?.offset ? "second" : "first";
    return {
      path: args?.path,
      entries: [{ ...entry(name), path: args?.path + "/" + name }],
      total: 2,
      snapshot: "page",
      next_offset: args?.offset ? 2 : 1,
    };
  });
  const render = (path: string) =>
    providers(memory, <FileBrowser {...props} path={path} />, app);
  const ui = await mount(render("/files"));
  const more = () =>
    [...ui.container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("载入更多"),
    )!;
  await click(more());
  expect(more().disabled).toBe(true);
  await ui.render(render("/other"));
  expect(more().disabled).toBe(false);
  await click(more());
  await act(async () => reject(new Error("Late error")));
  expect(
    ui.container.querySelector('[data-path="/other/second"]'),
  ).toBeTruthy();
  expect(app.notify).not.toHaveBeenCalled();
});

it("keeps the new selection when a trash request finishes late", async () => {
  const app = appContext();
  let submit!: (v: { count: number }) => void;
  vi.mocked(app.operate).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        submit = resolve;
      }),
  );
  const ui = await mount(
    providers(new ViewMemory(), <FileBrowser {...props} />, app),
  );
  await click(
    [...ui.container.querySelectorAll("button")].find((v) =>
      v.textContent?.includes("载入更多"),
    )!,
  );
  await click(ui.container.querySelector('[data-path="/files/a.txt"]'));
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("filemanager-command", { detail: "trash" }),
    );
  });
  await click(ui.container.querySelector('[data-path="/files/b.txt"]'));
  await act(async () => submit({ count: 1 }));
  expect(props.onSelect).toHaveBeenLastCalledWith([b]);
});
