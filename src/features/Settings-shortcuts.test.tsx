// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { SettingsPage } from "./Settings";
import { desktop, request } from "../api";
const platform = vi.hoisted(() => ({ native: false }));
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  installViewDOM,
  mount,
  providers,
  click,
  button,
  input,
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
  await click(button(ui.container, "快捷键"));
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
  expect(ui.container.querySelector(".inline-warning")?.textContent).toBe(
    "这个组合键已分配给 快速切换。",
  );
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

it("recognizes GNOME terminal and text editor commands", async () => {
  vi.mocked(desktop).mockImplementation(async (action) =>
    action === "apps"
      ? [
          { id: "kgx", path: "/usr/bin/kgx" },
          { id: "gnome-text-editor", path: "/usr/bin/gnome-text-editor" },
        ]
      : ([] as any),
  );
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  await click(button(ui.container, "打开方式"));
  const [terminal, editor] = [
    ...ui.container.querySelectorAll<HTMLSelectElement>("select"),
  ];
  expect(terminal.value).toBe("kgx");
  expect(editor.value).toBe("gnome-text-editor");
  expect(
    [...terminal.options].find((option) => option.value === "kgx"),
  ).toMatchObject({ disabled: false });
  expect(
    [...editor.options].find((option) => option.value === "gnome-text-editor"),
  ).toMatchObject({ disabled: false });
});

it("defaults to office and text types and saves optional code types", async () => {
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  await click(button(ui.container, "新建文件类型"));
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
  await click(button(ui.container, "快捷键"));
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
  await click(button(ui.container, "快捷键"));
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
  await click(button(ui.container, "性能与资源"));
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
  await input(dialog.querySelector("input")!, "warn");
  await click(button(dialog, "复制日志"));
  expect(app.saveText).toHaveBeenLastCalledWith(lines[0]);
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

it("finds live controls and key combinations without mounting unrelated panels", async () => {
  const app = appContext();
  platform.native = true;
  vi.mocked(desktop).mockImplementation(async (action) =>
    action === "graphics_status" ? { devices: [] } : ([] as any),
  );
  vi.mocked(request).mockClear();
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  const search = ui.container.querySelector<HTMLInputElement>(
    '[aria-label="搜索设置"]',
  )!;
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(search);
  await input(search, "gpu");
  expect(ui.container.querySelector('[aria-label="渲染显卡"]')).not.toBeNull();
  expect(ui.container.querySelector(".skin-grid")).toBeNull();
  await input(search, "ctrl+k");
  expect(button(ui.container, "Control+K")).toBeDefined();
  expect(ui.container.querySelectorAll(".setting-row")).toHaveLength(1);
  expect(request).not.toHaveBeenCalledWith("resource_usage");
  await input(search, "ps");
  await input(search, "pss");
  expect(
    vi.mocked(request).mock.calls.filter(([op]) => op === "resource_usage"),
  ).toHaveLength(1);
  await input(search, "复制快捷键");
  await click(button(ui.container, "复制快捷键清单"));
  expect(app.saveText).toHaveBeenCalledWith(
    expect.stringContaining("快速切换\tControl+K"),
  );
  await input(search, "no-such-setting");
  expect(ui.container.textContent).toContain("未找到匹配的设置");
  await act(async () => {
    search.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  expect(ui.container.querySelector(".skin-grid")).not.toBeNull();
  await click(button(ui.container, "性能与资源"));
  expect(request).toHaveBeenCalledWith("resource_usage");
});

it("keeps automatic Shelf triggers off by default and lets users opt in independently", async () => {
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <SettingsPage />, app),
  );
  await click(button(container, "桌面与 Drop Shelf"));
  for (const [label, key] of [
    ["拖动显示 Shelf", "shelfOnDrag"],
    ["顶边触发", "shelfOnHover"],
  ]) {
    const trigger = button(container, label);
    expect(trigger.getAttribute("aria-checked")).toBe("false");
    await click(trigger);
    expect(app.updateSettings).toHaveBeenLastCalledWith({ [key]: true });
  }
  expect(button(container, app.settings.shelfShortcut)).toBeDefined();
});

it("disables automatic Shelf triggers on Wayland while keeping the local shortcut", async () => {
  platform.native = true;
  vi.mocked(desktop).mockImplementation(async (action) =>
    action === "shelf_auto_supported" ? false : ([] as any),
  );
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <SettingsPage />, app),
  );
  await click(button(container, "桌面与 Drop Shelf"));
  expect(button(container, "拖动显示 Shelf").disabled).toBe(true);
  expect(button(container, "顶边触发").disabled).toBe(true);
  expect(container.textContent).toContain(
    "Wayland 下在 FileManager 获得焦点时可用。",
  );
  expect(button(container, app.settings.shelfShortcut)).toBeDefined();
  await click(button(container, "拖动显示 Shelf"));
  expect(app.updateSettings).not.toHaveBeenCalledWith({ shelfOnDrag: true });
});

