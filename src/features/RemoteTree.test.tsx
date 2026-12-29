// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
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
const conn = { id: "minio", revision: 3, bucket: "docs" };
const profile: Profile = {
  ...conn,
  remember: false,
  needs_secret: false,
  config: {
    label: "minio",
    endpoint: "http://localhost:9000",
    root: "",
    read_only: true,
    provider: { kind: "minio", bucket: "", region: "", user: "demo" },
  },
};

function page(
  path: string,
  names: string[],
  cursor: string | null = null,
): Listing {
  return {
    entries: names.map((name) => ({
      name: name.replace(/\/$/, ""),
      path: path + name,
      is_dir: name.endsWith("/"),
      size: name.endsWith("/") ? null : 20,
      modified: null,
    })),
    skipped: 0,
    truncated: Boolean(cursor),
    next_cursor: cursor,
  };
}

async function open(
  list: (path: string, cursor?: string) => Listing | Promise<Listing>,
  writable = false,
) {
  installViewDOM();
  rpc.mockReset().mockImplementation(async (op, args = {}) => {
    if (op === "remote_list") {
      if (!args.bucket) return page("", ["docs/"]);
      if (!args.path) return page("", ["work/", "notes.txt"]);
      return list(String(args.path), args.cursor as string | undefined);
    }
    if (op === "remote_bucket_usage")
      return {
        used: 3072,
        total: 4096,
        partial: false,
        prefix: false,
        reported: true,
      };
    if (op === "remote_preview")
      return { kind: "text", text: { text: "preview" } };
    if (op === "job_start") return { id: "task" };
    return {};
  });
  const memory = new ViewMemory();
  const app = appContext({
    pickFiles: vi.fn(async () => ["/tmp/output"]),
    confirm: vi.fn(async () => true),
  });
  const ui = await mount(
    providers(
      memory,
      <RemoteBrowser
        profile={{
          ...profile,
          config: { ...profile.config, read_only: !writable },
        }}
      />,
      app,
    ),
  );
  await click(button(ui.container, "docs"));
  return { box: ui.container, memory, app };
}

afterEach(() => vi.unstubAllGlobals());

it("expands lazily with independent child pages and uses full paths for nested operations", async () => {
  const { box, memory } = await open((path, cursor) =>
    path === "work/"
      ? page(path, ["inner/"])
      : cursor
        ? page(path, ["next.txt"], "cursor-2")
        : page(path, ["notes.txt"], "cursor-1"),
  );
  expect(rpc.mock.calls.filter(([op]) => op === "remote_list")).toHaveLength(2);
  await click(button(box, "展开 work"));
  expect(
    box
      .querySelector('[aria-label="收起 work"]')
      ?.getAttribute("aria-expanded"),
  ).toBe("true");
  expect(box.querySelector('[title="work/inner/notes.txt"]')).toBeNull();
  await click(button(box, "展开 inner"));
  expect(
    box.querySelector(".remote-breadcrumbs [aria-current]")?.textContent,
  ).toBe("起始目录");
  expect(box.querySelector('[aria-label="删除 notes.txt"]')).toBeNull();
  await click(box.querySelector('[title="work/inner/notes.txt"]'));
  expect(rpc).toHaveBeenCalledWith("remote_preview", {
    ...conn,
    path: "work/inner/notes.txt",
    token: expect.any(String),
  });
  await click(button(box.querySelector(".remote-preview")!, "关闭"));
  await click(button(box.querySelector(".remote-tree-status")!, "下一页"));
  expect(rpc).toHaveBeenCalledWith("remote_list", {
    ...conn,
    path: "work/inner/",
    cursor: "cursor-1",
    page_size: 100,
  });
  await click(box.querySelector('[aria-label="选择 next.txt"]'));
  await click(button(box, "下载所选"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "remote_transfer",
    args: {
      ...conn,
      direction: "download",
      paths: ["work/inner/next.txt"],
      local_dir: "/tmp/output",
    },
  });
  await click(button(box, "收起 work"));
  expect(box.textContent).not.toContain("next.txt");
  expect(rpc).toHaveBeenCalledWith("remote_list_close", {
    id: conn.id,
    cursor: "cursor-2",
  });
  expect(JSON.stringify(memory.snapshot())).not.toContain("cursor-");
});

it("closes late child cursors after refresh, retries inline and navigates by folder name", async () => {
  let finish!: (listing: Listing) => void;
  let calls = 0;
  const { box } = await open(async (path) => {
    if (!calls++)
      return new Promise<Listing>((resolve) => {
        finish = resolve;
      });
    if (calls === 2) throw new Error("busy");
    return page(path, []);
  });
  await click(button(box, "展开 work"));
  await click(button(box, "刷新"));
  await act(async () => finish(page("work/", ["late.txt"], "abandoned")));
  expect(rpc).toHaveBeenCalledWith("remote_list_close", {
    id: conn.id,
    cursor: "abandoned",
  });
  expect(box.textContent).not.toContain("late.txt");
  await click(button(box, "展开 work"));
  await click(button(box, "重新尝试"));
  expect(box.textContent).toContain("此目录为空");
  await click(button(box, "work"));
  expect(
    box.querySelector(".remote-breadcrumbs [aria-current]")?.textContent,
  ).toBe("work");
});

it("confirms nested deletion with its full destination and keeps same-name siblings", async () => {
  const { box, app } = await open((path) => page(path, ["notes.txt"]), true);
  await click(button(box, "展开 work"));
  const row = box.querySelector('[title="work/notes.txt"]')!.closest("tr")!;
  await click(row.querySelector("input"));
  await click(button(row, "删除 notes.txt"));
  expect(app.confirm).toHaveBeenCalledWith(
    expect.any(String),
    expect.stringContaining("work/notes.txt"),
    true,
  );
  expect(rpc).toHaveBeenCalledWith("remote_delete", {
    ...conn,
    path: "work/notes.txt",
  });
  expect(box.querySelector('[title="notes.txt"]')).not.toBeNull();
  expect(box.textContent).toContain("已选择 0 项");
});

it("keeps the selected bucket's quota across folder changes and rechecks it on refresh", async () => {
  const { box, memory } = await open((path) => page(path, ["inner.txt"]));
  const reads = () =>
    rpc.mock.calls.filter(([op]) => op === "remote_bucket_usage");
  expect(reads()).toEqual([["remote_bucket_usage", conn]]);
  expect(box.querySelector(".usage-disk")?.textContent).toContain(
    "Bucket 已用 3 KB / 4 KB",
  );
  expect(box.querySelector("progress")?.value).toBe(75);
  await click(button(box, "work"));
  expect(box.querySelector(".usage-folder")?.textContent).toContain("20 B");
  expect(box.querySelector(".usage-disk")?.textContent).toContain(
    "3 KB / 4 KB",
  );
  expect(reads()).toHaveLength(1);
  await click(button(box.querySelector(".remote-toolbar")!, "刷新"));
  expect(reads()).toHaveLength(2);
  await click(button(box, "所有 Bucket"));
  expect(box.querySelector(".usage-disk")).toBeNull();
  memory.dispose();
});
