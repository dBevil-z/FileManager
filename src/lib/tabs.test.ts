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
      path: "/new",
    });
  expect(tabsReducer(state, { type: "reopen", id: "full" })).toBe(state);
  expect(state.closed).toHaveLength(12);
});
