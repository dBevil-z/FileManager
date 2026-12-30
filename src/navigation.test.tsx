// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { setLanguage } from "./i18n";
import { request } from "./api";
import {
  boot,
  button,
  click,
  input,
  installViewDOM,
  mount,
  settle,
  cleanupUI,
} from "./test/view-ui";
import type { Bootstrap, Entry, Settings } from "./types";

vi.mock("./api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(async () => []),
  errorText: String,
  mediaUrl: () => "",
}));
const rpc = vi.mocked(request);
let data: Bootstrap;
let session: Record<string, unknown>;
const download = "/home/demo/Downloads";
function entry(path: string): Entry {
  const markdown = path.endsWith(".md");
  return {
    path,
    name: path.split("/").pop()!,
    kind: markdown ? "markdown" : "folder",
    extension: markdown ? "md" : "",
    is_dir: !markdown,
    is_symlink: false,
    target_is_dir: false,
    hidden: false,
    size: 0,
    modified: null,
    created: null,
    accessed: null,
    inode: 1,
    device: 1,
    writable: true,
  };
}
beforeEach(() => {
  installViewDOM();
  localStorage.clear();
  session = {};
  data = JSON.parse(JSON.stringify(boot));
  data.catalog.data!.workspaces = [
    {
      id: "design",
      name: "Design project",
      description: "",
      color: "#9c7fea",
      paths: [],
      links: [],
      pinned: [],
    },
  ];
  rpc.mockReset();
  rpc.mockImplementation(async (op, args: any = {}) => {
    if (op === "bootstrap") return data as any;
    if (op === "plugins_list") return { plugins: [] } as any;
    if (op === "jobs" || op === "mounts") return [] as any;
    if (op === "git_status") return { repository: false } as any;
    if (op === "catalog_save") {
      if (args.namespace === "session")
        session = JSON.parse(
          JSON.stringify(args.data, (_key, value) =>
            value && typeof value === "object" && !Array.isArray(value)
              ? Object.fromEntries(
                  Object.entries(value).sort(([a], [b]) =>
                    a < b ? -1 : a > b ? 1 : 0,
                  ),
                )
              : value,
          ),
        );
      return { data: args.data, revision: 1 } as any;
    }
    if (op === "list_directory") {
      const names =
        args.path === download
          ? ["projects"]
          : args.path === download + "/projects"
            ? ["assets"]
            : args.path === download + "/projects/assets"
              ? ["photos", "notes.md"]
              : ["notes"];
      const entries = names.map((name) => entry(args.path + "/" + name));
      return {
        path: args.path,
        display_path: args.path,
        parent: args.path.slice(0, args.path.lastIndexOf("/")),
        entries,
        total: entries.length,
        writable: true,
        warnings: [],
      } as any;
    }
    if (op === "read_text")
      return { text: "# Original", revision: "one", line_ending: "LF" } as any;
    if (op === "preview")
      return { kind: "folder", metadata: {}, children: [] } as any;
    if (op === "folder_size")
      return { size: 0, files: 0, folders: 0, truncated: false } as any;
    if (op === "cache_stats") return { bytes: 0, items: 0 } as any;
    if (op === "resource_usage")
      return { pss: 0, rss: 0, processes: 0, rows: [] } as any;
    return {} as any;
  });
});
afterEach(async () => {
  await cleanupUI();
  setLanguage("zh-CN");
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
async function deep(container: HTMLElement) {
  await click(
    container.querySelector(`[data-path="${download}/projects"]`),
    "dblclick",
  );
  await click(
    container.querySelector(`[data-path="${download}/projects/assets"]`),
    "dblclick",
  );
}
const lastDirectory = () =>
  rpc.mock.calls.filter(([op]) => op === "list_directory").at(-1)?.[1] as {
    path: string;
  };

it.each([
  ["报告📄.v2.PDF", "报告📄.v2", false],
  [".env.local", ".env", false],
  [".env", ".env", false],
  ["README", "README", false],
  ["notes.", "notes.", false],
  ["folder.v2", "folder.v2", true],
] as const)(
  "selects the editable name once when renaming %s",
  async (name, stem, folder) => {
    const original = rpc.getMockImplementation()!;
    const path = download + "/" + name;
    const file = {
      ...entry(path),
      kind: folder ? "folder" : "file",
      is_dir: folder,
      extension: name.slice(stem.length + 1).toLowerCase(),
    };
    rpc.mockImplementation(async (op, args) => {
      const data = await original(op, args);
      return op === "list_directory"
        ? { ...(data as object), entries: [file] }
        : data;
    });
    const { container } = await mount(<App />);
    const row = container.querySelector(`[data-path="${path}"]`);
    if (name === ".env.local") {
      await click(row, "contextmenu");
      await click(
        button(container.querySelector('[role="menu"]')!, "重新命名…"),
      );
    } else {
      await click(row);
      await act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "F2", bubbles: true }),
        );
      });
    }
    const field = container.querySelector<HTMLInputElement>(".prompt-input")!;
    expect(document.activeElement).toBe(field);
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe(
      stem,
    );
    field.setSelectionRange(1, 2);
    field.blur();
    field.focus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([1, 2]);
    const renamed = "draft" + name.slice(stem.length);
    await input(field, renamed);
    await click(button(container, "确认"));
    expect(rpc).toHaveBeenCalledWith("rename_apply", {
      items: [{ path, name: renamed }],
    });
  },
);

it("still confirms manual extension changes before applying the rename", async () => {
  const { container } = await mount(<App />);
  await deep(container);
  await click(
    container.querySelector('[data-path$="/notes.md"]'),
    "contextmenu",
  );
  await click(button(container.querySelector('[role="menu"]')!, "重新命名…"));
  await input(
    container.querySelector<HTMLInputElement>(".prompt-input")!,
    "notes.txt",
  );
  await click(button(container, "确认"));
  expect(container.querySelector(".modal h2")?.textContent).toBe(
    "更改文件扩展名？",
  );
  await click(button(container, "取消"));
  expect(rpc.mock.calls.some(([op]) => op === "rename_apply")).toBe(false);
});

