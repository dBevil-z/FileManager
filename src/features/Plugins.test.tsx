// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { PluginRunner, type PluginItem } from "./Plugins";
import { setLanguage } from "../i18n";
import { installViewDOM, mount, providers } from "../test/view-ui";
import { ViewMemory } from "../lib/view-memory";
vi.mock("../api", () => ({
  request: vi.fn(async () => ({})),
  desktop: vi.fn(),
  errorText: String,
}));
beforeEach(() => {
  installViewDOM();
  setLanguage("en");
});
afterEach(() => {
  setLanguage("zh-CN");
  vi.unstubAllGlobals();
});
it("renders the runner status in English while preserving the user plugin name", async () => {
  const plugin: PluginItem = {
    manifest: {
      schema_version: 1,
      id: "example.demo",
      name: "用户插件",
      version: "1.0.0",
      description: "",
      author: "Demo",
      category: "Tools",
      permissions: ["context:metadata"],
      placements: ["tools"],
      inputs: [],
    },
    official: false,
    installed: true,
    enabled: true,
    update: false,
  };
  const ui = await mount(
    providers(
      new ViewMemory(),
      <PluginRunner
        plugin={plugin}
        directory="/demo"
        selection={[]}
        close={() => {}}
      />,
    ),
  );
  expect(ui.container.textContent).toContain("QuickJS · On demand");
  expect(ui.container.textContent).toContain("用户插件");
  expect(ui.container.textContent).not.toContain("按需运行");
});
