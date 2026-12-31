import { describe, expect, it } from "vitest";
import { emptyCatalog } from "../types";
import {
  applyFileTagChanges,
  normalizeFileTags,
  remapFileTags,
  tagsForPath,
} from "./file-tags";

describe("file tags", () => {
  it("normalizes duplicate, whitespace and empty labels", () => {
    expect(normalizeFileTags(["  重要  ", "重要", "", "工作   资料"])).toEqual([
      "重要",
      "工作 资料",
    ]);
  });

  it("remaps files and descendants when a folder moves", () => {
    expect(
      remapFileTags(
        { "/old/a.txt": ["a"], "/old/nested/b.txt": ["b"], "/keep": ["k"] },
        [{ from: "/old", to: "/new" }],
      ),
    ).toEqual({
      "/new/a.txt": ["a"],
      "/new/nested/b.txt": ["b"],
      "/keep": ["k"],
    });
  });

  it("reads tags from a catalog without exposing the mutable record", () => {
    const catalog = { ...emptyCatalog, fileTags: { "/a": ["重要", "重要"] } };
    expect(tagsForPath(catalog, "/a")).toEqual(["重要"]);
  });

  it("applies ordered moves and removes a whole subtree", () => {
    expect(
      applyFileTagChanges(
        { "/old/a": ["a"], "/old/b": ["b"], "/new/a": ["existing"] },
        [
          { from: "/old", to: "/new" },
          { from: "/new/b", remove: true },
        ],
      ),
    ).toEqual({ "/new/a": ["existing", "a"] });
  });
});
