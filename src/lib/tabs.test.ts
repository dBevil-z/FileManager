import { describe, it, expect } from "vitest";
import { restoreTabs, tabsReducer } from "./tabs";
describe("folder tabs", () => {
  it("repairs invalid sessions and limits restored tabs", () => {
    expect(restoreTabs(null, null, "/home").items).toEqual([
      { id: "initial", path: "/home" },
    ]);
    const v = restoreTabs(
      Array.from({ length: 20 }, (_, i) => ({ id: String(i), path: "/d" + i })),
      "missing",
      "/",
    );
    expect(v.items).toHaveLength(12);
    expect(v.active).toBe("0");
    expect(
      restoreTabs(
        [
          { id: "a", path: "/a" },
          { id: "a", path: "/b" },
        ],
        "a",
        "/",
      ).items,
    ).toHaveLength(1);
  });
  it("keeps inactive paths intact and picks the adjacent tab on close", () => {
    let v = restoreTabs(
      [
        { id: "a", path: "/a" },
        { id: "b", path: "/b" },
      ],
      "a",
      "/",
    );
    v = tabsReducer(v, { type: "navigate", path: "/new" });
    expect(v.items[1].path).toBe("/b");
    v = tabsReducer(v, { type: "activate", id: "b" });
    v = tabsReducer(v, { type: "close", id: "b" });
    expect(v.active).toBe("a");
    expect(v.items[0].path).toBe("/new");
    expect(tabsReducer(v, { type: "close", id: "a" })).toBe(v);
  });
  it("bounds new tabs and ignores unknown activation", () => {
    const v = restoreTabs(
      Array.from({ length: 12 }, (_, i) => ({ id: String(i), path: "/" })),
      "0",
      "/",
    );
    expect(tabsReducer(v, { type: "open", id: "extra", path: "/extra" })).toBe(
      v,
    );
    expect(tabsReducer(v, { type: "activate", id: "unknown" })).toBe(v);
  });
});

it("reopens closed tabs in reverse order and preserves history when opening a new tab", () => {
  let state = restoreTabs(
    [
      { id: "a", path: "/a" },
      { id: "b", path: "/b" },
      { id: "c", path: "/c" },
    ],
    "b",
    "/",
  );
  state = tabsReducer(state, { type: "close", id: "b" });
  state = tabsReducer(state, { type: "close", id: "c" });
  state = tabsReducer(state, { type: "open", id: "d", path: "/d" });
  state = tabsReducer(state, { type: "reopen", id: "restored-c" });
  expect(state.items.at(-1)).toEqual({ id: "restored-c", path: "/c" });
  expect(state.active).toBe("restored-c");
  state = tabsReducer(state, { type: "reopen", id: "restored-b" });
  expect(state.items.at(-1)?.path).toBe("/b");
  expect(tabsReducer(state, { type: "reopen", id: "empty" })).toBe(state);
});

it("bounds closed history and does not consume it at the open-tab limit", () => {
  let state = restoreTabs(null, null, "/");
  expect(tabsReducer(state, { type: "close", id: "missing" })).toBe(state);
  expect(tabsReducer(state, { type: "close", id: "initial" })).toBe(state);
  for (let index = 0; index < 20; index++) {
    state = tabsReducer(state, {
      type: "open",
      id: String(index),
      path: "/" + index,
    });
    state = tabsReducer(state, { type: "close", id: String(index) });
  }
  expect(state.closed).toHaveLength(12);
  for (let index = 0; index < 11; index++)
    state = tabsReducer(state, {
      type: "open",
      id: "new-" + index,
      path: "/new/" + index,
    });
  expect(tabsReducer(state, { type: "reopen", id: "full" })).toBe(state);
  expect(state.closed).toHaveLength(12);
});

it("reuses an existing directory when navigating and opening from another entry", () => {
  const state = restoreTabs(
    [
      { id: "a", path: "/a" },
      { id: "b", path: "/b" },
    ],
    "a",
    "/",
  );
  for (const action of [
    { type: "navigate" as const, path: "/b" },
    { type: "open" as const, id: "new", path: "/b" },
  ]) {
    const next = tabsReducer(state, action);
    expect(next.active).toBe("b");
    expect(next.items).toEqual(state.items);
  }
});

it.each([
  [["a", "b"], ["c", "d"], "c"],
  [["c", "d"], ["a", "b"], "b"],
  [["a", "c", "d"], ["b"], "b"],
])(
  "closes a group and keeps or selects an adjacent active tab",
  (ids, remaining, active) => {
    const state = restoreTabs(
      ["a", "b", "c", "d"].map((id) => ({ id, path: "/" + id })),
      "b",
      "/",
    );
    const next = tabsReducer(state, { type: "close-many", ids });
    expect(next.items.map((tab) => tab.id)).toEqual(remaining);
    expect(next.active).toBe(active);
    expect(next.closed?.map((tab) => tab.id)).toEqual(ids);
    const reopened = tabsReducer(next, { type: "reopen", id: "restored" });
    expect(reopened.items.at(-1)?.path).toBe("/" + ids.at(-1));
  },
);

it("closes every tab into a fresh fallback and keeps the old tabs reopenable", () => {
  const state = restoreTabs(
    [
      { id: "a", path: "/a" },
      { id: "b", path: "/b" },
    ],
    "a",
    "/",
  );
  const ids = ["a", "b"];
  const fallback = { id: "home", path: "/home" };
  expect(tabsReducer(state, { type: "close-many", ids })).toBe(state);
  const next = tabsReducer(state, { type: "close-many", ids, fallback });
  expect(next.items).toEqual([fallback]);
  expect(next.active).toBe("home");
  expect(next.closed).toEqual(state.items);
  expect(tabsReducer(next, { type: "close-many", ids: ["missing"] })).toBe(
    next,
  );
});

it("keeps explicit duplicate tabs and reuses matching directories at the tab limit", () => {
  let state = restoreTabs(null, null, "/home");
  state = tabsReducer(state, {
    type: "duplicate",
    id: "duplicate",
    path: "/home",
  });
  expect(state.items).toHaveLength(2);
  expect(state.active).toBe("duplicate");
  expect(
    tabsReducer(state, { type: "open", id: "ignored", path: "/home" }).active,
  ).toBe("duplicate");
  for (let i = 0; i < 10; i++)
    state = tabsReducer(state, { type: "open", id: String(i), path: "/" + i });
  const reused = tabsReducer(state, {
    type: "open",
    id: "ignored",
    path: "/home",
  });
  expect(reused.items).toEqual(state.items);
  expect(reused.active).toBe("initial");
  state = { ...state, closed: [{ id: "closed", path: "/home" }] };
  const reopened = tabsReducer(state, { type: "reopen", id: "ignored" });
  expect(reopened.items).toEqual(state.items);
  expect(reopened.active).toBe("initial");
  expect(reopened.closed).toEqual([]);
});

it("moves a tab by stable id without changing which page is active", () => {
  const state = restoreTabs(
    ["a", "b", "c"].map((id) => ({ id, path: "/" + id })),
    "a",
    "/",
  );
  const moved = tabsReducer(state, { type: "move", id: "a", to: "c" });
  expect(moved.items.map((tab) => tab.id)).toEqual(["b", "c", "a"]);
  expect(moved.active).toBe("a");
  expect(tabsReducer(moved, { type: "move", id: "a", to: "missing" })).toBe(
    moved,
  );
  expect(tabsReducer(moved, { type: "move", id: "a", to: "b" })).toEqual(state);
});
