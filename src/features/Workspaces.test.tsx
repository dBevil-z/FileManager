// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { desktop, request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { defaultFilters } from "./SearchPanels";
import { emptyCatalog, type Catalog, type Workspace } from "../types";
import { WorkspaceEditor, Workspaces } from "./Workspaces";
vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const layout = {
  tabs: ["/demo", "/a"],
  active: 1,
  rightPath: "/demo",
  split: 50,
};
const space: Workspace = {
  id: "a",
  name: "Studio",
  description: "",
  paths: ["/demo", "/lost", "/notes.md"],
  pinned: ["/lost", "/demo"],
  links: ["book"],
  color: "#7d9be4",
  layout,
};
const catalog = {
  ...emptyCatalog,
  workspaces: [
    space,
    {
      ...space,
      id: "b",
      name: "Other",
      paths: [],
      pinned: [],
      links: [],
      layout: undefined,
    },
  ],
  bookmarks: [
    {
      id: "book",
      title: "Guide",
      url: "https://example.org",
      tags: ["Draft"],
      collections: [],
      favourite: false,
      created: 0,
    },
  ],
};
beforeEach(() => {
  installViewDOM();
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (op, args: any) => {
      if (op === "file_info") {
        const path = args.path;
        if (path === "/lost") throw new Error("missing");
        return {
          path,
          name: path.slice(1),
          extension: "md",
          kind: path === "/demo" ? "folder" : "markdown",
          is_dir: path === "/demo",
        };
      }
      if (op === "job_start") return { id: "find" };
      if (op === "jobs")
        return [
          {
            id: "find",
            status: "done",
            result: {
              entries: [
                {
                  path: "/demo/deep.md",
                  name: "deep.md",
                  extension: "md",
                  kind: "markdown",
                },
              ],
            },
          },
        ];
      throw new Error("unexpected request");
    });
});
async function setup(id = "a", data: Catalog = catalog) {
  const app = appContext({
    catalog: data,
    captureLayout: () => layout,
    restoreLayout: vi.fn(async () => {}),
  });
  const ui = await mount(
    providers(new ViewMemory(), <Workspaces id={id} />, app),
  );
  const last = () =>
    vi.mocked(app.updateCatalog).mock.calls.at(-1)![0](data).workspaces[0];
  return { ...ui, app, last };
}
it("filters by path and linked bookmark tag and launches the matching layout without a filesystem scan", async () => {
  const { container, app } = await setup("all");
  await input(container.querySelector("input")!, "notes Draft");
  expect(container.querySelectorAll(".workspace-cover")).toHaveLength(1);
  expect(request).not.toHaveBeenCalled();
  await click(button(container, "打开项目布局 · Studio"));
  expect(app.restoreLayout).toHaveBeenCalledWith(layout);
});
it("adds opened folders once and preserves the original split on workspace creation", async () => {
  const app = appContext({ catalog, captureLayout: () => layout });
  const { container } = await mount(
    providers(new ViewMemory(), <WorkspaceEditor close={() => {}} />, app),
  );
  await input(container.querySelector("input")!, "Fresh");
  await click(button(container, "添加已打开的目录"));
  await click(container.querySelector('input[type="checkbox"]'));
  await click(button(container, "创建工作空间"));
  expect(
    vi
      .mocked(app.updateCatalog)
      .mock.calls.at(-1)![0](catalog)
      .workspaces.at(-1),
  ).toMatchObject({ paths: ["/demo", "/a"], name: "Fresh", layout });
});
it("shows unavailable members and merges their pins when relinking to a known path", async () => {
  const { container, app, last } = await setup();
  await click(button(container, "文档"));
  expect(container.querySelector(".ws-items")?.textContent).toContain(
    "notes.md",
  );
  await click(button(container, "失联1"));
  vi.mocked(app.pickFiles).mockResolvedValue(["/demo"]);
  await click(button(container, "重新定位"));
  expect(last()).toMatchObject({
    pinned: ["/demo"],
    paths: ["/demo", "/notes.md"],
  });
});
it("synchronizes editor pins when removing a location, and refuses stale saves", async () => {
  const app = appContext({ catalog });
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <WorkspaceEditor workspace={space} close={() => {}} />,
      app,
    ),
  );
  await click(button(container, "移除引用 /lost"));
  await click(button(container, "保存"));
  const change = vi.mocked(app.updateCatalog).mock.calls.at(-1)![0];
  expect(change(catalog).workspaces[0].pinned).toEqual(["/demo"]);
  expect(() =>
    change({ ...catalog, workspaces: [{ ...space, archived: true }] }),
  ).toThrow("空间内容已变更");
});
it("skips malformed drops and deduplicates valid path references", async () => {
  const { container, last, app } = await setup("all");
  async function drop(data: string) {
    await act(async () => {
      const e = Object.assign(new Event("drop", { bubbles: true }), {
        dataTransfer: { getData: () => data },
      });
      container.querySelector(".workspace-cover")!.dispatchEvent(e);
    });
  }
  await drop('["relative"]');
  await drop("not-json");
  expect(app.updateCatalog).not.toHaveBeenCalled();
  await drop('["/demo","/b","/b"]');
  expect(last().paths).toEqual([...space.paths, "/b"]);
});
it("adds a recursive search result to the references before pinning it", async () => {
  const { container, last } = await setup();
  await click(container.querySelector('input[type="checkbox"]'));
  await input(container.querySelector("input")!, "deep");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 380));
  });
  expect(request).toHaveBeenCalledWith("job_start", {
    op: "search",
    args: { query: "deep", roots: space.paths, limit: 300, ephemeral: true },
  });
  await click(button(container, "项目选项"));
  await click(button(container, "固定到顶部"));
  expect(last().paths).toContain("/demo/deep.md");
  expect(last().pinned).toContain("/demo/deep.md");
});

