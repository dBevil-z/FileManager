// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { FilePicker } from "./FilePicker";
import { FileBrowser } from "./FileBrowser";
import { desktop, request } from "../api";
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

vi.mock("../api", () => ({
  native: false,
  desktop: vi.fn(),
  request: vi.fn(),
  errorText: String,
}));
const file = (name: string, dir = false) => ({
  path: "/tmp/" + name,
  name,
  kind: dir ? "folder" : "text",
  is_dir: dir,
  size: dir ? null : 10,
});
const folder = file("Notes", true),
  note = file("notes.txt"),
  other = file("other.txt");
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  localStorage.setItem("filemanager-view", "list");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(desktop).mockReset();
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (op, args) => {
      if (op === "list_directory") {
        if (args?.path === "/gone") throw Error("missing");
        const entries =
          args?.path === "/tmp"
            ? [folder, note, other]
            : [file("from-home.txt")];
        return {
          path: args?.path,
          entries,
          total: entries.length,
          writable: true,
          warnings: [],
        } as any;
      }
      if (op === "create_folder")
        return { entry: file(args?.name as string, true) } as any;
      if (op === "rename_plan")
        return {
          valid: true,
          items: [
            {
              path: note.path,
              old_name: note.name,
              name: args?.mode === "number" ? "item-0001.txt" : note.name,
            },
            { path: other.path, old_name: other.name, name: other.name },
          ],
        } as any;
      if (op === "insights") return { groups: [] } as any;
      if (op === "tidy_plan")
        return {
          root: "/tmp",
          items: [
            {
              entry: note,
              action: "trash",
              category: "安装包",
              selected: true,
              fingerprint: "fp",
            },
          ],
          skipped: [{ entry: other, reason: "下载尚未完成" }],
        } as any;
      return {} as any;
    });
});
afterEach(() => vi.unstubAllGlobals());
it("filters files only, clears selected items, and opens favourites without retaining the query", async () => {
  const done = vi.fn();
  const app = appContext();
  app.catalog = {
    ...app.catalog,
    favourites: [{ name: "My work", id: "work", path: "/work" }],
  };
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/tmp" filesOnly multiple done={done} />,
      app,
    ),
  );
  await input(
    container.querySelector<HTMLInputElement>('[aria-label="筛选当前目录"]')!,
    "Note",
  );
  await click(button(container, "全选可见项"));
  expect(container.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
  expect(
    container.querySelector('[aria-selected="true"]')?.textContent,
  ).toContain(note.name);
  await click(button(container, "清除选择"));
  expect(button(container, "选择文件").disabled).toBe(true);
  await click(button(container, "显示隐藏文件"));
  expect(request).toHaveBeenCalledWith(
    "list_directory",
    expect.objectContaining({ show_hidden: true }),
  );
  await click(button(container, "My work"));
  expect(container.textContent).toContain("from-home.txt");
  expect(done).not.toHaveBeenCalled();
});
it("creates a destination in the chosen directory and refuses an inaccessible folder", async () => {
  const done = vi.fn();
  const app = appContext();
  app.catalog = {
    ...app.catalog,
    favourites: [{ name: "Gone", id: "lost", path: "/gone" }],
  };
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/tmp" directories done={done} />,
      app,
    ),
  );
  await click(container.querySelector('[role="option"]'));
  await click(button(container, "新建文件夹"));
  await input(
    container.querySelector<HTMLInputElement>(
      'input[aria-label="新建文件夹"]',
    )!,
    "reports",
  );
  await act(async () => {
    container
      .querySelector("form.picker-list-head")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
  expect(request).toHaveBeenCalledWith("create_folder", {
    name: "reports",
    parent: "/tmp",
  });
  await click(button(container, "选择此文件夹"));
  expect(done).toHaveBeenCalledWith(["/tmp/reports"]);
  await click(button(container, "Gone"));
  expect(button(container, "选择此文件夹").disabled).toBe(true);
});
it("ignores a delayed path lookup once the user navigates elsewhere", async () => {
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/tmp" filesOnly done={done} />,
    ),
  );
  let release!: (entry: typeof note) => void;
  vi.mocked(request).mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  await click(button(container, "输入路径 (Ctrl+L)"));
  await input(
    container.querySelector<HTMLInputElement>("input[name=path]")!,
    note.path,
  );
  await click(button(container.querySelector("footer")!, "前往"));
  await click(button(container, "主目录"));
  await act(async () => release(note));
  expect(done).not.toHaveBeenCalled();
  expect(container.textContent).toContain("from-home.txt");
});