it("opens place roots in separate tabs and preserves the original directory state", async () => {
  const ui = await mount(<App />);
  await deep(ui.container);
  await click(button(ui.container, "筛选文件 (Ctrl F)"));
  await input(
    ui.container.querySelector<HTMLInputElement>(".browser-filter input")!,
    "photo",
  );
  await click(ui.container.querySelector('[data-path$="/photos"]'));
  await act(async () => {
    const node = ui.container.querySelector<HTMLElement>(".file-scroll")!;
    node.scrollTop = 480;
    node.dispatchEvent(new Event("scroll"));
  });
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  expect(lastDirectory().path).toBe("/home/demo/Documents");
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(lastDirectory().path).toBe(download);
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(3);
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  expect(lastDirectory().path).toBe("/home/demo/Documents");
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(lastDirectory().path).toBe(download);
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(3);
  await click(
    ui.container.querySelector(
      `[role="tab"][title="${download}/projects/assets"]`,
    ),
  );
  expect(lastDirectory().path).toBe(download + "/projects/assets");
  expect(
    ui.container.querySelector<HTMLInputElement>(".browser-filter input")
      ?.value,
  ).toBe("photo");
  expect(
    ui.container
      .querySelector('[data-path$="/photos"]')
      ?.getAttribute("aria-selected"),
  ).toBe("true");
  expect(
    ui.container.querySelector<HTMLElement>(".file-scroll")?.scrollTop,
  ).toBe(480);
  expect(
    ui.container.querySelector(".sidebar-item.selected")?.textContent,
  ).toBe("下载");
  expect(session.page).toEqual({
    type: "folder",
    path: download + "/projects/assets",
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 750));
  });
  expect(session.page).toEqual({
    type: "folder",
    path: download + "/projects/assets",
  });
  expect(session.viewState).toBeDefined();
  await ui.unmount();
  data.session.data = session;
  const restored = await mount(<App />);
  expect(lastDirectory().path).toBe(download + "/projects/assets");
  expect(
    restored.container.querySelector<HTMLInputElement>(".browser-filter input")
      ?.value,
  ).toBe("photo");
  expect(
    restored.container.querySelector<HTMLElement>(".file-scroll")?.scrollTop,
  ).toBe(480);
  expect(
    restored.container.querySelector(".sidebar-item.selected")?.textContent,
  ).toBe("下载");
  await restored.unmount();
});

it("resumes a workspace detail page and preserves menu provenance through back/forward", async () => {
  const ui = await mount(<App />);
  await click(button(ui.container.querySelector(".sidebar")!, "所有工作空间"));
  await click(ui.container.querySelector(".workspace-cover"));
  expect(
    ui.container.querySelector(".workspace-detail-cover")?.textContent,
  ).toContain("Design project");
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  await click(button(ui.container, "后退"));
  expect(ui.container.querySelector(".workspace-detail-cover")).not.toBeNull();
  expect(
    ui.container.querySelector(".sidebar-item.selected")?.textContent,
  ).toContain("所有工作空间");
  await click(button(ui.container, "前进"));
  expect(lastDirectory().path).toBe("/home/demo/Documents");
  await click(button(ui.container.querySelector(".sidebar")!, "所有工作空间"));
  expect(ui.container.querySelector(".workspace-detail-cover")).not.toBeNull();
  await act(async () => {
    const node = ui.container.querySelector<HTMLElement>(".feature-page")!;
    node.scrollTop = 310;
    node.dispatchEvent(new Event("scroll"));
  });
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  await click(button(ui.container.querySelector(".sidebar")!, "所有工作空间"));
  expect(
    ui.container.querySelector<HTMLElement>(".feature-page")?.scrollTop,
  ).toBe(310);
  await ui.unmount();
  data.session.data = session;
  const restored = await mount(<App />);
  expect(
    restored.container.querySelector(".workspace-detail-cover"),
  ).not.toBeNull();
  expect(
    restored.container.querySelector<HTMLElement>(".feature-page")?.scrollTop,
  ).toBe(310);
  expect(
    restored.container.querySelector(".sidebar-item.selected")?.textContent,
  ).toContain("所有工作空间");
  await restored.unmount();
});

it("keeps the unsaved Markdown guard and returns to its parent directory", async () => {
  const ui = await mount(<App />);
  await deep(ui.container);
  await click(
    ui.container.querySelector('[data-path$="/notes.md"]'),
    "dblclick",
  );
  await input(ui.container.querySelector("textarea")!, "# Unsaved test draft");
  const previousTabs = session.folderTabs;
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  expect(ui.container.textContent).toContain("文稿尚未保存");
  await click(button(document.body, "取消"));
  expect(session.folderTabs).toEqual(previousTabs);
  expect(ui.container.querySelector("textarea")?.value).toBe(
    "# Unsaved test draft",
  );
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  await click(button(document.body, "确认"));
  expect(lastDirectory().path).toBe("/home/demo/Documents");
  expect(session.folderTabs).toEqual([
    ...(previousTabs as object[]),
    expect.objectContaining({ path: "/home/demo/Documents" }),
  ]);
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(lastDirectory().path).toBe(download);
  expect(ui.container.querySelector("textarea")).toBeNull();
  await settle();
  await ui.unmount();
});

it("resets menu positions and honors disabled navigation memory", async () => {
  const ui = await mount(<App />);
  await deep(ui.container);
  await click(button(ui.container.querySelector(".sidebar")!, "设置"));
  await click(button(ui.container, "浏览与恢复"));
  await click(button(ui.container, "重置位置"));
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(lastDirectory().path).toBe(download);
  await deep(ui.container);
  await click(button(ui.container.querySelector(".sidebar")!, "设置"));
  await click(button(ui.container, "浏览与恢复"));
  await click(
    ui.container.querySelector('[role="switch"][aria-label="记住浏览位置"]'),
  );
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(lastDirectory().path).toBe(download);
  await deep(ui.container);
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(lastDirectory().path).toBe(download);
  await ui.unmount();
  data.settings.data!.rememberNavigation = false;
  data.session.data = {
    page: { type: "folder", path: download + "/projects/assets" },
  };
  const restored = await mount(<App />);
  expect(lastDirectory().path).toBe(download);
  await restored.unmount();
});

it("reopens the closed directory using Ctrl Shift T and the toolbar", async () => {
  const ui = await mount(<App />);
  const key = async (key: string, shiftKey = false) => {
    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          ctrlKey: true,
          shiftKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
  };
  expect(button(ui.container, "恢复关闭的标签页 (Ctrl Shift T)").disabled).toBe(
    true,
  );
  await key("t");
  await deep(ui.container);
  await key("w");
  expect(lastDirectory().path).toBe(download);
  await key("T", true);
  expect(lastDirectory().path).toBe(download + "/projects/assets");
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(2);
  await key("w");
  await click(button(ui.container, "恢复关闭的标签页 (Ctrl Shift T)"));
  expect(lastDirectory().path).toBe(download + "/projects/assets");
  expect(button(ui.container, "恢复关闭的标签页 (Ctrl Shift T)").disabled).toBe(
    true,
  );
  await ui.unmount();
});

