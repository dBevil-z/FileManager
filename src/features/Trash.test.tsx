// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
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
import { TrashPage } from "./Trash";
vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
afterEach(() => {
  vi.unstubAllGlobals();
});
function fixture(id: number, folder = false) {
  const name = "sample-" + id;
  return {
    item: {
      info: "info" + id,
      original: "/home/demo/" + (id === 1 ? "Pictures/" : "Documents/") + name,
      deleted: new Date(Date.now() - id * 86400000 * 2).toISOString(),
    },
    entry: {
      name,
      path: "/trash/" + id,
      size: folder ? null : id,
      is_dir: folder,
      kind: folder ? "folder" : "text",
    },
    token: "token" + id,
  };
}
async function show(items = [fixture(0), fixture(1), fixture(2, true)]) {
  installViewDOM();
  rpc.mockReset().mockResolvedValueOnce({ items, size: 1 });
  const app = appContext({
    revealFile: vi.fn(async () => {}),
    pickFiles: vi.fn(async () => ["/other"]),
  });
  const { container } = await mount(
    providers(new ViewMemory(), <TrashPage />, app),
  );
  const action = (name: string) => click(button(container, name));
  async function select(label: string, value: string) {
    const node = container.querySelector<HTMLSelectElement>(
      'select[aria-label="' + label + '"]',
    )!;
    await act(async () => {
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  return { container, app, action, select };
}
it("clears hidden selections, searches original paths, filters by time and type, and sorts files before directories by size", async () => {
  const { container, action, select } = await show();
  await click(container.querySelector("thead input"));
  await input(
    container.querySelector<HTMLInputElement>("input[type=search]")!,
    "~/pictures",
  );
  expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(container.querySelector("tbody")?.textContent).toContain("sample-1");
  expect(button(container, "清空回收站").disabled).toBe(true);
  expect(button(container, "永久删除").disabled).toBe(true);
  await action("重置筛选");
  await select("排序", "largest");
  expect(container.querySelector("tbody tr")?.textContent).toContain(
    "sample-1",
  );
  await select("类型", "folder");
  expect(container.querySelector("tbody tr")?.textContent).toContain(
    "sample-2",
  );
  expect(button(container, "清空回收站").disabled).toBe(true);
  await select("删除时间", "1");
  expect(container.querySelector("tbody")).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("explicitly previews cross-page selections and submits only reviewed tokens", async () => {
  const { container, action } = await show(
    Array.from({ length: 101 }, (_, i) => fixture(i)),
  );
  await click(container.querySelector("tbody tr"));
  expect(button(container, "清空回收站").disabled).toBe(true);
  await action("下一页");
  await click(container.querySelector("tbody input"));
  await action("永久删除");
  const modal = container.querySelector('[role="dialog"]')!;
  expect(modal.textContent).toContain("其中 1 项来自其他页面");
  expect(modal.textContent).toContain("无法撤销");
  expect(modal.querySelectorAll("li")).toHaveLength(2);
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValueOnce({
    results: [{ info: "info0" }, { info: "info100" }],
  });
  await action("永久删除 2 项");
  expect(rpc).toHaveBeenLastCalledWith("trash_batch", {
    action: "delete",
    confirmation: "DELETE",
    items: [
      { info: "info0", token: "token0" },
      { info: "info100", token: "token100" },
    ],
  });
});
it("cancels emptying Trash, then deletes only the listed snapshot", async () => {
  const { container, action } = await show();
  await action("清空回收站");
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
    "所有页面的 3 项",
  );
  await action("取消");
  expect(rpc).toHaveBeenCalledTimes(1);
  await action("清空回收站");
  rpc.mockResolvedValueOnce({
    results: [{ info: "info0" }, { info: "info1" }, { info: "info2" }],
  });
  await action("永久删除 3 项");
  expect(rpc).toHaveBeenLastCalledWith("trash_batch", {
    action: "delete",
    confirmation: "DELETE",
    items: [0, 1, 2].map((i) => ({ info: "info" + i, token: "token" + i })),
  });
});
it("shows each restore error and retained copy, and reveals the actual renamed path", async () => {
  const { container, app, action } = await show([fixture(0), fixture(1)]);
  await click(container.querySelector("thead input"));
  rpc.mockResolvedValueOnce({
    results: [
      { info: "info1", error: "unable to restore" },
      { info: "info0", path: "/other/sample-0 (1)", trash_copy_retained: true },
    ],
  });
  await action("恢复到…");
  expect(rpc).toHaveBeenLastCalledWith("trash_batch", {
    action: "restore",
    destination: "/other",
    items: [
      { info: "info0", token: "token0" },
      { info: "info1", token: "token1" },
    ],
  });
  const modal = container.querySelector('[role="dialog"]')!;
  expect(modal.textContent).toContain("回收站中保留了原件");
  expect(modal.textContent).toContain("unable to restore");
  await click(button(modal, "定位"));
  expect(app.revealFile).toHaveBeenCalledWith("/other/sample-0 (1)");
  expect(app.refreshAll).toHaveBeenCalledTimes(1);
});
it("does nothing after cancelling the picker and omits destination for in-place restores", async () => {
  const { container, app, action } = await show();
  await click(container.querySelector("tbody tr"));
  vi.mocked(app.pickFiles).mockResolvedValueOnce([]);
  await action("恢复到…");
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValueOnce({
    results: [{ info: "info0", path: "/home/demo/Documents/sample-0" }],
  });
  await action("恢复所选");
  expect(rpc).toHaveBeenLastCalledWith("trash_batch", {
    action: "restore",
    items: [{ info: "info0", token: "token0" }],
  });
});
it("drops selection when a refresh replaces the same info path and reports missing results as failures", async () => {
  const { container, action } = await show([fixture(0)]);
  await click(container.querySelector("tbody input"));
  rpc.mockResolvedValueOnce({
    items: [{ ...fixture(0), token: "replacement" }],
    size: 0,
  });
  await action("刷新");
  expect(button(container, "永久删除").disabled).toBe(true);
  await click(container.querySelector("tbody input"));
  rpc.mockResolvedValueOnce({ results: [] });
  await action("恢复所选");
  expect(rpc).toHaveBeenLastCalledWith("trash_batch", {
    action: "restore",
    items: [{ info: "info0", token: "replacement" }],
  });
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
    "未收到操作结果",
  );
});
