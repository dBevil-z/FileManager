// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { UpdatePanel } from "./Updates";
import { desktop } from "../api";
import { setLanguage } from "../i18n";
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
import { ViewMemory } from "../lib/view-memory";

vi.mock("../api", () => ({
  native: true,
  desktop: vi.fn(),
  request: vi.fn(),
  errorText: String,
}));
const progress = { fn: null as null | ((e: { payload: unknown }) => void) };
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name, fn) => {
    progress.fn = fn;
    return () => {
      progress.fn = null;
    };
  }),
}));
const rpc = vi.mocked(desktop);
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
  rpc.mockImplementation(async (name) => {
    if (name === "update_status")
      return { mode: "user", installed: false } as any;
    if (name === "update_check")
      return {
        mode: "user",
        update: {
          version: "0.2.4",
          notes: "Signed release",
          date: "2026-11-14",
        },
      } as any;
    return { ok: true } as any;
  });
});

it("translates native update errors without rewriting upstream diagnostics", async () => {
  await setLanguage("ko");
  try {
    rpc.mockRejectedValueOnce("已有更新操作正在进行");
    const ui = await mount(providers(new ViewMemory(), <UpdatePanel />));
    expect(ui.container.querySelector('[role="alert"]')?.textContent).toBe(
      "이미 업데이트가 진행 중입니다.",
    );
    rpc.mockRejectedValueOnce("HTTP 503 · release.json");
    await click(ui.container.querySelector(".update-panel .button"));
    expect(ui.container.querySelector('[role="alert"]')?.textContent).toBe(
      "HTTP 503 · release.json",
    );
  } finally {
    setLanguage("zh-CN");
  }
});

it("checks on demand and shows the current version or a real newer release", async () => {
  const app = appContext({ boot: { ...boot, version: "0.2.3" } });
  const ui = await mount(providers(new ViewMemory(), <UpdatePanel />, app));
  await settle();
  expect(ui.container.textContent).toContain("0.2.3");
  expect(rpc.mock.calls.some(([a]) => a === "update_check")).toBe(false);
  await click(button(ui.container, "检查更新"));
  await settle();
  expect(ui.container.textContent).toContain("0.2.4");
  expect(ui.container.textContent).toContain("Signed release");
  expect(button(ui.container, "下载并安装")).toBeDefined();
  rpc.mockImplementation(async (name) =>
    name === "update_check"
      ? ({ mode: "user", update: null } as any)
      : ({ mode: "user" } as any),
  );
  await click(button(ui.container, "重新检查"));
  await settle();
  expect(ui.container.textContent).toContain("已是最新版本");
});