it("persists successful recent directories and clears them when recording is disabled", async () => {
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any = {}) => {
    if (op === "file_info") return entry(args.path) as any;
    return original(op, args);
  });
  const ui = await mount(<App />);
  await deep(ui.container);
  expect(session.recentFolders).toEqual([
    download + "/projects/assets",
    download + "/projects",
    download,
  ]);
  await click(button(ui.container, "最近访问目录"));
  const modal = ui.container.querySelector('[role="dialog"]')!;
  expect(modal.textContent).toContain(download + "/projects/assets");
  await click(button(modal, "清空访问记录"));
  await click(
    button(ui.container.querySelector('[aria-label="清空访问记录"]')!, "确认"),
  );
  expect(session.recentFolders).toEqual([]);
  await click(button(modal, "关闭"));
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  expect(session.recentFolders).toEqual(["/home/demo/Documents"]);
  await click(button(ui.container.querySelector(".sidebar")!, "设置"));
  await click(button(ui.container, "浏览与恢复"));
  await click(button(ui.container, "记录最近访问目录"));
  expect(session.recentFolders).toEqual([]);
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(session.recentFolders).toEqual([]);
  expect(ui.container.querySelector(".sidebar")?.textContent).not.toContain(
    "最近访问目录",
  );
  await ui.unmount();
});

it("records a Markdown visit after reading successfully and keeps it when file recording is paused", async () => {
  const notes = download + "/projects/assets/notes.md";
  const original = rpc.getMockImplementation()!;
  let readable = false;
  rpc.mockImplementation(async (op, args) => {
    if (op === "read_text" && !readable) throw new Error("Cannot read");
    return original(op, args);
  });
  const ui = await mount(<App />);
  await deep(ui.container);
  const openNotes = () =>
    click(ui.container.querySelector(`[data-path="${notes}"]`), "dblclick");
  await openNotes();
  expect(session.recentVisits).not.toContainEqual(
    expect.objectContaining({ path: notes }),
  );
  await click(button(ui.container, "返回"));
  readable = true;
  await openNotes();
  expect(session.recentVisits).toContainEqual({
    path: notes,
    name: "notes.md",
    kind: "markdown",
    time: expect.any(Number),
  });
  await click(button(ui.container.querySelector(".sidebar")!, "设置"));
  await click(button(ui.container, "浏览与恢复"));
  await click(button(ui.container, "记录最近打开的文件"));
  expect(session.recentVisits).toContainEqual(
    expect.objectContaining({ path: notes }),
  );
  await ui.unmount();
});

it("finds a language by its native name, switches live and restores the saved selection", async () => {
  data.settings.data!.language = "ru";
  data.catalog.data!.workspaces[0].name = "设置";
  const ui = await mount(<App />);
  const sidebar = ui.container.querySelector(".sidebar")!;
  expect(document.documentElement.lang).toBe("ru");
  await click(button(sidebar, "Настройки"));
  // WebKitGTK opens the native popup downward, even at the bottom of the window.
  expect(
    ui.container.querySelector(
      '.settings-group > :first-child select[aria-label="Язык интерфейса"]',
    ),
  ).not.toBeNull();
  await input(ui.container.querySelector(".settings-find input")!, "한국어");
  const select = ui.container.querySelector<HTMLSelectElement>(
    'select[aria-label="Язык интерфейса"]',
  )!;
  expect(select.value).toBe("ru");
  expect([...select.options].map((option) => option.text)).toEqual([
    "简体中文",
    "English",
    "日本語",
    "Deutsch",
    "Français",
    "Español",
    "Русский",
    "한국어",
  ]);
  await act(async () => {
    select.value = "ko";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
  expect(document.documentElement.lang).toBe("ko");
  expect(select.getAttribute("aria-label")).toBe("인터페이스 언어");
  expect(sidebar.textContent).toContain("설정");
  expect(sidebar.textContent).toContain("设置");
  const saved = rpc.mock.calls.find(
    ([op, args]) => op === "catalog_save" && args?.namespace === "settings",
  )![1]!.data as Settings;
  expect(saved.language).toBe("ko");
  await ui.unmount();
  setLanguage("zh-CN");
  data.settings.data = saved;
  const restored = await mount(<App />);
  expect(document.documentElement.lang).toBe("ko");
  expect(restored.container.querySelector(".sidebar")!.textContent).toContain(
    "설정",
  );
});

it("persists the device image preference independently of navigation memory", async () => {
  data.settings.data!.rememberNavigation = false;
  const ui = await mount(<App />);
  await click(button(ui.container.querySelector(".sidebar")!, "关于本机"));
  expect(ui.container.querySelector(".system-device-art img")).not.toBeNull();
  await click(button(ui.container, "显示设备图片"));
  expect(ui.container.querySelector(".system-device-art")).toBeNull();
  expect(
    ui.container.querySelector(".system-device-story.without-image"),
  ).not.toBeNull();
  const saved = rpc.mock.calls
    .filter(
      ([op, args]) => op === "catalog_save" && args?.namespace === "settings",
    )
    .at(-1)![1]!.data as Settings;
  expect(saved.showSystemImage).toBe(false);
  expect(saved.rememberNavigation).toBe(false);
  await ui.unmount();

  data.settings.data = JSON.parse(JSON.stringify(saved));
  const restored = await mount(<App />);
  await click(
    button(restored.container.querySelector(".sidebar")!, "关于本机"),
  );
  expect(
    button(restored.container, "显示设备图片").getAttribute("aria-checked"),
  ).toBe("false");
  expect(restored.container.querySelector(".system-device-art")).toBeNull();
  await click(button(restored.container, "显示设备图片"));
  expect(
    restored.container.querySelector(".system-device-art img"),
  ).not.toBeNull();
  expect(
    restored.container.querySelector(".system-device-story.without-image"),
  ).toBeNull();
  expect(restored.container.querySelector("figcaption")).toBeNull();
});

it("keeps both template choices when the second click happens before the first save finishes", async () => {
  const original = rpc.getMockImplementation()!;
  let release!: () => void;
  const firstSave = new Promise<void>((done) => {
    release = done;
  });
  let saves = 0;
  rpc.mockImplementation(async (op, args: any) => {
    if (op === "catalog_save" && args.namespace === "settings" && saves++ === 0)
      await firstSave;
    return original(op, args);
  });
  const ui = await mount(<App />);
  await click(button(ui.container.querySelector(".sidebar")!, "设置"));
  await click(button(ui.container, "新建文件类型"));
  const options = [
    ...ui.container.querySelectorAll<HTMLInputElement>(
      ".new-file-options input",
    ),
  ];
  const option = (name: string) =>
    options.find((input) => input.parentElement!.textContent?.trim() === name)!;
  await act(async () => {
    option("Python").click();
    option("JavaScript").click();
  });
  await act(async () => {
    release();
  });
  await settle();
  const settings = rpc.mock.calls
    .filter(
      ([op, args]) => op === "catalog_save" && args?.namespace === "settings",
    )
    .at(-1)![1]!.data as Settings;
  expect(settings.newFileTemplates).toContain("py");
  expect(settings.newFileTemplates).toContain("js");
  expect(option("Python").checked).toBe(true);
  expect(option("JavaScript").checked).toBe(true);
});

it("reuses the active matching place tab and respects the tab limit without replacing a directory", async () => {
  data.session.data = {
    page: { type: "folder", path: download + "/projects/assets" },
    folderTabs: Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      path:
        i === 0
          ? download + "/projects/assets"
          : i === 1
            ? "/home/demo/Documents"
            : "/tmp/folder" + i,
    })),
    activeTab: "0",
  };
  const ui = await mount(<App />);
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  expect(lastDirectory().path).toBe("/home/demo/Documents");
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(12);
  const previousTabs = session.folderTabs;
  await click(button(ui.container.querySelector(".sidebar")!, "主目录"));
  expect(lastDirectory().path).toBe("/home/demo/Documents");
  expect(session.folderTabs).toEqual(previousTabs);
  expect(ui.container.textContent).toContain("最多打开 12 个标签页");
});

