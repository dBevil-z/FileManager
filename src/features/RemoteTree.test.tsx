// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory, viewKey } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { RemoteBrowser } from "./RemoteBrowser";
import type { Listing, Profile } from "./RemoteStorage";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
const conn = { id: "minio", revision: 3, bucket: "docs" };
const profile: Profile = {
  ...conn,
  remember: false,
  needs_secret: false,
  config: {
    label: "minio",
    endpoint: "http://localhost:9000",
    root: "",
    read_only: true,
    provider: { kind: "minio", bucket: "", region: "", user: "demo" },
  },
};

function page(
  path: string,
  names: string[],
  cursor: string | null = null,
): Listing {
  return {
    entries: names.map((name) => ({
      name: name.replace(/\/$/, ""),
      path: path + name,
      is_dir: name.endsWith("/"),
      size: name.endsWith("/") ? null : 20,
      modified: null,
    })),
    skipped: 0,
    truncated: Boolean(cursor),
    next_cursor: cursor,
  };
}

async function open(
  list: (path: string, cursor?: string) => Listing | Promise<Listing>,
  writable = false,
  memory = new ViewMemory(),
) {
  installViewDOM();
  rpc.mockReset().mockImplementation(async (op, args = {}) => {
    if (op === "remote_list") {
      if (!args.bucket) return page("", ["docs/"]);
      if (!args.path) return page("", ["work/", "notes.txt"]);
      return list(String(args.path), args.cursor as string | undefined);
    }
    if (op === "remote_bucket_usage")
      return {
        used: 3072,
        total: 4096,
        partial: false,
        prefix: false,
        reported: true,
      };
    if (op === "remote_preview")
      return { kind: "text", text: { text: "preview" } };
    if (op === "job_start") return { id: "task" };
    return {};
  });
  const app = appContext({
    pickFiles: vi.fn(async () => ["/tmp/output"]),
    confirm: vi.fn(async () => true),
  });
  const ui = await mount(
    providers(
      memory,
      <RemoteBrowser
        profile={{
          ...profile,
          config: { ...profile.config, read_only: !writable },
        }}
      />,
      app,
    ),
  );
  await click(button(ui.container, "docs"));
  return { box: ui.container, memory, app, render: ui.render };
}

afterEach(() => vi.unstubAllGlobals());

it("disables page selection while a new page is pending in the grid", async () => {
  let finish!: (listing: Listing) => void;
  const { box } = await open((path, cursor) =>
    cursor
      ? new Promise<Listing>((resolve) => {
          finish = resolve;
        })
      : page(path, ["old.txt"], "more"),
  );
  await click(button(box, "work"));
  await click(button(box, "图标视图"));
  const select = () =>
    box.querySelector<HTMLInputElement>('[aria-label="选择本层本页"]')!;
  await click(button(box, "下一页"));
  expect(select().disabled).toBe(true);
  await act(async () => finish(page("work/", ["new.txt"])));
  expect(select().disabled).toBe(false);
  await click(select());
  expect(
    box.querySelector<HTMLInputElement>('[aria-label="选择 new.txt"]')!.checked,
  ).toBe(true);
});

it("refreshes the parent column when deleting the last object removes a prefix", async () => {
  const { box } = await open((path) => page(path, ["only.txt"]), true);
  const normal = rpc.getMockImplementation()!;
  let removed = false;
  rpc.mockImplementation(async (op, args = {}) => {
    if (op === "remote_delete") removed = true;
    if (removed && op === "remote_list" && args.bucket)
      return page(String(args.path), args.path ? [] : ["notes.txt"]);
    return normal(op, args);
  });
  await click(button(box, "分栏视图"));
  await click(button(box, "work"));
  const work = () => box.querySelector('.remote-columns [title="work/"]');
  expect(work()).toBeTruthy();
  await click(button(box, "操作 · only.txt"));
  await click(
    button(document.body.querySelector('[role="menu"]')!, "永久删除"),
  );
  expect(removed).toBe(true);
  expect(work()).toBeNull();
  await click(button(box, "上级目录"));
  expect(work()).toBeNull();
  expect(button(box, "notes.txt")).toBeTruthy();
});

