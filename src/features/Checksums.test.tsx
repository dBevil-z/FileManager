// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Checksums } from "./Checksums";
import { request } from "../api";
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
import { ViewMemory } from "../lib/view-memory";
import { act } from "react";
vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});

const runningCheck = {
  id: "retained-check",
  op: "checksum_verify",
  status: "running" as const,
  details: { path: "/demo/SHA256SUMS" },
  total: 8,
  completed: 3,
  bytes: 0,
  current: "current.txt",
};

it("keeps verification running across navigation and restores its retained result", async () => {
  const memory = new ViewMemory();
  const app = appContext({
    pickFiles: vi.fn(async () => ["/demo/SHA256SUMS"]),
    jobs: [
      { ...runningCheck, id: "previous", status: "done" },
      runningCheck,
    ],
  });
  let done = false;
  vi.mocked(request).mockImplementation(async (op) => {
    if (op === "job_start") return { id: "retained-check" } as any;
    if (op === "jobs")
      return [
        {
          id: "retained-check",
          status: done ? "done" : "running",
          result: done
            ? {
                path: "/demo/SHA256SUMS",
                algorithm: "SHA-256",
                counts: { match: 1 },
                items: [{ name: "retained.txt", status: "match" }],
              }
            : undefined,
        },
      ] as any;
    return {} as any;
  });
  const ui = await mount(
    providers(memory, <Checksums />, { ...app, jobs: [] }),
  );
  await click(button(ui.container, "选择校验清单"));
  await click(button(ui.container, "开始核对"));
  await ui.render(providers(memory, <Checksums />, app));
  expect(ui.container.querySelector("progress")?.value).toBe(3);
  expect(ui.container.textContent).toContain("current.txt");
  await ui.render(providers(memory, <div />, app));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
  expect(
    vi.mocked(request).mock.calls.some(([op]) => op === "job_cancel"),
  ).toBe(false);
  done = true;
  await ui.render(providers(memory, <Checksums />, app));
  expect(ui.container.textContent).toContain("retained.txt");
  expect(
    vi.mocked(request).mock.calls.filter(([op]) => op === "job_start"),
  ).toHaveLength(1);
});
afterEach(async () => {
  await cleanupUI();
  vi.unstubAllGlobals();
});
it("restores the completed manifest without view memory and reruns only the selected path", async () => {
  const path = "/demo/SHA512SUMS";
  const job = {
    id: "retained",
    op: "checksum_verify",
    status: "done" as const,
    total: 1,
    completed: 1,
    bytes: 0,
    current: "",
  };
  const app = appContext({
    jobs: [{ ...job, id: "previous" }, job],
    pickFiles: vi.fn(async () => ["/other/SHA256SUMS"]),
  });
  const result = {
    path,
    algorithm: "SHA-512",
    counts: { match: 1 },
    items: [{ name: "retained.txt", status: "match" }],
  };
  vi.mocked(request)
    .mockResolvedValueOnce([{ ...job, result }])
    .mockResolvedValueOnce({ id: "rerun" })
    .mockResolvedValueOnce([{ ...job, id: "rerun", result }]);
  const memory = new ViewMemory(undefined, false);
  const { container, render } = await mount(
    providers(memory, <Checksums />, { ...app, jobs: [] }),
  );
  await render(providers(memory, <Checksums />, app));
  expect(request).toHaveBeenCalledWith("jobs", {
    result_id: job.id,
    only_requested: true,
  });
  expect(container.textContent).toContain("retained.txt");
  expect(container.textContent).toContain(path);
  await click(button(container, "开始核对"));
  expect(request).toHaveBeenCalledWith("job_start", {
    op: "checksum_verify",
    args: { path },
  });
  expect(container.textContent).toContain("retained.txt");
  await click(button(container, "选择校验清单"));
  expect(container.textContent).toContain("/other/SHA256SUMS");
  expect(container.textContent).not.toContain("retained.txt");
});
it("cancels only the new check when its job id arrives late", async () => {
  const memory = new ViewMemory();
  memory.set("checksums:path", "/demo/SHA256SUMS");
  let admit!: (job: { id: string }) => void;
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op === "job_start")
      return new Promise((resolve) => {
        admit = resolve;
      });
    if (op === "jobs") return [{ id: args?.result_id, status: "cancelled" }];
    return {};
  });
  const app = appContext({ jobs: [runningCheck] });
  const { container } = await mount(providers(memory, <Checksums />, app));
  await click(button(container, "开始核对"));
  expect(container.querySelector("progress")).toBeNull();
  await click(button(container, "取消"));
  expect(request).not.toHaveBeenCalledWith("job_cancel", expect.anything());
  await act(async () => admit({ id: "new" }));
  expect(request).toHaveBeenCalledWith("job_cancel", { id: "new" });
  expect(button(container, "开始核对").disabled).toBe(false);
});
it("selects a manifest, runs a background verification and renders per-file outcomes", async () => {
  const app = appContext({
    pickFiles: vi.fn(async () => ["/demo/SHA256SUMS"]),
  });
  vi.mocked(request).mockImplementation(async (op) => {
    if (op === "job_start") return { id: "checksum-one" } as any;
    if (op === "jobs")
      return [
        {
          id: "checksum-one",
          status: "done",
          result: {
            path: "/demo/SHA256SUMS",
            algorithm: "SHA-256",
            counts: { match: 1, mismatch: 1, missing: 1 },
            items: [
              { name: "ok.txt", status: "match" },
              {
                name: "changed.txt",
                status: "mismatch",
                expected: "abc",
                actual: "def",
              },
              { name: "gone.txt", status: "missing" },
            ],
          },
        },
      ] as any;
    throw new Error(op);
  });
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <Checksums />, app));
  expect(button(ui.container, "开始核对").disabled).toBe(true);
  await click(button(ui.container, "选择校验清单"));
  await click(button(ui.container, "开始核对"));
  expect(request).toHaveBeenCalledWith("job_start", {
    op: "checksum_verify",
    args: { path: "/demo/SHA256SUMS" },
  });
  expect(ui.container.textContent).toContain("changed.txt");
  expect(ui.container.textContent).toContain("不一致");
  expect(ui.container.textContent).toContain("文件缺失");
  const filter = ui.container.querySelector("select")!;
  await act(async () => {
    filter.value = "issues";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(ui.container.textContent).not.toContain("ok.txt");
  await input(ui.container.querySelector("input")!, "CHANGED");
  expect(ui.container.textContent).not.toContain("gone.txt");
  await click(ui.container.querySelector("summary"));
  await click(button(ui.container, "复制实际校验值"));
  expect(app.saveText).toHaveBeenCalledWith("def");
  await click(button(ui.container, "复制全部异常"));
  expect(app.saveText).toHaveBeenCalledWith(
    'SHA-256 · 2 项异常\n不一致 · "changed.txt"\n文件缺失 · "gone.txt"',
  );
  // Picking even the same path requires checking its contents again.
  await click(button(ui.container, "选择校验清单"));
  expect(ui.container.textContent).not.toContain("changed.txt");
  expect(ui.container.querySelector(".manifest-list")).toBeNull();
  await ui.render(providers(memory, <div />, app));
  await ui.render(providers(memory, <Checksums />, app));
  expect(ui.container.querySelector(".manifest-list")).toBeNull();
});
