// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FileIcon, GlassFolder, RemoteFileIcon } from "./FileIcon";
import { desktop, request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import type { Entry } from "../types";
import { installViewDOM, mount, providers, settle } from "../test/view-ui";
vi.mock("../api", () => ({
  native: true,
  desktop: vi.fn(),
  request: vi.fn(),
  mediaUrl: String,
}));
const entry = {
  path: "/tmp/app.desktop",
  name: "app.desktop",
  extension: "desktop",
  kind: "text",
  modified: 1,
  size: 100,
  is_dir: false,
} as Entry;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  installViewDOM();
  vi.mocked(desktop).mockReset();
  vi.mocked(request).mockReset();
});

it("uses local type icons and badges remotely without resolving local paths", async () => {
  const sheet = {
    ...entry,
    name: "预算.2026.XlsX",
    extension: "xlsx",
    kind: "spreadsheet",
  };
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <>
        <FileIcon entry={sheet} />
        <RemoteFileIcon entry={sheet} />
        <RemoteFileIcon entry={sheet} large />
        <RemoteFileIcon
          entry={{ name: "photo.jpg", is_dir: false, kind: "image" }}
          large
        />
        <RemoteFileIcon entry={entry} large />
        <RemoteFileIcon entry={{ name: ".env", is_dir: false }} large />
        <RemoteFileIcon entry={{ name: "项目.zip", is_dir: true }} />
      </>,
    ),
  );
  const [local, remote] =
    container.querySelectorAll<HTMLElement>(".file-visual");
  expect(remote.innerHTML).toBe(local.innerHTML);
  expect(remote.style.getPropertyValue("--file-color")).toBe(
    local.style.getPropertyValue("--file-color"),
  );
  expect(remote.querySelector(".lucide-file-spreadsheet")).not.toBeNull();
  expect(container.querySelector(".lucide-file-image")).not.toBeNull();
  expect(
    [...container.querySelectorAll(".document-icon.large span")].map(
      (e) => e.textContent,
    ),
  ).toEqual(["XLSX", "JPG", "DESKTOP", "FILE"]);
  expect(
    container.querySelector(".is-folder .glass-folder.small"),
  ).not.toBeNull();
  expect(desktop).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it.each(["glass", "plain", "flat", "paper", "card", "system"])(
  "renders the selectable folder style %s",
  async (style) => {
    const { container } = await mount(
      providers(new ViewMemory(), <GlassFolder style={style} />),
    );
    expect(
      container.querySelector(`.glass-folder.style-${style}`),
    ).not.toBeNull();
  },
);
it("shows desktop icons even with thumbnails disabled and falls back when loading fails", async () => {
  vi.mocked(desktop).mockResolvedValue("data:image/png;base64,icon");
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <FileIcon entry={entry} />));
  expect(desktop).toHaveBeenCalledWith("file_icon", { path: entry.path });
  expect(ui.container.querySelector("img")?.src).toBe(
    "data:image/png;base64,icon",
  );
  await act(async () => {
    ui.container.querySelector("img")!.dispatchEvent(new Event("error"));
  });
  expect(ui.container.querySelector(".document-icon")).not.toBeNull();
  vi.mocked(desktop).mockRejectedValue(new Error("missing icon"));
  await ui.render(
    providers(
      memory,
      <FileIcon
        entry={{ ...entry, path: "/tmp/other.desktop", name: "other.desktop" }}
        thumbnail
      />,
    ),
  );
  await settle();
  expect(ui.container.querySelector("img")).toBeNull();
  expect(ui.container.querySelector(".document-icon")).not.toBeNull();
});
it("ignores responses from a desktop file that is no longer displayed", async () => {
  let resolve!: (icon: string) => void;
  vi.mocked(desktop).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <FileIcon entry={entry} />));
  await ui.render(
    providers(
      memory,
      <FileIcon
        entry={{
          ...entry,
          path: "/tmp/readme.txt",
          name: "readme.txt",
          extension: "txt",
        }}
      />,
    ),
  );
  await act(async () => {
    resolve("data:image/png;base64,stale");
  });
  expect(ui.container.querySelector("img")).toBeNull();
});

it("releases an offscreen thumbnail and reloads it when visible again", async () => {
  let callback!: IntersectionObserverCallback;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(fn: IntersectionObserverCallback) {
        callback = fn;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.mocked(request).mockResolvedValue({ thumbnail: "thumbnail-media-id" });
  const image = {
    ...entry,
    name: "photo.png",
    path: "/tmp/photo.png",
    kind: "image",
    extension: "png",
  };
  const ui = await mount(
    providers(new ViewMemory(), <FileIcon entry={image} thumbnail />),
  );
  vi.useFakeTimers();
  const visibility = (visible: boolean) =>
    act(async () => {
      callback(
        [{ isIntersecting: visible } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
  await visibility(true);
  await visibility(false);
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(request).not.toHaveBeenCalled();
  await visibility(true);
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(ui.container.querySelector("img")).not.toBeNull();
  await visibility(false);
  expect(ui.container.querySelector("img")).toBeNull();
  await visibility(true);
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(ui.container.querySelector("img")).not.toBeNull();
});

it("skips Office thumbnail requests but keeps embedded iWork previews", async () => {
  const observer = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = observer;
      disconnect() {}
    },
  );
  const memory = new ViewMemory();
  const icon = (extension: string) =>
    providers(
      memory,
      <FileIcon
        entry={{
          ...entry,
          name: "report." + extension,
          path: "/tmp/report." + extension,
          kind: "spreadsheet",
          extension,
        }}
        thumbnail
      />,
    );
  const ui = await mount(icon("xlsx"));
  expect(observer).not.toHaveBeenCalled();
  await ui.render(icon("numbers"));
  expect(observer).toHaveBeenCalledOnce();
});