it("expands lazily with independent child pages and uses full paths for nested operations", async () => {
  const { box, memory } = await open((path, cursor) =>
    path === "work/"
      ? page(path, ["inner/"])
      : cursor
        ? page(path, ["next.txt"], "cursor-2")
        : page(path, ["notes.txt"], "cursor-1"),
  );
  expect(rpc.mock.calls.filter(([op]) => op === "remote_list")).toHaveLength(2);
  await click(button(box, "展开 work"));
  expect(
    box
      .querySelector('[aria-label="收起 work"]')
      ?.getAttribute("aria-expanded"),
  ).toBe("true");
  expect(box.querySelector('[title="work/inner/notes.txt"]')).toBeNull();
  await click(button(box, "展开 inner"));
  expect(
    box.querySelector(".remote-breadcrumbs [aria-current]")?.textContent,
  ).toBe("起始目录");
  expect(box.querySelector('[aria-label="删除 notes.txt"]')).toBeNull();
  await click(box.querySelector('[title="work/inner/notes.txt"]'));
  expect(rpc).toHaveBeenCalledWith("remote_preview", {
    ...conn,
    path: "work/inner/notes.txt",
    token: expect.any(String),
  });
  await click(button(box.querySelector(".remote-preview")!, "关闭"));
  await click(button(box.querySelector(".remote-tree-status")!, "下一页"));
  expect(rpc).toHaveBeenCalledWith("remote_list", {
    ...conn,
    path: "work/inner/",
    cursor: "cursor-1",
    page_size: 100,
  });
  await click(box.querySelector('[aria-label="选择 next.txt"]'));
  await click(button(box, "下载所选"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "remote_transfer",
    args: {
      ...conn,
      direction: "download",
      paths: ["work/inner/next.txt"],
      local_dir: "/tmp/output",
    },
  });
  await click(button(box, "收起 work"));
  expect(box.textContent).not.toContain("next.txt");
  expect(rpc).toHaveBeenCalledWith("remote_list_close", {
    id: conn.id,
    cursor: "cursor-2",
  });
  expect(JSON.stringify(memory.snapshot())).not.toContain("cursor-");
});

it("closes late child cursors after refresh, retries inline and navigates by folder name", async () => {
  let finish!: (listing: Listing) => void;
  let calls = 0;
  const { box } = await open(async (path) => {
    if (!calls++)
      return new Promise<Listing>((resolve) => {
        finish = resolve;
      });
    if (calls === 2) throw new Error("busy");
    return page(path, []);
  });
  await click(button(box, "展开 work"));
  await click(button(box, "刷新"));
  await act(async () => finish(page("work/", ["late.txt"], "abandoned")));
  expect(rpc).toHaveBeenCalledWith("remote_list_close", {
    id: conn.id,
    cursor: "abandoned",
  });
  expect(box.textContent).not.toContain("late.txt");
  await click(button(box, "展开 work"));
  await click(button(box, "重新尝试"));
  expect(box.textContent).toContain("此目录为空");
  await click(button(box, "work"));
  expect(
    box.querySelector(".remote-breadcrumbs [aria-current]")?.textContent,
  ).toBe("work");
});

it("confirms nested deletion with its full destination and keeps same-name siblings", async () => {
  const { box, app } = await open((path) => page(path, ["notes.txt"]), true);
  await click(button(box, "展开 work"));
  const row = box.querySelector('[title="work/notes.txt"]')!.closest("tr")!;
  await click(row.querySelector("input"));
  await click(button(row, "删除 notes.txt"));
  expect(app.confirm).toHaveBeenCalledWith(
    expect.any(String),
    expect.stringContaining("work/notes.txt"),
    true,
  );
  expect(rpc).toHaveBeenCalledWith("remote_delete", {
    ...conn,
    path: "work/notes.txt",
  });
  expect(box.querySelector('[title="notes.txt"]')).not.toBeNull();
  expect(box.textContent).toContain("已选择 0 项");
});

it("keeps the selected bucket's quota across folder changes and rechecks it on refresh", async () => {
  const { box, memory } = await open((path) => page(path, ["inner.txt"]));
  const reads = () =>
    rpc.mock.calls.filter(([op]) => op === "remote_bucket_usage");
  expect(reads()).toEqual([["remote_bucket_usage", conn]]);
  expect(box.querySelector(".usage-disk")?.textContent).toContain(
    "Bucket 已用 3 KB / 4 KB",
  );
  expect(box.querySelector("progress")?.value).toBe(75);
  await click(button(box, "work"));
  expect(box.querySelector(".usage-folder")?.textContent).toContain("20 B");
  expect(box.querySelector(".usage-disk")?.textContent).toContain(
    "3 KB / 4 KB",
  );
  expect(reads()).toHaveLength(1);
  await click(button(box.querySelector(".remote-toolbar")!, "刷新"));
  expect(reads()).toHaveLength(2);
  await click(button(box, "所有 Bucket"));
  expect(box.querySelector(".usage-disk")).toBeNull();
  memory.dispose();
});

