// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanTransfer } from "./LanTransfer";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  cleanupUI,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
let memory: ViewMemory;
beforeEach(() => {
  installViewDOM();
  memory = new ViewMemory();
  rpc.mockReset();
  rpc.mockImplementation(async (op) => {
    if (op === "lan_interfaces")
      return { interfaces: [{ name: "wlan0", address: "192.168.1.2" }] } as any;
    if (op === "file_info")
      return {
        entry: {
          name: "report.txt",
          path: "/files/report.txt",
          is_dir: false,
          size: 7,
        },
      } as any;
    if (op === "lan_start")
      return {
        id: "session",
        url: "http://192.168.1.2:1234/#secret",
        qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        expires_at: Date.now() + 1000000,
      } as any;
    if (op === "lan_status")
      return { id: "session", active: true, transfers: [], files: [] } as any;
    if (op === "lan_stop") return { ok: true } as any;
    throw new Error(op);
  });
});
afterEach(async () => {
  await cleanupUI();
  memory.dispose();
  vi.unstubAllGlobals();
});

it("starts an explicitly configured session, shows its QR and stops it on close", async () => {
  const close = vi.fn();
  const ui = await mount(
    providers(
      memory,
      <LanTransfer
        plugin="official.lan-transfer"
        selection={["/files/report.txt"]}
        directory="/files"
        close={close}
      />,
    ),
  );
  await input(
    ui.container.querySelector<HTMLInputElement>(
      'input[name="receive-directory"]',
    )!,
    "/received",
  );
  expect(ui.container.textContent).toContain("生成二维码后，随时添加共享文件");
  expect(
    [...ui.container.querySelectorAll("button")].some((node) =>
      node.textContent?.includes("添加文件"),
    ),
  ).toBe(false);
  await click(button(ui.container, "生成二维码"));
  expect(rpc).toHaveBeenCalledWith("lan_start", {
    plugin: "official.lan-transfer",
    bind: "192.168.1.2",
    destination: "/received",
  });
  expect(ui.container.querySelector('img[alt="扫码连接传输"]')).not.toBeNull();
  expect(ui.container.textContent).toContain("192.168.1.2:1234");
  await click(button(ui.container, "停止并关闭"));
  expect(rpc).toHaveBeenCalledWith("lan_stop", { id: "session" });
  expect(close).toHaveBeenCalled();
});
it("keeps startup errors actionable and does not open a session automatically", async () => {
  const ui = await mount(
    providers(
      memory,
      <LanTransfer
        plugin="official.lan-transfer"
        selection={[]}
        directory="/files"
        close={() => {}}
      />,
    ),
  );
  expect(rpc.mock.calls.some(([op]) => op === "lan_start")).toBe(false);
  rpc.mockImplementation(async (op) => {
    if (op === "lan_start") throw new Error("接收目录不可写");
    throw new Error(op);
  });
  await click(button(ui.container, "生成二维码"));
  expect(ui.container.querySelector('[role="alert"]')?.textContent).toContain(
    "接收目录不可写",
  );
  expect(button(ui.container, "生成二维码").disabled).toBe(false);
});

it("lets the desktop add and remove shared files after QR creation without restarting", async () => {
  const pickFiles = vi.fn(async () => ["/files/report.txt"]);
  const app = appContext({ pickFiles });
  const ui = await mount(
    providers(
      memory,
      <LanTransfer
        plugin="official.lan-transfer"
        directory="/files"
        close={() => {}}
      />,
      app,
    ),
  );
  await click(button(ui.container, "生成二维码"));
  expect(ui.container.textContent).toContain("尚未共享文件");
  rpc.mockImplementation(async (op, args: any) => {
    if (op === "lan_share")
      return {
        id: "session",
        active: true,
        transfers: [],
        files: args.add.length
          ? [
              {
                id: "shared",
                name: "report.txt",
                path: "/files/report.txt",
                size: 7,
              },
            ]
          : [],
      } as any;
    if (op === "lan_status")
      return { id: "session", active: true, transfers: [], files: [] } as any;
    throw Error(op);
  });
  await click(button(ui.container, "添加文件"));
  expect(pickFiles).toHaveBeenCalledWith({
    multiple: true,
    limit: 256,
    filesOnly: true,
    initial: "/files",
  });
  expect(rpc).toHaveBeenCalledWith("lan_share", {
    id: "session",
    add: ["/files/report.txt"],
    remove: [],
  });
  expect(ui.container.textContent).toContain("report.txt");
  await click(button(ui.container, "移除"));
  expect(rpc).toHaveBeenCalledWith("lan_share", {
    id: "session",
    add: [],
    remove: ["shared"],
  });
  expect(ui.container.textContent).not.toContain("report.txt");
  expect(rpc.mock.calls.filter(([op]) => op === "lan_start")).toHaveLength(1);
  expect(ui.container.querySelector('img[alt="扫码连接传输"]')).not.toBeNull();
});

it("refreshes after an offline start and switches receive folders without starting a session", async () => {
  rpc.mockRejectedValueOnce("offline");
  const { container } = await mount(
    providers(
      memory,
      <LanTransfer
        plugin="official.lan-transfer"
        directory="/files"
        close={vi.fn()}
      />,
    ),
  );
  expect(button(container, "生成二维码").disabled).toBe(true);
  await click(button(container, "刷新网卡"));
  expect(button(container, "生成二维码").disabled).toBe(false);
  const folder = container.querySelector<HTMLInputElement>(
    '[name="receive-directory"]',
  )!;
  await click(button(container, "当前目录"));
  expect(folder.value).toBe("/files");
  await click(button(container, "下载目录"));
  expect(folder.value).toBe("/home/demo/Downloads");
  expect(rpc.mock.calls.map(([op]) => op)).toEqual([
    "lan_interfaces",
    "lan_interfaces",
  ]);
});

it("refreshes the local file list once when several phone uploads finish in one poll", async () => {
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) =>
    op === "lan_status"
      ? {
          active: true,
          files: [],
          transfers: ["alpha", "beta", "gamma"].map((id) => ({
            id,
            name: id,
            direction: "upload",
            status: "done",
            bytes: 1,
            total: 1,
          })),
        }
      : original(op, args),
  );
  const app = appContext();
  const { container } = await mount(
    providers(
      memory,
      <LanTransfer
        plugin="official.lan-transfer"
        directory="/files"
        close={vi.fn()}
      />,
      app,
    ),
  );
  await click(button(container, "生成二维码"));
  expect(app.refreshAll).toHaveBeenCalledTimes(1);
});
