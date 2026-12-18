// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { RecentFolders } from "./RecentFolders";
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
  errorText: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});

it("filters recent directories, pins references, and checks the destination before opening", async () => {
  const app = appContext({ recentFolders: ["/work/projects", "/work/photos"] });
  const close = vi.fn();
  vi.mocked(request).mockResolvedValue({ is_dir: true });
  const ui = await mount(
    providers(new ViewMemory(), <RecentFolders close={close} />, app),
  );
  await input(ui.container.querySelector("input")!, "projects");
  expect(ui.container.querySelectorAll(".workflow-row")).toHaveLength(1);
  await click(button(ui.container, "收藏此目录"));
  const updated = vi.mocked(app.updateCatalog).mock.calls[0][0](app.catalog);
  expect(updated.favourites[0].path).toBe("/work/projects");
  await click(ui.container.querySelector('button[title="/work/projects"]'));
  expect(request).toHaveBeenCalledWith("file_info", { path: "/work/projects" });
  expect(app.navigate).toHaveBeenCalledWith({
    type: "folder",
    path: "/work/projects",
  });
  expect(close).toHaveBeenCalledOnce();
});

it("preserves missing-folder records until removed and requires confirmation to clear history", async () => {
  vi.mocked(request).mockRejectedValue(new Error("Folder missing"));
  const app = appContext({
    recentFolders: ["/missing"],
    confirm: vi.fn(async () => false),
  });
  const close = vi.fn();
  const ui = await mount(
    providers(new ViewMemory(), <RecentFolders close={close} />, app),
  );
  await click(ui.container.querySelector('button[title="/missing"]'));
  expect(app.notify).toHaveBeenCalledWith("Folder missing", true);
  expect(close).not.toHaveBeenCalled();
  await click(button(ui.container, "移除此记录"));
  expect(app.forgetRecentFolder).toHaveBeenCalledWith("/missing");
  await click(button(ui.container, "清空访问记录"));
  expect(app.clearRecentFolders).not.toHaveBeenCalled();
  app.confirm = vi.fn(async () => true);
  await click(button(ui.container, "清空访问记录"));
  expect(app.clearRecentFolders).toHaveBeenCalledOnce();
});

it("does not navigate after the recent-folders dialog is dismissed during a slow check", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(request).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const app = appContext({ recentFolders: ["/slow-mount"] });
  const ui = await mount(
    providers(new ViewMemory(), <RecentFolders close={vi.fn()} />, app),
  );
  await click(ui.container.querySelector('button[title="/slow-mount"]'));
  await ui.unmount();
  await act(async () => finish({ is_dir: true }));
  expect(app.navigate).not.toHaveBeenCalled();
});