it("sorts each expanded page, filters folders, and copies the entire selection", async () => {
  const { box, app } = await open((path) =>
    page(path, ["lib10/", "lib2/", "note.txt"]),
  );
  await click(button(box, "展开 work"));
  await click(box.querySelector('[aria-label="选择 note.txt"]'));
  await click(box.querySelector('[aria-label="选择 lib2"]'));
  const change = async (label: string, value: string) => {
    const el = box.querySelector<HTMLSelectElement>(
      '[aria-label="' + label + '"]',
    )!;
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  await change("本页排序", "name");
  await change("本页类型", "folders");
  expect(
    [...box.querySelectorAll("tbody .remote-entry")].map((e) => e.textContent),
  ).toEqual(["work", "lib2", "lib10"]);
  await click(button(box, "复制相对路径"));
  expect(app.saveText).toHaveBeenCalledWith("work/note.txt\nwork/lib2/");
});

it("rejects traversal and re-reads a pinned folder after a nested mutation", async () => {
  let reads = 0;
  const { box, app } = await open(
    (path) => page(path, ++reads === 1 ? ["stale.txt"] : ["fresh.txt"]),
    true,
  );
  vi.mocked(app.prompt)
    .mockResolvedValueOnce("../other")
    .mockResolvedValueOnce("/work/");
  await click(button(box, "跳转到远程目录"));
  expect(reads).toBe(0);
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining("远程路径无效"),
    true,
  );
  await click(button(box, "跳转到远程目录"));
  expect(box.textContent).toContain("stale.txt");
  await click(button(box, "收藏此目录"));
  await click(button(box, "上级目录"));
  await click(button(box, "删除 work"));
  await click(button(box, "work"));
  expect(box.textContent).toContain("fresh.txt");
  expect(box.textContent).not.toContain("stale.txt");
});

it("keeps matching descendants when a filter excludes their expanded ancestors", async () => {
  const { box, app } = await open((path) =>
    page(path, path === "work/" ? ["inner/"] : ["report.txt", "other.txt"]),
  );
  await click(button(box, "展开 work"));
  await click(button(box, "展开 inner"));
  const reads = rpc.mock.calls.filter(([op]) => op === "remote_list").length;
  const filter = box.querySelector<HTMLSelectElement>(
    '[aria-label="本页类型"]',
  )!;
  await act(async () => {
    filter.value = "files";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(box.querySelector('[aria-label="选择本层本页"]'));
  await input(box.querySelector('[aria-label="筛选本页"]')!, "report");
  expect(box.querySelector('[title="work/inner/other.txt"]')).toBeNull();
  await click(box.querySelector('[aria-label="选择 report.txt"]'));
  await click(button(box, "复制相对路径"));
  expect(app.saveText).toHaveBeenCalledWith("notes.txt\nwork/inner/report.txt");
  expect(rpc.mock.calls.filter(([op]) => op === "remote_list")).toHaveLength(
    reads,
  );
});

it.each(["上传文件", "上传文件夹"])(
  "limits the %s picker to 1000 top-level items",
  async (label) => {
    const { box, app } = await open((path) => page(path, []), true);
    await click(button(box, label));
    expect(app.pickFiles).toHaveBeenCalledWith({
      directories: label === "上传文件夹",
      filesOnly: label === "上传文件",
      multiple: true,
      limit: 1000,
    });
  },
);

it("refuses a partial page selection while allowing the last individual slot", async () => {
  const memory = new ViewMemory();
  const base = viewKey("remote-files", conn.id, conn.revision, conn.bucket);
  memory.set(
    viewKey(base, "") + ":selected",
    Array.from({ length: 999 }, (_, i) => String(i)),
  );
  const { box } = await open((path) => page(path, []), false, memory);
  const checkbox = (label: string) =>
    box.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  expect(checkbox("选择本层本页").disabled).toBe(true);
  await click(checkbox("选择 notes.txt"));
  expect(checkbox("选择 work").disabled).toBe(true);
  expect(checkbox("选择 notes.txt").disabled).toBe(false);
  await click(checkbox("选择 notes.txt"));
  expect(checkbox("选择 work").disabled).toBe(false);
});

it("keeps transfers unlocked after a completed job drops out of task history", async () => {
  const { box, memory, app, render } = await open((path) => page(path, []));
  await click(button(box, "下载 notes.txt"));
  const job = {
    id: "task",
    op: "remote_transfer",
    status: "done" as const,
    completed: 1,
    total: 1,
    bytes: 20,
    current: "",
  };
  rpc.mockResolvedValueOnce([job]);
  await render(
    providers(memory, <RemoteBrowser profile={profile} />, {
      ...app,
      jobs: [job],
    }),
  );
  expect(rpc).toHaveBeenCalledWith("jobs", {
    result_id: "task",
    only_requested: true,
  });
  await render(providers(memory, <RemoteBrowser profile={profile} />, app));
  expect(button(box, "下载 notes.txt").disabled).toBe(false);
  expect(box.textContent).toContain("传输完成");
});
