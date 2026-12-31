import { describe, expect, it } from "vitest";
import { emptyCatalog, type Catalog } from "../types";
import { exportBackup, mergeBackup, parseBackup } from "./catalog-backup";

function fixture(): Catalog {
  return {
    ...emptyCatalog,
    favourites: [{ id: "place", name: "项目", path: "/projects" }],
    collections: [
      { id: "collection", name: "参考", icon: "book", color: "#123456" },
    ],
    bookmarks: [
      {
        id: "bookmark",
        url: "https://example.com/reference",
        title: "参考文档",
        collections: ["collection"],
        tags: ["开发"],
        favourite: true,
        created: 1,
      },
    ],
    workspaces: [
      {
        id: "workspace",
        name: "项目",
        description: "说明",
        color: "#123456",
        paths: ["/projects"],
        links: ["bookmark"],
        pinned: ["/projects/README.md"],
        layout: { tabs: ["/projects"], active: 0, rightPath: null, split: 50 },
      },
    ],
    searches: [
      {
        id: "search",
        name: "项目文稿",
        filters: {
          query: "notes",
          kind: "markdown",
          extension: "md",
          tag: "重要",
          min: "",
          max: "",
          days: "",
          textMode: false,
        },
        scope: { workspace: "workspace" },
      },
    ],
  };
}

