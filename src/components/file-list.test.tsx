// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { FileBrowser } from "./FileBrowser";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  button,
  click,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import type { Entry } from "../types";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const props = {
  path: "/files",
  active: true,
  onNavigate: vi.fn(),
  onActivate: vi.fn(),
  onSelect: vi.fn(),
  showPreview: false,
  togglePreview: vi.fn(),
};
function entry(name: string, size: number | null, parent = props.path): Entry {
  return {
    path: parent + "/" + name,
    name,
    extension: "",
    kind: size === null ? "folder" : "file",
    is_dir: size === null,
    is_symlink: false,
    target_is_dir: false,
    hidden: false,
    size,
    modified: size === null ? 0 : 100 - size,
    created: null,
    accessed: null,
    inode: 1,
    device: 1,
    writable: true,
  };
}
const folder = entry("Project", null);
const small = entry("part2", 2);
const big = entry("part12", 40);
const children = [entry("a", 32, folder.path), entry("b", 11, folder.path)];
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  localStorage.setItem("filemanager-view", "list");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(request).mockImplementation(async (op, args) => {
    if (op !== "list_directory") return {};
    const entries =
      args?.path === folder.path ? children : [big, small, folder];
    return { path: args?.path, entries, total: entries.length, writable: true };
  });
});
afterEach(() => vi.unstubAllGlobals());
const render = (memory = new ViewMemory()) =>
  mount(providers(memory, <FileBrowser {...props} />));
const names = (root: Element) =>
  Array.from(
    root.querySelectorAll<HTMLElement>("[data-path]"),
    (el) => el.dataset.path,
  );

it("sorts naturally in both directions with folders first, retains direction and applies it to branches", async () => {
  const memory = new ViewMemory();
  const ui = await render(memory);
  const root = ui.container;
  expect(names(root)).toEqual([folder.path, small.path, big.path]);
  await click(button(root, "名称"));
  expect(names(root)).toEqual([folder.path, big.path, small.path]);
  await click(button(root, "修改日期"));
  expect(names(root)).toEqual([folder.path, small.path, big.path]);
  await click(button(root, "大小"));
  expect(names(root)).toEqual([folder.path, big.path, small.path]);
  await click(button(root, "展开 Project"));
  await click(button(root, "大小"));
  expect(names(root)).toEqual([
    folder.path,
    children[1].path,
    children[0].path,
    small.path,
    big.path,
  ]);
  await ui.unmount();
  const restored = await render(memory);
  expect(
    restored.container.querySelector(".sort-size")?.getAttribute("aria-sort"),
  ).toBe("ascending");
  expect(names(restored.container)).toEqual([
    folder.path,
    small.path,
    big.path,
  ]);
});

it("checks files without opening, reflects partial selection and excludes descendants from Select All", async () => {
  const { container } = await render();
  const all = container.querySelector<HTMLInputElement>(".list-heading input")!;
  await click(button(container, "展开 Project"));
  await click(container.querySelector('[aria-label="选择 a"]'));
  expect(props.onSelect).toHaveBeenLastCalledWith([children[0]]);
  expect(all.indeterminate).toBe(true);
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "i", ctrlKey: true, bubbles: true }),
    );
  });
  expect(props.onSelect).toHaveBeenLastCalledWith([children[1]]);
  await click(all);
  expect(props.onSelect).toHaveBeenLastCalledWith([folder, small, big]);
  expect(all.checked).toBe(true);
  await click(all);
  expect(props.onSelect).toHaveBeenLastCalledWith([]);
  await click(button(container, "图标视图"));
  await click(container.querySelector('[aria-label="选择 part2"]'));
  await click(container.querySelector('[aria-label="选择 part12"]'));
  expect(props.onSelect).toHaveBeenLastCalledWith([small, big]);
});

it("sorts the displayed child column and its keyboard selection in the same order", async () => {
  const { container } = await render();
  await click(button(container, "名称"));
  await click(button(container, "分栏视图"));
  await click(container.querySelector('[data-path="/files/Project"]'));
  const inner = container.querySelectorAll(".column-list")[1];
  expect(names(inner)).toEqual([children[1].path, children[0].path]);
  await click(inner.querySelector("[data-path]"));
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
  });
  expect(props.onSelect).toHaveBeenLastCalledWith([children[0]]);
});

it.each(["列表视图", "分栏视图"])(
  "keeps double inversion scoped to the same child folder in %s",
  async (label) => {
    const { container } = await render();
    await click(button(container, label));
    if (label === "列表视图") await click(button(container, "展开 Project"));
    else await click(container.querySelector('[data-path="/files/Project"]'));
    for (const child of children) {
      const node = container.querySelector(`[data-path="${child.path}"]`)!;
      await act(async () => {
        node.dispatchEvent(
          new MouseEvent("click", {
            ctrlKey: child === children[1],
            bubbles: true,
          }),
        );
      });
    }
    expect(props.onSelect).toHaveBeenLastCalledWith(children);
    for (const expected of [[], children]) {
      await act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "i",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      expect(props.onSelect).toHaveBeenLastCalledWith(expected);
    }
  },
);
