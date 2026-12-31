// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
  settle,
} from "../test/view-ui";
import { emptyCatalog } from "../types";
import { PlacesPage } from "./Places";
import { Sidebar } from "../components/Sidebar";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  errorText: (reason: unknown) =>
    reason instanceof Error ? reason.message : String(reason),
}));
const rpc = vi.mocked(request);
const favorites = [
  { id: "alias", name: "Project X", path: "/home/demo/link" },
  { id: "gone", name: "Photo Archive", path: "/old" },
  { id: "disk", name: "Studio", path: "/mnt/usb" },
];
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
});

async function setup(favourites = true) {
  const app = appContext({
    catalog: { ...emptyCatalog, favourites: favorites },
    recentFolders: ["/home/demo/Documents", "/home/demo/link"],
  });
  const { container } = await mount(
    providers(new ViewMemory(), <PlacesPage favourites={favourites} />, app),
  );
  const filter = container.querySelector<HTMLInputElement>(
    'input[type="search"]',
  )!;
  const latest = () => vi.mocked(app.updateCatalog).mock.calls.at(-1)![0];
  return { app, container, filter, latest };
}

it("shows measured mount capacity, excludes read-only drop targets and uses folder aliases unchanged", async () => {
  rpc.mockResolvedValue([
    {
      path: "/",
      name: "Root",
      filesystem: "ext4",
      disk: { total: 1000, free: 300, used: 600 },
    },
    {
      path: "/mnt/usb",
      name: "USB",
      filesystem: "vfat",
      disk: null,
      read_only: true,
    },
  ]);
  const { app, container, filter } = await setup(false);
  expect(rpc.mock.calls).toEqual([["mounts", { devices: true }]]);
  expect(container.querySelector("progress")?.value).toBe(60);
  expect(container.textContent).toContain("300 B");
  expect(container.querySelector('[data-drop-path="/mnt/usb"]')).toBeNull();
  expect(
    container.querySelectorAll('[data-drop-path="/home/demo/Documents"]'),
  ).toHaveLength(1);
  await input(filter, "~/link");
  await click(container.querySelector(".place-link"));
  expect(app.switchMenu).toHaveBeenCalledWith({
    type: "folder",
    path: "/home/demo/link",
  });
  await click(button(container, "目录选项 link"));
  await click(button(container, "在此目录搜索"));
  expect(app.navigate).toHaveBeenCalledWith({
    type: "search",
    folder: "/home/demo/link",
  });
  await click(button(container, "收藏目录"));
  expect(app.switchMenu).toHaveBeenCalledWith({ type: "favourites" });
});

it("loads pins without probing their paths until asked, accepts symlinked folders and safely relinks missing ones", async () => {
  const { app, container, latest } = await setup();
  expect(rpc).not.toHaveBeenCalled();
  rpc
    .mockResolvedValueOnce({ target_is_dir: true })
    .mockRejectedValueOnce("ENOENT")
    .mockResolvedValue({ is_dir: true });
  await click(button(container, "检查路径"));
  expect(rpc.mock.calls).toEqual(
    favorites.map(({ path }) => ["file_info", { path }]),
  );
  expect(container.querySelector('[data-drop-path="/old"]')).toBeNull();
  await click(button(container, "异常 1"));
  expect(container.querySelectorAll(".place-row")).toHaveLength(1);
  expect(container.textContent).toContain("Photo Archive");
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/new"]);
  await click(button(container, "更换位置"));
  expect(latest()(app.catalog).favourites[1]).toEqual({
    ...favorites[1],
    path: "/new",
  });
  expect(() =>
    latest()({
      ...app.catalog,
      favourites: [...favorites, { id: "other", name: "Other", path: "/new/" }],
    }),
  ).toThrow("此目录已收藏");
  expect(() => latest()({ ...app.catalog, favourites: [] })).toThrow(
    "收藏已变化",
  );
  expect(app.operate).not.toHaveBeenCalled();
});

