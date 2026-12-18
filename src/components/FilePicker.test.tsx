// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { FilePicker } from "./FilePicker";
import { request } from "../api";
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
import { ViewMemory } from "../lib/view-memory";
vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});
const file = (name: string) => ({
  path: `/demo/${name}`,
  name,
  kind: "text",
  is_dir: false,
  is_symlink: false,
  size: 1,
});
it("loads later files from a scoped page and permits selecting the result", async () => {
  const done = vi.fn();
  vi.mocked(request).mockImplementation(
    async (_op, args) =>
      ({
        path: "/demo",
        entries: [file(args?.offset ? "late.theme.json" : "a.txt")],
        total: 2,
        snapshot: "picker",
        next_offset: args?.offset ? 2 : 1,
      }) as any,
  );
  const ui = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple={false} done={done} />,
    ),
  );
  expect(button(ui.container, "选择文件").disabled).toBe(true);
  await click(button(ui.container, "载入更多"));
  const row = [...ui.container.querySelectorAll('[role="option"]')].find((v) =>
    v.textContent?.includes("late.theme.json"),
  )!;
  await click(row, "dblclick");
  expect(done).toHaveBeenCalledWith(["/demo/late.theme.json"]);
  expect(request).toHaveBeenCalledWith(
    "list_directory",
    expect.objectContaining({ snapshot: "picker", offset: 1, paged: true }),
  );
});
it("accepts an explicit file path even when the file is outside the visible page", async () => {
  const done = vi.fn();
  vi.mocked(request).mockImplementation(async (op) =>
    op === "file_info"
      ? (file("SHA256SUMS") as any)
      : ({ path: "/demo", entries: [], total: 0 } as any),
  );
  const ui = await mount(
    providers(
      new ViewMemory(),
      <FilePicker initial="/demo" filesOnly multiple={false} done={done} />,
      appContext(),
    ),
  );
  await input(
    ui.container.querySelector('input[name="path"]')!,
    "/demo/SHA256SUMS",
  );
  await act(async () => {
    ui.container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
  expect(done).toHaveBeenCalledWith(["/demo/SHA256SUMS"]);
});
