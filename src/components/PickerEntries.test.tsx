// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  button,
  click,
  cleanupUI,
  installViewDOM,
  mount,
  providers,
  settle,
} from "../test/view-ui";
import { FilePicker } from "./FilePicker";

vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));

const initial = "/home/demo/reports";
async function open() {
  const resize = installViewDOM();
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(350);
  vi.mocked(request).mockImplementation(async (_op, args) => {
    const parent = String(args?.path);
    const folders = parent !== initial;
    const entries = Array.from({ length: 1000 }, (_, i) => {
      const name = folders
        ? i === 840
          ? parent === "/home"
            ? "demo"
            : "reports"
          : "folder" + i
        : i + ".txt";
      return {
        name,
        is_dir: folders,
        path: parent + "/" + name,
        kind: folders ? "folder" : "text",
        extension: folders ? "" : "txt",
        size: 1,
      };
    });
    return { path: parent, entries, total: entries.length };
  });
  const done = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <FilePicker filesOnly multiple initial={initial} done={done} />,
    ),
  );
  const panel = () => container.querySelector<HTMLElement>(".picker-files")!;
  return { container, panel, resize, done };
}
afterEach(async () => {
  await cleanupUI();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
async function scroll(el: HTMLElement, top: number) {
  await act(async () => {
    el.scrollTop = top;
    el.dispatchEvent(new Event("scroll"));
  });
  await settle();
}

it("windows file and parent lists, retaining off-screen keyboard focus and the full selection scope", async () => {
  const { container, panel, done } = await open();
  expect(panel().querySelectorAll('[role="option"]').length).toBeLessThan(40);
  const first = panel().querySelector<HTMLElement>('[aria-posinset="1"]')!;
  await act(async () => first.focus());
  await scroll(panel(), 35 * 990);
  expect(panel().querySelector('[title="999.txt"]')).toBeTruthy();
  expect(document.activeElement).toBe(first);
  await act(async () => {
    first.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
  });
  expect(document.activeElement?.getAttribute("title")).toBe("1.txt");
  expect(document.activeElement?.getAttribute("tabindex")).toBe("0");
  await click(button(container, "分栏视图"));
  const columns = container.querySelectorAll<HTMLElement>(
    ".picker-columns .column-list",
  );
  expect(columns).toHaveLength(2);
  for (const column of columns) {
    await scroll(column, 840 * 34);
    expect(column.querySelector('[aria-current="step"]')).toBeTruthy();
    expect(column.querySelectorAll("button").length).toBeLessThan(40);
    const row = column.querySelector<HTMLButtonElement>(
      '[aria-current="step"]',
    )!;
    await act(async () => {
      row.focus();
      row.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(row.nextElementSibling);
    expect(document.activeElement?.getAttribute("tabindex")).toBe("0");
  }
  await click(button(container, "全选可见项"));
  await click(button(container, "选择 1000 项"));
  expect(done.mock.calls[0][0]).toHaveLength(1000);
  expect(done.mock.calls[0][0][999]).toBe(initial + "/999.txt");
});

it("reflows the icon window and its vertical arrow step as the picker is resized", async () => {
  const { container, panel, resize } = await open();
  await click(button(container, "图标视图"));
  const grid = panel();
  for (const columns of [5, 3]) {
    grid.style.gridTemplateColumns = Array(columns).fill("120px").join(" ");
    await act(async () => resize());
    expect(grid.querySelectorAll('[role="option"]').length).toBeLessThan(55);
    const first = grid.querySelector<HTMLElement>('[aria-posinset="1"]')!;
    await act(async () => {
      first.focus();
      first.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    expect(document.activeElement?.getAttribute("title")).toBe(
      columns + ".txt",
    );
  }
  await scroll(grid, 143 * 332);
  expect(grid.querySelector('[title="999.txt"]')).toBeTruthy();
});
