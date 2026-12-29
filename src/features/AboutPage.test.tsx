// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { AboutPage } from "./About";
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
} from "../test/view-ui";

vi.mock("../api", () => ({
  request: vi.fn(),
  errorText: String,
  native: false,
  desktop: vi.fn(),
}));

it("refreshes resource totals, keeps raw process data out of diagnostics and searches custom shortcuts", async () => {
  installViewDOM();
  const app = appContext();
  app.settings = { ...app.settings, shortcuts: { rename: "Control+R" } };
  vi.mocked(request)
    .mockResolvedValueOnce({ pss: null, rss: 128, processes: 1 })
    .mockResolvedValueOnce({
      pss: 1024,
      rss: 2048,
      processes: 2,
      rows: [{ name: "private" }],
    });
  const { container } = await mount(
    providers(new ViewMemory(), <AboutPage />, app),
  );
  await click(button(container, "复制版本号"));
  expect(app.saveText).toHaveBeenCalledWith(app.boot.version);
  await click(button(container, "刷新资源占用"));
  await click(button(container, "复制诊断信息"));
  const diagnostics = JSON.parse(vi.mocked(app.saveText).mock.calls[1][0]);
  expect(diagnostics).toMatchObject({ pss_bytes: 1024, processes: 2 });
  expect(diagnostics).not.toHaveProperty("rows");
  vi.mocked(request).mockRejectedValueOnce(new Error("No access"));
  await click(button(container, "刷新资源占用"));
  expect(container.textContent).toContain("No access");
  await click(button(container, "复制诊断信息"));
  expect(
    JSON.parse(vi.mocked(app.saveText).mock.calls[2][0]),
  ).not.toHaveProperty("rss_bytes");
  await click(button(container, "使用指南"));
  await input(
    container.querySelector<HTMLInputElement>("input[type=search]")!,
    "ctrl+r",
  );
  expect(container.querySelectorAll("kbd")).toHaveLength(1);
  expect(container.querySelector("kbd")?.textContent).toBe("Control+R");
});
