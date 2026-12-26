// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "../api";
import { installViewDOM, mount } from "../test/view-ui";
import { useSearch } from "./useSearch";

vi.mock("../api", () => ({ request: vi.fn(), errorText: String }));

let task: ReturnType<typeof useSearch>;
function Probe() {
  task = useSearch();
  return null;
}
const args = { roots: ["/work"], query: "demo" };
const result = { entries: [], visited: 123, truncated: false };
const api = vi.mocked(request);
beforeEach(() => {
  installViewDOM();
  api.mockReset();
});

it("keeps a newer result when job_start for the previous query finishes late", async () => {
  await mount(<Probe />);
  let start!: (v: object) => void;
  api
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          start = resolve;
        }),
    )
    .mockResolvedValueOnce({ id: "new" })
    .mockResolvedValueOnce([{ id: "new", status: "done", result }])
    .mockResolvedValue({});
  await act(async () => {
    void task.run(args);
    await task.run({ ...args, query: "new", index_only: true });
    start({ id: "old" });
  });
  expect(api).toHaveBeenCalledWith("job_cancel", { id: "old" });
  expect(task.result).toEqual({ ...result, index_only: true });
  expect(task.busy).toBe(false);
});

it("requests only changed partial results and preserves them when stopped", async () => {
  const ui = await mount(<Probe />);
  vi.useFakeTimers();
  try {
    api
      .mockResolvedValueOnce({ id: "a" })
      .mockResolvedValueOnce([
        { id: "a", status: "running", result, result_revision: 2 },
      ])
      .mockResolvedValueOnce([{ id: "a", status: "running" }])
      .mockResolvedValue({});
    await act(async () => {
      void task.run(args);
    });
    expect(task.result?.visited).toBe(123);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(api).toHaveBeenCalledWith("jobs", {
      result_id: "a",
      result_revision: 2,
      consume: true,
      only_requested: true,
    });
    await act(async () => task.cancel());
    expect(task.result?.cancelled).toBe(true);
    expect(api).toHaveBeenCalledWith("job_cancel", { id: "a" });
    await ui.unmount();
    await vi.runAllTimersAsync();
    expect(api).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});