it("does not replace a favourite with a regular file", async () => {
  const { app, container } = await setup();
  await click(button(container, "目录选项 Studio"));
  vi.mocked(app.pickFiles).mockResolvedValueOnce(["/file"]);
  rpc.mockResolvedValue({ is_dir: false, target_is_dir: false });
  await click(button(container, "更换位置"));
  expect(app.updateCatalog).not.toHaveBeenCalled();
  expect(app.notify).toHaveBeenCalledWith("此位置不是目录", true);
});

it("moves by id, scopes bulk actions to visible results and confirms before unpinning", async () => {
  const { app, container, filter, latest } = await setup();
  await click(button(container, "下移 Project X"));
  expect(latest()(app.catalog).favourites.map((p) => p.id)).toEqual([
    "gone",
    "alias",
    "disk",
  ]);
  await click(container.querySelector('[aria-label="选择 Studio"]'));
  await input(filter, "project");
  expect(container.querySelector(".places-bulk")).toBeNull();
  await click(container.querySelector('[aria-label="全选筛选结果"]'));
  await click(button(container, "复制路径"));
  expect(app.saveText).toHaveBeenCalledWith(favorites[0].path);
  await click(button(container, "移除收藏"));
  expect(app.updateCatalog).toHaveBeenCalledTimes(1);
  vi.mocked(app.confirm).mockResolvedValueOnce(true);
  await click(button(container, "移除收藏"));
  expect(latest()(app.catalog).favourites).toEqual(favorites.slice(1));
  expect(app.operate).not.toHaveBeenCalled();
});

it("discards late path-check results after cancellation", async () => {
  const { container } = await setup();
  let finish!: (value: unknown) => void;
  rpc
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({ is_dir: true });
  await click(button(container, "检查路径"));
  await click(button(container, "取消检查"));
  await act(async () => finish({ is_dir: false }));
  await settle();
  expect(container.textContent).not.toContain("更换位置");
  expect(container.textContent).not.toContain("目录存在");
});

it("copies web file drops only into their explicit card target", async () => {
  rpc.mockResolvedValue([]);
  const { app, container } = await setup(false);
  const destination = container.querySelector(
    '[data-drop-path="/home/demo/Downloads"] .place-link',
  )!;
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { getData: () => JSON.stringify(["/tmp/doc"]) },
  });
  await act(async () => {
    destination.dispatchEvent(drop);
  });
  expect(app.operate).toHaveBeenCalledWith(
    "copy",
    ["/tmp/doc"],
    "/home/demo/Downloads",
  );
});

it("never reuses checked rows for another favourite pointing to the same path or a changed reference", async () => {
  const memory = new ViewMemory();
  const first = favorites[0];
  const alias = { ...first, id: "second", name: "Duplicate" };
  const app = appContext({
    catalog: { ...emptyCatalog, favourites: [first, alias] },
  });
  const page = () => providers(memory, <PlacesPage favourites />, app);
  const ui = await mount(page());
  await click(ui.container.querySelector('[aria-label="选择 Project X"]'));
  expect(ui.container.querySelector(".places-bulk")?.textContent).toContain(
    "已选择 1 项",
  );
  app.catalog = {
    ...app.catalog,
    favourites: [{ ...first, path: "/relinked" }, alias],
  };
  await ui.render(page());
  expect(ui.container.querySelector(".places-bulk")).toBeNull();
});

it("keeps ordinary folders visible if the mount query fails, then recovers on refresh", async () => {
  rpc
    .mockRejectedValueOnce("mounts unavailable")
    .mockResolvedValueOnce([
      { name: "USB", path: "/mnt/usb", filesystem: "vfat", disk: null },
    ]);
  const { container } = await setup(false);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "mounts unavailable",
  );
  expect(container.querySelectorAll(".places-grid article")).toHaveLength(3);
  await click(button(container, "刷新存储卷"));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector(".place-volume")?.textContent).toContain(
    "USB",
  );
});