it("opens every standard place at its own root and reuses its existing tab", async () => {
  data.places = [
    { id: "home", name: "主目录", path: "/home/demo" },
    { id: "desktop", name: "桌面", path: "/home/demo/Desktop" },
    { id: "documents", name: "文档", path: "/home/demo/Documents" },
    { id: "downloads", name: "下载", path: download },
    { id: "pictures", name: "图片", path: "/home/demo/Pictures" },
    { id: "music", name: "音乐", path: "/home/demo/Music" },
    { id: "videos", name: "视频", path: "/home/demo/Videos" },
  ];
  const ui = await mount(<App />);
  await deep(ui.container);
  for (const place of data.places) {
    await click(button(ui.container.querySelector(".sidebar")!, place.name));
    expect(lastDirectory().path).toBe(place.path);
  }
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(8);
  for (const place of data.places) {
    await click(button(ui.container.querySelector(".sidebar")!, place.name));
    expect(lastDirectory().path).toBe(place.path);
  }
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(8);
});

it("keeps the selected duplicate place tab and leaves tabs intact when navigation is cancelled", async () => {
  data.session.data = {
    page: { type: "folder", path: download },
    folderTabs: [
      { id: "first", path: download },
      { id: "second", path: download },
      { id: "documents", path: "/home/demo/Documents" },
    ],
    activeTab: "second",
  };
  const ui = await mount(<App />);
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  expect(session.activeTab).toBe("second");
  await deep(ui.container);
  await click(
    ui.container.querySelector('[data-path$="/notes.md"]'),
    "dblclick",
  );
  await input(ui.container.querySelector("textarea")!, "# Unsaved");
  const previousTabs = session.folderTabs;
  await click(button(ui.container.querySelector(".sidebar")!, "文档"));
  await click(button(document.body, "取消"));
  expect(session.folderTabs).toEqual(previousTabs);
  expect(session.activeTab).toBe("second");
  expect(ui.container.querySelector("textarea")?.value).toBe("# Unsaved");
});

it("reuses directory tabs from favourites, quick access, folder opening, breadcrumbs and recent folders", async () => {
  const projects = download + "/projects";
  const assets = projects + "/assets";
  data.catalog.data!.favourites = [
    { id: "project", name: "项目收藏", path: projects },
  ];
  data.catalog.data!.quickAccess = [assets];
  data.session.data = {
    page: { type: "folder", path: download },
    folderTabs: [
      { id: "downloads", path: download },
      { id: "projects", path: projects },
      { id: "assets", path: assets },
    ],
    activeTab: "downloads",
    recentFolders: [projects],
  };
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any = {}) =>
    op === "file_info" ? (entry(args.path) as any) : original(op, args),
  );
  const ui = await mount(<App />);
  const tabs = session.folderTabs;
  await click(button(ui.container.querySelector(".sidebar")!, "项目收藏"));
  expect(session.activeTab).toBe("projects");
  await click(button(ui.container.querySelector(".sidebar")!, "assets"));
  expect(session.activeTab).toBe("assets");
  await click(
    ui.container.querySelector(
      `.app-toolbar .breadcrumbs button[title="${download}"]`,
    ),
  );
  expect(session.activeTab).toBe("downloads");
  await click(
    ui.container.querySelector(`[data-path="${projects}"]`),
    "dblclick",
  );
  expect(session.activeTab).toBe("projects");
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  await click(
    ui.container.querySelector(`[data-path="${projects}"]`),
    "contextmenu",
  );
  await click(
    button(ui.container.querySelector('[role="menu"]')!, "在新标签页打开"),
  );
  expect(session.activeTab).toBe("projects");
  await click(button(ui.container.querySelector(".sidebar")!, "下载"));
  await click(button(ui.container, "最近访问目录"));
  await click(
    ui.container.querySelector(
      `[role="dialog"] button.job-link[title="${projects}"]`,
    ),
  );
  expect(session.activeTab).toBe("projects");
  expect(session.folderTabs).toEqual(tabs);
});

