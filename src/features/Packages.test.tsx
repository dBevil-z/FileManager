// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { Packages } from "./Packages";
import { request } from "../api";
import {
  installCommands,
  packageCSV,
  type PackageReport,
  type SoftwarePackage,
} from "../lib/packages";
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
afterEach(async () => {
  await cleanupUI();
  vi.unstubAllGlobals();
});

function pkg(name: string, reason: SoftwarePackage["reason"]): SoftwarePackage {
  return {
    id: name,
    name,
    manager: "apt",
    reason,
    size: 20,
    version: "1",
    description: "",
    install_command: "install " + name,
    uninstall_command: "remove " + name,
  };
}
const applet = {
  ...pkg("applet", "manual"),
  description: "Music player",
  update_version: "2",
  update_command: "upgrade applet=2",
};
const current = {
  ...pkg("browser", "unknown"),
  manager: "snap",
  revision: "9",
};
const items: SoftwarePackage[] = [
  applet,
  pkg("libaudio", "dependency"),
  pkg("retired", "residual"),
  current,
  {
    ...current,
    id: "browser:7",
    reason: "old_version",
    revision: "7",
    install_command: "install obsolete",
  },
];
const path = "/home/demo/.cache/pip";
async function show(errors: PackageReport["errors"] = []) {
  installViewDOM();
  rpc.mockReset().mockResolvedValueOnce({
    items,
    managers: ["apt", "snap"],
    errors,
    caches: [{ name: "pip", path, command: "pip cache purge" }],
  });
  const app = appContext({
    revealFile: vi.fn(async () => {}),
    pickFiles: vi.fn(async () => ["/output"]),
  });
  const { container } = await mount(
    providers(new ViewMemory(), <Packages />, app),
  );
  return {
    app,
    container,
    press: (label: string) => click(button(container, label)),
  };
}

it("resets filters and checks across installed, parallel revisions, residuals and updates", async () => {
  const { container, app, press } = await show();
  const names = () =>
    [...container.querySelectorAll("tbody b")].map((n) => n.textContent);
  expect(names()).toEqual(["applet", "browser", "libaudio"]);
  await input(container.querySelector("input[type=search]")!, "APT music");
  expect(names()).toEqual(["applet"]);
  await click(container.querySelector("thead input"));
  await press("多个版本");
  expect(names()).toEqual(["browser", "browser"]);
  await press("残留配置");
  expect(names()).toEqual(["retired"]);
  await press("可更新");
  expect(names()).toEqual(["applet"]);
  expect(
    container.querySelector<HTMLInputElement>("tbody input")?.checked,
  ).toBe(false);
  await click(container.querySelector("thead input"));
  await press("复制更新命令");
  expect(app.saveText).toHaveBeenCalledWith(applet.update_command);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("keeps a saved source filter visible when its manager disappears", async () => {
  installViewDOM();
  const memory = new ViewMemory();
  memory.set("packages:manager", "flatpak");
  rpc.mockReset().mockResolvedValueOnce({
    items,
    managers: ["apt", "snap"],
    errors: [],
    caches: [],
  });
  const { container } = await mount(providers(memory, <Packages />));
  expect(
    container.querySelector<HTMLSelectElement>('select[aria-label="来源"]')
      ?.value,
  ).toBe("flatpak");
  expect(button(container, "导出清单").disabled).toBe(true);
  await click(button(container, "重置筛选"));
  expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
});

it("distinguishes unavailable APT metadata from an empty update list", async () => {
  const { container, press } = await show([
    { manager: "apt", kind: "updates", error: "offline index unavailable" },
  ]);
  await press("可更新");
  expect(container.textContent).toContain("无法获取 APT 更新信息");
  expect(button(container, "导出清单").disabled).toBe(true);
  await press("1 项来源读取异常");
  expect(container.textContent).toContain("offline index unavailable");
});

it("loads APT details on demand, follows installed dependencies and reveals a file after returning", async () => {
  const { container, app, press } = await show();
  rpc.mockResolvedValue({
    dependencies: ["libaudio"],
    reverse_dependencies: ["player"],
    files: ["/bin/applet"],
    file_count: 1,
    truncated: false,
  });
  await click(container.querySelector("tbody tr"));
  expect(rpc).toHaveBeenCalledTimes(1);
  await press("依赖关系");
  expect(rpc).toHaveBeenCalledWith("package_details", {
    manager: "apt",
    name: "applet",
  });
  expect(button(container, "player").disabled).toBe(true);
  await click(button(container.querySelector("aside")!, "libaudio"));
  expect(container.querySelector("aside header")?.textContent).toContain(
    "libaudio",
  );
  await press("返回上一个软件包");
  expect(container.querySelector("aside header")?.textContent).toContain(
    "applet",
  );
  await press("安装文件");
  await press("/bin/applet");
  expect(app.revealFile).toHaveBeenCalledWith("/bin/applet");
});

it("measures a cache only on demand and flags incomplete totals", async () => {
  const { container, app, press } = await show();
  await press("软件缓存");
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValueOnce({ id: "size" }).mockResolvedValueOnce([
    {
      id: "size",
      status: "done",
      result: { files: 2, size: 128, errors: 1 },
    },
  ]);
  await press("统计大小");
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "folder_size",
    args: { path },
  });
  expect(container.textContent).toContain("128 B");
  expect(container.textContent).toContain("部分统计");
  await press("打开文件夹");
  expect(app.openTab).toHaveBeenCalledWith(path);
});

