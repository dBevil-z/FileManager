// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { CatalogBackup } from "./CatalogBackup";
import { request } from "../api";
import { exportBackup } from "../lib/catalog-backup";
import { ViewMemory } from "../lib/view-memory";
import { emptyCatalog } from "../types";
import {
  appContext,
  button,
  click,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
vi.mock("../api", () => ({
  request: vi.fn(),
  errorText: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});
const incoming = {
  ...emptyCatalog,
  favourites: [{ id: "imported", name: "Projects", path: "/projects" }],
};

it("previews valid data before merging and preserves existing catalog sections", async () => {
  vi.mocked(request).mockResolvedValue({ text: exportBackup(incoming) });
  const app = appContext({
    catalog: { ...emptyCatalog, holding: ["/keep"] },
    pickFiles: vi.fn(async () => ["/backup.json"]),
  });
  const ui = await mount(providers(new ViewMemory(), <CatalogBackup />, app));
  await click(button(ui.container, "导入工作资料"));
  expect(ui.container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(ui.container.textContent).toContain("新增 1 项");
  expect(app.updateCatalog).not.toHaveBeenCalled();
  await click(button(ui.container, "合并资料"));
  expect(app.updateCatalog).toHaveBeenCalledOnce();
  const change = vi.mocked(app.updateCatalog).mock.calls[0][0];
  const result = change(app.catalog);
  expect(result.favourites[0].path).toBe("/projects");
  expect(result.holding).toEqual(["/keep"]);
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("exports only work data and uses the non-overwriting text creation API", async () => {
  vi.mocked(request).mockResolvedValue({});
  const app = appContext({
    catalog: { ...incoming, holding: ["/private"] },
    pickFiles: vi.fn(async () => ["/exports"]),
  });
  const ui = await mount(providers(new ViewMemory(), <CatalogBackup />, app));
  await click(button(ui.container, "导出工作资料"));
  expect(request).toHaveBeenCalledWith("create_text", {
    directory: "/exports",
    name: expect.stringMatching(/^FileManager-catalog-.*\.json$/),
    text: expect.any(String),
  });
  const text = vi.mocked(request).mock.calls[0][1]?.text as string;
  expect(text).not.toContain("/private");
  expect(JSON.parse(text).data.favourites[0].path).toBe("/projects");
});

it("rejects invalid imports and keeps a failed merge available to retry", async () => {
  const app = appContext({
    pickFiles: vi.fn(async () => ["/backup.json"]),
    updateCatalog: vi.fn(async () => {
      throw new Error("Storage full");
    }),
  });
  vi.mocked(request)
    .mockResolvedValueOnce({ text: "{}" })
    .mockResolvedValueOnce({ text: exportBackup(incoming) });
  const ui = await mount(providers(new ViewMemory(), <CatalogBackup />, app));
  await click(button(ui.container, "导入工作资料"));
  expect(app.notify).toHaveBeenCalledWith("备份字段格式无效", true);
  expect(app.updateCatalog).not.toHaveBeenCalled();
  await click(button(ui.container, "导入工作资料"));
  await click(button(ui.container, "合并资料"));
  expect(ui.container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button(ui.container, "合并资料").disabled).toBe(false);
  expect(app.notify).toHaveBeenCalledWith("Storage full", true);
});
