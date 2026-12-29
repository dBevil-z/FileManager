// @vitest-environment jsdom
import { act } from "react";
import { it, expect, beforeEach, vi } from "vitest";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { ViewMemory } from "../lib/view-memory";
import { BookmarkEditor, Bookmarks, CollectionEditor } from "./Bookmarks";
import { request } from "../api";
import type { Bookmark } from "../types";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const group = { id: "group", name: "Reading", icon: "globe", color: "#ff1122" };
const first: Bookmark = {
  id: "1",
  created: 5,
  title: "Manual",
  url: "https://site.test",
  tags: ["Guide"],
  favourite: true,
  image: "https://site.test/p.jpg",
  collections: [group.id],
};
function fixture() {
  const app = appContext({ page: { type: "bookmarks", id: group.id } });
  app.catalog = {
    ...app.catalog,
    collections: [group],
    bookmarks: [
      first,
      {
        ...first,
        created: 4,
        title: "Copy",
        url: "https://SITE.test:443/",
        id: "2",
        tags: [],
        favourite: false,
        collections: [],
      },
      {
        ...first,
        id: "3",
        created: 3,
        title: "News",
        url: "https://site.test/news",
        tags: [],
        collections: [],
      },
    ],
    workspaces: [
      {
        name: "One",
        description: "",
        id: "w",
        color: "#000000",
        paths: ["/dir"],
        links: ["1", "2"],
        pinned: [],
      },
    ],
  };
  return app;
}
beforeEach(() => {
  installViewDOM();
  vi.clearAllMocks();
});
async function show() {
  const app = fixture();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <Bookmarks page={{ type: "bookmarks" }} />,
      app,
    ),
  );
  const select = async (label: string, value: string) => {
    const el = container.querySelector<HTMLSelectElement>(
      'select[aria-label="' + label + '"]',
    )!;
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  return { app, container, select };
}
it("matches canonical duplicate URLs, copies the visible selection and clears hidden selections", async () => {
  const { app, container, select } = await show();
  expect(container.querySelector("img")).toBeNull();
  await select("书签状态", "duplicate");
  expect(container.querySelectorAll("article")).toHaveLength(2);
  await click(container.querySelector('[aria-label="全选结果"]'));
  await click(button(container, "复制链接"));
  expect(app.saveText).toHaveBeenCalledWith(
    "https://site.test\nhttps://SITE.test:443/",
  );
  await input(container.querySelector("input[type=search]")!, "Reading Guide");
  expect(container.querySelectorAll("article")).toHaveLength(1);
  expect(container.querySelector(".bm-selection button")).toBeNull();
  await select("书签范围", "star");
  expect(app.switchMenu).toHaveBeenCalledWith(
    { type: "bookmarks", favourites: true },
    true,
  );
});
it("adds tags or collections once to selected bookmarks without overwriting concurrent changes", async () => {
  const { app, container, select } = await show();
  await click(container.querySelector('[aria-label="全选结果"]'));
  await select("加入集合", "group");
  const updated = vi.mocked(app.updateCatalog).mock.calls[0][0](app.catalog);
  expect(updated.bookmarks.map((b) => b.collections)).toEqual([
    ["group"],
    ["group"],
    ["group"],
  ]);
  await click(container.querySelector('[aria-label="选择 Manual"]'));
  vi.mocked(app.prompt).mockResolvedValue("Guide,Notes， Notes");
  await click(button(container, "添加标签"));
  const change = vi.mocked(app.updateCatalog).mock.calls[1][0];
  expect(
    change({ ...updated, bookmarks: [{ ...first, tags: ["Other"] }] })
      .bookmarks[0].tags,
  ).toEqual(["Other", "Guide", "Notes"]);
});
it("rejects credentials, skips implicit metadata requests, and requires confirmation before saving a duplicate", async () => {
  const app = fixture(),
    close = vi.fn();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <BookmarkEditor initialUrl="https://site.test" close={close} favourite />,
      app,
    ),
  );
  expect(request).not.toHaveBeenCalled();
  await click(button(container, "保存书签"));
  expect(app.confirm).toHaveBeenCalled();
  expect(app.updateCatalog).not.toHaveBeenCalled();
  const field = container.querySelector<HTMLInputElement>("input")!;
  await input(field, "https://user:password@site.test");
  expect(button(container, "保存书签").disabled).toBe(true);
  expect(button(container, "读取页面").disabled).toBe(true);
  await input(field, "https://new.test");
  await click(button(container, "保存书签"));
  const updated = vi.mocked(app.updateCatalog).mock.calls[0][0](app.catalog);
  expect(updated.bookmarks.at(-1)).toMatchObject({
    url: "https://new.test/",
    favourite: true,
  });
  expect(close).toHaveBeenCalled();
});
it("confirms deletion and removes only the selected workspace link", async () => {
  const { container, app } = await show();
  for (const confirm of [false, true]) {
    vi.mocked(app.confirm).mockResolvedValueOnce(confirm);
    await click(button(container, "书签选项"));
    await click(button(container, "删除书签"));
  }
  expect(app.updateCatalog).toHaveBeenCalledTimes(1);
  const updated = vi.mocked(app.updateCatalog).mock.calls[0][0](app.catalog);
  expect(updated.bookmarks.map((b) => b.id)).toEqual(["2", "3"]);
  expect(updated.workspaces[0].links).toEqual(["2"]);
});
it("keeps all bookmarks and leaves a deleted collection after confirmation", async () => {
  const app = fixture();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <CollectionEditor collection={group} close={() => {}} />,
      app,
    ),
  );
  await click(button(container, "删除集合"));
  expect(app.updateCatalog).not.toHaveBeenCalled();
  vi.mocked(app.confirm).mockResolvedValue(true);
  await click(button(container, "删除集合"));
  const updated = vi.mocked(app.updateCatalog).mock.calls[0][0](app.catalog);
  expect(updated.collections).toEqual([]);
  expect(updated.bookmarks).toHaveLength(3);
  expect(updated.bookmarks[0].collections).toEqual([]);
  expect(app.switchMenu).toHaveBeenCalledWith({ type: "bookmarks" }, true);
});

