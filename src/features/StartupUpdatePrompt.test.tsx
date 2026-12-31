// @vitest-environment jsdom
import { StrictMode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { desktop, request } from "../api";
import App from "../App";
import { StartupUpdatePrompt, UpdatePanel } from "./Updates";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  boot,
  button,
  click,
  installViewDOM,
  mount,
  providers,
  settle,
} from "../test/view-ui";
import { defaultSettings } from "../types";

vi.mock("../api", () => ({
  native: true,
  desktop: vi.fn(),
  request: vi.fn(),
  mediaUrl: () => "",
  errorText: String,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    scaleFactor: async () => 1,
    onDragDropEvent: async () => () => {},
  }),
}));
const rpc = vi.mocked(desktop);
const release = {
  mode: "user",
  update: { version: "9.0.0", notes: "Release notes" },
};
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
  rpc.mockImplementation(async () => release as any);
});

it("checks once under StrictMode, defers for an existing dialog, and offers install/later/skip", async () => {
  const app = appContext();
  const memory = new ViewMemory();
  const view = (paused: boolean) =>
    providers(
      memory,
      <StrictMode>
        <StartupUpdatePrompt paused={paused} />
      </StrictMode>,
      app,
    );
  const ui = await mount(view(true));
  await settle();
  expect(
    rpc.mock.calls.filter(([name]) => name === "update_check"),
  ).toHaveLength(1);
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
  await ui.render(view(false));
  await settle();
  expect(ui.container.textContent).toContain("9.0.0");
  expect(ui.container.textContent).toContain("Release notes");
  expect(button(ui.container, "下载并安装")).toBeDefined();
  expect(button(ui.container, "跳过此版本")).toBeDefined();
  // An installation confirmation must not unmount the progress panel beneath it.
  await ui.render(view(true));
  expect(ui.container.querySelector('[role="dialog"]')).not.toBeNull();
  await click(button(ui.container, "稍后提醒"));
  await ui.render(view(false));
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
  expect(app.updateSettings).not.toHaveBeenCalled();
  expect(rpc.mock.calls.some(([name]) => name === "update_install")).toBe(
    false,
  );
  await ui.unmount();
  const nextLaunch = await mount(view(false));
  expect(nextLaunch.container.querySelector('[role="dialog"]')).not.toBeNull();
});

it("saves skipped versions, suppresses that version next launch and still offers newer versions", async () => {
  const app = appContext();
  const ui = await mount(
    providers(new ViewMemory(), <StartupUpdatePrompt />, app),
  );
  await click(button(ui.container, "跳过此版本"));
  expect(app.updateSettings).toHaveBeenCalledWith({
    skippedUpdateVersion: "9.0.0",
  });
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
  await ui.unmount();
  const skipped = appContext({
    settings: { ...defaultSettings, skippedUpdateVersion: "9.0.0" },
  });
  const next = await mount(
    providers(new ViewMemory(), <StartupUpdatePrompt />, skipped),
  );
  expect(next.container.querySelector('[role="dialog"]')).toBeNull();
  await next.unmount();
  rpc.mockImplementation(
    async () =>
      ({ ...release, update: { ...release.update, version: "9.0.1" } }) as any,
  );
  const newer = await mount(
    providers(new ViewMemory(), <StartupUpdatePrompt />, skipped),
  );
  expect(newer.container.textContent).toContain("9.0.1");
});

it("does not check when disabled and keeps offline/current/installed launches quiet", async () => {
  const disabled = appContext({
    settings: { ...defaultSettings, checkUpdatesOnStartup: false },
  });
  const ui = await mount(
    providers(new ViewMemory(), <StartupUpdatePrompt />, disabled),
  );
  expect(rpc).not.toHaveBeenCalled();
  await ui.unmount();
  for (const result of [
    null,
    { mode: "user", update: null },
    { ...release, installed: true },
  ]) {
    rpc.mockImplementation(async () => {
      if (result === null) throw new Error("Offline");
      return result as any;
    });
    const launch = await mount(
      providers(new ViewMemory(), <StartupUpdatePrompt />),
    );
    expect(launch.container.querySelector('[role="dialog"]')).toBeNull();
    await launch.unmount();
  }
});

it("keeps the prompt visible when saving a skip fails", async () => {
  const app = appContext({
    updateSettings: vi.fn(async () => {
      throw new Error("Disk full");
    }),
  });
  const ui = await mount(
    providers(new ViewMemory(), <StartupUpdatePrompt />, app),
  );
  await click(button(ui.container, "跳过此版本"));
  expect(ui.container.textContent).toContain("Disk full");
  expect(ui.container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button(ui.container, "跳过此版本").disabled).toBe(false);
});

it("allows manual checks for a skipped version and persists the startup preference", async () => {
  const app = appContext({
    settings: { ...defaultSettings, skippedUpdateVersion: "9.0.0" },
  });
  const ui = await mount(providers(new ViewMemory(), <UpdatePanel />, app));
  await click(button(ui.container, "启动时检查更新"));
  expect(app.updateSettings).toHaveBeenCalledWith({
    checkUpdatesOnStartup: false,
  });
  await click(button(ui.container, "检查更新"));
  expect(ui.container.textContent).toContain("9.0.0");
  expect(button(ui.container, "下载并安装")).toBeDefined();
});