it("groups drives and phones separately and only offers actions for discovered devices", async () => {
  const external = { id: "usb-a", kind: "external", can_remove: true };
  rpc.mockResolvedValueOnce([
    { path: "/", name: "Root", filesystem: "ext4" },
    {
      path: "/media/Stick",
      name: "Stick",
      filesystem: "exfat",
      device: external,
    },
    {
      path: null,
      name: "Android",
      filesystem: "MTP",
      device: { id: "phone-1", kind: "phone" },
    },
  ]);
  const { container, app } = await setup(false);
  expect(
    [...container.querySelectorAll("h3")].map((h) => h.textContent),
  ).toEqual(expect.arrayContaining(["本机存储", "外接存储", "手机与便携设备"]));
  expect(
    container.querySelector('[aria-label="安全移除 系统磁盘"]'),
  ).toBeNull();
  expect(container.querySelector('[data-drop-path=""]')).toBeNull();
  expect(
    container.querySelector('[data-drop-path="/media/Stick"]'),
  ).not.toBeNull();
  await click(button(container, "安全移除 Stick"));
  expect(app.confirm).toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(1);
  vi.mocked(app.confirm).mockResolvedValueOnce(true);
  await click(button(container, "卸载卷 Stick"));
  expect(rpc).toHaveBeenCalledWith("device_action", {
    id: "usb-a",
    action: "unmount",
    path: "/media/Stick",
  });
  rpc.mockRejectedValueOnce("Device busy");
  await click(button(container, "挂载 Android"));
  expect(rpc).toHaveBeenCalledWith("device_action", {
    id: "phone-1",
    action: "mount",
    path: null,
  });
  expect(app.notify).toHaveBeenCalledWith("Device busy", true);
  expect(app.refreshAll).toHaveBeenCalledTimes(2);
  expect(app.volumeUnmounted).toHaveBeenCalledExactlyOnceWith("/media/Stick");
});

it("shows measured usage in the sidebar and flags volumes at 90 percent", async () => {
  rpc.mockResolvedValueOnce([
    { path: "/", disk: { used: 68, total: 200 } },
    { path: "/home", disk: { used: 90, total: 100 } },
    { path: "/media/empty", disk: { used: 0, total: 0 } },
  ]);
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <Sidebar createWorkspace={vi.fn()} quickSearch={vi.fn()} />,
    ),
  );
  const meters = container.querySelectorAll('.sidebar-volume [role="meter"]');
  expect([...meters].map((m) => m.getAttribute("aria-valuenow"))).toEqual([
    "34",
    "90",
  ]);
  expect(meters[0].querySelector("span")?.style.width).toBe("34%");
  expect(meters[0].classList.contains("high")).toBe(false);
  expect(meters[1].classList.contains("high")).toBe(true);
});

it("refreshes sidebar devices on focus and leaves an ejected folder after success", async () => {
  rpc.mockResolvedValueOnce([]).mockResolvedValueOnce([
    {
      path: "/media/USB",
      name: "Portable",
      filesystem: "ext4",
      device: { id: "usb-1", kind: "external", can_remove: true },
    },
    {
      path: null,
      name: "Camera",
      filesystem: "MTP",
      device: { id: "phone-2", kind: "phone" },
    },
  ]);
  const app = appContext({
    page: { type: "folder", path: "/media/USB/images" },
  });
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <Sidebar createWorkspace={vi.fn()} quickSearch={vi.fn()} />,
      app,
    ),
  );
  expect(container.querySelector('[data-section="external"]')).toBeNull();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  const external = container.querySelector('[data-section="external"]')!;
  expect(
    external.querySelector('[data-drop-path="/media/USB"]'),
  ).not.toBeNull();
  expect(
    container.querySelector('[data-section="phone"] [data-drop-path]'),
  ).toBeNull();
  vi.mocked(app.confirm).mockResolvedValueOnce(true);
  rpc.mockResolvedValueOnce({ remove_error: "Drive busy" });
  await click(button(external, "安全移除 Portable"));
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining("Drive busy"),
    true,
  );
  expect(rpc).toHaveBeenCalledWith("device_action", {
    id: "usb-1",
    path: "/media/USB",
    action: "remove",
  });
  expect(app.volumeUnmounted).toHaveBeenCalledWith("/media/USB");
});
