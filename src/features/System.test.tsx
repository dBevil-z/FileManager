// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { SystemPage } from "./System";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  installViewDOM,
  input,
  mount,
  providers,
  settle,
} from "../test/view-ui";
import type { SystemInfo } from "../lib/system-info";

vi.mock("../api", () => ({
  request: vi.fn(),
  errorText: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
const GiB = 1024 ** 3;
const snapshot: SystemInfo = {
  os: "Ubuntu 24.04 LTS",
  kernel: "6.8.0-test",
  hostname: "alice-laptop",
  user: "alice",
  cpu: "AMD Ryzen 7",
  threads: 16,
  hardware: { vendor: "Framework", model: "Laptop 13", architecture: "x86_64" },
  session: {
    desktop: "KDE Plasma",
    type: "wayland",
    timezone: "Asia/Shanghai",
    firmware: "UEFI",
  },
  memory: {
    total: 16 * GiB,
    available: 6 * GiB,
    swap_total: 4 * GiB,
    swap_free: 3 * GiB,
  },
  home_disk: { total: 500 * GiB, used: 250 * GiB, free: 240 * GiB },
  disks: [
    {
      path: "/",
      name: "root",
      filesystem: "ext4",
      disk: { total: 500 * GiB, used: 250 * GiB, free: 240 * GiB },
    },
    {
      path: "/media/alice/private",
      name: "private-volume",
      device: { kind: "external" },
      filesystem: "ext4",
      disk: { total: 100 * GiB, used: 95 * GiB, free: 5 * GiB },
    },
  ],
  displays: ["DP-1 connected primary 2560x1440+0+0 normal"],
  batteries: [{ name: "BAT0", capacity: 82, status: "Charging" }],
  security: {
    secure_boot: true,
    apparmor: null,
    disk_encryption: { blockdevices: [{ type: "crypt" }] },
  },
  load_average: [1.2, 0.8, 0.7],
  uptime_seconds: 3900,
  captured_at: 1800000000,
};
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
  vi.mocked(request).mockResolvedValue(snapshot);
});
it("renders resource summaries, grouped device data and explicit security/power states", async () => {
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SystemPage />, app));
  expect(request).toHaveBeenCalledWith("system_info", { hide_names: true });
  expect(ui.container.textContent).toContain("Laptop 13");
  expect(ui.container.textContent).toContain("KDE Plasma");
  expect(ui.container.textContent).toContain("1 小时 5 分钟");
  expect(ui.container.textContent).toContain("充电中");
  expect(ui.container.textContent).toContain("检测到加密卷");
  expect(
    ui.container
      .querySelector('[role="meter"][aria-label="内存占用"]')
      ?.getAttribute("aria-valuenow"),
  ).toBe("63");
  expect(ui.container.innerHTML).not.toContain("alice");
  await click(button(ui.container, "存储"));
  expect(ui.container.textContent).toContain("空间紧张");
  expect(ui.container.textContent).toContain("外接存储");
  await click(button(ui.container, "详细信息"));
  expect(ui.container.textContent).toContain("2560 × 1440");
  await click(button(ui.container, "复制摘要"));
  expect(app.saveText).toHaveBeenCalledWith(
    expect.not.stringContaining("alice"),
  );
  await click(button(ui.container, "查看应用资源"));
  expect(app.navigate).toHaveBeenCalledWith({ type: "settings" });
});
it("allows revealing names and opening a real mounted location", async () => {
  const app = appContext();
  const ui = await mount(providers(new ViewMemory(), <SystemPage />, app));
  await click(button(ui.container, "隐藏名称"));
  await settle();
  expect(request).toHaveBeenLastCalledWith("system_info", {
    hide_names: false,
  });
  expect(ui.container.textContent).toContain("alice-laptop");
  await click(button(ui.container, "存储"));
  await click(button(ui.container, "打开存储位置 private-volume"));
  expect(app.navigate).toHaveBeenCalledWith({
    type: "folder",
    path: "/media/alice/private",
  });
});
it("keeps unknown capacity and missing peripherals neutral rather than displaying healthy zeroes", async () => {
  vi.mocked(request).mockResolvedValue({
    memory: { total: 0, available: null, swap_total: 0, swap_free: 0 },
    disks: [],
    displays: null,
    batteries: [],
    security: { secure_boot: null, apparmor: null, disk_encryption: null },
    uptime_seconds: 0,
  });
  const ui = await mount(providers(new ViewMemory(), <SystemPage />));
  expect(ui.container.textContent).toContain("0 分钟");
  expect(
    ui.container
      .querySelector('[role="img"][aria-label="内存占用 · 未能读取"]')
      ?.hasAttribute("aria-valuenow"),
  ).toBe(false);
  await click(button(ui.container, "存储"));
  expect(ui.container.textContent).toContain("未配置交换空间");
  expect(ui.container.textContent).toContain("当前环境未提供存储信息。");
  await click(button(ui.container, "详细信息"));
  expect(ui.container.textContent).toContain("显示信息暂不可用");
  expect(ui.container.textContent).not.toMatch(/NaN|Infinity/);
});
it("shows the device illustration and supports keyboard navigation between tabs", async () => {
  const ui = await mount(providers(new ViewMemory(), <SystemPage />));
  expect(
    ui.container.querySelector('img[alt="笔记本电脑示意图"]'),
  ).not.toBeNull();
  const tabButtons = [
    ...ui.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ];
  const key = async (index: number, value: string) => {
    await act(async () => {
      tabButtons[index].dispatchEvent(
        new KeyboardEvent("keydown", { key: value, bubbles: true }),
      );
    });
  };
  await key(0, "ArrowRight");
  expect(tabButtons[1].getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(tabButtons[1]);
  await key(1, "End");
  expect(tabButtons[2].getAttribute("aria-selected")).toBe("true");
  await key(2, "Home");
  await key(0, "ArrowLeft");
  expect(tabButtons[2].getAttribute("aria-selected")).toBe("true");
});
it("offers retry after a read error and refreshes the snapshot on demand", async () => {
  vi.mocked(request)
    .mockRejectedValueOnce(new Error("No system access"))
    .mockResolvedValue(snapshot);
  const ui = await mount(providers(new ViewMemory(), <SystemPage />));
  expect(ui.container.textContent).toContain("No system access");
  await click(button(ui.container, "重新尝试"));
  expect(ui.container.textContent).toContain("Laptop 13");
  await click(button(ui.container, "刷新系统信息"));
  expect(request).toHaveBeenCalledTimes(3);
});
it("keeps the placeholder until the official photo loads without showing a caption", async () => {
  const ui = await mount(providers(new ViewMemory(), <SystemPage />));
  const photo = ui.container.querySelector<HTMLImageElement>(
    ".system-product-photo",
  )!;
  expect(photo.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(photo.getAttribute("aria-hidden")).toBe("true");
  await act(async () => photo.dispatchEvent(new Event("load")));
  expect(photo.alt).toBe("Framework Laptop 13 官方产品图");
  expect(photo.classList.contains("ready")).toBe(true);
  expect(ui.container.querySelector("figcaption")).toBeNull();
  expect(ui.container.textContent).not.toMatch(/官方产品图|查看来源|设备示意/);
  await act(async () => photo.dispatchEvent(new Event("error")));
  expect(ui.container.querySelector(".system-product-photo")).toBeNull();
  expect(
    ui.container.querySelector('img[alt="笔记本电脑示意图"]'),
  ).not.toBeNull();
  expect(ui.container.textContent).not.toContain("官方产品图");
});
it("stops waiting for a stalled product image without hiding the placeholder", async () => {
  const timeout = vi.spyOn(globalThis, "setTimeout");
  try {
    const ui = await mount(providers(new ViewMemory(), <SystemPage />));
    const expire = timeout.mock.calls.find(([, delay]) => delay === 8000)?.[0];
    expect(typeof expire).toBe("function");
    await act(async () => (expire as () => void)());
    expect(ui.container.querySelector(".system-product-photo")).toBeNull();
    expect(
      ui.container.querySelector('img[alt="笔记本电脑示意图"]'),
    ).not.toBeNull();
  } finally {
    timeout.mockRestore();
  }
});
it("filters volumes by pressure, links to cleanup, and copies a searched value without exposing private names", async () => {
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <SystemPage />, app),
  );
  await click(button(container, "查看存储卷"));
  await click(button(container, "空间紧张 · 1"));
  expect(container.querySelectorAll("article")).toHaveLength(1);
  expect(container.innerHTML).not.toMatch(/private-volume|alice/);
  await click(button(container, "智能清理"));
  expect(app.navigate).toHaveBeenCalledWith({ type: "clean" });
  await click(button(container, "详细信息"));
  const search =
    container.querySelector<HTMLInputElement>("input[type=search]")!;
  await input(search, "KDE");
  expect(container.querySelectorAll("dd")).toHaveLength(1);
  await click(button(container, "复制字段 桌面环境"));
  expect(app.saveText).toHaveBeenCalledWith("KDE Plasma");
  await input(search, "内核");
  expect(container.querySelector("dd")?.textContent).toContain("6.8.0-test");
  await input(search, "alice");
  expect(
    container.querySelector(".system-details-grid")?.children,
  ).toHaveLength(0);
});
