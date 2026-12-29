// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { button, click, installViewDOM, mount } from "../test/view-ui";
import { DirectoryUsage, MinioBucketUsage } from "./DirectoryUsage";

vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));
const rpc = vi.mocked(request);
beforeEach(() => {
  installViewDOM();
  rpc.mockReset();
});

it("counts hard-linked bytes once and computes the full directory only on request", async () => {
  const disk = { used: 512, total: 2048, free: 1024 };
  rpc.mockImplementation(async (op) => {
    if (op === "directory_usage") return { disk };
    if (op === "job_start") return { id: "j" };
    if (op === "jobs")
      return [
        {
          id: "j",
          status: "done",
          result: {
            size: 3072,
            files: 4,
            folders: 2,
            truncated: false,
            errors: 0,
          },
        },
      ];
    throw new Error(op);
  });
  const file = { is_dir: false, device: 1, inode: 2, size: 512 };
  const { container } = await mount(
    <DirectoryUsage
      path="/work"
      partial={true}
      entries={[
        file,
        file,
        { ...file, device: 2 },
        { is_dir: true, size: null },
      ]}
    />,
  );
  expect(rpc.mock.calls).toEqual([["directory_usage", { path: "/work" }]]);
  expect(container.textContent).toContain("已载入文件 1 KB");
  expect(container.querySelector("progress")?.value).toBe(25);
  expect(container.textContent).toContain("可用 1 KB");
  await click(button(container, "含子目录统计"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "directory_usage",
    args: { path: "/work", recursive: true },
  });
  expect(container.textContent).toContain("目录（含子目录） 3 KB");
});

it("does not estimate a bucket capacity, and marks unknown sizes and interrupted scans", async () => {
  const conn = { id: "r", revision: 2, bucket: "test" };
  rpc.mockImplementation(async (op) =>
    op === "job_start"
      ? { id: "j" }
      : [
          {
            id: "j",
            status: "done",
            result: {
              size: 30,
              files: 1,
              folders: 2,
              truncated: true,
              errors: 1,
            },
          },
        ],
  );
  const { container } = await mount(
    <DirectoryUsage
      conn={conn}
      path="nested/"
      partial
      entries={[
        { is_dir: false, size: 10 },
        { is_dir: false, size: null },
      ]}
    />,
  );
  expect(rpc).not.toHaveBeenCalled();
  expect(container.textContent).toContain("远端未提供容量");
  expect(container.textContent).toContain("本页文件 至少 10 B");
  await click(button(container, "含子目录统计"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "remote_usage",
    args: { ...conn, path: "nested/", recursive: true },
  });
  expect(container.textContent).toContain("目录（部分） 30 B");
});

it("checks SFTP space for the requested path and cancels a late scan on navigation", async () => {
  let finish!: (job: { id: string }) => void;
  rpc.mockImplementation(async (op) => {
    if (op === "remote_usage")
      return { disk: { total: 200, used: 100, free: 75 } };
    if (op === "job_start")
      return new Promise((resolve) => {
        finish = resolve;
      });
    return {};
  });
  const conn = { id: "s", revision: 1 };
  const ui = await mount(
    <DirectoryUsage
      conn={conn}
      supportsCapacity
      path="d/"
      partial={false}
      entries={[]}
    />,
  );
  expect(rpc).toHaveBeenCalledWith("remote_usage", { ...conn, path: "d/" });
  expect(ui.container.textContent).toContain("可用 75 B");
  await click(button(ui.container, "含子目录统计"));
  await ui.unmount();
  finish({ id: "j" });
  await vi.waitFor(() =>
    expect(rpc).toHaveBeenCalledWith("job_cancel", { id: "j" }),
  );
});

it("shows only a lower bound until a paged MinIO fallback completes, never inventing a quota", async () => {
  const conn = { id: "fixed", revision: 2 };
  const first = {
    used: 1024,
    total: null,
    partial: true,
    prefix: true,
    reported: false,
  };
  rpc.mockImplementation(async (op) => {
    if (op === "remote_bucket_usage") return first;
    if (op === "job_start") return { id: "bucket" };
    return [
      {
        id: "bucket",
        status: "done",
        result: { ...first, partial: false, used: 4096 },
      },
    ];
  });
  const { container } = await mount(<MinioBucketUsage conn={conn} />);
  expect(rpc.mock.calls).toEqual([["remote_bucket_usage", conn]]);
  expect(container.textContent).toContain("起始目录已用 至少 1 KB");
  await click(button(container, "继续统计"));
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "remote_bucket_usage",
    args: { ...conn, full: true },
  });
  expect(container.textContent).toBe("起始目录已用 4 KB");
  expect(container.querySelector("progress")).toBeNull();
});
