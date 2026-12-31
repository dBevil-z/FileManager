// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FileProperties, PreviewPane } from "./PreviewPane";
import { request, desktop } from "../api";
import { ViewMemory } from "../lib/view-memory";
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
import { clearPreviewCache } from "../lib/previews";
import { emptyCatalog, type Entry } from "../types";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(async () => {}),
  mediaUrl: (value: string) => value,
  errorText: String,
}));
const file: Entry = {
  path: "/home/demo/a.md",
  name: "a.md",
  extension: "md",
  kind: "markdown",
  is_dir: false,
  is_symlink: false,
  target_is_dir: false,
  hidden: false,
  size: 1048576,
  modified: 1735000000,
  created: null,
  accessed: null,
  inode: 1,
  device: 1,
  writable: true,
};
const folder = {
  ...file,
  is_dir: true,
  name: "Assets",
  kind: "folder",
  path: "/home/demo/Assets",
};
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
  clearPreviewCache();
});
afterEach(async () => {
  await cleanupUI();
  vi.unstubAllGlobals();
});

it("uses the active folder without scanning it until asked, and reports partial counts", async () => {
  const app = appContext({
    catalog: {
      ...emptyCatalog,
      favourites: [{ id: "fav", path: "~/Assets/", name: "Artwork" }],
      workspaces: [
        {
          id: "design",
          name: "Project",
          color: "#789fea",
          paths: ["~/Assets/"],
          pinned: [],
          links: [],
          description: "",
        },
      ],
    },
  });
  const memory = new ViewMemory();
  const show = (path: string) =>
    providers(memory, <PreviewPane folder={path} close={vi.fn()} />, app);
  const ui = await mount(show(folder.path));
  expect(request).not.toHaveBeenCalled();
  expect(button(ui.container, "移除收藏")).toBeTruthy();
  await click(button(ui.container, "Project"));
  expect(app.switchMenu).toHaveBeenCalledWith({
    type: "workspace",
    id: "design",
  });
  await click(button(ui.container, "复制路径"));
  expect(app.saveText).toHaveBeenCalledWith(folder.path);
  await click(button(ui.container, "在终端打开"));
  expect(desktop).toHaveBeenCalledWith(
    "terminal",
    expect.objectContaining({ path: folder.path }),
  );
  vi.mocked(request)
    .mockResolvedValueOnce({ id: "count" })
    .mockResolvedValueOnce([
      {
        id: "count",
        status: "done",
        result: {
          size: 2048,
          files: 2,
          folders: 3,
          truncated: false,
          errors: 1,
        },
      },
    ]);
  await click(button(ui.container, "统计目录大小"));
  expect(request).toHaveBeenCalledWith("job_start", {
    op: "folder_size",
    args: { path: folder.path, ephemeral: true },
  });
  expect(ui.container.textContent).toContain("2 KB");
  expect(ui.container.textContent).toContain("仅统计部分文件");
  await ui.render(show("/home/demo/new"));
  expect(ui.container.textContent).not.toContain("2 KB");
  expect(request).toHaveBeenCalledTimes(2);
});

it("summarizes only known file sizes and copies or previews the whole selection", async () => {
  const app = appContext();
  const files = [
    file,
    folder,
    { ...file, name: "x.md", path: "/x.md", size: null },
  ];
  const ui = await mount(
    providers(
      new ViewMemory(),
      <PreviewPane entry={file} selection={files} close={vi.fn()} />,
      app,
    ),
  );
  expect(request).not.toHaveBeenCalled();
  expect(ui.container.textContent).toContain("已选择 3 项");
  expect(ui.container.textContent).toContain("1 MB");
  expect(ui.container.textContent).toContain("已知大小的文件共 1 个");
  await click(button(ui.container, "复制路径"));
  expect(app.saveText).toHaveBeenCalledWith(
    files.map((f) => f.path).join("\n"),
  );
  await click(button(ui.container, "复制名称"));
  expect(app.saveText).toHaveBeenCalledWith("a.md\nAssets\nx.md");
  await click(button(ui.container, "x.md"));
  expect(app.peek).toHaveBeenCalledWith(files[2], files, "selection");
});

it("previews local markdown without loading remote images or retaining content for a replaced item", async () => {
  const memory = new ViewMemory(),
    app = appContext();
  const show = (entry: Entry) =>
    providers(memory, <PreviewPane entry={entry} close={vi.fn()} />, app);
  vi.mocked(request).mockResolvedValueOnce({
    text: { text: "# Sample\n![logo](https://example.org/pixel.png)" },
  });
  const ui = await mount(show(file));
  expect(ui.container.textContent).toContain("Sample");
  expect(ui.container.querySelector("img")).toBeNull();
  await click(button(ui.container, "复制名称"));
  expect(app.saveText).toHaveBeenCalledWith(file.name);
  await click(button(ui.container, "复制完整路径"));
  expect(app.saveText).toHaveBeenCalledWith(file.path);
  vi.mocked(request).mockRejectedValueOnce(new Error("unavailable"));
  await ui.render(show({ ...file, inode: 4 }));
  await settle();
  expect(ui.container.textContent).not.toContain("Sample");
  expect(ui.container.textContent).toContain("unavailable");
});

