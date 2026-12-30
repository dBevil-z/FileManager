// @vitest-environment jsdom
import { act } from "react";
import { listen } from "@tauri-apps/api/event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { request, desktop } from "./api";
import { dragState } from "./lib/drag";
import { Shelf } from "./features/Shelf";
import { ViewMemory } from "./lib/view-memory";
import {
  appContext,
  boot,
  installViewDOM,
  mount,
  cleanupUI,
  providers,
  click,
} from "./test/view-ui";

vi.mock("./api", () => ({
  native: true,
  request: vi.fn(),
  desktop: vi.fn(async (name) => (name === "startup_warnings" ? [] : null)),
  errorText: String,
  mediaUrl: () => "",
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
const nativeWindow = vi.hoisted(() => ({
  scaleFactor: vi.fn(async () => 2),
  onDragDropEvent: vi.fn(async (_handler: (event: any) => void) => () => {}),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => nativeWindow,
}));

const root = "/home/demo/Downloads";
const paths = [root + "/source.txt"];
let session: Record<string, unknown>;
beforeEach(() => {
  installViewDOM();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  session = {};
  nativeWindow.scaleFactor.mockResolvedValue(2);
  vi.stubGlobal("devicePixelRatio", 2);
  nativeWindow.onDragDropEvent.mockClear();
  vi.mocked(listen).mockClear();
  dragState.paths = paths;
  dragState.kind = "move";
  vi.mocked(request).mockReset();
  vi.mocked(desktop).mockClear();
  vi.mocked(request).mockImplementation(async (op, args: any = {}) => {
    if (op === "bootstrap")
      return {
        ...boot,
        session: { revision: 0, data: session },
      } as any;
    if (op === "plugins_list") return { plugins: [] } as any;
    if (op === "jobs" || op === "mounts") return [] as any;
    if (op === "history") return { items: [] } as any;
    if (op === "catalog_save") return { revision: 1, data: args.data } as any;
    if (op === "list_directory")
      return {
        path: args.path,
        entries: ["final-folder", "other-folder"].map((name) => ({
          name,
          path: args.path + "/" + name,
          kind: "folder",
          extension: "",
          is_dir: true,
          is_symlink: false,
          target_is_dir: false,
          hidden: false,
          size: 0,
          modified: null,
          created: null,
          accessed: null,
          inode: 1,
          device: 1,
          writable: true,
        })),
        total: 2,
        warnings: [],
        writable: true,
      } as any;
    return {} as any;
  });
});
afterEach(async () => {
  await cleanupUI();
  dragState.paths = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function hitTestAtDrop(target: Element | null, other: Element | null = null) {
  const hitTest = vi.fn((x: number, y: number) =>
    x === 600 && y === 400 ? target : other,
  );
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: hitTest,
  });
  return hitTest;
}
async function nativeDrop(position = { x: 600, y: 400 }, type = "drop") {
  const handler = nativeWindow.onDragDropEvent.mock.calls.at(-1)![0];
  await act(async () =>
    handler({
      payload: {
        type,
        paths,
        position,
      },
    }),
  );
}
const operation = () =>
  vi
    .mocked(request)
    .mock.calls.filter(([op]) => op === "operate_check")
    .at(-1)?.[1];

it("uses native motion events to keep the highlighted folder identical to the drop target", async () => {
  const ui = await mount(<App />);
  const folder = ui.container.querySelector<HTMLElement>(
    `[data-path="${root}/final-folder"]`,
  )!;
  hitTestAtDrop(folder.querySelector("span"));
  await nativeDrop(undefined, "enter");
  expect(folder.classList.contains("drop-target")).toBe(true);
  await nativeDrop(undefined, "over");
  expect(folder.classList.contains("drop-target")).toBe(true);
  expect(operation()).toBeUndefined();
  await nativeDrop();
  expect(folder.classList.contains("drop-target")).toBe(false);
  expect(operation()).toMatchObject({ destination: root + "/final-folder" });
  await nativeDrop(undefined, "enter");
  await nativeDrop(undefined, "leave");
  expect(folder.classList.contains("drop-target")).toBe(false);
});

it("highlights the sidebar folder and copies external drops onto its children outside the browser", async () => {
  session = { page: { type: "places" } };
  dragState.paths = [];
  const ui = await mount(<App />);
  expect(ui.container.querySelector(".places-page")).not.toBeNull();
  const destination = "/home/demo/Documents";
  const folder = ui.container.querySelector(
    `.sidebar [data-drop-path="${destination}"]`,
  )!;
  hitTestAtDrop(folder.querySelector("svg"));
  await nativeDrop(undefined, "enter");
  expect(folder.classList.contains("drop-target")).toBe(true);
  hitTestAtDrop(folder.querySelector("span"));
  await nativeDrop(undefined, "over");
  expect(folder.classList.contains("drop-target")).toBe(true);
  expect(operation()).toBeUndefined();
  await nativeDrop();
  expect(folder.classList.contains("drop-target")).toBe(false);
  expect(operation()).toMatchObject({ kind: "copy", paths, destination });
});

async function drag(source: Element, ctrlKey = false) {
  const event = new MouseEvent("dragstart", {
    bubbles: true,
    cancelable: true,
    ctrlKey,
  });
  Object.defineProperty(event, "dataTransfer", {
    value: { setData: vi.fn() },
  });
  await act(async () => source.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
}

it.each(["icons", "list", "columns"])(
  "drags the selection once, moving by default and copying with Ctrl alone in %s view",
  async (view) => {
    localStorage.setItem("filemanager-view", view);
    const ui = await mount(<App />);
    const selected = [root + "/final-folder", root + "/other-folder"];
    const [first, second] = selected.map((path) =>
      ui.container.querySelector(`[data-path="${path}"]`)!,
    );
    await click(first);
    await act(async () =>
      second.dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      ),
    );
    await drag(first);
    await drag(second, true);
    expect(
      vi.mocked(desktop).mock.calls.filter(([op]) => op === "drag_files"),
    ).toEqual([
      ["drag_files", { paths: selected, kind: "move" }],
      ["drag_files", { paths: selected, kind: "copy" }],
    ]);
  },
);

it("clears a failed native start before an external drop of the same file", async () => {
  const ui = await mount(<App />);
  const source = ui.container.querySelector(
    `[data-path="${root}/final-folder"]`,
  )!;
  vi.mocked(desktop).mockRejectedValueOnce(new Error("drag failure"));
  await drag(source);
  expect(dragState.paths).toEqual([]);
  expect(ui.container.textContent).toContain("drag failure");
});

it("clears cancelled drags immediately without clearing the next drag on a delayed end", async () => {
  const ui = await mount(<App />);
  const source = ui.container.querySelector(
    `[data-path="${root}/final-folder"]`,
  )!;
  const end = vi
    .mocked(listen)
    .mock.calls.find(([name]) => name === "filemanager-drag-ended")![1];
  hitTestAtDrop(source);
  await nativeDrop(undefined, "enter");
  end({ event: "filemanager-drag-ended", id: 1, payload: true });
  expect(dragState.paths).toEqual([]);
  expect(source.classList.contains("drop-target")).toBe(false);
  await nativeDrop();
  expect(operation()).toMatchObject({ kind: "copy" });
  vi.useFakeTimers();
  try {
    await drag(source);
    end({ event: "filemanager-drag-ended", id: 2, payload: false });
    await drag(source);
    vi.advanceTimersByTime(501);
    expect(dragState.paths).toEqual([root + "/final-folder"]);
  } finally {
    vi.useRealTimers();
  }
});

it("uses an internal move only once and only for a complete path match", async () => {
  const ui = await mount(<App />);
  hitTestAtDrop(
    ui.container.querySelector(`[data-path="${root}/final-folder"]`),
  );
  await nativeDrop();
  expect(operation()).toMatchObject({ kind: "move" });
  await nativeDrop();
  expect(operation()).toMatchObject({ kind: "copy" });
  dragState.paths = [...paths, "/other/file"];
  await nativeDrop();
  expect(operation()).toMatchObject({ kind: "copy" });
});

it.each(["icons", "list", "columns"])(
  "moves into the folder under the final GTK drop position in %s view at every scale",
  async (view) => {
    localStorage.setItem("filemanager-view", view);
    for (const [gtkScale, pixelRatio] of [
      [1, 1],
      [1, 1.25],
      [2, 2],
      [2, 2.5],
    ]) {
      dragState.paths = paths;
      nativeWindow.scaleFactor.mockResolvedValue(gtkScale);
      vi.stubGlobal("devicePixelRatio", pixelRatio);
      const ui = await mount(<App />);
      const folder = ui.container.querySelector(
        `[data-path="${root}/final-folder"]`,
      )!;
      const other = ui.container.querySelector(
        `[data-path="${root}/other-folder"]`,
      )!;
      expect(folder).not.toBeNull();
      const hitTest = hitTestAtDrop(folder.querySelector("span")!, other);
      await nativeDrop({
        x: (600 * pixelRatio) / gtkScale,
        y: (400 * pixelRatio) / gtkScale,
      });
      expect(operation()).toMatchObject({
        kind: "move",
        paths,
        destination: root + "/final-folder",
      });
      expect(hitTest).toHaveBeenCalledWith(600, 400);
      await ui.unmount();
    }
  },
);

it("keeps folder highlighting while moving between its icon and name", async () => {
  const ui = await mount(<App />);
  const folder = ui.container.querySelector(
    `[data-path="${root}/final-folder"]`,
  )!;
  const icon = folder.firstElementChild!;
  const name = folder.querySelector(".file-name")!;
  hitTestAtDrop(name);
  await nativeDrop(undefined, "enter");
  const transfer = { dropEffect: "none" };
  const over = new MouseEvent("dragover", { bubbles: true });
  Object.defineProperty(over, "dataTransfer", { value: transfer });
  await act(async () => icon.dispatchEvent(over));
  expect(folder.classList.contains("drop-target")).toBe(true);
  expect(transfer.dropEffect).toBe("none");
  await act(async () =>
    icon.dispatchEvent(
      new MouseEvent("dragleave", { bubbles: true, relatedTarget: name }),
    ),
  );
  expect(folder.classList.contains("drop-target")).toBe(true);
  hitTestAtDrop(name);
  await act(async () =>
    icon.dispatchEvent(
      new MouseEvent("dragleave", {
        bubbles: true,
        clientX: 600,
        clientY: 400,
      }),
    ),
  );
  expect(folder.classList.contains("drop-target")).toBe(true);
  hitTestAtDrop(null);
  await act(async () =>
    icon.dispatchEvent(
      new MouseEvent("dragleave", {
        bubbles: true,
        clientX: 600,
        clientY: 400,
      }),
    ),
  );
  expect(folder.classList.contains("drop-target")).toBe(true);
  await nativeDrop(undefined, "leave");
  expect(folder.classList.contains("drop-target")).toBe(false);
});

it("uses the pane under the drop instead of the active pane for blank space", async () => {
  session = { dual: true, rightPath: "/home/demo/Documents" };
  const ui = await mount(<App />);
  const right = ui.container.querySelector(".right-browser .file-scroll");
  expect(right).not.toBeNull();
  hitTestAtDrop(right);
  await nativeDrop();
  expect(operation()).toMatchObject({ destination: "/home/demo/Documents" });
});

it("does not move files when the drop is outside a directory pane", async () => {
  const ui = await mount(<App />);
  hitTestAtDrop(ui.container.querySelector(".app-toolbar"));
  await nativeDrop();
  expect(operation()).toBeUndefined();
});

it("uses the displayed subdirectory for blank space in a nested column", async () => {
  localStorage.setItem("filemanager-view", "columns");
  const ui = await mount(<App />);
  await click(ui.container.querySelector(`[data-path="${root}/final-folder"]`));
  const columns = ui.container.querySelectorAll(".column-list");
  expect(columns).toHaveLength(2);
  hitTestAtDrop(columns[1]);
  await nativeDrop();
  expect(operation()).toMatchObject({ destination: root + "/final-folder" });
});

it("keeps external drops as copies into the folder at the final position", async () => {
  dragState.paths = [];
  const ui = await mount(<App />);
  hitTestAtDrop(
    ui.container.querySelector(`[data-path="${root}/final-folder"]`),
  );
  await nativeDrop();
  expect(operation()).toMatchObject({
    kind: "copy",
    paths,
    destination: root + "/final-folder",
  });
});

it("uses the same logical position for the standalone Shelf", async () => {
  const app = appContext();
  const ui = await mount(
    providers(new ViewMemory(), <Shelf standalone close={() => {}} />, app),
  );
  const target = ui.container.querySelector("[data-shelf-path]")!;
  expect(ui.container.textContent).toContain("Alt+1–9");
  expect(target).not.toBeNull();
  const hitTest = hitTestAtDrop(target);
  await nativeDrop();
  expect(app.operate).toHaveBeenCalledWith(
    "copy",
    paths,
    (target as HTMLElement).dataset.shelfPath,
  );
  expect(hitTest).toHaveBeenCalledWith(600, 400);
});

it("moves Shelf items with Alt+number and ignores native drops over a modal", async () => {
  const app = appContext();
  app.catalog = { ...app.catalog, holding: paths };
  vi.mocked(request).mockResolvedValueOnce({
    name: "source.txt",
    path: paths[0],
    extension: "txt",
    kind: "text",
  });
  const ui = await mount(
    providers(new ViewMemory(), <Shelf standalone close={() => {}} />, app),
  );
  const target = ui.container.querySelector<HTMLElement>("[data-shelf-path]")!;
  await act(async () =>
    ui.container
      .querySelector(".holding-item input")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", altKey: true, bubbles: true }),
      ),
  );
  expect(app.operate).toHaveBeenCalledWith(
    "move",
    paths,
    target.dataset.shelfPath,
  );
  const modal = document.createElement("div");
  modal.className = "modal";
  ui.container.appendChild(modal);
  hitTestAtDrop(modal);
  await nativeDrop();
  expect(app.updateCatalog).not.toHaveBeenCalled();
  expect(app.operate).toHaveBeenCalledTimes(1);
});

it.each(["ancestor", "tab"])(
  "drops onto the explicit %s without activating a different tab",
  async (kind) => {
    const dest = kind === "ancestor" ? "/home/demo" : "/tmp/other";
    session = {
      page: { type: "folder", path: root },
      activeTab: "active",
      folderTabs: [
        { id: "active", path: root },
        { id: "other", path: "/tmp/other" },
      ],
    };
    const { container } = await mount(<App />);
    const target = container.querySelector(
      `.folder-toolbar [data-drop-path="${dest}"],.folder-tab [data-drop-path="${dest}"]`,
    )!;
    hitTestAtDrop(target.querySelector("span") || target);
    await nativeDrop(undefined, "over");
    expect(target.classList.contains("drop-target")).toBe(true);
    await nativeDrop();
    expect(operation()).toMatchObject({ destination: dest, kind: "move" });
    expect(
      container
        .querySelector('[role="tab"][aria-selected="true"]')
        ?.getAttribute("title"),
    ).toBe(root);
  },
);

it("copies or removes selected Shelf references without changing files or dropping newly added items", async () => {
  const app = appContext();
  app.catalog = { ...app.catalog, holding: [...paths, root + "/keep.txt"] };
  vi.mocked(request).mockImplementation(async (_op, args) => ({
    name: "demo",
    path: args?.path,
    kind: "text",
    extension: "txt",
  }));
  const { container } = await mount(
    providers(new ViewMemory(), <Shelf standalone close={() => {}} />, app),
  );
  await click(container.querySelector(".holding-item input"));
  await click(container.querySelector('[aria-label="复制所选路径"]'));
  expect(app.saveText).toHaveBeenCalledWith(paths[0]);
  await click(container.querySelector('[aria-label="移除所选引用"]'));
  const update = vi.mocked(app.updateCatalog).mock.calls[0][0];
  expect(
    update({ ...app.catalog, holding: [...app.catalog.holding, "/new"] })
      .holding,
  ).toEqual([root + "/keep.txt", "/new"]);
  expect(app.operate).not.toHaveBeenCalled();
});

async function desktopRoute(payload: unknown) {
  const action = vi.mocked(listen).mock.calls.find(
    ([name]) => name === "filemanager-route",
  )![1];
  await act(async () => {
    action({ event: "filemanager-route", id: 1, payload });
  });
  await act(async () => vi.dynamicImportSettled());
}

it("selects files in their folders across tabs without launching a path", async () => {
  const { container } = await mount(<App />);
  const target = "/tmp/New";
  const other = "/tmp/Elsewhere";
  await desktopRoute({
    folders: [
      { path: target, items: [target + "/final-folder", target + "/other-folder"] },
      { path: other, items: [other + "/final-folder"] },
    ],
  });
  const selected = () => [...container.querySelectorAll(".file-item.selected")].map(
    (el) => el.getAttribute("data-path"),
  );
  expect(selected().sort()).toEqual([target + "/final-folder", target + "/other-folder"]);
  await click([...container.querySelectorAll(".folder-tab [role=tab]")].find(el => el.textContent?.includes("Elsewhere"))!);
  expect(selected()).toEqual([other + "/final-folder"]);
  expect(desktop).not.toHaveBeenCalledWith("open", expect.anything());
});

it("shows FileManager1 metadata without invoking a file opener or previewing the target", async () => {
  const { container } = await mount(<App />);
  const path = "/tmp/sample.sh";
  const mock = vi.mocked(request);
  const original = mock.getMockImplementation()!;
  mock.mockImplementation(async (op, args) => {
    if (op === "file_info") {
      return {
        path, name: "sample.sh", kind: "code", size: 501,
        created: null, modified: null, writable: false,
      } as any;
    }
    return original(op,args);
  });
  await desktopRoute({properties:[path]});
  expect(container.querySelector(".modal")?.textContent).toContain("sample.sh");
  expect(container.querySelector(".modal")?.textContent).toContain("501 B");
  expect(desktop).not.toHaveBeenCalledWith("open", expect.anything());
  expect(request).not.toHaveBeenCalledWith("preview", expect.objectContaining({path}));
});