it("exports checked packages first and falls back to all filtered rows", async () => {
  const { container, press } = await show();
  await input(container.querySelector("input[type=search]")!, "apt");
  await click(container.querySelector("tbody input"));
  await press("导出清单");
  expect(container.textContent).toContain("导出已勾选的 1 项");
  await click(container.querySelector(".pkg-export .modal-content button"));
  expect(rpc).toHaveBeenCalledWith("create_text", {
    directory: "/output",
    name: expect.stringMatching(/\.csv$/),
    text: packageCSV([applet]),
  });
  await press("取消全选");
  await press("导出清单");
  expect(container.textContent).toContain("导出当前筛选的全部 2 项");
  await click(
    container.querySelector(".pkg-export .modal-content button:last-child"),
  );
  expect(rpc).toHaveBeenCalledWith("create_text", {
    directory: "/output",
    name: expect.stringMatching(/\.sh$/),
    text: expect.stringMatching(/\ninstall applet\n$/),
  });
});

it("keeps the reviewed package export stable across a background refresh", async () => {
  installViewDOM();
  const initial = { items, managers: ["apt", "snap"], errors: [], caches: [] };
  rpc
    .mockReset()
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({
      ...initial,
      items: [{ ...applet, update_version: "3" }, current],
    });
  const memory = new ViewMemory();
  const app = appContext({ pickFiles: vi.fn(async () => ["/output"]) });
  const ui = await mount(providers(memory, <Packages />, app));
  await click(ui.container.querySelector("tbody input"));
  await click(button(ui.container, "导出清单"));
  await ui.render(providers(memory, <Packages />, { ...app, refresh: 1 }));
  await click(ui.container.querySelector(".pkg-export .modal-content button"));
  expect(rpc).toHaveBeenCalledWith(
    "create_text",
    expect.objectContaining({
      text: packageCSV([applet]),
    }),
  );
  expect(ui.container.querySelector("tbody input:checked")).toBeNull();
});

it("escapes spreadsheet cells and excludes dependencies, residuals, old revisions and duplicate or unsafe commands", () => {
  expect(packageCSV([{ ...applet, description: ' =SUM("a",1)' }])).toContain(
    '"\' =SUM(""a"",1)"\r\n',
  );
  expect(
    installCommands([
      ...items,
      applet,
      { ...applet, install_command: "first\nsecond" },
    ]),
  ).toEqual(["install applet", "install browser"]);
});
