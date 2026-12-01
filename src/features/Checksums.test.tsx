// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Checksums } from "./Checksums";
import { request } from "../api";
import {
  appContext,
  button,
  click,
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

it("keeps verification running across navigation and restores its retained result", async () => {
  const memory = new ViewMemory();
  const app = appContext({
    pickFiles: vi.fn(async () => ["/demo/SHA256SUMS"]),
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
  const ui = await mount(providers(memory, <Checksums />, app));
  await click(button(ui.container, "选择校验清单"));
  await click(button(ui.container, "开始核对"));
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
afterEach(() => vi.unstubAllGlobals());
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
              { name: "changed.txt", status: "mismatch" },
              { name: "gone.txt", status: "missing" },
            ],
          },
        },
      ] as any;
    throw new Error(op);
  });
  const ui = await mount(providers(new ViewMemory(), <Checksums />, app));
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
});
