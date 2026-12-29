// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FileBrowser } from "./FileBrowser";
import { ArchiveDialog } from "./ArchiveDialog";
import { BatchToolsDialog } from "./BatchToolsDialog";
import { ConflictDialog } from "./ConflictDialog";
import { TidyRules } from "./TidyRules";
import { request } from "../api";
import type { Entry } from "../types";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  cleanupUI,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
const entry = (name: string, directory = false): Entry => ({
  name,
  path: `/files/${name}`,
  extension: name.split(".").at(-1) || "",
  kind: directory ? "folder" : name.endsWith(".zip") ? "archive" : "text",
  is_dir: directory,
  is_symlink: false,
  target_is_dir: false,
  hidden: false,
  size: 8,
  modified: null,
  created: null,
  accessed: null,
  inode: 1,
  device: 1,
  writable: true,
});
const entries = [entry("项目", true), entry("报告.txt"), entry("备份.zip")];
let memory: ViewMemory;
let base: ReturnType<typeof appContext>;
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  memory = new ViewMemory();
  base = appContext();
  rpc.mockReset();
  rpc.mockImplementation(async (op) => {
    if (op === "list_directory")
      return {
        path: "/files",
        display_path: "/files",
        parent: "/",
        entries,
        total: 3,
        warnings: [],
        writable: true,
      } as any;
    if (op === "job_start") return { id: "archive-job" } as any;
    throw new Error(`Unexpected request: ${op}`);
  });
});
afterEach(async () => {
  await cleanupUI();
  memory.dispose();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
function Harness() {
  const [modal, setModal] = useState<ReactNode>(null);
  return providers(
    memory,
    <>
      <FileBrowser
        path="/files"
        active
        onNavigate={() => {}}
        onActivate={() => {}}
        onSelect={() => {}}
        showPreview={false}
        togglePreview={() => {}}
      />
      {modal}
    </>,
    { ...base, showModal: setModal },
  );
}
function file(container: HTMLElement, name: string) {
  return [...container.querySelectorAll('[role="option"]')].find((node) =>
    node.textContent?.includes(name),
  )!;
}

it("compresses the right-clicked folder with a chosen name through the job queue", async () => {
  const ui = await mount(<Harness />);
  await click(file(ui.container, "项目"), "contextmenu");
  await click(button(ui.container, "压缩…"));
  const dialog = ui.container.querySelector('[role="dialog"]')!;
  await input(
    dialog.querySelector<HTMLInputElement>('input[name="archive-name"]')!,
    "项目归档.zip",
  );
  await click(button(dialog, "开始压缩"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "archive_compress",
    args: {
      paths: ["/files/项目"],
      destination: "/files",
      name: "项目归档.zip",
      format: "zip",
    },
  });
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("extracts an archive into a named folder and keeps failed submissions editable", async () => {
  const ui = await mount(<Harness />);
  await click(file(ui.container, "备份.zip"), "contextmenu");
  await click(button(ui.container, "解压…"));
  const dialog = ui.container.querySelector('[role="dialog"]')!;
  expect(
    dialog.querySelector<HTMLInputElement>('input[name="archive-name"]')?.value,
  ).toBe("备份");
  rpc.mockImplementationOnce(async () => {
    throw new Error("队列已满");
  });
  await click(button(dialog, "开始解压"));
  expect(dialog.textContent).toContain("队列已满");
  await click(button(dialog, "开始解压"));
  expect(rpc).toHaveBeenLastCalledWith("job_start", {
    op: "archive_extract",
    args: { path: "/files/备份.zip", destination: "/files", name: "备份" },
  });
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("does not offer extraction for an ordinary file", async () => {
  const ui = await mount(<Harness />);
  await click(file(ui.container, "报告.txt"), "contextmenu");
  expect(ui.container.querySelector('[role="menu"]')?.textContent).toContain(
    "压缩…",
  );
  expect(
    ui.container.querySelector('[role="menu"]')?.textContent,
  ).not.toContain("解压…");
});

async function select(node: HTMLSelectElement, value: string) {
  await act(async () => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const token = (bytes: string) =>
  btoa(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

it("selects filtered archive paths across pages, without implicitly extracting all files", async () => {
  const page = (name: string, has_more: boolean) => [
    {
      id: "archive-job",
      status: "done",
      result: {
        stamp: "version",
        has_more,
        items: [
          { id: 0, path: token(name), name: name + ".PDF", size: 12 },
          { id: 1, path: token("other"), name: "other.txt", size: 14 },
        ],
      },
    },
  ];
  rpc
    .mockResolvedValueOnce({ id: "archive-job" })
    .mockResolvedValueOnce(page("first", true))
    .mockResolvedValueOnce({ id: "archive-job" })
    .mockResolvedValueOnce(page("second", false));
  const { container } = await mount(
    providers(
      memory,
      <ArchiveDialog
        entries={[entries[2]]}
        mode="browse"
        directory="/files"
        close={vi.fn()}
      />,
      base,
    ),
  );
  await input(
    container.querySelector<HTMLInputElement>("[type=search]")!,
    ".pdf",
  );
  expect(button(container, "解压全部").disabled).toBe(true);
  expect(container.textContent).not.toContain("other.txt");
  await click(button(container, "选中本页结果"));
  await click(button(container, "下一页"));
  await click(button(container, "选中本页结果"));
  await click(button(container, "解压所选"));
  expect(rpc).toHaveBeenLastCalledWith("job_start", {
    op: "archive_extract",
    args: expect.objectContaining({
      stamp: "version",
      members: [token("first"), token("second")],
    }),
  });
});

it("applies archive directory selection to exact byte descendants across pages", async () => {
  const parent = { id: 0, path: token("\xff"), name: "�/", is_dir: true };
  const file = { id: 1, path: token("\xff/f.txt"), name: "�/f.txt", size: 12 };
  const page = (items: object[], has_more: boolean) => [
    {
      id: "archive-job",
      status: "done",
      result: { stamp: "v1", items, has_more },
    },
  ];
  rpc
    .mockResolvedValueOnce({ id: "archive-job" })
    .mockResolvedValueOnce(page([parent, file], true))
    .mockResolvedValueOnce({ id: "archive-job" })
    .mockResolvedValueOnce(
      page(
        [
          { ...file, path: token("\xff/a/deep.txt"), name: "�/a/deep.txt" },
          { ...file, id: 2, path: token("\xfe/f.txt") },
          { ...file, id: 3, path: token("\xff2/f.txt"), name: "�2/f.txt" },
        ],
        false,
      ),
    );
  const { container } = await mount(
    providers(
      memory,
      <ArchiveDialog
        entries={[entries[2]]}
        mode="browse"
        directory="/files"
        close={vi.fn()}
      />,
      base,
    ),
  );
  const boxes = () =>
    container.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
  await click(boxes()[1]);
  await click(boxes()[0]);
  expect(boxes()[1].checked).toBe(true);
  expect(boxes()[1].disabled).toBe(true);
  await click(boxes()[0]);
  expect(boxes()[1].checked).toBe(false);
  expect(boxes()[1].disabled).toBe(false);
  await click(button(container, "选中本页结果"));
  await click(button(container, "下一页"));
  expect(Array.from(boxes(), (b) => [b.checked, b.disabled])).toEqual([
    [true, true],
    [false, false],
    [false, false],
  ]);
  await click(button(container, "解压所选"));
  expect(rpc).toHaveBeenLastCalledWith("job_start", {
    op: "archive_extract",
    args: expect.objectContaining({ members: [parent.path] }),
  });
});

it("keeps locked items when applying replace to all and lets users review only replacements", async () => {
  const done = vi.fn();
  const conflicts = entries.slice(0, 2).map((source, i) => ({
    source: { ...source, modified: 20 },
    destination: { ...source, path: "/other/" + source.name, modified: 10 },
    can_replace: !!i,
  }));
  const { container } = await mount(
    providers(
      memory,
      <ConflictDialog conflicts={conflicts} done={done} />,
      base,
    ),
  );
  expect(container.textContent).toContain("保留两者 2");
  expect(container.textContent).toContain("较新");
  await select(container.querySelector("select")!, "replace");
  expect(container.querySelectorAll("select")[1].value).toBe("keep_both");
  await click(button(container, "复核替换项"));
  expect(container.querySelectorAll("select")).toHaveLength(1);
  expect(container.textContent).toContain("/other/报告.txt");
  await select(container.querySelector("select")!, "skip");
  expect(container.querySelectorAll("select")).toHaveLength(3);
  await click(button(container, "继续"));
  expect(done).toHaveBeenCalledWith({
    "/files/项目": "keep_both",
    "/files/报告.txt": "skip",
  });
});

it("previews PDF output and submits the displayed natural merge order", async () => {
  const pdfs = ["10.pdf", "2.pdf", "1.pdf"].map((name) => ({
    ...entry(name),
    kind: "pdf",
  }));
  const { container } = await mount(
    providers(
      memory,
      <BatchToolsDialog entries={pdfs} directory="/files" close={vi.fn()} />,
      base,
    ),
  );
  const first = () =>
    container.querySelector(".operation-row .flex-1")?.textContent;
  await click(button(container, "反转顺序"));
  expect(first()).toBe("1.pdf");
  await click(button(container, "恢复原顺序"));
  expect(first()).toBe("10.pdf");
  await click(button(container, "按名称排序"));
  const name = container.querySelector("input")!;
  await input(name, "invalid.txt");
  expect(button(container, "开始处理").disabled).toBe(true);
  await input(name, "result.pdf");
  expect(container.textContent).toContain("/files/result.pdf");
  await click(button(container, "开始处理"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "batch_tools",
    args: expect.objectContaining({
      mode: "merge_pdf",
      paths: ["/files/1.pdf", "/files/2.pdf", "/files/10.pdf"],
    }),
  });
});

it("blocks invalid PDF ranges before queueing", async () => {
  const { container } = await mount(
    providers(
      memory,
      <BatchToolsDialog
        entries={[{ ...entry("1.pdf"), kind: "pdf" }]}
        directory="/files"
        close={vi.fn()}
      />,
      base,
    ),
  );
  const [first, last] =
    container.querySelectorAll<HTMLInputElement>("input[type=number]");
  await input(first, "4");
  await input(last, "2");
  expect(button(container, "开始处理").disabled).toBe(true);
  await input(last, "504");
  expect(button(container, "开始处理").disabled).toBe(true);
  await input(last, "503");
  expect(button(container, "开始处理").disabled).toBe(false);
  expect(container.textContent).toContain("/page-4.pdf");
  expect(rpc).not.toHaveBeenCalled();
});

it("copies a rule into a separate draft without changing the original or running a preview", async () => {
  const original = {
    id: "one",
    name: "报告",
    extension: "pdf",
    contains: "",
    destination: "/reports",
    enabled: true,
  };
  const preview = vi.fn();
  const app = { ...base, catalog: { ...base.catalog, tidyRules: [original] } };
  const { container } = await mount(
    providers(
      memory,
      <TidyRules root="/files" close={vi.fn()} preview={preview} />,
      app,
    ),
  );
  await click(button(container, "复制规则 报告"));
  expect(app.updateCatalog).not.toHaveBeenCalled();
  await input(container.querySelector("input")!, "归档");
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/reports/2026 "]);
  await click(button(container, "选择文件夹"));
  await click(button(container, "保存规则"));
  const change = vi.mocked(app.updateCatalog).mock.calls[0][0];
  const result = change(app.catalog);
  expect(result.tidyRules).toHaveLength(2);
  expect(result.tidyRules[0]).toEqual(original);
  expect(result.tidyRules[1].id).not.toEqual(original.id);
  expect(result.tidyRules[1]).toMatchObject({
    name: "归档",
    extension: "pdf",
    destination: "/reports/2026 ",
  });
  expect(preview).not.toHaveBeenCalled();
});

it("retains off-page conflict decisions during replacement review", async () => {
  const done = vi.fn();
  const conflicts = Array.from({ length: 51 }, (_, i) => ({
    source: entry(i + ".txt"),
    destination: entry("other/" + i + ".txt"),
  }));
  const { container } = await mount(
    providers(
      memory,
      <ConflictDialog conflicts={conflicts} done={done} />,
      base,
    ),
  );
  await select(container.querySelector("select")!, "replace");
  await click(button(container, "下一页"));
  await select(container.querySelectorAll("select")[1], "skip");
  await click(button(container, "复核替换项"));
  expect(container.querySelectorAll("select")).toHaveLength(50);
  await click(button(container, "继续并替换 50 项"));
  expect(done).toHaveBeenCalledWith(
    expect.objectContaining({
      "/files/0.txt": "replace",
      "/files/50.txt": "skip",
    }),
  );
});

it("updates the image destination preview and keeps source paths intact", async () => {
  const photo = { ...entry("spring.jpg"), kind: "image" };
  const { container } = await mount(
    providers(
      memory,
      <BatchToolsDialog entries={[photo]} directory="/files" close={vi.fn()} />,
      base,
    ),
  );
  await select(container.querySelector("select")!, "webp");
  await input(container.querySelector("input")!, "export");
  expect(container.textContent).toContain("/files/export/*.webp");
  await click(button(container, "开始处理"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "batch_tools",
    args: expect.objectContaining({
      mode: "images",
      paths: [photo.path],
      format: "webp",
      name: "export",
    }),
  });
});
