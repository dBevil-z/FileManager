// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  installViewDOM,
  mount,
  providers,
  settle,
} from "../test/view-ui";
import { FileBrowser } from "./FileBrowser";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));

beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (op, args) => {
      if (op !== "list_directory") return {} as any;
      const path = args?.path as string;
      const names =
        path === "/docs"
          ? ["projects", "alpha.txt", "beta.txt"]
          : ["child.txt"];
      return {
        path,
        entries: names.map((name) => ({
          name,
          path: path + "/" + name,
          extension: "txt",
          kind: name === "projects" ? "folder" : "text",
          is_dir: name === "projects",
          size: 1,
          is_symlink: false,
          target_is_dir: false,
          hidden: false,
          modified: null,
          created: null,
          accessed: null,
          inode: 1,
          device: 1,
          writable: true,
        })),
        total: names.length,
        warnings: [],
        writable: true,
      } as any;
    });
});
afterEach(() => vi.unstubAllGlobals());

async function browser(view = "list") {
  localStorage.setItem("filemanager-view", view);
  const app = appContext();
  const memory = new ViewMemory();
  const pane = (
    <FileBrowser
      path="/docs"
      active
      onActivate={vi.fn()}
      onNavigate={vi.fn()}
      onSelect={vi.fn()}
      showPreview={false}
      togglePreview={vi.fn()}
    />
  );
  const ui = await mount(providers(memory, pane, app));
  const row = (name: string) =>
    ui.container.querySelector<HTMLElement>(`[data-path="/docs/${name}"]`)!;
  const menu = () => ui.container.querySelector<HTMLElement>('[role="menu"]')!;
  const choose = (name: string) => click(button(menu(), name));
  return {
    app,
    ui,
    row,
    menu,
    choose,
    refresh: () => ui.render(providers(memory, pane, { ...app, refresh: 1 })),
  };
}

it("copies selected names and transfers only the right-clicked target when selection changes", async () => {
  const { app, row, menu, choose } = await browser();
  await click(row("alpha.txt"));
  await act(async () => {
    row("beta.txt").dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true }),
    );
  });
  await click(row("alpha.txt"), "contextmenu");
  expect(menu().getAttribute("aria-label")).toBe("已选择 2 项");
  await choose("复制文件名");
  expect(app.saveText).toHaveBeenCalledWith("alpha.txt\nbeta.txt");
  await click(row("beta.txt"), "contextmenu");
  await choose("移动到…");
  expect(app.operate).not.toHaveBeenCalled();
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/destination"]);
  await click(row("projects"), "contextmenu");
  await choose("复制到…");
  expect(app.operate).toHaveBeenCalledWith(
    "copy",
    ["/docs/projects"],
    "/destination",
  );
});

it("uses the current column as the target of blank space actions and a nested item's transfer", async () => {
  const { app, row, ui, choose } = await browser("columns");
  await click(row("projects"));
  await settle();
  const column = ui.container.querySelector(
    '.column-list[data-drop-path="/docs/projects"]',
  )!;
  await click(column, "contextmenu");
  await choose("在此目录搜索");
  expect(app.navigate).toHaveBeenCalledWith({
    type: "search",
    folder: "/docs/projects",
  });
  await click(column, "contextmenu");
  await choose("新建");
  vi.mocked(app.prompt).mockResolvedValueOnce("New");
  await choose("文件夹");
  expect(request).toHaveBeenCalledWith("create_folder", {
    parent: "/docs/projects",
    name: "New",
  });
  await click(row("projects/child.txt"), "contextmenu");
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/destination"]);
  await choose("移动到…");
  expect(app.pickFiles).toHaveBeenCalledWith({
    directories: true,
    initial: "/docs/projects",
  });
  expect(app.operate).toHaveBeenCalledWith(
    "move",
    ["/docs/projects/child.txt"],
    "/destination",
  );
});

it("opens file information for the selected target", async () => {
  const { app, row, menu, choose } = await browser();
  await click(row("alpha.txt"), "contextmenu");
  await choose("文件信息");
  expect(app.showProperties).toHaveBeenCalledWith(["/docs/alpha.txt"]);
});

it("opens from the keyboard, restores row focus and dismisses stale commands after refresh", async () => {
  const { row, menu, refresh } = await browser();
  const file = row("alpha.txt");
  await click(file);
  const key = async (node: Element, key: string) =>
    act(async () => {
      node.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          shiftKey: key === "F10",
        }),
      );
    });
  await key(file, "F10");
  expect(document.activeElement).toBe(button(menu(), "复制"));
  await key(document.activeElement!, "ArrowRight");
  expect(document.activeElement).toBe(button(menu(), "剪切"));
  await key(document.activeElement!, "Escape");
  expect(document.activeElement).toBe(file);
  await key(file, "ContextMenu");
  expect(menu()).toBeTruthy();
  await refresh();
  expect(menu()).toBeNull();
  await click(row("alpha.txt"), "contextmenu");
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("filemanager-directory-change", { detail: "/docs" }),
    );
  });
  expect(menu()).toBeNull();
});
