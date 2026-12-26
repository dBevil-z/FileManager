import { expect, it } from "vitest";
import type { SearchFilters } from "../types";
import {
  normalizeRecentVisits,
  normalizeSearchHistory,
  rememberSearch,
} from "./search-history";

const filters: SearchFilters = {
  query: "计划",
  kind: "",
  extension: "",
  min: "",
  max: "",
  days: "",
  textMode: false,
};

it("records only bounded, valid name and filter searches in most-recent order", () => {
  const scope = { machine: true };
  const initial = normalizeSearchHistory(
    Array.from({ length: 35 }, (_, index) => ({
      filters: { ...filters, query: `项目${index}` },
      scope,
    })),
  );
  expect(initial).toHaveLength(30);
  const current = rememberSearch(
    initial,
    { ...filters, query: " 项目1 " },
    scope,
  );
  expect(current[0].filters.query).toBe("项目1");
  expect(current.filter((item) => item.filters.query === "项目1")).toHaveLength(
    1,
  );
  expect(
    rememberSearch(current, filters, { folder: "/mount", mount: true })[0]
      .scope,
  ).toEqual({ folder: "/mount", mount: true });
  expect(
    rememberSearch(
      current,
      { ...filters, query: "", days: "7", kind: "pdf" },
      scope,
    )[0].filters.days,
  ).toBe("7");
  for (const unsafe of [
    { query: "/private/path" },
    { query: "folder/private" },
    { query: "fileos:bytes:encoded" },
    { textMode: true },
    { min: "2", max: "1" },
    { days: "0" },
    { query: "", showHidden: true },
  ])
    expect(rememberSearch(current, { ...filters, ...unsafe }, scope)).toBe(
      current,
    );
  expect(rememberSearch(current, filters, { ...scope, folder: "/tmp" })).toBe(
    current,
  );
});

it("migrates old directory visits without inventing timestamps and bounds new visits", () => {
  expect(
    normalizeRecentVisits(undefined, ["/old/path", "relative", "/old/path"]),
  ).toEqual([{ path: "/old/path", name: "path", kind: "folder" }]);
  expect(normalizeRecentVisits([], ["/old/path"])).toEqual([]);
  const visit = { path: "/a.pdf", name: "a.pdf", kind: "pdf", time: 1_000 };
  const visits = normalizeRecentVisits([
    { ...visit, time: Infinity },
    { ...visit, path: "https://example.com" },
    visit,
    { ...visit, time: 900 },
    ...Array.from({ length: 25 }, (_, index) => ({
      ...visit,
      path: `/pdf/${index}`,
    })),
  ]);
  expect(visits).toHaveLength(20);
  expect(visits[0]).toEqual(visit);
  expect(visits[1].path).toBe("/pdf/0");
});
