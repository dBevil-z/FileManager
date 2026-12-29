export type FolderTab = { id: string; path: string };
export type FolderTabs = {
  items: FolderTab[];
  active: string;
  closed?: FolderTab[];
};
export type TabAction =
  | { type: "restore"; state: FolderTabs }
  | { type: "navigate"; path: string }
  | { type: "open"; path: string; id: string }
  | { type: "duplicate"; path: string; id: string }
  | { type: "activate"; id: string }
  | { type: "move"; id: string; to: string }
  | { type: "close"; id: string }
  | { type: "close-many"; ids: string[]; fallback?: FolderTab }
  | { type: "reopen"; id: string };
export function restoreTabs(
  items: unknown,
  active: unknown,
  fallback: string,
): FolderTabs {
  const seen = new Set<string>();
  const tabs = Array.isArray(items)
    ? items
        .filter(
          (v): v is FolderTab =>
            v &&
            typeof v.id === "string" &&
            typeof v.path === "string" &&
            v.path.length > 0 &&
            !seen.has(v.id) &&
            Boolean(seen.add(v.id)),
        )
        .slice(0, 12)
    : [];
  if (!tabs.length) tabs.push({ id: "initial", path: fallback });
  return {
    items: tabs,
    active: tabs.some((t) => t.id === active) ? String(active) : tabs[0].id,
  };
}
export function tabsReducer(state: FolderTabs, action: TabAction): FolderTabs {
  if (action.type === "restore") return action.state;
  if (action.type === "navigate") {
    const existing =
      state.items.find(
        (t) => t.id === state.active && t.path === action.path,
      ) || state.items.find((t) => t.path === action.path);
    return existing
      ? { ...state, active: existing.id }
      : {
          ...state,
          items: state.items.map((t) =>
            t.id === state.active ? { ...t, path: action.path } : t,
          ),
        };
  }
  if (action.type === "reopen") {
    const tab = state.closed?.at(-1);
    if (!tab) return state;
    const existing = state.items.find((t) => t.path === tab.path);
    if (existing)
      return {
        ...state,
        active: existing.id,
        closed: state.closed!.slice(0, -1),
      };
    if (state.items.length >= 12) return state;
    return {
      items: [...state.items, { id: action.id, path: tab.path }],
      active: action.id,
      closed: state.closed!.slice(0, -1),
    };
  }
  if (action.type === "open" || action.type === "duplicate") {
    const existing =
      action.type === "open" &&
      (state.items.find(
        (t) => t.id === state.active && t.path === action.path,
      ) ||
        state.items.find((t) => t.path === action.path));
    if (existing) return { ...state, active: existing.id };
    if (state.items.length >= 12) return state;
    return {
      ...state,
      items: [...state.items, { id: action.id, path: action.path }],
      active: action.id,
    };
  }
  if (action.type === "move") {
    const from = state.items.findIndex((tab) => tab.id === action.id);
    const to = state.items.findIndex((tab) => tab.id === action.to);
    if (from < 0 || to < 0 || from === to) return state;
    const items = [...state.items];
    items.splice(to, 0, items.splice(from, 1)[0]);
    return { ...state, items };
  }
  if (action.type === "activate")
    return state.items.some((t) => t.id === action.id)
      ? { ...state, active: action.id }
      : state;
  const ids = action.type === "close" ? [action.id] : action.ids;
  const closed = state.items.filter((t) => ids.includes(t.id));
  let items = state.items.filter((t) => !ids.includes(t.id));
  if (!closed.length) return state;
  if (!items.length) {
    if (action.type !== "close-many" || !action.fallback) return state;
    items = [action.fallback];
  }
  const active =
    items.find((t) => t.id === state.active) ||
    state.items
      .slice(state.items.findIndex((t) => t.id === state.active) + 1)
      .find((t) => items.some((item) => item.id === t.id)) ||
    items.at(-1)!;
  return {
    items,
    closed: [...(state.closed || []), ...closed].slice(-12),
    active: active.id,
  };
}
