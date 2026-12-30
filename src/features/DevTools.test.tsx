// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request, desktop } from "../api";
import { setLanguage } from "../i18n";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { Agents } from "./Agents";
import { PluginsPage } from "./Plugins";
vi.mock("../api", () => ({
  request: vi.fn(),
  desktop: vi.fn(async () => {}),
  errorText: String,
}));
const rpc = vi.mocked(request);
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

it("finds config names and Git projects without loading private files, and starts Cursor as an editor", async () => {
  rpc.mockResolvedValueOnce({
    projects: [
      {
        name: "home",
        global: true,
        path: "/home/demo",
        tools: ["Claude"],
        configs: [],
      },
      {
        name: "Demo",
        git: true,
        path: "/repo",
        tools: ["Codex"],
        configs: [
          { path: "/repo/AGENTS.md", name: "AGENTS.md", tool: "Codex" },
        ],
      },
    ],
    apps: [{ id: "cursor" }],
  });
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <Agents />, app),
  );
  const scope = container.querySelector<HTMLSelectElement>("select")!;
  await act(async () => {
    scope.value = "git";
    scope.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(container.querySelectorAll(".agent-entry")).toHaveLength(1);
  await click(button(container, "重置筛选"));
  expect(container.querySelectorAll(".agent-entry")).toHaveLength(2);
  await input(container.querySelector("input")!, "codex Agents.md");
  expect(container.querySelectorAll(".agent-entry")).toHaveLength(1);
  await click(button(container, "打开项目目录"));
  expect(app.openTab).toHaveBeenCalledWith("/repo");
  await click(container.querySelector("button.agent-line"));
  await click(button(container, "Cursor"));
  expect(desktop).toHaveBeenCalledWith(
    "editor",
    expect.objectContaining({ path: "/repo", app: "cursor" }),
  );
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("searches a service by port, copies its URL and retains the stop confirmation", async () => {
  rpc.mockResolvedValueOnce({ projects: [], apps: [] }).mockResolvedValueOnce([
    {
      pid: 44,
      name: "node",
      port: 3010,
      url: "http://localhost:3010",
      cwd: "/test",
      can_stop: true,
    },
    {
      pid: 45,
      name: "node",
      port: 3020,
      url: "http://localhost:3020",
      cwd: "/test",
      can_stop: true,
    },
  ]);
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <Agents />, app),
  );
  await click(button(container, "本地服务"));
  await input(container.querySelector("input")!, "3020");
  expect(container.querySelectorAll(".server-row")).toHaveLength(1);
  await click(button(container, "复制服务地址"));
  expect(app.saveText).toHaveBeenCalledWith("http://localhost:3020");
  await click(button(container, "停止此进程"));
  expect(app.confirm).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("intersects plugin permissions, update status and author search, then requests review without installing", async () => {
  const manifest = {
    name: "Demo",
    id: "official.demo",
    version: "1",
    description: "",
    category: "Tools",
    author: "Bob",
    permissions: ["files:read"],
  };
  rpc
    .mockResolvedValueOnce({
      plugins: [
        {
          manifest,
          installed: true,
          enabled: true,
          update: true,
          available_version: "2",
        },
        {
          manifest: {
            ...manifest,
            id: "local.test",
            name: "Other",
            permissions: ["directories:scan"],
          },
          installed: true,
          enabled: false,
        },
      ],
    })
    .mockResolvedValueOnce({ manifest, sha256: "x", script_bytes: 123 });
  const app = appContext();
  const { container } = await mount(
    providers(new ViewMemory(), <PluginsPage />, app),
  );
  await click(button(container, "读取所选文件"));
  expect(container.querySelectorAll("article")).toHaveLength(1);
  await click(button(container, "已停用"));
  expect(container.querySelector("article")).toBeNull();
  await click(button(container, "可更新"));
  await input(container.querySelector("input")!, "bob demo");
  expect(container.querySelector("article")?.textContent).toContain("v1 → v2");
  await click(button(container, "更新"));
  expect(app.showModal).toHaveBeenCalledOnce();
  expect(rpc.mock.calls).toEqual([
    ["plugins_list"],
    ["plugin_inspect", { builtin: "official.demo" }],
  ]);
});

it("filters undated usage before scaling the chart and preserves real model names", async () => {
  const row = { input: 10, output: 0, cache_read: 0 };
  rpc.mockResolvedValueOnce({ projects: [], apps: [] }).mockResolvedValue({
    totals: { sessions: 1, total: 10, cache_read: 0 },
    days: [
      { ...row, name: "未知日期", input: 100 },
      { ...row, name: "2026-12-01" },
    ],
    models: [
      { ...row, name: "未知模型" },
      { ...row, name: "设置" },
    ],
  });
  setLanguage("en");
  try {
    const { container } = await mount(providers(new ViewMemory(), <Agents />));
    await click(button(container, "Usage"));
    const bars = container.querySelectorAll<HTMLElement>(".usage-chart > div");
    expect(bars).toHaveLength(1);
    expect(bars[0].style.height).toBe("100%");
    expect(container.querySelector("tbody")?.textContent).toContain(
      "Unknown model",
    );
    expect(container.querySelector("tbody")?.textContent).toContain("设置");
  } finally {
    setLanguage("zh-CN");
  }
});

it("keeps masked MCP configuration out of search and permits clearing a project filter with no matching usage", async () => {
  rpc
    .mockResolvedValueOnce({ projects: [], apps: [] })
    .mockResolvedValueOnce({
      items: [
        {
          name: "local",
          path: "/repo/config.toml",
          tool: "Codex",
          project: "demo",
          config: { command: "privatevalue" },
        },
      ],
      errors: [],
    })
    .mockResolvedValue({ totals: { sessions: 0 } });
  const memory = new ViewMemory();
  memory.set("agents:usage:project", "old-project");
  const { container } = await mount(providers(memory, <Agents />));
  await click(button(container, "MCP 服务器"));
  expect(container.querySelector("details")?.open).toBe(false);
  await input(container.querySelector("input")!, "privatevalue");
  expect(container.querySelector("article")).toBeNull();
  await click(button(container, "用量"));
  await click(button(container, "取消项目筛选"));
  expect(rpc).toHaveBeenLastCalledWith(
    "agent_usage",
    expect.objectContaining({ project: "" }),
  );
});
