// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Clean } from "./Clean";
import { Packages } from "./Packages";
import { request } from "../api";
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
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
});
afterEach(async () => {
  await cleanupUI();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("reattaches to the original scan without rescanning or retaining the full result in view memory", async () => {
  const memory = new ViewMemory();
  const result = {
    categories: [
      {
        id: "duplicates",
        name: "重复文件",
        items: Array.from({ length: 160 }, (_, i) => ({
          keeper: false,
          reason: "重复文件",
          entry: {
            path: `/scan/file-${i}.txt`,
            name: `file-${i}.txt`,
            kind: "text",
            size: 10,
          },
        })),
        reclaimable: 1600,
      },
    ],
  };
  rpc.mockImplementation(async (op) => {
    if (op === "system_info") return {} as any;
    if (op === "job_start") return { id: "scan-one" } as any;
    if (op === "jobs")
      return [{ id: "scan-one", status: "done", result }] as any;
    throw new Error("Unexpected RPC: " + op);
  });
  const ui = await mount(providers(memory, <Clean scope="/scan" />));
  await click(button(ui.container, "下一页"));
  await click(ui.container.querySelector("tbody tr"));
  expect(
    ui.container.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')
      ?.checked,
  ).toBe(true);
  await ui.render(providers(memory, <div />));
  await ui.render(providers(memory, <Clean scope="/scan" />));
  expect(ui.container.querySelector("tbody tr")?.textContent).toContain(
    "file-150.txt",
  );
  expect(
    ui.container.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')
      ?.checked,
  ).toBe(true);
  expect(rpc.mock.calls.filter(([op]) => op === "job_start")).toHaveLength(1);
  expect(rpc.mock.calls.filter(([op]) => op === "jobs")).toHaveLength(2);
  expect(JSON.stringify(memory.snapshot())).not.toContain("scan-one");
  expect(JSON.stringify(memory.snapshot())).not.toContain("file-150.txt");
  await ui.unmount();
  memory.dispose();
});

it("explains expired scan results and lets the user explicitly scan again", async () => {
  const memory = new ViewMemory();
  let expired = false;
  rpc.mockImplementation(async (op) => {
    if (op === "system_info") return {} as any;
    if (op === "job_start") return { id: "scan-one" } as any;
    if (op === "jobs")
      return [
        {
          id: "scan-one",
          status: "done",
          result_expired: expired,
          result: expired ? undefined : { categories: [] },
        },
      ] as any;
    throw new Error("Unexpected RPC: " + op);
  });
  const ui = await mount(providers(memory, <Clean scope="/scan" />));
  await ui.render(providers(memory, <div />));
  expired = true;
  await ui.render(providers(memory, <Clean scope="/scan" />));
  expect(ui.container.textContent).toContain("扫描结果已释放，请重新扫描");
  expect(rpc.mock.calls.filter(([op]) => op === "job_start")).toHaveLength(1);
  expect(button(ui.container, "开始扫描").disabled).toBe(false);
  await ui.unmount();
  memory.dispose();
});

it("keeps package pagination and selection on return, but resets pagination when filters change", async () => {
  const memory = new ViewMemory();
  rpc.mockResolvedValue({
    items: Array.from({ length: 205 }, (_, i) => ({
      id: String(i),
      name: `package-${String(i).padStart(3, "0")}`,
      description: "",
      manager: "apt",
      reason: "manual",
      size: i,
      version: "1",
      install_command: "",
      uninstall_command: "",
    })),
    managers: ["apt"],
    errors: [],
    caches: [],
    total: 205,
    total_size: 1000,
  } as any);
  const ui = await mount(providers(memory, <Packages />));
  await click(button(ui.container, "下一页"));
  await click(ui.container.querySelector("tbody tr"));
  await ui.render(providers(memory, <div />));
  await ui.render(providers(memory, <Packages />));
  expect(ui.container.querySelector("tbody tr")?.textContent).toContain(
    "package-100",
  );
  expect(ui.container.querySelector("tbody tr.selected")).not.toBeNull();
  const search = ui.container.querySelector<HTMLInputElement>(
    ".search-input input",
  )!;
  await input(search, "package-00");
  expect(ui.container.querySelector("tbody tr")?.textContent).toContain(
    "package-000",
  );
  expect(button(ui.container, "上一页").disabled).toBe(true);
  await ui.unmount();
  memory.dispose();
});

const overview = {
  visited: 42,
  truncated: true,
  errors: [],
  categories: [
    {
      id: "large",
      count: 2,
      size: 70,
      files: [
        { path: "/videos/a.mp4", size: 40 },
        { path: "/videos/b.mp4", size: 30 },
      ],
    },
    {
      id: "caches",
      count: 1,
      size: 20,
      files: [{ path: "/cache/c", size: 20 }],
    },
  ],
};
function overviewJob(op: string, args?: Record<string, unknown>) {
  if (op === "job_start" && (args?.args as { overview?: boolean })?.overview)
    return { id: "overview" };
  if (op === "jobs" && args?.result_id === "overview")
    return [{ id: "overview", status: "done", result: overview }];
}

it("cancels the quick check on demand and on leaving without retaining or deleting files", async () => {
  const memory = new ViewMemory();
  let starts = 0;
  rpc.mockImplementation(async (op, args) => {
    if (op === "system_info") return {};
    if (op === "job_start") return { id: "overview-" + ++starts };
    if (op === "jobs") return [{ id: args?.result_id, status: "running" }];
    if (op === "job_cancel") return {};
  });
  const ui = await mount(providers(memory, <Clean />));
  await click(button(ui.container, "取消扫描"));
  expect(rpc).toHaveBeenCalledWith("job_cancel", { id: "overview-1" });
  expect(ui.container.textContent).toContain("扫描已取消");
  await click(button(ui.container, "刷新"));
  await ui.unmount();
  expect(rpc).toHaveBeenCalledWith("job_cancel", { id: "overview-2" });
  expect(rpc).not.toHaveBeenCalledWith(
    "job_start",
    expect.objectContaining({ op: "clean_apply" }),
  );
  memory.dispose();
});

it("shows file samples automatically and reuses chosen folders and thresholds for a targeted rescan", async () => {
  const memory = new ViewMemory();
  const pickFiles = vi.fn(async () => ["/projects", "/downloads"]);
  const revealFile = vi.fn(async () => {});
  rpc.mockImplementation(async (op, args) => {
    const quick = overviewJob(op, args);
    if (quick) return quick;
    if (op === "system_info")
      return { home_disk: { total: 100, used: 60, free: 40 } };
    if (op === "job_start") return { id: "large-1" };
    if (op === "jobs")
      return [
        {
          id: "large-1",
          status: "done",
          result: {
            categories: [{ id: "large", name: "大文件", items: [] }],
            visited: 25,
            truncated: true,
            errors: ["unreadable"],
          },
        },
      ];
  });
  const ui = await mount(
    providers(memory, <Clean />, appContext({ pickFiles, revealFile })),
  );
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "clean_scan",
    args: { overview: true, large_mb: 500, old_days: 90 },
  });
  expect(ui.container.textContent).toContain("待核对 90 B");
  expect(ui.container.textContent).toContain("部分统计");
  expect(ui.container.textContent).toContain("a.mp4");
  expect(ui.container.textContent).toContain("b.mp4");
  expect(ui.container.querySelectorAll(".clean-sample-heading")).toHaveLength(
    2,
  );
  expect(JSON.stringify(memory.snapshot())).not.toContain("a.mp4");
  await click(button(ui.container, "b.mp4"));
  expect(revealFile).toHaveBeenCalledWith("/videos/b.mp4");
  await click(button(ui.container, "选择扫描目录"));
  await click(button(ui.container, "扫描规则"));
  await act(async () => {
    for (const [key, value] of [
      ["大文件", "1024"],
      ["旧下载", "30"],
    ]) {
      const select = ui.container.querySelector<HTMLSelectElement>(
        'select[aria-label="' + key + '"]',
      )!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await click(ui.container.querySelector(".clean-sample-heading"));
  expect(ui.container.textContent).toContain("达到扫描或报告上限");
  expect(ui.container.textContent).toContain("unreadable");
  expect(ui.container.textContent).toContain("已检查的文件中没有匹配项");
  await click(button(ui.container, "重新扫描"));
  const expected = {
    op: "clean_scan",
    args: {
      roots: ["/projects", "/downloads"],
      large_mb: 1024,
      old_days: 30,
      category: "large",
    },
  };
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "clean_scan",
    args: { ...expected.args, category: undefined, overview: true },
  });
  expect(
    rpc.mock.calls.filter(
      ([op, args]) => op === "job_start" && !overviewJob(op, args),
    ),
  ).toEqual([
    ["job_start", expected],
    ["job_start", expected],
  ]);
  expect(pickFiles).toHaveBeenCalledTimes(1);
  await click(button(ui.container, "返回扫描首页"));
  await click(button(ui.container, "恢复默认范围"));
  expect(ui.container.textContent).toContain(
    "下载、桌面、文档、视频和常用缓存",
  );
  await ui.unmount();
  memory.dispose();
});

const copies = ["draft", "final"].map((name, index) => ({
  hash: "same",
  stamp: "stamp-" + index,
  keeper: index === 0,
  reason: "重复文件",
  selected: index !== 0,
  entry: { path: "/scan/" + name, name, size: 20, kind: "text" },
}));
const duplicateReport = {
  visited: 10,
  seconds: 1,
  categories: [
    {
      id: "duplicates",
      name: "重复文件",
      items: copies,
      groups: [{ hash: "same", size: 20, items: copies }],
    },
    { id: "large", name: "大文件", items: copies },
  ],
};

it("keeps matched groups together, counts a duplicate only once, and undoes the exact confirmed operation", async () => {
  const memory = new ViewMemory();
  const confirm = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const app = appContext({ confirm, revealFile: vi.fn(async () => {}) });
  rpc.mockImplementation(async (op, args) => {
    const quick = overviewJob(op, args);
    if (quick) return quick;
    if (op === "system_info") return {};
    if (op === "job_start") return { id: args?.op };
    if (op === "jobs")
      return [
        {
          id: args?.result_id,
          status: "done",
          result:
            args?.result_id === "clean_scan"
              ? duplicateReport
              : { id: "journal-1", count: 1 },
        },
      ];
    if (op === "undo") return { conflicts: [] };
  });
  const ui = await mount(providers(memory, <Clean />, app));
  await click(button(ui.container, "开始扫描"));
  expect(ui.container.textContent).toContain("待核对 20 B");
  expect(ui.container.querySelector(".clean-tabs")).toBeNull();
  expect(button(ui.container, "移到回收站").disabled).toBe(true);
  await input(
    ui.container.querySelector<HTMLInputElement>(".clean-filter input")!,
    "final",
  );
  expect(ui.container.querySelectorAll(".clean-file")).toHaveLength(2);
  await click(button(ui.container, "预览 draft"));
  expect(app.peek).toHaveBeenCalledWith(
    copies[0].entry,
    copies.map((i) => i.entry),
  );
  await click(button(ui.container, "显示所在位置"));
  expect(app.revealFile).toHaveBeenCalledWith("/scan/draft");
  await click(ui.container.querySelector("thead input"));
  expect(ui.container.textContent).toContain("已选 1 项 · 20 B");
  await click(button(ui.container, "改为保留 final"));
  expect(button(ui.container, "移到回收站").disabled).toBe(true);
  await click(ui.container.querySelector("tbody input:not(:disabled)"));
  await click(button(ui.container, "移到回收站"));
  expect(rpc).not.toHaveBeenCalledWith(
    "job_start",
    expect.objectContaining({ op: "clean_apply" }),
  );
  await click(button(ui.container, "移到回收站"));
  const swapped = copies.map((i) => ({ ...i, keeper: !i.keeper }));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "clean_apply",
    args: {
      category: "duplicates",
      items: [swapped[0]],
      groups: [{ hash: "same", size: 20, items: swapped }],
    },
  });
  expect(ui.container.textContent).toContain("已将 1 个文件移到回收站");
  await click(button(ui.container, "撤销本次清理"));
  expect(rpc).toHaveBeenCalledWith("undo", { id: "journal-1" });
  expect(ui.container.querySelector(".clean-receipt")).toBeNull();
  expect(app.refreshAll).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(memory.snapshot())).not.toContain("draft");
  await ui.unmount();
  memory.dispose();
});