it("restores the inspector width after remount and resets it on double click", async () => {
  const memory = new ViewMemory();
  const show = () =>
    providers(memory, <PreviewPane folder={folder.path} close={vi.fn()} />);
  const ui = await mount(show());
  await act(async () => {
    ui.container
      .querySelector('[role="separator"]')!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      );
  });
  expect(memory.get("preview:width")).toBe(290);
  await ui.unmount();
  const updated = await mount(show());
  expect(updated.container.querySelector("aside")?.style.width).toBe("290px");
  await click(
    updated.container.querySelector('[role="separator"]'),
    "dblclick",
  );
  expect(memory.get("preview:width")).toBe(0);
});

it("shows filesystem metadata in file properties", async () => {
  vi.mocked(request).mockResolvedValueOnce({
    ...file,
    mode: 0o640,
    allocated: 4096,
    links: 2,
    inode: 123,
  });
  const ui = await mount(
    providers(
      new ViewMemory(),
      <FileProperties paths={[file.path]} close={vi.fn()} />,
    ),
  );
  await settle();
  expect(ui.container.textContent).toContain("可读写 · 0640");
  expect(ui.container.textContent).toContain("4 KB");
  expect(ui.container.textContent).toContain("2");
  expect(ui.container.textContent).toContain("123");
});

it("scans only the folder left selected after rapid navigation", async () => {
  const memory = new ViewMemory();
  const next = { ...folder, name: "Pictures", path: "/home/demo/Pictures" };
  const show = (entry: Entry) =>
    providers(memory, <PreviewPane entry={entry} close={vi.fn()} />);
  vi.mocked(request)
    .mockResolvedValueOnce({ children: [] })
    .mockResolvedValueOnce({ children: [] })
    .mockResolvedValueOnce({ id: "count" })
    .mockResolvedValueOnce([
      {
        id: "count",
        status: "done",
        result: {
          size: 4096,
          files: 5,
          folders: 1,
          truncated: false,
          errors: 0,
        },
      },
    ]);
  const ui = await mount(show(folder));
  await ui.render(show(next));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 380));
  });
  expect(
    vi.mocked(request).mock.calls.filter(([op]) => op === "job_start"),
  ).toEqual([
    [
      "job_start",
      { op: "folder_size", args: { path: next.path, ephemeral: true } },
    ],
  ]);
  expect(ui.container.textContent).toContain("4 KB");
});

it("cancels an in-flight size scan on navigation, including during job admission", async () => {
  const memory = new ViewMemory();
  const show = (path: string) =>
    providers(memory, <PreviewPane folder={path} close={vi.fn()} />);
  let admitted!: (value: unknown) => void;
  vi.mocked(request)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          admitted = resolve;
        }),
    )
    .mockResolvedValueOnce({});
  const ui = await mount(show(folder.path));
  await click(button(ui.container, "统计目录大小"));
  await ui.render(show("/demo"));
  await act(async () => admitted({ id: "old" }));
  expect(request).toHaveBeenCalledWith("job_cancel", { id: "old" });
  vi.mocked(request)
    .mockResolvedValueOnce({ id: "current" })
    .mockResolvedValueOnce([{ id: "current", status: "running" }])
    .mockResolvedValueOnce({});
  await click(button(ui.container, "统计目录大小"));
  expect(request).toHaveBeenCalledWith("jobs", {
    result_id: "current",
    only_requested: true,
    consume: true,
  });
  await click(button(ui.container, "取消统计"));
  expect(request).toHaveBeenCalledWith("job_cancel", { id: "current" });
  expect(button(ui.container, "重新统计")).toBeTruthy();
});

it("stops a private size job if its progress can no longer be read", async () => {
  vi.mocked(request)
    .mockResolvedValueOnce({ id: "lost" })
    .mockRejectedValueOnce(new Error("poll failed"))
    .mockResolvedValueOnce({});
  const ui = await mount(
    providers(
      new ViewMemory(),
      <PreviewPane folder={folder.path} close={vi.fn()} />,
    ),
  );
  await click(button(ui.container, "统计目录大小"));
  expect(request).toHaveBeenCalledWith("job_cancel", { id: "lost" });
  expect(ui.container.textContent).toContain("poll failed");
  expect(button(ui.container, "重新统计").disabled).toBe(false);
});
