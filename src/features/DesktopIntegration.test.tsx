// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { desktop } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { DesktopIntegration } from "./DesktopIntegration";
import { SettingsPage } from "./Settings";

const platform = vi.hoisted(() => ({ native: true }));
vi.mock("../api", () => ({
  get native() {
    return platform.native;
  },
  desktop: vi.fn(),
  request: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(desktop);
const initial = {
  supported: true,
  enabled: false,
  folder: false,
  reveal: "disabled",
  shortcut: false,
  chooser: false,
};
const active = {
  supported: true,
  enabled: true,
  folder: true,
  reveal: "active",
  shortcut: true,
  chooser: true,
};

beforeEach(() => {
  installViewDOM();
  rpc.mockReset().mockResolvedValue(initial);
  platform.native = true;
});

it("mounts only on desktop, and only when the user opens the category or searches for it", async () => {
  rpc.mockImplementation(async (action) =>
    action === "desktop_integration" ? initial : [],
  );
  platform.native = false;
  const page = () => mount(providers(new ViewMemory(), <SettingsPage />));
  const web = await page();
  expect(web.container.textContent).not.toContain("默认文件管理器");
  await web.unmount();
  platform.native = true;
  const { container } = await page();
  expect(button(container, "默认文件管理器")).toBeDefined();
  expect(rpc).not.toHaveBeenCalledWith(
    "desktop_integration",
    expect.anything(),
  );
  await input(
    container.querySelector<HTMLInputElement>('[aria-label="搜索设置"]')!,
    "Dolphin",
  );
  expect(rpc).toHaveBeenCalledWith("desktop_integration", {
    operation: "status",
  });
  expect(button(container, "一键替换").disabled).toBe(false);
});

it("reads each live state, shows a queued reveal separately, refreshes and restores in one click", async () => {
  rpc
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...active, reveal: "queued" })
    .mockResolvedValueOnce(active)
    .mockResolvedValueOnce(initial);
  const { container } = await mount(<DesktopIntegration />);
  const states = () =>
    Array.from(container.querySelectorAll(".badge"), (n) => n.textContent);
  expect(states()).toEqual(Array(4).fill("未启用"));
  await click(button(container, "一键替换"));
  expect(states()).toEqual([
    "FileManager",
    "等待中",
    "FileManager",
    "FileManager",
  ]);
  expect(container.textContent).toContain("关闭所有 Dolphin 窗口");
  await click(button(container, "刷新"));
  expect(states()).toEqual(Array(4).fill("FileManager"));
  await click(button(container, "恢复原设置"));
  expect(states()).toEqual(Array(4).fill("未启用"));
  expect(rpc.mock.calls).toEqual(
    ["status", "enable", "status", "disable"].map((operation) => [
      "desktop_integration",
      { operation },
    ]),
  );
});

it("prevents a second change while pending, and rechecks the system after a failed change", async () => {
  const { container } = await mount(<DesktopIntegration />);
  let reject!: (reason: string) => void;
  rpc
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    )
    .mockResolvedValueOnce({ ...active, chooser: false });
  await click(button(container, "一键替换"));
  expect(button(container, "正在处理…").disabled).toBe(true);
  expect(button(container, "刷新").disabled).toBe(true);
  await act(async () => reject("Portal unavailable"));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Portal unavailable",
  );
  expect(button(container, "恢复原设置").disabled).toBe(false);
  expect(container.querySelectorAll('[data-active="true"]')).toHaveLength(3);
});

it("prevents setup on unsupported desktops but still offers a saved rollback", async () => {
  rpc
    .mockResolvedValueOnce({ ...initial, supported: false })
    .mockResolvedValueOnce({ ...active, supported: false });
  const { container } = await mount(<DesktopIntegration />);
  expect(button(container, "一键替换").disabled).toBe(true);
  await click(button(container, "刷新"));
  expect(button(container, "恢复原设置").disabled).toBe(false);
});