it.each([
  ["关闭其他标签页", ["b"], "b"],
  ["关闭左侧标签页", ["b", "c", "d"], "c"],
  ["关闭右侧标签页", ["a", "b"], "b"],
  ["关闭所有标签页", null, null],
])(
  "supports %s on the clicked tab and allows reopening",
  async (label, remaining, active) => {
    data.session.data = {
      page: { type: "folder", path: "/tmp/c" },
      folderTabs: ["a", "b", "c", "d"].map((id) => ({
        id,
        path: "/tmp/" + id,
      })),
      activeTab: "c",
    };
    const ui = await mount(<App />);
    await click(
      ui.container.querySelector('[role="tab"][title="/tmp/b"]'),
      "contextmenu",
    );
    expect(session.activeTab).toBe("c");
    await click(button(ui.container.querySelector('[role="menu"]')!, label));
    const tabs = session.folderTabs as { id: string; path: string }[];
    if (remaining) {
      expect(tabs.map((tab) => tab.id)).toEqual(remaining);
      expect(session.activeTab).toBe(active);
    } else {
      expect(tabs).toEqual([{ id: expect.any(String), path: data.home }]);
      expect(session.activeTab).toBe(tabs[0].id);
    }
    expect(ui.container.querySelector('[role="menu"]')).toBeNull();
    expect(lastDirectory().path).toBe(
      tabs.find((tab) => tab.id === session.activeTab)!.path,
    );
    await click(button(ui.container, "恢复关闭的标签页 (Ctrl Shift T)"));
    expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(
      tabs.length + 1,
    );
  },
);