it("keeps undo on return even if the completed file list exceeds view memory", async () => {
  const memory = new ViewMemory();
  const app = appContext({ confirm: vi.fn(async () => true) });
  rpc.mockImplementation(async (op, args) => {
    const quick = overviewJob(op, args);
    if (quick) return quick;
    if (op === "system_info") return {};
    if (op === "job_start") return { id: args?.op };
    if (op === "jobs")
      return [
        {
          id: args?.result_id,
          status: "done",
          result:
            args?.result_id === "clean_scan"
              ? duplicateReport
              : {
                  id: "journal-batch",
                  count: 1100,
                  completed: Array(1100).fill({ from: "/scan/old" }),
                },
        },
      ];
    if (op === "undo") return { conflicts: [] };
  });
  const ui = await mount(providers(memory, <Clean />, app));
  await click(button(ui.container, "开始扫描"));
  await click(ui.container.querySelector("thead input"));
  await click(button(ui.container, "移到回收站"));
  await ui.render(providers(memory, <div />));
  await ui.render(providers(memory, <Clean />, app));
  await click(button(ui.container, "撤销本次清理"));
  expect(rpc).toHaveBeenCalledWith("undo", { id: "journal-batch" });
});

it("invalidates stale selections after a failed cleanup and offers recovery", async () => {
  const memory = new ViewMemory();
  const app = appContext({ confirm: vi.fn(async () => true) });
  rpc.mockImplementation(async (op, args) => {
    const quick = overviewJob(op, args);
    if (quick) return quick;
    if (op === "system_info") return {};
    if (op === "job_start") return { id: args?.op };
    if (op === "jobs")
      return [
        args?.result_id === "clean_scan"
          ? { id: "clean_scan", status: "done", result: duplicateReport }
          : { id: "clean_apply", status: "failed", error: "文件已改变" },
      ];
  });
  const ui = await mount(providers(memory, <Clean />, app));
  await click(button(ui.container, "重复文件"));
  await click(ui.container.querySelector("thead input"));
  await click(button(ui.container, "移到回收站"));
  expect(ui.container.textContent).toContain("文件已改变");
  expect(ui.container.textContent).toContain("请核对回收站");
  expect(ui.container.querySelector("table")).toBeNull();
  await click(button(ui.container, "回收站"));
  expect(app.navigate).toHaveBeenCalledWith({ type: "trash" });
  await ui.unmount();
  memory.dispose();
});
