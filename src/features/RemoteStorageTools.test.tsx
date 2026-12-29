// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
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
import { DirectoryCompare } from "./DirectoryCompare";
import {
  ComparisonTable,
  SyncPreview,
  TransferReport,
} from "./RemoteStorageTools";

vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
const rpc = vi.mocked(request);
let memory: ViewMemory;
beforeEach(() => {
  installViewDOM();
  memory = new ViewMemory();
  rpc.mockReset();
});
afterEach(() => {
  memory.dispose();
  vi.unstubAllGlobals();
});

it("copies only the chosen direction's file stamps after filtering and confirmation", async () => {
  const items = [
    { key: "a", path: "left.txt", left_stamp: "first", status: "local_only" },
    {
      key: "b",
      path: "right.txt",
      right_stamp: "second",
      status: "remote_only",
    },
    { key: "c", path: "both.txt", status: "size_differs" },
  ];
  rpc.mockImplementation(async (op) =>
    op === "jobs"
      ? [
          {
            id: "scan",
            status: "done",
            result: { items, roots: ["a", "b"], unverified: 2 },
          },
        ]
      : { id: "scan" },
  );
  const app = appContext({ confirm: vi.fn(async () => true) });
  const { container } = await mount(
    providers(
      memory,
      <DirectoryCompare left="/left" right="/right" close={vi.fn()} />,
      app,
    ),
  );
  await click(button(container, "全选本页可用文件"));
  await input(container.querySelector('input[type="search"]')!, "right");
  expect(container.textContent).toContain("另有 1 项已选但未显示");
  const direction = container.querySelector<HTMLSelectElement>(
    'select[aria-label="复制方向"]',
  )!;
  await act(async () => {
    direction.value = "right";
    direction.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(button(container, "复制所选（0）").disabled).toBe(true);
  await click(button(container, "全选本页可用文件"));
  expect(rpc).toHaveBeenCalledTimes(2);
  await click(button(container, "复制所选（1）"));
  expect(app.confirm).toHaveBeenCalledWith(
    "复制所选缺失文件",
    "复制 1 个文件到 /left？",
  );
  expect(rpc).toHaveBeenLastCalledWith("job_start", {
    op: "compare_apply",
    args: {
      left: "/left",
      right: "/right",
      direction: "right",
      roots: ["a", "b"],
      selected: { b: "second" },
    },
  });
});

it("disables bulk selection before exceeding 1,000 files across pages, but allows one remaining slot", async () => {
  const chosen = Array.from({ length: 999 }, (_, i) => String(i));
  const change = vi.fn();
  const { container } = await mount(
    <ComparisonTable
      columns={["Left", "Right"]}
      disabled={false}
      chosen={chosen}
      change={change}
      rows={["a", "b"].map((key) => ({
        key,
        path: key,
        left: null,
        right: null,
        eligible: true,
        result: "",
      }))}
    />,
  );
  expect(button(container, "全选本页可用文件").disabled).toBe(true);
  await click(container.querySelector("input"));
  expect(change).toHaveBeenCalledWith([...chosen, "a"]);
  await click(button(container, "清除选择"));
  expect(change).toHaveBeenLastCalledWith([]);
});

it.each([false, true])(
  "selects only eligible files and respects read-only upload profiles (%s)",
  async (readOnly) => {
    const entries = [
      { path: "notes.md", local: { kind: "file" }, status: "local_only" },
      { path: "folder", local: { kind: "directory" }, status: "local_only" },
      { path: "remote.txt", remote: { kind: "file" }, status: "remote_only" },
      {
        path: "exists.txt",
        local: { kind: "file" },
        status: "metadata_differs",
      },
    ];
    const result = {
      plan_id: "plan",
      direction: "upload",
      local_dir: "/local",
      path: "pub",
      total: 4,
      counts: { local_only: 2 },
    };
    let finish!: () => void;
    rpc.mockImplementation(async (op) => {
      if (op === "jobs") {
        if (readOnly)
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        return [{ id: "scan", result }];
      }
      if (op === "remote_sync_page") return { entries, count: 4 };
      return { id: "scan" };
    });
    const app = appContext({
      confirm: vi.fn(async () => true),
      jobs: [
        {
          id: "scan",
          op: "remote_sync_preview",
          status: "done",
          completed: 4,
          total: 4,
          bytes: 0,
          current: "",
        },
      ],
    });
    const preview = (
      <SyncPreview
        profile={{
          id: "profile",
          revision: 3,
          needs_secret: false,
          remember: false,
          config: {
            label: "demo",
            endpoint: "",
            root: "",
            read_only: readOnly,
            provider: { kind: "ftp", user: "demo" },
          },
        }}
        path="pub"
        choose={async () => ["/local"]}
        close={vi.fn()}
      />
    );
    const { container, render } = await mount(providers(memory, preview, app));
    await click(button(container, "选择文件夹"));
    await click(button(container, "开始扫描"));
    expect(rpc).toHaveBeenCalledWith("jobs", {
      result_id: "scan",
      only_requested: true,
    });
    await render(providers(memory, preview, { ...app, jobs: [] }));
    if (readOnly) await act(async () => finish());
    expect(container.textContent).toContain("notes.md");
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(
      readOnly ? 0 : 1,
    );
    if (readOnly) {
      expect(container.textContent).not.toContain("全选本页");
      expect(container.textContent).not.toContain("传输所选");
      await input(container.querySelector(".remote-path-input input")!, "/new");
      expect(rpc).toHaveBeenCalledWith("remote_sync_close", {
        id: "profile",
        plan_id: "plan",
      });
      expect(container.textContent).not.toContain("notes.md");
      return;
    }
    await click(button(container, "全选本页可用文件"));
    await click(button(container, "传输所选（1）"));
    expect(rpc).toHaveBeenLastCalledWith("job_start", {
      op: "remote_sync_apply",
      args: expect.objectContaining({
        plan_id: "plan",
        selected: ["notes.md"],
        direction: "upload",
      }),
    });
  },
);

it("copies paths from the visible report page after filtering", async () => {
  rpc.mockImplementation(async (_, args) => ({
    summary: { completed: 1, failed: 1, pending: 0, bytes: 10 },
    count: 2,
    items: args?.failed_only
      ? [{ path: "failed", status: "failed" }]
      : [
          { path: "ok", status: "done" },
          { path: "failed", status: "failed" },
        ],
  }));
  const app = appContext();
  const { container } = await mount(
    providers(
      memory,
      <TransferReport id="x" reportId="r" close={vi.fn()} />,
      app,
    ),
  );
  await click(button(container, "复制本页路径"));
  expect(app.saveText).toHaveBeenLastCalledWith("ok\nfailed");
  await click(container.querySelector("input"));
  await click(button(container, "复制本页路径"));
  expect(app.saveText).toHaveBeenLastCalledWith("failed");
});