it("disables empty tab ranges and supports the keyboard context menu", async () => {
  const ui = await mount(<App />);
  const tab = ui.container.querySelector('[role="tab"]')!;
  await act(async () => {
    tab.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "F10",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
  const menu = ui.container.querySelector('[role="menu"]')!;
  for (const label of [
    "关闭标签页",
    "关闭其他标签页",
    "关闭左侧标签页",
    "关闭右侧标签页",
  ])
    expect(button(menu, label).disabled).toBe(true);
  expect(button(menu, "关闭所有标签页").disabled).toBe(false);
});

it.each(["/home/demo/Downloads/", "~/Downloads", "Downloads/./../Downloads"])(
  "normalizes %s from the path bar before matching tabs",
  async (alias) => {
    data.session.data = {
      page: { type: "folder", path: "/tmp/other" },
      folderTabs: [
        { id: "downloads", path: download },
        { id: "other", path: "/tmp/other" },
      ],
      activeTab: "other",
    };
    const ui = await mount(<App />);
    await click(ui.container.querySelector(".path-bar"), "dblclick");
    await input(ui.container.querySelector(".path-bar input")!, alias);
    await act(async () => {
      ui.container
        .querySelector(".path-bar form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    await settle();
    expect(session.activeTab).toBe("downloads");
    expect(session.page).toEqual({ type: "folder", path: download });
    expect(session.folderTabs).toEqual([
      { id: "downloads", path: download },
      { id: "other", path: "/tmp/other" },
    ]);
  },
);

it("keeps menu keyboard events out of file selection, navigation and tab shortcuts", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any = {}) => {
    const result = (await original(op, args)) as any;
    if (op === "list_directory" && args.path === download) {
      result.entries.push(entry(download + "/z-other"));
      result.total = result.entries.length;
    }
    return result;
  });
  const ui = await mount(<App />);
  await click(ui.container.querySelector(`[data-path="${download}/projects"]`));
  await click(ui.container.querySelector('[role="tab"]'), "contextmenu");
  const menu = ui.container.querySelector('[role="menu"]')!;
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(
    ui.container
      .querySelector(`[data-path="${download}/projects"]`)
      ?.getAttribute("aria-selected"),
  ).toBe("true");
  const enter = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    document.activeElement!.dispatchEvent(enter);
  });
  expect(enter.defaultPrevented).toBe(false);
  expect(session.page).toEqual({ type: "folder", path: download });
  await act(async () => {
    button(menu, "关闭所有标签页").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "t",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(ui.container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(ui.container.querySelector('[role="menu"]')).not.toBeNull();
  await act(async () => {
    button(menu, "关闭所有标签页").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "l",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(ui.container.querySelector(".path-bar input")).toBeNull();
});

it("lets Space preview a search result without stealing it from search controls", async () => {
  data.session.data = { page: { type: "search" } };
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) => {
    if (op === "job_start") return { id: "search" };
    if (op === "jobs" && args?.result_id === "search")
      return [
        {
          id: "search",
          status: "done",
          result: { entries: [entry(download + "/notes.md")], visited: 1 },
        },
      ];
    return original(op, args);
  });
  const { container } = await mount(<App />);
  const bar = container.querySelector(".search-bar")!;
  await input(bar.querySelector("input")!, "notes");
  await click(button(bar, "搜索"));
  const space = () =>
    new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
  await act(async () => {
    container.querySelector(".search-results-list")!.dispatchEvent(space());
  });
  expect(container.querySelector(".peek-name")?.textContent).toBe("notes.md");
  await act(async () => {
    container.querySelector(".search-results-list")!.dispatchEvent(space());
  });
  expect(container.querySelector(".peek-window")).toBeNull();
  expect(button(bar, "筛选条件").dispatchEvent(space())).toBe(true);
  const field = bar.querySelector("input")!;
  field.focus();
  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await act(async () => {
    field.dispatchEvent(space());
  });
  expect(container.querySelector(".peek-name")?.textContent).toBe("notes.md");
  await act(async () => {
    document.activeElement!.dispatchEvent(space());
  });
  expect(container.querySelector(".peek-window")).toBeNull();
});

it("does not resubmit a saved search session when the page is hidden", async () => {
  data.session.data = { page: { type: "search" } };
  const ui = await mount(<App />);
  await settle();
  const writes = () =>
    rpc.mock.calls.filter(
      ([op, args]) => op === "catalog_save" && args?.namespace === "session",
    ).length;
  const before = writes();
  expect(before).toBeGreaterThan(0);
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(writes()).toBe(before);
  await ui.unmount();
});

async function keyFrom(node: Element, key: string, ctrlKey = false) {
  await act(async () => {
    node.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        ctrlKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
}

it("keeps sidebar menus, module links, spacing and width usable across restarts", async () => {
  const ui = await mount(<App />);
  const side = ui.container.querySelector(".sidebar")!;
  for (const [name, type] of [
    ["位置", "places"],
    ["收藏", "favourites"],
    ["所有工作空间", "workspace"],
    ["所有书签", "bookmarks"],
  ]) {
    await click(button(side, name));
    expect((session.page as { type: string }).type).toBe(type);
  }
  const options = button(side, "自定义侧栏");
  await click(options);
  expect(document.activeElement).toBe(button(side, "紧凑间距"));
  await keyFrom(document.activeElement!, "ArrowDown");
  expect(document.activeElement).toBe(button(side, "折叠所有分组"));
  await keyFrom(document.activeElement!, "Escape");
  expect(document.activeElement).toBe(options);
  await click(options);
  await click(button(side, "紧凑间距"));
  await click(button(side, "常用位置"));
  await keyFrom(side.querySelector(".sidebar-resizer")!, "ArrowRight");
  expect(side.getAttribute("style")).toContain("224px");
  window.dispatchEvent(new Event("pagehide"));
  await settle();
  data.session.data = session;
  await ui.unmount();
  const restored = await mount(<App />);
  const panel = restored.container.querySelector(".sidebar")!;
  expect(panel.classList.contains("compact")).toBe(true);
  expect(button(panel, "常用位置").getAttribute("aria-expanded")).toBe("false");
  expect(panel.getAttribute("style")).toContain("224px");
  await click(panel.querySelector(".sidebar-resizer"), "dblclick");
  expect(panel.getAttribute("style") || "").not.toContain("224px");
  await restored.unmount();
});

it("resolves favourite aliases by id and confines file commands to the file pane", async () => {
  data.catalog.data!.favourites = [
    { id: "one", name: "One", path: "~/Downloads/" },
    { id: "two", name: "Two", path: download },
  ];
  const ui = await mount(<App />);
  const side = ui.container.querySelector(".sidebar")!;
  expect(button(side, "One").getAttribute("aria-current")).toBe("page");
  await click(button(side, "Two"), "contextmenu");
  expect(button(side, "上移").disabled).toBe(false);
  await keyFrom(document.activeElement!, "Escape");
  const commands = vi.fn();
  window.addEventListener("filemanager-command", commands);
  try {
    for (const key of ["x", "c", "v", "n"])
      await keyFrom(button(side, "文档"), key, true);
    expect(commands).not.toHaveBeenCalled();
    await keyFrom(button(side, "文档"), "k", true);
    expect(document.querySelector(".switcher-search input")).toBeTruthy();
  } finally {
    window.removeEventListener("filemanager-command", commands);
  }
  await ui.unmount();
});

it("quick-switches via a favourite alias, a module and a workspace without duplicating tabs", async () => {
  const projects = download + "/projects";
  data.catalog.data!.favourites = [
    { id: "fav", name: "我的项目", path: "~/Downloads/projects/" },
  ];
  data.session.data = {
    page: { type: "folder", path: download },
    folderTabs: [
      { id: "a", path: download },
      { id: "b", path: projects },
    ],
    activeTab: "a",
  };
  const ui = await mount(<App />);
  for (const [query, label] of [
    ["我的项目", "我的项目"],
    ["places", "位置"],
    ["design", "Design project"],
  ]) {
    await click(ui.container.querySelector(".sidebar-search"));
    const field = document.querySelector<HTMLInputElement>(
      ".switcher-search input",
    )!;
    await input(field, query);
    await keyFrom(field, "ArrowDown");
    expect(document.activeElement).toBe(
      button(document.querySelector(".switcher-results")!, label),
    );
    await keyFrom(document.activeElement!, "ArrowUp");
    expect(document.activeElement).toBe(field);
    await keyFrom(field, "Enter");
    if (query === "我的项目") {
      expect(session.activeTab).toBe("b");
      expect(session.folderTabs).toHaveLength(2);
    } else if (query === "places")
      expect(session.page).toEqual({ type: "places" });
    else expect(session.page).toEqual({ type: "workspace", id: "design" });
  }
  await ui.unmount();
});

it("keeps toolbar, selection and preview in sync when revisiting the current folder", async () => {
  const { container } = await mount(<App />);
  const row = container.querySelector(`[data-path="${download}/projects"]`)!;
  await click(row);
  await click(container.querySelector(".app-toolbar [aria-current=location]"));
  expect(row.getAttribute("aria-selected")).toBe("true");
  expect(container.querySelector(".preview-title h3")?.textContent).toBe(
    "projects",
  );
  await keyFrom(container.querySelector('[role="tab"]')!, "f", true);
  const filter = container.querySelector<HTMLInputElement>(
    ".browser-filter input",
  )!;
  await input(filter, "missing");
  await keyFrom(filter, "Escape");
  expect(container.querySelector(".browser-filter")).toBeNull();
  await click(button(container, "上级目录 (Alt ↑)"));
  expect(session.page).toEqual({ type: "folder", path: "/home/demo" });
});

it.each([
  [download, "/mnt/USB/images", true, boot.home],
  [download, "/mnt/USB", false, boot.home],
  ["/mnt/USB/images", "/mnt/USB2", true, "/mnt/USB2"],
] as const)(
  "resets only panes inside the unmounted volume (%s, %s)",
  async (left, rightPath, dual, expected) => {
    data.session.data = {
      page: { type: "folder", path: left },
      rightPath,
      dual,
    };
    const original = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (op, args) => {
      if (op === "mounts")
        return [
          {
            path: "/mnt/USB",
            name: "USB",
            filesystem: "exfat",
            device: { id: "usb", kind: "external", can_remove: true },
          },
        ];
      if (op === "device_action") return { remove_error: "Drive busy" };
      return original(op, args);
    });
    const { container } = await mount(<App />);
    await click(button(container.querySelector(".sidebar")!, "安全移除 USB"));
    await click(button(container, "确认"));
    expect(session.rightPath).toBe(expected);
    expect(session.page).toEqual(
      left === download ? { type: "folder", path: left } : { type: "places" },
    );
    if (left === download) {
      if (!dual) await click(button(container, "切换双栏 (Control+Backslash)"));
      expect(
        container
          .querySelector(".right-browser .browser-pane")
          ?.getAttribute("data-drop-path"),
      ).toBe(expected);
    }
  },
);

it("keeps address completion and preview folder opens in the active right pane", async () => {
  const parent = "/home/demo/Documents";
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any = {}) => {
    if (op === "path_complete")
      return {
        parent,
        items: [
          { path: parent + "/notes.md", name: "notes.md", is_dir: false },
        ],
      } as any;
    if (op === "file_info") return entry(args.path) as any;
    const result = (await original(op, args)) as any;
    if (op === "list_directory" && args.path === parent)
      result.entries.push(entry(parent + "/notes.md"));
    return result;
  });
  const { container } = await mount(<App />);
  await click(container.querySelector('[role="tab"]'), "contextmenu");
  await click(button(container, "在右栏打开"));
  await click(
    container.querySelector(
      `.right-browser [data-path="${download}/projects"]`,
    ),
  );
  await click(button(container.querySelector(".preview-actions")!, "打开"));
  expect(session.rightPath).toBe(download + "/projects");
  expect(session.page).toEqual({ type: "folder", path: download });
  await keyFrom(document.body, "l", true);
  const field = container.querySelector<HTMLInputElement>(".path-bar input")!;
  await input(field, parent + "/no");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 170));
  });
  await keyFrom(field, "ArrowDown");
  await act(async () => {
    field.form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await settle();
  expect(session.page).toEqual({ type: "folder", path: download });
  expect(session.rightPath).toBe(parent);
  expect(
    container
      .querySelector(".right-browser [aria-selected=true]")
      ?.getAttribute("data-path"),
  ).toBe(parent + "/notes.md");
});

