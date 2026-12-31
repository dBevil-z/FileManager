// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  cleanupUI,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import type { Job, LanTask } from "../types";
import { TaskCenter } from "./TaskCenter";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
const base: Job = {
  id: "A",
  op: "batch_tools",
  created: 1000,
  finished_at: 64000,
  status: "done",
  bytes: 0,
  current: "",
  total: 1,
  completed: 1,
};
async function setup(jobs: Job[], confirm = true) {
  const app = appContext({
    jobs,
    confirm: vi.fn(async () => confirm),
    revealFile: vi.fn(async () => {}),
  });
  const { container } = await mount(
    providers(new ViewMemory(), <TaskCenter />, app),
  );
  const row = (index: number) =>
    container.querySelectorAll(".tasks-expand")[index];
  return { app, container, row };
}
async function select(container: HTMLElement, label: string, value: string) {
  const element = container.querySelector<HTMLSelectElement>(
    `select[aria-label="${label}"]`,
  )!;
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
});
afterEach(async () => {
  await cleanupUI();
  vi.unstubAllGlobals();
});

it("isolates late results, exposes batch failures and reveals outputs only on demand", async () => {
  let finish!: (jobs: Job[]) => void;
  rpc
    .mockReturnValueOnce(
      new Promise<Job[]>((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce([
      {
        id: "A",
        result: {
          outputs: ["/tmp/out"],
          failures: [{ path: "/tmp/in", error: "broken" }],
        },
      },
    ]);
  const { app, container, row } = await setup([
    { ...base, status: "failed", error: "部分文件处理失败，请查看任务详情" },
    { ...base, id: "B" },
  ]);
  await click(row(0));
  expect(rpc).toHaveBeenCalledWith("jobs", {
    result_id: "B",
    only_requested: true,
  });
  await click(row(1));
  await act(async () =>
    finish([{ ...base, id: "B", result: { path: "/tmp/stale" } }]),
  );
  expect(container.textContent).not.toContain("/tmp/stale");
  expect(container.textContent).toContain("01:03");
  expect(app.revealFile).not.toHaveBeenCalled();
  await click(button(container, "定位产物"));
  expect(app.revealFile).toHaveBeenCalledWith("/tmp/out");
  await click(button(container, "复制错误信息"));
  expect(app.saveText).toHaveBeenCalledWith(
    expect.stringContaining("/tmp/in · broken"),
  );
});

it("shows an active LAN transfer and can open or stop it", async () => {
  const lan: LanTask = {
    id: "lan-session",
    url: "http://192.168.1.2:1234/#secret",
    expires_at: Date.now() + 60_000,
    active: true,
    transfers: [
      {
        id: "transfer",
        name: "report.txt",
        direction: "download",
        total: 10,
        bytes: 4,
        status: "running",
      },
    ],
    files: [
      { id: "file", name: "report.txt", path: "/tmp/report.txt", size: 10 },
    ],
  };
  const openLan = vi.fn();
  const stopLan = vi.fn(async () => {});
  const app = appContext();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <TaskCenter lan={lan} openLan={openLan} stopLan={stopLan} />,
      app,
    ),
  );
  expect(container.textContent).toContain("局域网传输");
  await click(container.querySelector(".tasks-expand")!);
  expect(container.textContent).toContain("report.txt");
  await click(button(container, "打开"));
  expect(openLan).toHaveBeenCalledTimes(1);
  await click(button(container, "停止并关闭"));
  expect(stopLan).toHaveBeenCalledTimes(1);
});

it("keeps remote uploads remote and links to the matching partial transfer report", async () => {
  rpc.mockResolvedValueOnce([
    {
      id: "A",
      result: {
        path: "/remote/out",
        report_id: "r",
        connection_id: "c",
        completed: 2,
        failed: 1,
        pending: 3,
      },
    },
  ]);
  const { app, container, row } = await setup([
    {
      ...base,
      op: "remote_transfer",
      status: "failed",
      details: { direction: "upload", first_path: "/home/f" },
    },
  ]);
  await click(row(0));
  expect(container.textContent).toContain("成功 2 · 失败 1 · 未处理 3");
  expect(
    container.querySelector('[aria-label="定位产物"],[aria-label="定位目标"]'),
  ).toBeNull();
  await click(button(container, "查看逐项结果"));
  expect(app.showModal).toHaveBeenCalledWith(
    expect.objectContaining({
      props: expect.objectContaining({ reportId: "r", id: "c" }),
    }),
  );
});

it("filters expired tasks and pending confirmations without fetching expired results", async () => {
  const { container, row } = await setup([
    { ...base, status: "failed", result_expired: true, error: "bad file" },
    {
      ...base,
      id: "B",
      op: "operate",
      result: { requires_confirmation: true },
    },
  ]);
  await select(container, "任务状态", "attention");
  expect(row(0).textContent).toContain("待确认");
  expect(row(1)).toBeUndefined();
  await click(button(container, "重置筛选"));
  await select(container, "任务类型", "batch_tools");
  await input(container.querySelector("input")!, "file bad");
  await click(row(0));
  expect(container.textContent).toContain("任务详细结果已过期");
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["search", "clean_scan", "packages", "directory_usage"])(
  "does not download an unused %s report when expanding its summary",
  async (op) => {
    const { row } = await setup([{ ...base, op }]);
    await click(row(0));
    expect(row(0).getAttribute("aria-expanded")).toBe("true");
    expect(rpc).not.toHaveBeenCalled();
  },
);

it("pins active jobs, avoids fetching partial data and cancels just the selected task", async () => {
  rpc.mockResolvedValue({ ok: true });
  const { container, row } = await setup([
    { ...base, status: "running", total: 8, finished_at: undefined },
    { ...base, id: "B" },
  ]);
  await click(row(0));
  expect(row(0).textContent).toContain("进行中");
  expect(rpc).not.toHaveBeenCalled();
  await click(button(container, "取消任务"));
  expect(rpc).toHaveBeenCalledWith("job_cancel", { id: "A" });
  expect(button(container, "取消任务").disabled).toBe(true);
});

it("pauses and resumes a running task", async () => {
  rpc.mockResolvedValue({ ok: true });
  const { container, row } = await setup([
    { ...base, status: "running", total: 8, finished_at: undefined },
  ]);
  await click(row(0));
  await click(button(container, "暂停任务"));
  expect(rpc).toHaveBeenCalledWith("job_pause", { id: "A" });
  expect(button(container, "暂停任务").disabled).toBe(true);
});

it("scopes filters to each tab, checks undo eligibility and reports conflicts", async () => {
  rpc.mockImplementation(async (op) =>
    op === "history"
      ? {
          items: [
            { id: "1", created: 1000, label: "First", status: "undone" },
            { id: "2", created: 1000, label: "Second", status: "partial" },
          ],
        }
      : op === "jobs"
        ? []
        : { conflicts: ["conflict"] },
  );
  const { app, container } = await setup([base]);
  await select(container, "任务状态", "failed");
  await click(button(container, "操作历史"));
  expect(container.textContent).toContain("First");
  expect(
    container.querySelector('.tasks-record[data-status="undone"] button'),
  ).toBeNull();
  await select(container, "操作状态", "partial");
  expect(container.textContent).not.toContain("First");
  await click(button(container, "恢复"));
  expect(app.confirm).toHaveBeenCalledWith(
    "撤销选中的操作",
    expect.stringContaining("Second"),
  );
  expect(rpc).toHaveBeenCalledWith("undo", { id: "2" });
  expect(app.notify).toHaveBeenCalledWith("conflict", true);
  expect(app.refreshAll).toHaveBeenCalledOnce();
});

it("does not undo when confirmation is declined", async () => {
  rpc.mockResolvedValue({
    items: [{ id: "A", label: "First", created: 1000, status: "ready" }],
  });
  const { container } = await setup([], false);
  await click(button(container, "查看操作历史"));
  await click(button(container, "撤销"));
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("checks for jobs that started while recovery was being confirmed", async () => {
  rpc
    .mockResolvedValueOnce({
      items: [{ id: "A", label: "First", created: 1000, status: "running" }],
    })
    .mockResolvedValueOnce([{ ...base, status: "queued" }]);
  const { app, container } = await setup([]);
  await click(button(container, "操作历史"));
  await click(button(container, "恢复"));
  expect(rpc).not.toHaveBeenCalledWith("undo", expect.anything());
  expect(app.notify).toHaveBeenCalledWith("请等待后台任务结束", true);
});

it.each(["folder_size", "checksum_verify"])(
  "shows the %s input once without treating it as an output",
  async (op) => {
    const path = "/home/demo/source";
    const result =
      op === "folder_size"
        ? { path, size: 50 }
        : {
            path,
            algorithm: "SHA-256",
            counts: { match: 8, mismatch: 3, missing: 2, unsafe: 1, error: 5 },
          };
    rpc.mockResolvedValueOnce([{ id: "A", result }]);
    const { container, row } = await setup([
      { ...base, op, details: { path }, current: path },
    ]);
    await click(row(0));
    const detail = container.querySelector(".tasks-detail")!;
    expect(detail.textContent?.split(path)).toHaveLength(2);
    expect(detail.textContent).not.toContain("产物");
    if (op === "checksum_verify") {
      expect(detail.textContent).toContain("SHA-256");
      expect(detail.textContent).toContain("一致 8");
      expect(
        [...detail.querySelectorAll(".error-text")].map((n) => n.textContent),
      ).toEqual(["不一致 3", "文件缺失 2", "不安全路径 1", "读取失败 5"]);
    }
  },
);

it("shows the output count when a PDF split returns only its first 100 paths", async () => {
  const path = "/tmp/split";
  const outputs = Array.from(
    { length: 100 },
    (_, i) => path + "/page-" + (i + 1) + ".pdf",
  );
  rpc.mockResolvedValueOnce([
    { id: "A", result: { path, count: 125, outputs } },
  ]);
  const { container, row } = await setup([base]);
  await click(row(0));
  expect(container.textContent).toContain("共生成 125 项，仅列出前 100 项。");
  expect(container.querySelectorAll('[aria-label="定位产物"]')).toHaveLength(
    101,
  );
});

it.each(["batch_tools", "compare_apply"])(
  "keeps distinct %s outputs and avoids listing source or target twice",
  async (op) => {
    rpc.mockResolvedValueOnce([
      {
        id: "A",
        result: {
          path: "/tmp/output",
          outputs: ["/tmp/in", "/tmp/output", "/tmp/out", "/tmp/out"],
        },
      },
    ]);
    const { container, row } = await setup([
      {
        ...base,
        op,
        details:
          op === "compare_apply"
            ? { left: "/tmp/in", right: "/tmp/output", direction: "left" }
            : { first_path: "/tmp/in", destination: "/tmp/output" },
      },
    ]);
    await click(row(0));
    expect(
      [...container.querySelectorAll(".tasks-path code")].map(
        (n) => n.textContent,
      ),
    ).toEqual(["/tmp/in", "/tmp/output", "/tmp/out"]);
  },
);
