// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { Onboarding } from "./Onboarding";
import { defaultSettings } from "../types";
import {
  appContext,
  button,
  click,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { ViewMemory } from "../lib/view-memory";

beforeEach(() => {
  installViewDOM();
});

it("saves the draft once after the final onboarding step", async () => {
  const updateSettings = vi.fn(async () => {});
  const onComplete = vi.fn();
  const app = appContext({
    settings: { ...defaultSettings, theme: "dark", shelfOnDrag: true },
    updateSettings,
  });
  const ui = await mount(
    providers(new ViewMemory(), <Onboarding onComplete={onComplete} />, app),
  );
  expect(updateSettings).not.toHaveBeenCalled();
  for (let i = 0; i < 3; i++) await click(button(ui.container, "继续"));
  await click(button(ui.container, "保存"));
  expect(updateSettings).toHaveBeenCalledOnce();
  expect(updateSettings).toHaveBeenCalledWith(
    expect.objectContaining({ theme: "dark", shelfOnDrag: true }),
  );
  expect(onComplete).toHaveBeenCalledOnce();
});

it("previews theme changes and restores them when dismissed", async () => {
  const app = appContext({
    settings: { ...defaultSettings, theme: "dark", skin: "graphite" },
  });
  const ui = await mount(providers(new ViewMemory(), <Onboarding />, app));
  expect(document.documentElement.dataset.theme).toBe("dark");
  await click(button(ui.container, "浅色"));
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(document.documentElement.style.getPropertyValue("--bg")).toBe(
    "#ffffff",
  );
  await ui.unmount();
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(document.documentElement.style.getPropertyValue("--bg")).toBe(
    "#1e1e21",
  );
});