it("reorders inactive tabs, duplicates them and keeps the original active path when moving tabs", async () => {
  data.session.data = {
    page: { type: "folder", path: download },
    activeTab: "left",
    folderTabs: [
      { id: "left", path: download },
      { id: "other", path: "/tmp/other" },
    ],
  };
  const { container } = await mount(<App />);
  const other = container.querySelector('[role="tab"][title="/tmp/other"]')!;
  await click(other, "contextmenu");
  await click(button(container, "标签页左移"));
  expect((session.folderTabs as { id: string }[]).map((tab) => tab.id)).toEqual(
    ["other", "left"],
  );
  expect(session.activeTab).toBe("left");
  await click(other, "contextmenu");
  await click(button(container, "复制标签页"));
  expect(session.folderTabs).toHaveLength(3);
  expect(session.page).toEqual({ type: "folder", path: "/tmp/other" });
});

it("reveals a pasted file path even when submitted before the address suggestions load", async () => {
  const file = entry(download + "/projects/assets/notes.md");
  const parent = download + "/projects/assets";
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any = {}) => {
    if (op === "reveal_info") return { entry: file, parent } as any;
    if (op === "file_info") return file as any;
    return original(op, args);
  });
  const { container } = await mount(<App />);
  await keyFrom(document.body, "l", true);
  const field = container.querySelector<HTMLInputElement>(".path-bar input")!;
  await input(field, file.path);
  await act(async () => {
    field.form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await settle();
  expect(session.page).toEqual({ type: "folder", path: parent });
  expect(
    container.querySelector(".file-item.selected")?.getAttribute("data-path"),
  ).toBe(file.path);
});

it("keeps multi-file preview within the selection across a directory refresh", async () => {
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any = {}) => {
    const result = (await original(op, args)) as any;
    if (op === "list_directory") {
      result.entries = ["a.md", "b.md", "c.md"].map((name) =>
        entry(args.path + "/" + name),
      );
      result.total = 3;
    }
    return result;
  });
  const { container } = await mount(<App />);
  await click(container.querySelector('[aria-label="选择 a.md"]'));
  await click(container.querySelector('[aria-label="选择 c.md"]'));
  await click(container.querySelector(".inspector-link"));
  expect(
    container.querySelector(".peek-backdrop")?.getAttribute("aria-label"),
  ).toContain("a.md");
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("filemanager-directory-change", { detail: download }),
    );
  });
  await settle();
  await keyFrom(document.body, "ArrowRight");
  expect(
    container.querySelector(".peek-backdrop")?.getAttribute("aria-label"),
  ).toContain("c.md");
});

it("moves a dragged inactive tab without treating pointer release as an activation", async () => {
  data.session.data = {
    page: { type: "folder", path: download },
    activeTab: "first",
    folderTabs: [
      { id: "first", path: download },
      { id: "second", path: "/tmp/other" },
    ],
  };
  const { container } = await mount(<App />);
  const [target, source] =
    container.querySelectorAll<HTMLElement>('[role="tab"]');
  const previous = document.elementFromPoint;
  document.elementFromPoint = () => target;
  source.setPointerCapture = vi.fn();
  source.hasPointerCapture = () => true;
  try {
    await click(source, "pointerdown");
    await click(source, "pointermove");
    expect(
      target.closest(".folder-tab")?.classList.contains("tab-target"),
    ).toBe(true);
    await click(source, "pointerup");
    await click(source, "lostpointercapture");
    await act(async () => {
      source.dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1 }),
      );
    });
    expect(
      (session.folderTabs as { id: string }[]).map((tab) => tab.id),
    ).toEqual(["second", "first"]);
    expect(session.activeTab).toBe("first");
    expect(container.querySelector(".tab-target")).toBeNull();
  } finally {
    document.elementFromPoint = previous;
  }
});

it("finds displayed paths, recent folders and advanced search in quick switcher", async () => {
  data.session.data = { recentFolders: ["/work/recent"] };
  data.catalog.data!.favourites = [
    { id: "fav", name: "Source", path: "~/src" },
  ];
  const { container } = await mount(<App />);
  await click(container.querySelector(".sidebar-search"));
  const field = container.querySelector<HTMLInputElement>(
    ".switcher-search input",
  )!;
  const results = () => container.querySelector(".switcher-results")!;
  expect(results().querySelector('[title="/work/recent"]')).toBeTruthy();
  await input(field, "~/src");
  expect(button(results(), "Source").title).toBe("/home/demo/src");
  await click(button(container.querySelector(".switcher-scopes")!, "功能"));
  await input(field, "高级搜索");
  await click(button(results(), "高级搜索"));
  expect(container.querySelector(".advanced-search")).toBeTruthy();
});

