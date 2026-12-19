// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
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
