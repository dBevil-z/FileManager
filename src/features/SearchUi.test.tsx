// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { useSearch } from "../hooks/useSearch";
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
import type { Entry } from "../types";
import { AdvancedSearch } from "./AdvancedSearch";
import { defaultFilters } from "./SearchPanels";

vi.mock("../hooks/useSearch", () => ({ useSearch: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  request: vi.fn(),
}));

const run = vi.fn();
const cancel = vi.fn();
const reset = vi.fn();
const task = { run, cancel, reset, result: null, busy: false, error: "" };
const entry: Entry = {
  path: "/home/demo/Downloads/计划.pdf",
  name: "计划.pdf",
  kind: "pdf",
  extension: "pdf",
  is_dir: false,
  is_symlink: false,
  target_is_dir: false,
  hidden: false,
  size: 2048,
  modified: null,
  created: null,
  accessed: null,
  inode: 1,
  device: 1,
  writable: false,
};

beforeEach(() => {
  installViewDOM();
  vi.clearAllMocks();
  vi.mocked(useSearch).mockReturnValue(task);
  vi.mocked(request).mockResolvedValue([]);
});

function searchField(container: ParentNode) {
  return container.querySelector<HTMLInputElement>("input[type=search]")!;
}

it("debounces machine names to an index-only request, then submits the full search", async () => {
  const ui = await mount(
    providers(new ViewMemory(), <AdvancedSearch folder="/work" />),
  );
  const field = searchField(ui.container);
  expect(document.activeElement).toBe(field);
  expect(run).not.toHaveBeenCalled();
  await input(field, "计");
  await input(field, "计划");
  expect(run).not.toHaveBeenCalled();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 270));
  });
  expect(run).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      machine: true,
      query: "计划",
      index_only: true,
    }),
  );
  await click(button(ui.container, "搜索"));
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      machine: true,
      query: "计划",
      index_only: false,
    }),
  );
});

it("applies a type-only filter and searches the normalized directory after scope changes", async () => {
  const ui = await mount(
    providers(new ViewMemory(), <AdvancedSearch folder="/work" />),
  );
  await click(button(ui.container, "筛选条件"));
  const kind = [...ui.container.querySelectorAll("select")].at(-1)!;
  await act(async () => {
    kind.value = "pdf";
    kind.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(button(ui.container, "应用"));
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      machine: true,
      query: "",
      kind: "pdf",
      index_only: false,
    }),
  );
  await click(button(ui.container, "搜索范围 · 本机"));
  await input(
    ui.container.querySelector<HTMLInputElement>(".search-scope-form input")!,
    "~/Documents/../Downloads",
  );
  await click(button(ui.container, "应用"));
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      machine: false,
      roots: ["/home/demo/Downloads"],
      kind: "pdf",
      index_only: false,
    }),
  );
});

it("opens selection with Enter and previews with Space while preserving open-file metadata", async () => {
  vi.mocked(useSearch).mockReturnValue({
    ...task,
    result: { entries: [entry], visited: 12, truncated: false },
  });
  const app = appContext();
  const ui = await mount(
    providers(
      new ViewMemory(),
      <AdvancedSearch
        folder="/work"
        initialFolder="/home/demo/Downloads"
        initialQuery="计划"
      />,
      app,
    ),
  );
  const field = searchField(ui.container);
  function key(element: Element, name: string) {
    return act(async () => {
      element.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: name,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  }
  await key(field, " ");
  expect(app.peek).not.toHaveBeenCalled();
  await key(field, "ArrowDown");
  await key(field, " ");
  expect(app.peek).toHaveBeenCalledWith(entry, [entry]);
  await key(field, "Enter");
  expect(app.open).toHaveBeenCalledWith(entry);
  await key(ui.container.querySelector(".search-file-link")!, " ");
  expect(app.peek).toHaveBeenCalledTimes(2);
  expect(ui.container.querySelector("mark")?.textContent).toBe("计划");
  expect(
    ui.container.querySelector(".search-file-link")?.getAttribute("title"),
  ).toBe(entry.path);
});

it("keeps matching history reachable by keyboard without a system index", async () => {
  vi.mocked(useSearch).mockReturnValue({
    ...task,
    result: {
      entries: [],
      visited: 0,
      truncated: false,
      index_only: true,
      index_status: "unavailable",
    },
  });
  const app = appContext();
  app.searchHistory = ["项目计划", "会议纪要"].map((query) => ({
    filters: {
      query,
      kind: "",
      extension: "",
      min: "",
      max: "",
      days: "",
      textMode: false,
    },
    scope: { machine: true },
  }));
  const ui = await mount(
    providers(new ViewMemory(), <AdvancedSearch folder="/work" />, app),
  );
  const field = searchField(ui.container);
  await input(field, "计划");
  expect(ui.container.textContent).toContain("索引不可用");
  expect(ui.container.querySelectorAll(".search-chip")).toHaveLength(1);
  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
  });
  expect(document.activeElement?.textContent).toBe("项目计划");
  expect(run).not.toHaveBeenCalled();
});