it("cancels superseded file searches, keeps recent results focused and scopes advanced search", async () => {
  const file = entry(download + "/notes.md");
  data.session.data = {
    page: { type: "folder", path: download },
    recentVisits: [file],
  };
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) => {
    if (op === "job_start")
      return { id: (args?.args as { query: string }).query };
    if (op === "jobs" && args?.result_id)
      return [
        {
          id: args.result_id,
          status: "running",
          result: { entries: [file] },
        },
      ];
    return original(op, args);
  });
  const { container } = await mount(<App />);
  await click(container.querySelector(".sidebar-search"));
  await click(button(container.querySelector(".switcher-scopes")!, "文件"));
  const field = container.querySelector<HTMLInputElement>(
    ".switcher-search input",
  )!;
  await input(field, "no");
  await vi.waitFor(() =>
    expect(rpc).toHaveBeenCalledWith(
      "jobs",
      expect.objectContaining({ result_id: "no" }),
    ),
  );
  await input(field, "notes");
  expect(rpc).toHaveBeenCalledWith("job_cancel", { id: "no" });
  await keyFrom(field, "ArrowDown");
  const row = document.activeElement;
  expect(row?.textContent).toContain("notes.md");
  await vi.waitFor(() =>
    expect(rpc).toHaveBeenCalledWith(
      "jobs",
      expect.objectContaining({ result_id: "notes" }),
    ),
  );
  expect(rpc).toHaveBeenCalledWith("job_start", {
    op: "search",
    args: { query: "notes", roots: [download], limit: 40, ephemeral: true },
  });
  expect(document.activeElement).toBe(row);
  expect(container.querySelectorAll(".switcher-results button")).toHaveLength(
    1,
  );
  await keyFrom(row!, "Enter", true);
  expect(rpc).toHaveBeenCalledWith("job_cancel", { id: "notes" });
  expect(container.querySelector(".advanced-search")).toBeTruthy();
});
it("finds duplicate Markdown headings outside code, retains focus and preserves CRLF when saving", async () => {
  const text = "# Item\r\n\r\n~~~\r\n# Hidden\r\n~~~\r\n## **Item**";
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) =>
    op === "read_text"
      ? { text, revision: "one", line_ending: "crlf" }
      : op === "write_text"
        ? { revision: "two" }
        : original(op, args),
  );
  const { container } = await mount(<App />);
  await deep(container);
  await click(container.querySelector('[data-path$="/notes.md"]'), "dblclick");
  await click(button(container, "文稿目录"));
  const headings = container.querySelectorAll(".editor-toc button");
  expect(headings).toHaveLength(2);
  const source = container.querySelector("textarea")!;
  await click(button(container.querySelector(".editor-toolbar")!, "编辑"));
  await click(container.querySelectorAll(".editor-toc button")[1]);
  expect(source.selectionStart).toEqual(source.value.lastIndexOf("##"));
  await keyFrom(source, "f", true);
  const field =
    container.querySelector<HTMLInputElement>(".editor-find input")!;
  await input(field, "Item");
  await keyFrom(field, "Enter");
  expect(document.activeElement).toBe(field);
  expect(source.selectionStart).toBe(source.value.lastIndexOf("Item"));
  await keyFrom(field, "Enter");
  expect(source.selectionStart).toBe(2);
  await keyFrom(field, "Escape");
  await input(source, source.value + "\nEnd");
  await keyFrom(source, "s", true);
  expect(rpc).toHaveBeenCalledWith(
    "write_text",
    expect.objectContaining({ text: text + "\r\nEnd", revision: "one" }),
  );
});
it("reports an empty undo history in the selected language on non-folder pages", async () => {
  data.settings.data!.language = "ru";
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) =>
    op === "undo"
      ? { conflicts: [], count: 0, message: "没有可撤销的操作" }
      : original(op, args),
  );
  const { container } = await mount(<App />);
  const settings = button(container.querySelector(".sidebar")!, "Настройки");
  await click(settings);
  await keyFrom(settings, "z", true);
  expect(container.querySelector(".toast")?.textContent).toBe(
    "Нет действий для отмены",
  );
});

it("does not send popover shortcuts to files or undo a newly finished operation", async () => {
  const original = rpc.getMockImplementation()!;
  let status = "running";
  rpc.mockImplementation(async (op, args) =>
    op === "history"
      ? { items: [{ id: "x", label: "Copy", created: 1000, status }] }
      : original(op, args),
  );
  const { container } = await mount(<App />);
  const row = container.querySelector('[data-path$="/projects"]')!;
  await click(row);
  await click(container.querySelector(".app-status button"));
  const recover = button(container.querySelector(".jobs-popover")!, "恢复");
  await keyFrom(recover, "i", true);
  await keyFrom(recover, "Delete");
  expect(row.getAttribute("aria-selected")).toBe("true");
  expect(document.querySelector(".modal")).toBeNull();
  await click(recover);
  status = "ready";
  const modal = container.querySelector(".modal")!;
  expect(document.activeElement).toBe(button(modal, "关闭"));
  await click(button(modal, "确认"));
  expect(rpc).not.toHaveBeenCalledWith("undo", expect.anything());
  expect(container.textContent).toContain("操作状态已变化");
});
it("expands and restores the Git dialog, filters rows and reveals files", async () => {
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) =>
    op === "git_status"
      ? {
          repository: true,
          branch: "main",
          count: 2,
          changes: [
            {
              name: "projects/assets",
              path: download + "/projects/assets",
              status: " M",
            },
            { name: "other", path: download + "/other", status: "??" },
          ],
        }
      : original(op, args),
  );
  const { container } = await mount(<App />);
  await click(container.querySelector(".git-status"));
  const git = container.querySelector(".git-changes")!;
  await click(button(git, "展开对话框"));
  expect(git.classList.contains("expanded")).toBe(true);
  await click(button(git, "还原窗口大小"));
  await input(git.querySelector("input")!, "assets");
  expect(git.querySelectorAll(".git-rows button")).toHaveLength(1);
  await click(git.querySelector(".git-rows button"));
  expect(lastDirectory().path).toBe(download + "/projects");
});

it("does not reload the directory for a completed read-only task and allows the Shelf shortcut on toolbar buttons", async () => {
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) =>
    op === "jobs"
      ? [{ id: "inspect", op: "archive_inspect", status: "done" }]
      : original(op, args),
  );
  const ui = await mount(<App />);
  await settle();
  expect(rpc.mock.calls.filter(([op]) => op === "list_directory")).toHaveLength(
    1,
  );
  const toolbar = ui.container.querySelector(".browser-tools button")!;
  await act(async () => {
    toolbar.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: " ",
        code: "Space",
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(ui.container.querySelector(".shelf-window")).toBeTruthy();
});

it("does not re-request Markdown images when opening the outline or editing the find field", async () => {
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args) =>
    op === "read_text"
      ? {
          text: "# Example\n![sample](cover.png)",
          revision: "1",
          line_ending: "lf",
        }
      : op === "markdown_image"
        ? { media: "cover" }
        : original(op, args),
  );
  const ui = await mount(<App />);
  await deep(ui.container);
  await click(
    ui.container.querySelector('[data-path$="/notes.md"]'),
    "dblclick",
  );
  await click(button(ui.container, "文稿目录"));
  await keyFrom(ui.container.querySelector("textarea")!, "f", true);
  await input(ui.container.querySelector(".editor-find input")!, "Example");
  expect(rpc.mock.calls.filter(([op]) => op === "markdown_image")).toHaveLength(
    1,
  );
});
