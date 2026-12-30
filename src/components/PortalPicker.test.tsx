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
import { PortalPicker, type PortalRequest } from "./PortalPicker";

vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  vi.mocked(request).mockReset();
});

async function open(options: Partial<PortalRequest> = {}) {
  const entries = [
    "work",
    "report1.txt",
    "banner.JPG",
    "file.json",
    "link.txt",
  ].map((name) => ({
    name,
    path: "/docs/" + name,
    extension: name.split(".").at(-1)?.toLowerCase(),
    is_dir: name === "work",
    is_symlink: name === "link.txt",
    kind: name === "work" ? "folder" : name === "banner.JPG" ? "image" : "text",
    size: 1,
  }));
  vi.mocked(request).mockImplementation(async (op, args) => {
    const entry = entries.find((e) => e.path === (args?.text ?? args?.path));
    if (op === "path_complete") return { exists: !!entry };
    if (op === "file_info") return entry;
    if (op !== "list_directory") throw new Error("Unexpected write");
    return { path: args?.path, entries, total: entries.length, writable: true };
  });
  const done = vi.fn(),
    app = appContext();
  const props = {
    appId: "org.demo.App",
    title: "Load <img>",
    directory: false,
    multiple: false,
    save: false,
    initial: "/docs",
    ...options,
  };
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <PortalPicker request={props} done={done} />,
      app,
    ),
  );
  function row(name: string) {
    return container.querySelector<HTMLElement>(
      `[role="option"][title="${name}"]`,
    );
  }
  return { container, done, app, row };
}

it("requires explicit consent, shows the caller as text and preserves the chosen filter", async () => {
  const { container, done, row } = await open({
    accept: "_Upload",
    multiple: true,
    filters: [
      { name: "Text", patterns: [[0, "rep?rt[0-9].[Tt][Xx][Tt]"]] },
      { name: "Images", patterns: [[1, "image/jpeg"]] },
      { name: "All", patterns: [[0, "*"]] },
    ],
    filter: 1,
  });
  expect(container.querySelector("header h2")?.textContent).toContain(
    "org.demo.App",
  );
  expect(container.querySelector("header img")).toBeNull();
  expect(container.querySelector(".picker-resize")).toBeNull();
  expect(row("work")).toBeTruthy();
  expect(row("report1.txt")).toBeNull();
  await click(row("banner.JPG"), "dblclick");
  expect(done).not.toHaveBeenCalled();
  const filter = container.querySelector("select")!;
  async function change(index: number) {
    await act(async () => {
      filter.selectedIndex = index;
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  }
  await change(0);
  expect(row("banner.JPG")).toBeNull();
  expect(row("report1.txt")).toBeTruthy();
  expect(row("link.txt")).toBeNull();
  expect(button(container, "Upload").disabled).toBe(true);
  await change(2);
  await click(row("report1.txt"));
  await click(row("file.json"));
  await click(button(container, "Upload"));
  expect(done).toHaveBeenCalledWith({
    action: "accept",
    paths: ["/docs/report1.txt", "/docs/file.json"],
    filter: 2,
  });
});
it("never returns a file just from double-clicking in an external picker", async () => {
  const { container, done, row } = await open();
  await click(row("report1.txt"), "dblclick");
  expect(done).not.toHaveBeenCalled();
  await click(button(container, "打开"));
  expect(done).toHaveBeenCalledWith({
    action: "accept",
    paths: ["/docs/report1.txt"],
  });
});
it("distinguishes directory selection from cancellation and system picker fallback", async () => {
  const { container, done, row } = await open({ directory: true });
  expect(row("banner.JPG")).toBeNull();
  expect(done).not.toHaveBeenCalled();
  await click(button(container, "选择文件夹"));
  expect(done).toHaveBeenCalledWith({ action: "accept", paths: ["/docs"] });
});
it.each(["kde", "cancel"])("returns no paths for %s", async (action) => {
  const { container, done, row } = await open();
  await click(row("file.json"));
  await click(button(container, action === "kde" ? "使用系统选择器" : "取消"));
  expect(done).toHaveBeenCalledWith({ action });
});
it("blocks unsafe save names, folders and symlinks and rechecks before overwriting", async () => {
  const { container, done, row, app } = await open({
    save: true,
    name: "../payload",
  });
  const name = container.querySelector<HTMLInputElement>(
    ".portal-fields input",
  )!;
  const save = button(container, "保存");
  expect(save.disabled).toBe(true);
  for (const invalid of [
    ".",
    "..",
    "/tmp/escape.txt",
    "a\u202e.txt",
    "文".repeat(86),
  ]) {
    await input(name, invalid);
    expect(save.disabled).toBe(true);
  }
  for (const invalid of ["work", "link.txt"]) {
    await input(name, invalid);
    await click(save);
  }
  expect(app.notify).toHaveBeenCalledWith(
    "请选择普通文件，或使用系统选择器",
    true,
  );
  expect(app.confirm).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  await click(row("report1.txt"));
  expect(name.value).toBe("report1.txt");
  await click(save);
  expect(app.confirm).toHaveBeenCalledWith(
    "替换现有文件？",
    "/docs/report1.txt",
    true,
  );
  expect(done).not.toHaveBeenCalled();
  vi.mocked(app.confirm).mockResolvedValue(true);
  await click(save);
  expect(done).toHaveBeenCalledWith({
    action: "accept",
    paths: ["/docs/report1.txt"],
    overwrite: true,
  });
});
it("uses the active destination folder and leaves creation to the caller", async () => {
  const { container, done, app } = await open({
    save: true,
    name: "new.txt",
    initial: "/",
  });
  await click(button(container, "保存"));
  expect(app.confirm).not.toHaveBeenCalled();
  expect(done).toHaveBeenCalledWith({ action: "accept", paths: ["/new.txt"] });
  expect(vi.mocked(request).mock.calls.map(([operation]) => operation)).toEqual(
    ["list_directory", "path_complete"],
  );
});
