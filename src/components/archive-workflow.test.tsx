// @vitest-environment jsdom
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FileBrowser } from "./FileBrowser";
import { request } from "../api";
import type { Entry } from "../types";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  cleanupUI,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
const entry = (name: string, directory = false): Entry => ({
  name,
  path: `/files/${name}`,
  extension: name.split(".").at(-1) || "",
  kind: directory ? "folder" : name.endsWith(".zip") ? "archive" : "text",
  is_dir: directory,
  is_symlink: false,
  target_is_dir: false,
  hidden: false,
  size: 8,
  modified: null,
  created: null,
  accessed: null,
  inode: 1,
  device: 1,
  writable: true,
});
const entries = [entry("项目", true), entry("报告.txt"), entry("备份.zip")];
let memory: ViewMemory;
let base: ReturnType<typeof appContext>;
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  memory = new ViewMemory();
  base = appContext();
  rpc.mockReset();
  rpc.mockImplementation(async (op) => {
    if (op === "list_directory")
      return {
        path: "/files",
        display_path: "/files",
        parent: "/",
        entries,
        total: 3,
        warnings: [],
        writable: true,
      } as any;
    if (op === "job_start") return { id: "archive-job" } as any;
    throw new Error(`Unexpected request: ${op}`);
  });
});
afterEach(async () => {
  await cleanupUI();
  memory.dispose();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
function Harness() {
  const [modal, setModal] = useState<ReactNode>(null);
  return providers(
    memory,
    <>
      <FileBrowser
        path="/files"
        active
        onNavigate={() => {}}
        onActivate={() => {}}
        onSelect={() => {}}
        showPreview={false}
        togglePreview={() => {}}
      />
      {modal}
    </>,
    { ...base, showModal: setModal },
  );
}
function file(container: HTMLElement, name: string) {
  return [...container.querySelectorAll('[role="option"]')].find((node) =>
    node.textContent?.includes(name),
  )!;
}

it("compresses the right-clicked folder with a chosen name through the job queue", async () => {
  const ui = await mount(<Harness />);
  await click(file(ui.container, "项目"), "contextmenu");
  await click(button(ui.container, "压缩…"));
  const dialog = ui.container.querySelector('[role="dialog"]')!;
  await input(
    dialog.querySelector<HTMLInputElement>('input[name="archive-name"]')!,
    "项目归档.zip",
  );
  await click(button(dialog, "开始压缩"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "archive_compress",
    args: {
      paths: ["/files/项目"],
      destination: "/files",
      name: "项目归档.zip",
      format: "zip",
    },
  });
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("extracts an archive into a named folder and keeps failed submissions editable", async () => {
  const ui = await mount(<Harness />);
  await click(file(ui.container, "备份.zip"), "contextmenu");
  await click(button(ui.container, "解压…"));
  const dialog = ui.container.querySelector('[role="dialog"]')!;
  expect(
    dialog.querySelector<HTMLInputElement>('input[name="archive-name"]')?.value,
  ).toBe("备份");
  rpc.mockImplementationOnce(async () => {
    throw new Error("队列已满");
  });
  await click(button(dialog, "开始解压"));
  expect(dialog.textContent).toContain("队列已满");
  await click(button(dialog, "开始解压"));
  expect(rpc).toHaveBeenLastCalledWith("job_start", {
    op: "archive_extract",
    args: { path: "/files/备份.zip", destination: "/files", name: "备份" },
  });
  expect(ui.container.querySelector('[role="dialog"]')).toBeNull();
});

it("does not offer extraction for an ordinary file", async () => {
  const ui = await mount(<Harness />);
  await click(file(ui.container, "报告.txt"), "contextmenu");
  expect(ui.container.querySelector('[role="menu"]')?.textContent).toContain(
    "压缩…",
  );
  expect(
    ui.container.querySelector('[role="menu"]')?.textContent,
  ).not.toContain("解压…");
});