it("uses automatic routing for old settings and waits for the chosen route to be saved", async () => {
  const app = appContext();
  app.settings = { ...app.settings };
  Reflect.deleteProperty(app.settings, "updateSource");
  let finish!: () => void;
  app.updateSettings = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const ui = await mount(providers(new ViewMemory(), <UpdatePanel />, app));
  const route = ui.container.querySelector<HTMLSelectElement>(
    '[aria-label="更新线路"]',
  )!;
  expect(route.value).toBe("auto");
  expect(Array.from(route.options, (o) => o.value)).toEqual([
    "auto",
    "github",
    "accelerated",
  ]);
  expect(ui.container.textContent).toContain("第三方 gh-proxy.org");
  await click(button(ui.container, "检查更新"));
  await act(async () => {
    route.value = "github";
    route.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(app.updateSettings).toHaveBeenCalledWith({ updateSource: "github" });
  expect(route.disabled).toBe(true);
  expect(button(ui.container, "重新检查").disabled).toBe(true);
  expect(button(ui.container, "下载并安装").disabled).toBe(true);
  app.settings.updateSource = "github";
  await act(async () => finish());
  expect(route.disabled).toBe(false);
  expect(route.value).toBe("github");
  expect(ui.container.textContent).not.toContain("gh-proxy.org");
  expect(button(ui.container, "下载并安装").disabled).toBe(false);
  expect(
    rpc.mock.calls.filter(([name]) => name === "update_check"),
  ).toHaveLength(1);
  app.updateSettings = vi.fn(async () => {
    throw new Error("Save failed");
  });
  await act(async () => {
    route.value = "accelerated";
    route.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(app.updateSettings).toHaveBeenCalledWith({
    updateSource: "accelerated",
  });
  expect(route.value).toBe("github");
  expect(ui.container.querySelector('[role="alert"]')?.textContent).toContain(
    "Save failed",
  );
  expect(button(ui.container, "重新检查").disabled).toBe(false);
});

it("keeps installation explicit, displays progress and waits for an explicit restart", async () => {
  const app = appContext({
    confirm: vi.fn(async () => true),
    restartApp: vi.fn(async () => {}),
  });
  const ui = await mount(providers(new ViewMemory(), <UpdatePanel />, app));
  await settle();
  await click(button(ui.container, "检查更新"));
  await settle();
  let finish!: () => void;
  rpc.mockImplementation(async (name) => {
    if (name === "update_install") {
      await new Promise<void>((r) => {
        finish = r;
      });
      return { ok: true } as any;
    }
    return { mode: "user" } as any;
  });
  await click(button(ui.container, "下载并安装"));
  await settle();
  await act(async () =>
    progress.fn?.({
      payload: { phase: "downloading", downloaded: 50, total: 100 },
    }),
  );
  expect(ui.container.textContent).toContain("50%");
  expect(
    ui.container.querySelector<HTMLSelectElement>('[aria-label="更新线路"]')
      ?.disabled,
  ).toBe(true);
  await act(async () => finish());
  await settle();
  expect(ui.container.textContent).toContain("重启后生效");
  expect(app.restartApp).not.toHaveBeenCalled();
  await click(button(ui.container, "立即重启"));
  await settle();
  expect(app.restartApp).toHaveBeenCalledOnce();
});

it("preserves the installed version on a failed download and offers retry", async () => {
  const app = appContext({ confirm: vi.fn(async () => true) });
  const ui = await mount(providers(new ViewMemory(), <UpdatePanel />, app));
  await settle();
  await click(button(ui.container, "检查更新"));
  await settle();
  rpc.mockImplementation(async (name) => {
    if (name === "update_install")
      throw new Error("Signature verification failed");
    return {} as any;
  });
  await click(button(ui.container, "下载并安装"));
  await settle();
  expect(ui.container.textContent).toContain("Signature verification failed");
  expect(ui.container.textContent).not.toContain("重启后生效");
  expect(button(ui.container, "下载并安装").disabled).toBe(false);
});

it("does not start an install with active file jobs or after a declined confirmation", async () => {
  const app = appContext({ confirm: vi.fn(async () => false) });
  const ui = await mount(providers(new ViewMemory(), <UpdatePanel />, app));
  await settle();
  await click(button(ui.container, "检查更新"));
  await settle();
  await click(button(ui.container, "下载并安装"));
  await settle();
  expect(rpc.mock.calls.some(([a]) => a === "update_install")).toBe(false);
  app.confirm = vi.fn(async () => true);
  app.jobs = [{ id: "job", status: "running" } as any];
  await ui.render(providers(new ViewMemory(), <UpdatePanel />, app));
  await settle();
  await click(button(ui.container, "下载并安装"));
  await settle();
  expect(rpc.mock.calls.some(([a]) => a === "update_install")).toBe(false);
  expect(ui.container.textContent).toContain("后台任务");
});

it("offers the official release for unmanaged builds and keeps network failures visible", async () => {
  rpc.mockImplementation(async (name) => {
    if (name === "update_status")
      return { mode: "manual", installed: false } as any;
    if (name === "update_check") throw new Error("Network unavailable");
    return {} as any;
  });
  const ui = await mount(
    providers(new ViewMemory(), <UpdatePanel />, appContext()),
  );
  await settle();
  await click(button(ui.container, "检查更新"));
  await settle();
  expect(ui.container.textContent).toContain("Network unavailable");
  await click(button(ui.container, "GitHub Releases"));
  await settle();
  expect(
    rpc.mock.calls.some(
      ([a, args]) =>
        a === "open_url" &&
        args?.url === "https://github.com/dBevil-z/FileManager/releases/latest",
    ),
  ).toBe(true);
});
