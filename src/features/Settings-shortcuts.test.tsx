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
