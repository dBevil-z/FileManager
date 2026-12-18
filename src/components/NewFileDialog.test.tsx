// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { NewFileDialog } from "./NewFileDialog";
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
async function select(node: HTMLSelectElement, value: string) {
  await act(async () => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
it("creates the selected template and reports the entry without opening another application", async () => {
  const app = appContext();
  const close = vi.fn(),
    created = vi.fn();
  const entry = { path: "/files/untitled.json", name: "untitled.json" };
  vi.mocked(request).mockResolvedValue({ entry });
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={close} created={created} />,
      app,
    ),
  );
  await select(ui.container.querySelector("select")!, "json");
  expect(ui.container.querySelector("input")?.value).toBe("untitled.json");
  await click(button(ui.container, "创建"));
  expect(request).toHaveBeenCalledWith("create_text", {
    directory: "/files",
    name: "untitled.json",
    text: "{}\n",
  });
  expect(app.refreshAll).toHaveBeenCalledOnce();
  expect(created).toHaveBeenCalledWith(entry);
  expect(close).toHaveBeenCalledOnce();
  expect(app.open).not.toHaveBeenCalled();
});
it("keeps a custom name on template changes and lets a collision be corrected", async () => {
  vi.mocked(request)
    .mockRejectedValueOnce(new Error("同名文件已存在，请选择其他名称"))
    .mockResolvedValueOnce({ entry: { path: "/files/final.md" } });
  const close = vi.fn();
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={close} created={vi.fn()} />,
    ),
  );
  await input(ui.container.querySelector("input")!, "custom.md");
  await select(ui.container.querySelector("select")!, "md");
  expect(ui.container.querySelector("input")?.value).toBe("custom.md");
  await click(button(ui.container, "创建"));
  expect(close).not.toHaveBeenCalled();
  expect(ui.container.textContent).toContain("同名文件已存在");
  await input(ui.container.querySelector("input")!, "../escape.md");
  expect(button(ui.container, "创建").disabled).toBe(true);
  await input(ui.container.querySelector("input")!, "final.md");
  await click(button(ui.container, "创建"));
  expect(request).toHaveBeenLastCalledWith("create_text", {
    directory: "/files",
    name: "final.md",
    text: "# ",
  });
  expect(close).toHaveBeenCalledOnce();
});
