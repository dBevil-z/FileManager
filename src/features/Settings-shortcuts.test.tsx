// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { SettingsPage } from "./Settings";
import { desktop } from "../api";
const platform = vi.hoisted(() => ({ native: false }));
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  installViewDOM,
  mount,
  providers,
  click,
  button,
} from "../test/view-ui";
vi.mock("../api", () => ({
  get native() {
    return platform.native;
  },
  desktop: vi.fn(async () => []),
  request: vi.fn(async () => ({ rows: [], bytes: 0, items: 0 })),
  errorText: String,
}));
beforeEach(() => {
  platform.native = false;
  vi.mocked(desktop).mockReset().mockResolvedValue([]);
  installViewDOM();
});
it("records a global open shortcut, rejects an in-app collision and keeps the editor open on native registration failure", async () => {
  const app = appContext();
  vi.mocked(app.updateSettings)
    .mockRejectedValueOnce(new Error("Shortcut in use"))
    .mockResolvedValueOnce();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  await click(button(ui.container, "Control+Alt+E"));
  const field = ui.container.querySelector<HTMLInputElement>(
    '[role="dialog"] input',
  )!;
  const key = async (init: KeyboardEventInit) =>
    act(async () => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, ...init }),
      );
    });
  await key({ key: "k", ctrlKey: true });
  expect(
    button(ui.container.querySelector('[role="dialog"]')!, "保存").disabled,
  ).toBe(true);
  await key({ key: "e", metaKey: true, shiftKey: true });
  await click(button(ui.container.querySelector('[role="dialog"]')!, "保存"));
  expect(app.updateSettings).toHaveBeenCalledWith({
    openShortcut: "Shift+Super+E",
  });
  expect(ui.container.querySelector('[role="dialog"]')).not.toBeNull();
  await click(button(ui.container.querySelector('[role="dialog"]')!, "保存"));
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("defaults to office and text types and saves optional code types", async () => {
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  const choices = [
    ...ui.container.querySelectorAll<HTMLInputElement>(
      ".new-file-options input",
    ),
  ];
  expect(
    ui.container.querySelectorAll(
      '.new-file-options label > svg[aria-hidden="true"]',
    ),
  ).toHaveLength(choices.length);
  expect(
    choices
      .filter((input) => input.checked)
      .map((input) => input.parentElement!.textContent?.trim()),
  ).toEqual([
    "纯文本",
    "Word (.docx)",
    "Excel (.xlsx)",
    "PowerPoint (.pptx)",
    "Markdown",
    "CSV",
  ]);
  const python = choices.find(
    (input) => input.parentElement!.textContent?.trim() === "Python",
  )!;
  expect(python.checked).toBe(false);
  await click(python);
  expect(
    (
      vi.mocked(app.updateSettings).mock.calls.at(-1)![0] as (
        s: typeof app.settings,
      ) => object
    )(app.settings),
  ).toEqual({ newFileTemplates: [...app.settings.newFileTemplates, "py"] });
  await click(choices[0]);
  expect(
    (
      vi.mocked(app.updateSettings).mock.calls.at(-1)![0] as (
        s: typeof app.settings,
      ) => object
    )(app.settings),
  ).toEqual({
    newFileTemplates: app.settings.newFileTemplates.filter(
      (id) => id !== "txt",
    ),
  });
});

it("uses a default open shortcut that does not take Dolphin's Win+E", async () => {
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  expect(app.settings.openShortcut).toBe("Control+Alt+E");
  expect(button(ui.container, "Control+Alt+E")).toBeDefined();
});

it("shows an inactive startup shortcut in Settings without hiding its configured key", async () => {
  platform.native = true;
  vi.mocked(desktop).mockImplementation(async (action) =>
    action === "open_shortcut_registered"
      ? false
      : action === "update_status"
        ? ({ mode: "user", version: "test", supported: true } as any)
        : ([] as any),
  );
  const app = appContext();
  app.settings = { ...app.settings, openShortcut: "Super+E" };
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  expect(desktop).toHaveBeenCalledWith("open_shortcut_registered");
  expect(button(ui.container, "Super+E")).toBeDefined();
  expect(ui.container.querySelector('[role="status"]')?.textContent).toContain(
    "全局打开快捷键未启用",
  );
});

it("opens recent logs on demand, refreshes and copies the displayed lines", async () => {
  platform.native = true;
  let lines: string[] = [];
  vi.mocked(desktop).mockImplementation(
    async (action) =>
      (action === "recent_logs"
        ? lines
        : action === "update_status"
          ? { mode: "user", version: "test", supported: true }
          : []) as any,
  );
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  expect(desktop).not.toHaveBeenCalledWith("recent_logs");
  await click(button(ui.container, "查看最近日志"));
  const dialog = ui.container.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("暂无日志");
  expect(button(dialog, "复制日志").disabled).toBe(true);
  lines = ["WARN  list_directory  540 ms", "INFO  started"];
  await click(button(dialog, "刷新"));
  expect(dialog.querySelector("pre")?.textContent).toBe(lines.join("\n"));
  await click(button(dialog, "复制日志"));
  expect(app.saveText).toHaveBeenCalledWith(lines.join("\n"));
  await click(button(dialog, "关闭"));
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("selects a GPU by stable slot and restarts only after an explicit click", async () => {
  platform.native = true;
  vi.mocked(desktop).mockImplementation(
    async (action) =>
      (action === "graphics_status"
        ? {
            preference: "auto",
            target: "gpu1",
            devices: [
              { id: "gpu0", name: "Intel", protected: true },
              { id: "gpu1", name: "RTX 4060", protected: false },
            ],
          }
        : action === "update_status"
          ? { mode: "user", version: "test", supported: true }
          : []) as any,
  );
  const app = appContext();
  app.settings = { ...app.settings, graphicsDevice: "software" };
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  const menu = ui.container.querySelector<HTMLSelectElement>(
    'select[aria-label="渲染显卡"]',
  )!;
  expect(menu.value).toBe("software");
  expect(menu.options[1].disabled).toBe(true);
  expect(
    menu.closest(".setting-row")?.querySelector("p")?.textContent,
  ).toContain("RTX 4060");
  await act(async () => {
    menu.value = "gpu1";
    menu.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(app.updateSettings).toHaveBeenCalledWith({ graphicsDevice: "gpu1" });
  expect(app.restartApp).not.toHaveBeenCalled();
  await click(button(ui.container, "立即重启"));
  expect(app.restartApp).toHaveBeenCalledWith("graphics");
});

it("explains the software default and warns before retrying the discrete GPU", async () => {
  platform.native = true;
  vi.mocked(desktop).mockImplementation(
    async (action) =>
      (action === "graphics_status"
        ? {
            auto_software: true,
            preference: "auto",
            target: "software",
            devices: [{ id: "gpu1", name: "RTX 4060", protected: false }],
          }
        : action === "update_status"
          ? { mode: "user", version: "test", supported: true }
          : []) as any,
  );
  const app = appContext();
  app.settings = { ...app.settings, graphicsDevice: "gpu1" };
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  const menu = ui.container.querySelector<HTMLSelectElement>(
    'select[aria-label="渲染显卡"]',
  )!;
  expect(menu.options[0].textContent).toBe("自动（软件渲染）");
  expect(menu.closest(".setting-row")?.textContent).toContain(
    "独显加速可能导致卡死",
  );
  expect(app.restartApp).not.toHaveBeenCalled();
});
