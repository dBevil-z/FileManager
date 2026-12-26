// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { PreviewPane, Peek } from "./PreviewPane";
import { FileBrowser } from "./FileBrowser";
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
it("reveals hidden files by enabling hidden entries before paging", async () => {
  const hidden = entry(".hidden.txt");
  vi.mocked(request).mockImplementation(async (op, args) =>
    op === "file_info"
      ? (hidden as any)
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
  const ui = await mount(
    providers(
      new ViewMemory(),
      <FileBrowser {...props} reveal={{ path: hidden.path, at: 2 }} />,
    ),
  );
  await settle();
  expect(
    ui.container.querySelector(`[data-path="${hidden.path}"]`),
  ).not.toBeNull();
  expect(props.onSelect).toHaveBeenCalledWith([
    expect.objectContaining({ path: hidden.path }),
  ]);
});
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
  expect(update(catalog).favourites).toEqual([
    { id: expect.any(String), name: "files", path: "/files" },
  ]);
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
  expect(reads).toHaveBeenCalledTimes(2);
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