describe("catalog backups", () => {
  it("round-trips hidden and machine or mount searches while matching old disabled defaults", () => {
    const catalog = fixture();
    const saved = catalog.searches[0];
    catalog.searches.push(
      {
        ...saved,
        id: "machine",
        scope: { machine: true },
        filters: { ...saved.filters, showHidden: true },
      },
      { ...saved, id: "mount", scope: { folder: "/media/disk", mount: true } },
    );
    const data = parseBackup(exportBackup(catalog));
    expect(data.searches).toEqual(catalog.searches);
    data.searches[0].filters.showHidden = false;
    expect(mergeBackup(catalog, data).added.searches).toBe(0);
    data.searches[1].scope = { machine: true, folder: "/media/disk" };
    expect(() => exportBackup({ ...catalog, ...data })).toThrow(
      "备份字段格式无效",
    );
    data.searches[1].scope = { machine: true, mount: true };
    expect(() => exportBackup({ ...catalog, ...data })).toThrow(
      "备份字段格式无效",
    );
  });

  it("round-trips file tags and accepts schema v1 without them", () => {
    const catalog = { ...fixture(), fileTags: { "/projects/a.md": ["重要"] } };
    const data = parseBackup(exportBackup(catalog));
    expect(data.fileTags).toEqual(catalog.fileTags);
    const legacy = JSON.parse(exportBackup(catalog));
    legacy.schema_version = 1;
    delete legacy.data.fileTags;
    expect(parseBackup(JSON.stringify(legacy)).fileTags).toEqual({});
    const merged = mergeBackup(emptyCatalog, data);
    expect(merged.catalog.fileTags).toEqual(catalog.fileTags);
    expect(merged.added.fileTags).toBe(1);
  });
  it("counts new tags on an existing path as an import change", () => {
    const data = parseBackup(
      exportBackup({ ...fixture(), fileTags: { "/projects/a.md": ["重要"] } }),
    );
    const merged = mergeBackup(
      { ...emptyCatalog, fileTags: { "/projects/a.md": ["工作"] } },
      data,
    );
    expect(merged.catalog.fileTags["/projects/a.md"]).toEqual(["工作", "重要"]);
    expect(merged.added.fileTags).toBe(1);
  });
  it("round-trips linked work data while excluding transient and unrelated catalog data", () => {
    const catalog = {
      ...fixture(),
      holding: ["/private/file"],
      agentRoots: ["/private/agent"],
      shelf: ["/private/shelf"],
    };
    const text = exportBackup(catalog);
    expect(text).not.toContain("/private");
    const data = parseBackup(text);
    expect(data.workspaces[0].layout?.tabs).toEqual(["/projects"]);
    expect(data.bookmarks[0].tags).toEqual(["开发"]);
    const merged = mergeBackup(emptyCatalog, data);
    const workspace = merged.catalog.workspaces[0];
    const bookmark = merged.catalog.bookmarks.find((item) =>
      workspace.links.includes(item.id),
    )!;
    expect(bookmark.url).toBe(catalog.bookmarks[0].url);
    expect(
      merged.catalog.collections.find((item) =>
        bookmark.collections.includes(item.id),
      )?.name,
    ).toBe("参考");
    expect(merged.catalog.searches[0].scope.workspace).toBe(workspace.id);
    expect(Object.values(merged.added)).toEqual([1, 1, 1, 1, 1, 0]);
  });

  it("merges id collisions without replacing local records, remaps links, and is idempotent", () => {
    const original = fixture();
    const local = structuredClone(original);
    local.bookmarks[0].url = "https://example.com/local";
    local.bookmarks[0].title = "Local title";
    local.workspaces[0].name = "Local workspace";
    local.collections[0].id = "local-collection";
    local.bookmarks[0].collections = ["local-collection"];
    local.holding = ["/keep"];
    const before = structuredClone(local);
    const result = mergeBackup(local, parseBackup(exportBackup(original)));
    expect(local).toEqual(before);
    expect(result.catalog.bookmarks).toHaveLength(2);
    expect(result.catalog.bookmarks[0].title).toBe("Local title");
    expect(result.catalog.bookmarks[1].id).not.toBe("bookmark");
    expect(result.catalog.bookmarks[1].collections).toEqual([
      "local-collection",
    ]);
    expect(result.catalog.workspaces[1].links).toEqual([
      result.catalog.bookmarks[1].id,
    ]);
    expect(result.catalog.holding).toEqual(["/keep"]);
    const again = mergeBackup(
      result.catalog,
      parseBackup(exportBackup(original)),
    );
    expect(Object.values(again.added).every((count) => count === 0)).toBe(true);
    expect(again.catalog).toEqual(result.catalog);
  });

  it("drops dangling imported references rather than linking to an unrelated local id", () => {
    const data = parseBackup(exportBackup(fixture()));
    data.bookmarks = [];
    data.searches[0].scope = { workspace: "absent" };
    const result = mergeBackup(fixture(), {
      ...data,
      workspaces: [{ ...data.workspaces[0], name: "Imported workspace" }],
    });
    expect(result.catalog.workspaces[1].links).toEqual([]);
    expect(result.added.searches).toBe(0);
  });

  it("rejects malformed, oversized, executable-URL and schema-invalid input", () => {
    expect(() => parseBackup("not json")).toThrow("JSON");
    expect(() => parseBackup(" ".repeat(1024 * 1024 + 1))).toThrow("1 MiB");
    const valid = JSON.parse(exportBackup(fixture()));
    const cases = [
      { ...valid, schema_version: 3 },
      { ...valid, settings: { password: "never import" } },
      { ...valid, data: { ...valid.data, holding: ["/tmp"] } },
      ...["javascript:alert(1)", "https://user:key@example.com/"].map(
        (url) => ({
          ...valid,
          data: {
            ...valid.data,
            bookmarks: [{ ...valid.data.bookmarks[0], url }],
          },
        }),
      ),
      {
        ...valid,
        data: {
          ...valid.data,
          favourites: [{ id: "bad", name: "bad", path: null }],
        },
      },
      {
        ...valid,
        data: {
          ...valid.data,
          collections: [...valid.data.collections, ...valid.data.collections],
        },
      },
      {
        ...valid,
        data: {
          ...valid.data,
          workspaces: [
            {
              ...valid.data.workspaces[0],
              layout: { tabs: [], active: 0, rightPath: null, split: 50 },
            },
          ],
        },
      },
      {
        ...valid,
        data: {
          ...valid.data,
          searches: [
            {
              ...valid.data.searches[0],
              scope: { folder: "/", workspace: "workspace" },
            },
          ],
        },
      },
      {
        ...valid,
        data: {
          ...valid.data,
          fileTags: {
            "/projects/a.md": Array.from({ length: 21 }, () => "tag"),
          },
        },
      },
    ];
    cases.push({
      ...valid,
      data: {
        ...valid.data,
        workspaces: [{ ...valid.data.workspaces[0], view: ["cards"] }],
      },
    });
    for (const value of cases)
      expect(() => parseBackup(JSON.stringify(value))).toThrow();
  });
});
