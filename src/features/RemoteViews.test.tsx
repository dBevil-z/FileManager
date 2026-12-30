// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  button,
  click,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { RemoteBrowser } from "./RemoteBrowser";
import type { Listing, Profile } from "./RemoteStorage";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  errorText: String,
}));

const rpc = vi.mocked(request);

async function browse(provider: Profile["config"]["provider"]) {
  installViewDOM();
  const profile: Profile = {
    id: provider.kind,
    revision: 1,
    remember: false,
    needs_secret: false,
    config: {
      label: provider.kind,
      endpoint:
        provider.kind === "webdav"
          ? "http://127.0.0.1:19798/dav"
          : "https://example.com",
      provider,
      root: "",
      read_only: true,
    },
  };
  rpc.mockReset().mockImplementation(async (op, args = {}) => {
    if (op === "remote_preview")
      return { kind: "text", text: { text: "hello" } };
    if (op === "remote_bucket_usage") return { used: 0, total: null };
    if (op !== "remote_list") throw new Error(op);
    const path = String(args.path);
    const items =
      provider.kind !== "webdav" && !args.bucket
        ? { assets: "bucket", photos: "bucket" }
        : path
          ? { [path.slice(0, -1) + ".txt"]: "text" }
          : { projects: "folder", work: "folder", "report.pdf": "pdf" };
    return {
      entries: Object.entries(items).map(([name, kind]) => {
        const is_dir = kind === "folder" || kind === "bucket";
        return {
          name,
          kind,
          is_dir,
          path: path + name + (is_dir ? "/" : ""),
          size: is_dir ? null : 25,
          modified: null,
        };
      }),
      skipped: 0,
      truncated: false,
      next_cursor: null,
    } satisfies Listing;
  });
  const memory = new ViewMemory();
  const ui = await mount(
    providers(memory, <RemoteBrowser profile={profile} />),
  );
  return { ...ui, memory };
}

afterEach(() => vi.unstubAllGlobals());

it("keeps WebDAV selection and read-only restrictions across views and browses siblings in columns", async () => {
  const { container, unmount, memory } = await browse({
    kind: "webdav",
    service: "clouddrive2",
    user: "demo",
  });
  expect(button(container, "列表视图").getAttribute("aria-pressed")).toBe(
    "true",
  );
  const selection = () =>
    container.querySelector<HTMLInputElement>(
      '[aria-label="选择 report.pdf"]',
    )!;
  await click(selection());
  for (const [label, selector] of [
    ["图标视图", ".remote-grid"],
    ["分栏视图", ".remote-columns"],
  ]) {
    await click(button(container, label));
    expect(button(container, label).getAttribute("aria-pressed")).toBe("true");
    const area = container.querySelector(selector)!;
    expect(
      button(area, "report.pdf").querySelector(".document-icon"),
    ).toBeTruthy();
    expect(
      button(area, "projects").querySelector(".glass-folder"),
    ).toBeTruthy();
    expect(selection().checked).toBe(true);
    expect(container.textContent).not.toContain("上传文件");
    const tools = button(area, "操作 · report.pdf");
    await click(tools);
    const menu = document.body.querySelector('[role="menu"]')!;
    expect(button(menu, "下载文件")).toBeTruthy();
    expect(menu.textContent).not.toContain("永久删除");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.activeElement).toBe(tools);
  }
  expect(rpc.mock.calls.map(([op]) => op)).toEqual(["remote_list"]);
  const columns = () => container.querySelector(".remote-columns")!;
  const projects = button(columns(), "projects");
  await act(async () => {
    projects.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await click(projects);
  expect(document.activeElement).toBe(
    columns().querySelector(".remote-current-column"),
  );
  expect(columns().textContent).toContain("projects.txt");
  await click(button(columns(), "work"));
  expect(columns().textContent).not.toContain("projects.txt");
  await click(button(columns(), "work.txt"));
  expect(rpc).toHaveBeenCalledWith(
    "remote_preview",
    expect.objectContaining({ path: "work/work.txt" }),
  );
  await click(button(container.querySelector(".remote-preview")!, "关闭"));
  await click(button(container, "列表视图"));
  expect(container.querySelector(".remote-table")?.textContent).toContain(
    "work.txt",
  );
  expect(
    container.querySelector(".remote-breadcrumbs [aria-current]")?.textContent,
  ).toBe("work");
  await unmount();
  memory.dispose();
});

it.each(["minio", "s3"] as const)(
  "keeps the chosen layout when switching %s buckets",
  async (kind) => {
    const { container, unmount, memory } = await browse(
      kind === "minio"
        ? { kind, bucket: "", region: "", user: "demo" }
        : {
            kind,
            bucket: "",
            region: "",
            access_key: "demo",
            virtual_host: false,
          },
    );
    expect(container.querySelector(".remote-buckets-table")).toBeTruthy();
    await click(button(container, "图标视图"));
    await click(button(container.querySelector(".remote-grid")!, "assets"));
    await click(button(container.querySelector(".remote-grid")!, "work"));
    expect(rpc).toHaveBeenCalledWith(
      "remote_list",
      expect.objectContaining({ bucket: "assets", path: "work/" }),
    );
    await click(button(container, "所有 Bucket"));
    expect(button(container, "图标视图").getAttribute("aria-pressed")).toBe(
      "true",
    );
    await click(button(container, "分栏视图"));
    await click(button(container.querySelector(".remote-columns")!, "photos"));
    expect(button(container, "分栏视图").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(rpc).toHaveBeenCalledWith(
      "remote_list",
      expect.objectContaining({ bucket: "photos", path: "" }),
    );
    expect(container.querySelector(".remote-columns")?.textContent).toContain(
      "report.pdf",
    );
    await unmount();
    memory.dispose();
  },
);