it("previews valid pasted URLs but never fetches or saves without a click", async () => {
  const { app, container } = await show();
  const paste = (target: EventTarget, url: string) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { getData: () => url },
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(
    paste(
      container.querySelector("input[type=search]")!,
      "https://test.example/",
    ),
  ).toBe(false);
  expect(paste(window, "https://user:pwd@test.example/")).toBe(false);
  expect(paste(window, "https://test.example/")).toBe(true);
  expect(app.showModal).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(app.updateCatalog).not.toHaveBeenCalled();
});

it("removes only the collection association on bulk removal", async () => {
  const app = fixture();
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <Bookmarks page={{ type: "bookmarks", id: "group" }} />,
      app,
    ),
  );
  expect(container.querySelectorAll("article")).toHaveLength(1);
  await click(container.querySelector('[aria-label="全选结果"]'));
  await click(button(container, "从集合移除"));
  const updated = vi.mocked(app.updateCatalog).mock.calls[0][0](app.catalog);
  expect(updated.bookmarks[0]).toEqual({ ...first, collections: [] });
  expect(updated.workspaces).toEqual(app.catalog.workspaces);
});

it.each(["bookmark", "collection"])(
  "preserves an unsaved %s when the catalog entry changes or disappears",
  async (kind) => {
    const app = fixture();
    const close = vi.fn();
    const isBookmark = kind === "bookmark";
    const original = app.catalog.bookmarks[2];
    const { container } = await mount(
      providers(
        new ViewMemory(),
        isBookmark ? (
          <BookmarkEditor bookmark={original} close={close} />
        ) : (
          <CollectionEditor collection={group} close={close} />
        ),
        app,
      ),
    );
    const save = button(container, isBookmark ? "保存书签" : "保存");
    const field = container.querySelector<HTMLInputElement>(
      isBookmark
        ? 'input[placeholder="页面标题"]'
        : 'input[placeholder="集合名称"]',
    )!;
    await input(field, "Unsaved");
    let latest = {
      ...app.catalog,
      bookmarks: [{ ...original, tags: ["Other"] }],
      collections: [{ ...group, name: "Other" }],
    };
    vi.mocked(app.updateCatalog).mockImplementation(async (change) => {
      latest = change(latest);
    });
    await click(save);
    expect(close).not.toHaveBeenCalled();
    expect(latest.bookmarks[0].tags).toEqual(["Other"]);
    expect(latest.collections[0].name).toBe("Other");
    latest = { ...app.catalog, bookmarks: [], collections: [] };
    await click(save);
    expect(close).not.toHaveBeenCalled();
    expect(field.value).toBe("Unsaved");
    expect(save.disabled).toBe(false);
    latest = app.catalog;
    await click(save);
    expect(close).toHaveBeenCalledTimes(1);
    expect(
      isBookmark ? latest.bookmarks[2].title : latest.collections[0].name,
    ).toBe("Unsaved");
  },
);
