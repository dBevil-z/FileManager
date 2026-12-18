import { expect, it } from "vitest";
import { recentFolders, visitFolder } from "./recent-folders";

it("keeps at most twenty unique valid directory references in visit order", () => {
  const values = recentFolders([
    null,
    "relative",
    "/a",
    "/a",
    "/b",
    "fileos:bytes:L2H_",
    "/bad\0name",
    ...Array.from({ length: 30 }, (_, i) => "/" + i),
  ]);
  expect(values.slice(0, 3)).toEqual(["/a", "/b", "fileos:bytes:L2H_"]);
  expect(values).toHaveLength(20);
  expect(visitFolder(values, "/b").slice(0, 3)).toEqual([
    "/b",
    "/a",
    "fileos:bytes:L2H_",
  ]);
  expect(visitFolder(values, "/a")).toBe(values);
  expect(recentFolders({ path: "/a" })).toEqual([]);
});
