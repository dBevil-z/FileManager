// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemePackages } from "./ThemePackages";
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
import { exportTheme } from "../lib/theme-packages";
import { skins } from "../lib/themes";
import { parseTheme } from "../lib/theme-packages";
vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});
afterEach(() => vi.unstubAllGlobals());
it("previews before changing settings, cancels without saving, and applies after confirmation", async () => {
  const app = appContext({
    pickFiles: vi.fn(async () => ["/demo/ocean.theme.json"]),
  });
  vi.mocked(request).mockResolvedValue({
    text: exportTheme({ ...skins[2], name: "My theme" }),
  });
  const ui = await mount(providers(new ViewMemory(), <ThemePackages />, app));
  await click(button(ui.container, "导入主题包"));
  expect(ui.container.textContent).toContain("My theme");
  expect(app.updateSettings).not.toHaveBeenCalled();
  await click(button(ui.container, "取消"));
  expect(ui.container.textContent).not.toContain("My theme");
  await click(button(ui.container, "导入主题包"));
  await click(button(ui.container, "导入并应用"));
  const change = vi.mocked(app.updateSettings).mock.calls.at(-1)![0];
  const saved = typeof change === "function" ? change(app.settings) : change;
  expect(saved).toEqual(
    expect.objectContaining({
      customSkins: [expect.objectContaining({ name: "My theme" })],
      accent: skins[2].accent,
    }),
  );
});
it("reports invalid packages without changing the current theme", async () => {
  const app = appContext({ pickFiles: vi.fn(async () => ["/demo/bad.json"]) });
  vi.mocked(request).mockResolvedValue({ text: "{}" });
  const ui = await mount(providers(new ViewMemory(), <ThemePackages />, app));
  await click(button(ui.container, "导入主题包"));
  expect(app.notify).toHaveBeenCalledWith(expect.any(String), true);
  expect(app.updateSettings).not.toHaveBeenCalled();
});

it("exports valid effective colors when saved overrides are malformed", async () => {
  const app = appContext({
    settings: {
      ...appContext().settings,
      accent: "invalid",
      folderColor: "url(bad)",
    },
    pickFiles: vi.fn(async () => ["/demo"]),
  });
  const ui = await mount(providers(new ViewMemory(), <ThemePackages />, app));
  await click(button(ui.container, "导出当前主题"));
  const args = vi
    .mocked(request)
    .mock.calls.find(([op]) => op === "create_text")?.[1];
  expect(() => parseTheme(args?.text as string)).not.toThrow();
});
