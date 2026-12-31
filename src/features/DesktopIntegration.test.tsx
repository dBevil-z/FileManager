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
  desktop: "KDE",
  supported: true,
  enabled: false,
  folder: false,
  reveal: "disabled",
  shortcut: false,
  shortcutConflict: false,
  chooser: false,
};
const active = {
  ...initial,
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
  const search = container.querySelector<HTMLInputElement>(
    '[aria-label="搜索设置"]',
  )!;
  for (const term of ["Dolphin", "GNOME", "Nautilus", "Ubuntu", "Super+E"]) {
    await input(search, term);
    expect(button(container, "一键替换").disabled).toBe(false);
  }
  expect(rpc).toHaveBeenCalledWith("desktop_integration", {
    operation: "status",
  });
});

it("reads each live state, shows a queued reveal separately, refreshes and restores in one click", async () => {
  rpc
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...active, reveal: "queued" })
    .mockResolvedValueOnce(active)
    .mockResolvedValueOnce(initial);
  const { container } = await mount(<DesktopIntegration />);
  expect(container.textContent).toContain("FileManager · KDE");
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

it("keeps a conflicting GNOME shortcut without blocking the other integrations", async () => {
  const gnome = { ...initial, desktop: "GNOME", shortcutConflict: true };
  rpc
    .mockResolvedValueOnce(gnome)
    .mockResolvedValueOnce({
      ...gnome,
      enabled: true,
      folder: true,
      chooser: true,
      reveal: "queued",
    })
    .mockResolvedValueOnce({ ...active, desktop: "GNOME" })
    .mockResolvedValueOnce(gnome);
  const { container } = await mount(<DesktopIntegration />);
  expect(container.textContent).toContain("FileManager · GNOME");
  expect(container.textContent).toContain("Win+E 已被占用");
  expect(container.textContent).toContain("Portal");
  expect(button(container, "一键替换").disabled).toBe(false);
  await click(button(container, "一键替换"));
  expect(container.textContent).toContain("Nautilus");
  expect(container.textContent).not.toMatch(/KDE|Dolphin/);
  expect(container.textContent).toContain("保留原快捷键");
  expect(
    Array.from(container.querySelectorAll(".badge"), (n) => n.textContent),
  ).toEqual(["FileManager", "等待中", "未启用", "FileManager"]);
  await click(button(container, "刷新"));
  expect(container.textContent).not.toContain("已被占用");
  expect(container.querySelectorAll('[data-active="true"]')).toHaveLength(4);
  await click(button(container, "恢复原设置"));
  expect(button(container, "一键替换").disabled).toBe(false);
});

it("offers an explicit takeover when the existing file manager owns the bus name", async () => {
  rpc
    .mockResolvedValueOnce({ ...active, reveal: "queued" })
    .mockResolvedValueOnce(active);
  const { container } = await mount(<DesktopIntegration />);
  await click(button(container, "停用现有文件管理器并接管"));
  expect(rpc).toHaveBeenNthCalledWith(2, "desktop_integration", {
    operation: "takeover",
  });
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
    .mockResolvedValueOnce({ ...initial, desktop: "", supported: false })
    .mockResolvedValueOnce({ ...initial, desktop: "GNOME", supported: false })
    .mockResolvedValueOnce({ ...active, desktop: "", supported: false });
  const { container } = await mount(<DesktopIntegration />);
  expect(container.textContent).toContain("GNOME 或 KDE");
  expect(button(container, "一键替换").disabled).toBe(true);
  await click(button(container, "刷新"));
  expect(container.textContent).toContain("桌面入口");
  expect(container.textContent).toContain("Portal");
  expect(container.textContent).not.toMatch(/KDE|Dolphin/);
  expect(button(container, "一键替换").disabled).toBe(true);
  await click(button(container, "刷新"));
  expect(button(container, "恢复原设置").disabled).toBe(false);
});