it("stops requesting workspace metadata after leaving the page", async () => {
  const paths = Array.from({ length: 50 }, (_, i) => "/" + i);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(request).mockReturnValue(pending);
  const ui = await setup("a", {
    ...catalog,
    workspaces: [{ ...space, paths }],
  });
  await ui.unmount();
  await act(async () => finish());
  expect(request).toHaveBeenCalledTimes(4);
});

it("can retry a workspace scan cancelled before its first snapshot", async () => {
  const { container, app } = await setup();
  vi.mocked(request)
    .mockResolvedValueOnce({ id: "find" })
    .mockResolvedValueOnce([{ id: "find", status: "cancelled" }]);
  await click(container.querySelector('input[type="checkbox"]'));
  await input(container.querySelector("input")!, "deep");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 380));
  });
  expect(container.textContent).toContain("搜索已停止");
  await click(button(container, "重新尝试"));
  expect(app.refreshAll).toHaveBeenCalled();
});

it.each([[], [{ ...space, layout: { ...layout, split: 65 } }]])(
  "does not report success when a layout was removed or replaced",
  async (...workspaces) => {
    const { container, app } = await setup();
    vi.mocked(app.confirm).mockResolvedValue(true);
    vi.mocked(app.updateCatalog).mockImplementation(async (change) => {
      change({ ...catalog, workspaces });
    });
    await click(button(container, "保存当前布局"));
    expect(app.updateCatalog).toHaveBeenCalledOnce();
    expect(app.notify).not.toHaveBeenCalledWith("项目布局已保存");
  },
);
it("relinks matching tab and right-hand folders while preserving other tabs and the active index", async () => {
  const saved = {
    ...layout,
    tabs: ["/demo", "/lost", "/lost/child"],
    rightPath: "/lost",
  };
  const { container, app, last } = await setup("a", {
    ...catalog,
    workspaces: [{ ...space, layout: saved }],
  });
  vi.mocked(app.pickFiles).mockResolvedValue(["/demo"]);
  await click(button(container, "重新定位"));
  expect(app.pickFiles).toHaveBeenCalledWith({
    directories: true,
    multiple: false,
  });
  expect(last().layout).toEqual({
    ...saved,
    tabs: ["/demo", "/demo", "/lost/child"],
    rightPath: "/demo",
  });
});
it("blocks deletion of a workspace referenced by a smart folder, even if added during confirmation", async () => {
  const referenced = {
    ...catalog,
    searches: [
      {
        id: "smart",
        name: "Smart",
        scope: { workspace: "a" },
        filters: defaultFilters,
      },
    ],
  };
  const { container, app } = await setup("all", referenced);
  const remove = async () => {
    await click(container.querySelector(".ws-options"));
    await click(button(container, "移除工作空间"));
  };
  await remove();
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining("智能文件夹"),
    true,
  );
  expect(app.confirm).not.toHaveBeenCalled();
  app.catalog = catalog;
  vi.mocked(app.confirm).mockResolvedValue(true);
  await remove();
  const change = vi.mocked(app.updateCatalog).mock.calls.at(-1)![0];
  expect(() => change(referenced)).toThrow("智能文件夹");
  expect(change(catalog).workspaces.map((w) => w.id)).toEqual(["b"]);
});
it("blocks invalid workspace links before opening them", async () => {
  const { container } = await setup("a", {
    ...catalog,
    bookmarks: [{ ...catalog.bookmarks[0], url: "file:///tmp/demo" }],
  });
  await click(button(container, "链接1"));
  const open = container.querySelector<HTMLButtonElement>(".ws-links button")!;
  expect(open.disabled).toBe(true);
  expect(open.textContent).toContain("链接无效");
  await click(open);
  expect(desktop).not.toHaveBeenCalled();
});