it("appends unique Shelf pins, rejects overflow and applies movement to the latest catalog", async () => {
  const app = appContext();
  app.catalog = { ...app.catalog, shelf: ["/a", "/b"] };
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  await click(button(ui.container, "桌面与 Drop Shelf"));
  const add = button(ui.container, "添加目录");
  const pinChange = () => vi.mocked(app.updateCatalog).mock.calls.at(-1)![0];
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/a"]);
  await click(add);
  expect(app.updateCatalog).not.toHaveBeenCalled();
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/c", "/b", "/c"]);
  await click(add);
  expect(
    pinChange()({ ...app.catalog, shelf: ["/a", "/b", "/z"] }).shelf,
  ).toEqual(["/a", "/b", "/z", "/c"]);
  expect(() =>
    pinChange()({
      ...app.catalog,
      shelf: Array.from({ length: 9 }, (_, i) => "/" + i),
    }),
  ).toThrow("最多固定九个目录");
  await click(button(ui.container, "下移 /a"));
  expect(pinChange()(app.catalog).shelf).toEqual(["/b", "/a"]);
  await click(button(ui.container, "取消固定 /b"));
  expect(pinChange()(app.catalog).shelf).toEqual(["/a"]);
});

it("limits resets to their group and requires confirmation for history and preview removal", async () => {
  const app = appContext({ recentFolders: ["/a"] });
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  await click(button(ui.container, "恢复默认外观"));
  expect(app.updateSettings).not.toHaveBeenCalled();
  vi.mocked(app.confirm).mockResolvedValue(true);
  await click(button(ui.container, "恢复默认外观"));
  expect(
    Object.keys(vi.mocked(app.updateSettings).mock.calls.at(-1)![0]).sort(),
  ).toEqual([
    "accent",
    "folderColor",
    "folderStyle",
    "skin",
    "theme",
    "themeBackground",
    "themeBackgroundScope",
    "themeBackgrounds",
  ]);
  await click(button(ui.container, "浏览与恢复"));
  await click(button(ui.container, "清空访问记录"));
  expect(app.clearVisits).toHaveBeenCalledTimes(1);
  expect(app.clearSearchHistory).not.toHaveBeenCalled();
  await click(button(ui.container, "访问与缓存"));
  vi.mocked(app.confirm).mockResolvedValueOnce(false);
  await click(button(ui.container, "清空"));
  expect(request).not.toHaveBeenCalledWith("clear_cache");
  vi.mocked(request).mockRejectedValueOnce("disk busy");
  await click(button(ui.container, "清空"));
  expect(app.notify).toHaveBeenCalledWith("disk busy", true);
  await click(button(ui.container, "清空"));
  expect(app.refreshAll).toHaveBeenCalledTimes(1);
});

it("shows the selected background image in a preview dialog", async () => {
  const app = appContext({
    settings: {
      ...appContext().settings,
      themeBackground: { kind: "image", dataUrl: "data:image/png;base64,AAAA" },
      themeBackgroundScope: "global",
    },
  });
  const ui = await mount(providers(new ViewMemory(), <SettingsPage />, app));
  await click(button(ui.container, "查看已选图片"));
  expect(
    ui.container.querySelector(".theme-background-preview-large"),
  ).not.toBeNull();
});
