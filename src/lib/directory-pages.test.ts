import { expect, it } from "vitest";
import { appendDirectoryPage, directoryOffset } from "./directory-pages";
import type { Directory } from "../types";
const page = (
  snapshot: string,
  offset: number,
  names: string[],
): Directory => ({
  path: "/demo",
  display_path: "/demo",
  parent: "/",
  entries: names.map((name) => ({ name, path: `/demo/${name}` }) as any),
  total: 4,
  warnings: [],
  writable: true,
  snapshot,
  next_offset: offset,
});
it("appends only to the exact snapshot and rejects late, duplicate and out-of-order responses", () => {
  const current = page("a", 2, ["1", "2"]);
  const next = page("a", 4, ["3", "4"]);
  expect(
    appendDirectoryPage(current, current, next)?.entries.map((v) => v.name),
  ).toEqual(["1", "2", "3", "4"]);
  expect(
    appendDirectoryPage(page("new", 2, ["1", "2"]), current, next)?.snapshot,
  ).toBe("new");
  const appended = appendDirectoryPage(current, current, next)!;
  expect(appendDirectoryPage(appended, current, next)).toBe(appended);
  expect(appendDirectoryPage(null, current, next)).toBeNull();
  expect(
    appendDirectoryPage(current, current, page("wrong", 4, ["3", "4"])),
  ).toBe(current);
  expect(directoryOffset(current)).toBe(2);
});