function mockDesktopBoot(checkUpdatesOnStartup = true, fresh = false) {
  vi.mocked(request).mockImplementation(async (op, args: any = {}) => {
    if (op === "bootstrap")
      return {
        ...boot,
        settings: {
          revision: 0,
          data: fresh ? null : { checkUpdatesOnStartup },
        },
        session: { revision: 0, data: { page: { type: "about" } } },
      } as any;
    if (op === "jobs" || op === "mounts") return [] as any;
    if (op === "plugins_list") return { plugins: [] } as any;
    if (op === "catalog_save") return { revision: 1, data: args.data } as any;
    if (op === "resource_usage") return { rss: 0, pss: 0, processes: 1 } as any;
    return {} as any;
  });
  rpc.mockImplementation(async (name) => {
    if (name === "update_check" || name === "update_status")
      return release as any;
    if (name === "startup_warnings") return [] as any;
    return null as any;
  });
}

it("opens onboarding on a fresh install, then presents the detected update", async () => {
  mockDesktopBoot(true, true);
  const ui = await mount(<App />);
  await settle();
  expect(ui.container.querySelector('[aria-label="设置"]')).not.toBeNull();
  for (let i = 0; i < 3; i++) await click(button(ui.container, "继续"));
  await click(button(ui.container, "保存"));
  await settle();
  expect(ui.container.querySelector('[aria-label="设置"]')).toBeNull();
  expect(ui.container.textContent).toContain("9.0.0");
  expect(
    rpc.mock.calls.filter(([name]) => name === "update_check"),
  ).toHaveLength(1);
});

it("keeps a version above Settings after Later and reopens the dialog without another check", async () => {
  mockDesktopBoot();
  const ui = await mount(<App />);
  await settle();
  const footer = ui.container.querySelector(".sidebar-footer")!;
  await click(button(ui.container, "稍后提醒"));
  const notice = button(footer, "有新版本");
  expect(notice.querySelector("small")?.textContent).toBe("v9.0.0");
  expect(notice.nextElementSibling?.contains(button(footer, "设置"))).toBe(
    true,
  );
  await click(notice);
  const dialog = ui.container.querySelector(
    '[role="dialog"][aria-label="软件更新"]',
  )!;
  expect(dialog.textContent).toContain("Release notes");
  expect(button(dialog, "下载并安装")).toBeDefined();
  expect(rpc.mock.calls.filter(([op]) => op === "update_check")).toHaveLength(
    1,
  );
  expect(rpc.mock.calls.some(([op]) => op === "update_install")).toBe(false);
  await click(button(dialog, "跳过此版本"));
  expect(footer.textContent).not.toContain("有新版本");
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("reflects manual checks even when startup checks are off", async () => {
  mockDesktopBoot(false);
  const ui = await mount(<App />);
  await settle();
  const footer = ui.container.querySelector(".sidebar-footer")!;
  expect(footer.textContent).not.toContain("有新版本");
  await click(button(ui.container, "检查更新"));
  expect(footer.textContent).toContain("v9.0.0");
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
  rpc.mockResolvedValueOnce({ mode: "user", update: null });
  await click(button(ui.container, "重新检查"));
  expect(footer.textContent).not.toContain("有新版本");
});

it("integrates with the desktop confirmation and keeps the installed result visible", async () => {
  mockDesktopBoot();
  const ui = await mount(<App />);
  await settle();
  expect(
    rpc.mock.calls.filter(([name]) => name === "update_check"),
  ).toHaveLength(1);
  const prompt = ui.container.querySelector(
    '[role="dialog"][aria-label="软件更新"]',
  )!;
  expect(prompt).not.toBeNull();
  await click(button(prompt, "下载并安装"));
  expect(ui.container.querySelectorAll('[role="dialog"]')).toHaveLength(2);
  expect(rpc.mock.calls.some(([name]) => name === "update_install")).toBe(
    false,
  );
  await click(
    button(ui.container.querySelector('[aria-label="安装更新"]')!, "确认"),
  );
  await settle();
  expect(
    rpc.mock.calls.filter(([name]) => name === "update_install"),
  ).toHaveLength(1);
  expect(prompt.textContent).toContain("更新已安装，重启后生效。");
  expect(button(prompt, "立即重启")).toBeDefined();
  expect(
    ui.container.querySelector(".sidebar-footer")?.textContent,
  ).not.toContain("有新版本");
});

it("never starts an update check in the standalone Shelf window", async () => {
  mockDesktopBoot();
  window.history.replaceState(null, "", "?window=shelf");
  try {
    const ui = await mount(<App />);
    await settle();
    expect(rpc.mock.calls.some(([name]) => name === "update_check")).toBe(
      false,
    );
    expect(ui.container.querySelector('[aria-label="软件更新"]')).toBeNull();
    await ui.unmount();
  } finally {
    window.history.replaceState(null, "", "/");
  }
});