async function browser() {
  const app = appContext();
  const memory = new ViewMemory();
  function Host() {
    const [modal, setModal] = useState<ReactNode>(null);
    return providers(
      memory,
      <>
        <FileBrowser
          path="/tmp"
          active
          onActivate={vi.fn()}
          onNavigate={vi.fn()}
          onSelect={vi.fn()}
          showPreview={false}
          togglePreview={vi.fn()}
        />
        {modal}
      </>,
      { ...app, showModal: setModal },
    );
  }
  const { container } = await mount(<Host />);
  const row = (path: string) =>
    container.querySelector<HTMLElement>('[data-path="' + path + '"]')!;
  const choose = (label: string) => click(button(container, label));
  return { container, choose, app, row };
}
it("blocks empty and invalid plans, and submits the complete plan when showing changes only", async () => {
  const { container, row, choose } = await browser();
  await click(row(note.path));
  await act(async () => {
    row(other.path).dispatchEvent(
      new MouseEvent("click", { ctrlKey: true, bubbles: true }),
    );
  });
  await choose("重命名所选项");
  const apply = button(container, "重新命名");
  expect(apply.disabled).toBe(true);
  const select = async (node: HTMLSelectElement, value: string) =>
    act(async () => {
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
  await select(
    container.querySelector("select[aria-label=重命名方式]")!,
    "number",
  );
  await select(container.querySelector(".rename-dialog label select")!, "4");
  expect(request).toHaveBeenCalledWith(
    "rename_plan",
    expect.objectContaining({ padding: 4, start: 1 }),
  );
  const start = container.querySelector<HTMLInputElement>(
    'input[type="number"]',
  )!;
  await input(start, "-1");
  expect(apply.disabled).toBe(true);
  await input(start, "1");
  await click(
    container.querySelector(
      ".rename-dialog .insights-options label:last-child input",
    ),
  );
  expect(container.querySelector(".rename-preview")?.textContent).not.toContain(
    other.name,
  );
  await click(apply);
  expect(request).toHaveBeenCalledWith("rename_apply", {
    items: [
      expect.objectContaining({ path: note.path }),
      expect.objectContaining({ path: other.path }),
    ],
  });
});
it("previews the folder symbol before saving", async () => {
  const { app, row, choose, container } = await browser();
  await click(row(folder.path), "contextmenu");
  await choose("颜色与符号…");
  const heart = button(container.querySelector(".symbol-grid")!, "收藏");
  await click(heart);
  expect(heart.getAttribute("aria-pressed")).toBe("true");
  expect(app.updateCatalog).not.toHaveBeenCalled();
  await choose("应用");
  const update = vi.mocked(app.updateCatalog).mock.calls[0][0];
  expect(update(app.catalog).folderStyles[folder.path].symbol).toBe("heart");
});
it("keeps the destination visible and retries failed device discovery", async () => {
  vi.mocked(desktop)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce([{ id: "phone", name: "Phone" }]);
  const { app, row, choose, container } = await browser();
  await click(row(note.path), "contextmenu");
  await choose("发送与链接");
  await choose("分享…");
  expect(container.textContent).toContain("offline");
  await choose("刷新设备");
  await click(button(container.querySelector(".share-dialog")!, "复制路径"));
  expect(app.saveText).toHaveBeenCalledWith(note.path);
  await choose("Phone");
  expect(desktop).toHaveBeenCalledWith("share", {
    path: note.path,
    device: "phone",
  });
});
it("shows skipped files and trash counts before submitting the original tidy plan", async () => {
  const { container, choose } = await browser();
  await choose("目录容量与整理");
  await choose("整理文件…");
  const modal = container.querySelector(".tidy-review")!;
  expect(modal.textContent).toContain("移到回收站 1 项");
  expect(modal.querySelector("details")?.textContent).toContain("下载尚未完成");
  await click(button(modal, "清除选择"));
  expect(button(modal, "开始整理").disabled).toBe(true);
  await click(button(modal, "全选"));
  await click(button(modal, "开始整理"));
  expect(request).toHaveBeenCalledWith("job_start", {
    op: "tidy_apply",
    args: {
      plan: expect.objectContaining({
        root: "/tmp",
        items: [expect.objectContaining({ fingerprint: "fp", selected: true })],
      }),
    },
  });
});
