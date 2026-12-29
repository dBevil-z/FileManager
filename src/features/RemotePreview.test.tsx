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
  settle,
} from "../test/view-ui";
import { RemoteDocument } from "./RemoteDocument";
import { RemotePreview } from "./RemotePreview";

vi.mock("../api", () => ({
  native: true,
  mediaUrl: (id: string) => `filemanager-media://localhost/${id}`,
  request: vi.fn(),
  errorText: String,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("prioritizes the visible page after a fast scroll and retries only the failed page", async () => {
  installViewDOM();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(34290);
  const pages: number[] = [];
  let resume!: () => void;
  vi.mocked(request).mockImplementation(async (op, args) => {
    expect(op).toBe("remote_preview_page");
    expect(args?.token).toBe("doc");
    const page = Number(args?.page);
    if (page === 20 && !pages.includes(page)) {
      pages.push(page);
      throw new Error("Page unavailable");
    }
    pages.push(page);
    if (page === 2)
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
    return { inline: String(page) };
  });
  const ui = await mount(
    <RemoteDocument
      first={{ token: "doc", inline: "1", metadata: { Pages: 30 } }}
    />,
  );
  const box = ui.container.querySelector<HTMLElement>(".pdf-page-content")!;
  const start = 19 * (Math.round(800 * Math.SQRT2) + 12);
  await act(async () => {
    box.scrollTop = start + 450;
    box.dispatchEvent(new Event("scroll"));
  });
  expect(pages).toEqual([2]);
  await act(async () => resume());
  await settle();
  expect(pages).toEqual([2, 20, 19, 21]);
  expect(box.textContent).toContain("Page unavailable");
  await click(button(box, "重新尝试"));
  expect(pages).toEqual([2, 20, 19, 21, 20]);
  expect(box.querySelectorAll("img")).toHaveLength(3);
  const image = box.querySelector('img[alt="第 20 页"]')!;
  expect(image.getAttribute("src")).toBe("20");
  Object.defineProperties(image, {
    naturalWidth: { value: 800 },
    naturalHeight: { value: 600 },
  });
  await act(async () => {
    image.dispatchEvent(new Event("load"));
  });
  expect(box.scrollTop).toBe(start);
});

it("assembles native media ranges and releases the temporary file and playback URL", async () => {
  installViewDOM();
  const memory = new ViewMemory();
  vi.mocked(request).mockImplementation(async (op, args) =>
    op === "remote_preview"
      ? { kind: "video", bytes: 5, media: "media-id", token: args?.token }
      : {},
  );
  const ranges: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    ranges.push((options.headers as Record<string, string>).Range);
    return {
      status: 206,
      blob: async () =>
        new Blob([ranges.length === 1 ? "abc" : "de"], { type: "video/mp4" }),
    };
  });
  const createObjectURL = vi.fn(() => "blob:video");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  const ui = await mount(
    providers(
      memory,
      <RemotePreview
        conn={{ id: "alpha", revision: 1 }}
        entry={{
          name: "movie.mp4",
          path: "movie.mp4",
          is_dir: false,
          size: null,
          modified: null,
        }}
        close={vi.fn()}
      />,
    ),
  );
  expect(ranges).toEqual(["bytes=0-", "bytes=3-"]);
  expect(createObjectURL).toHaveBeenCalledWith(
    expect.objectContaining({ size: 5, type: "video/mp4" }),
  );
  expect(ui.container.querySelector("video")?.src).toBe("blob:video");
  expect(request).toHaveBeenCalledWith("remote_preview_close", {
    token: expect.any(String),
  });
  expect(revokeObjectURL).not.toHaveBeenCalled();
  await ui.unmount();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:video");
  memory.dispose();
});