it("launches scoped shortcuts without scanning on mount or losing a pending keyword", async () => {
  const ui = await mount(
    providers(new ViewMemory(), <AdvancedSearch folder="/work" />),
  );
  expect(run).not.toHaveBeenCalled();
  await click(button(ui.container, "下载"));
  expect(run).not.toHaveBeenCalled();
  await input(searchField(ui.container), "计划");
  await click(button(ui.container, "大文件"));
  expect(run).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      roots: ["/home/demo/Downloads"],
      query: "计划",
      min_size: 100 * 1024 * 1024,
      machine: false,
      index_only: false,
    }),
  );
  await click(button(ui.container, "返回首页"));
  await click(button(ui.container, "近 24 小时"));
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      roots: ["/home/demo/Downloads"],
      query: "",
      modified_days: 1,
      min_size: undefined,
    }),
  );
  await click(button(ui.container, "返回首页"));
  await click(button(ui.container, "图片"));
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: "image",
      modified_days: undefined,
    }),
  );
});

it("narrows and sorts loaded results without rescanning and opens the visible item", async () => {
  const image = {
    ...entry,
    name: "计划.png",
    path: "/work/计划.png",
    kind: "image",
    size: 7000,
  };
  const pdf = {
    ...entry,
    name: "计划2.pdf",
    path: "/work/计划2.pdf",
    size: 4200,
  };
  vi.mocked(useSearch).mockReturnValue({
    ...task,
    result: { entries: [entry, image, pdf], visited: 8, truncated: false },
  });
  const app = appContext();
  const ui = await mount(
    providers(
      new ViewMemory(),
      <AdvancedSearch folder="/work" initialQuery="计划" />,
      app,
    ),
  );
  const first = () =>
    ui.container.querySelector(".search-result-row .search-file-link")!;
  const sort = ui.container.querySelector<HTMLSelectElement>(
    'select[aria-label="切换搜索排序"]',
  )!;
  await act(async () => {
    sort.value = "size";
    sort.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(first().getAttribute("title")).toBe(image.path);
  await click(button(ui.container, "PDF"));
  expect(first().getAttribute("title")).toBe(pdf.path);
  expect(ui.container.querySelectorAll(".search-result-row")).toHaveLength(2);
  for (const key of ["ArrowDown", "Enter"]) {
    await act(async () => {
      searchField(ui.container).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
  }
  expect(app.open).toHaveBeenCalledWith(pdf);
  await click(button(ui.container, "复制路径"));
  expect(app.saveText).toHaveBeenCalledWith(pdf.path);
  await click(button(ui.container, "添加到 Holding"));
  const update = vi.mocked(app.updateCatalog).mock.calls[0][0];
  const added = update({ ...app.catalog, holding: [image.path] });
  expect(update(added).holding).toEqual([image.path, pdf.path]);
  await click(button(ui.container, "全部"));
  expect(ui.container.querySelectorAll(".search-result-row")).toHaveLength(3);
  expect(run).toHaveBeenCalledTimes(1);
});

it("promotes a narrowed type to a saved search and keeps it when the keyword changes", async () => {
  vi.mocked(useSearch).mockReturnValue({
    ...task,
    result: {
      entries: [
        entry,
        { ...entry, name: "图.png", path: "/work/图.png", kind: "image" },
      ],
      visited: 6,
      truncated: false,
    },
  });
  const app = appContext();
  app.catalog = {
    ...app.catalog,
    searches: [
      {
        id: "plans",
        name: "计划",
        scope: { folder: "/work" },
        filters: { ...defaultFilters, query: "计划" },
      },
    ],
  };
  vi.mocked(app.prompt).mockResolvedValue("计划");
  const ui = await mount(
    providers(
      new ViewMemory(),
      <AdvancedSearch folder="/work" id="plans" />,
      app,
    ),
  );
  await click(button(ui.container, "PDF"));
  await click(button(ui.container, "保存搜索条件"));
  const update = vi.mocked(app.updateCatalog).mock.calls[0][0];
  expect(update(app.catalog).searches[0].filters.kind).toBe("pdf");
  await input(searchField(ui.container), "会议");
  await click(button(ui.container, "搜索"));
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "pdf", query: "会议" }),
  );
  await click(button(ui.container, "返回首页"));
  expect(app.switchMenu).toHaveBeenCalledWith({ type: "search" }, true);
});

it("returns to a clean desktop when the filter panel is open", async () => {
  const ui = await mount(
    providers(
      new ViewMemory(),
      <AdvancedSearch folder="/work" initialQuery="计划" />,
    ),
  );
  await click(button(ui.container, "筛选条件"));
  await click(button(ui.container, "返回首页"));
  expect(ui.container.querySelector(".search-filter-panel")).toBeNull();
  expect(searchField(ui.container).value).toBe("");
  expect(document.activeElement).toBe(searchField(ui.container));
});
