import type { SavedSearch, SearchFilters } from "../types";
import { basename } from "./files";
import { isRecentPath, recentFolders } from "./recent-folders";

export type SearchHistoryItem = Pick<SavedSearch, "filters" | "scope">;
export type RecentVisit = {
  path: string;
  name: string;
  kind: string;
  time?: number;
};

function row(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function boundedText(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" && value.length <= limit && !value.includes("\0")
  );
}

function searchItem(
  filters: unknown,
  scope: unknown,
): SearchHistoryItem | null {
  const { query, kind, extension, min, max, days, textMode, showHidden } =
    row(filters);
  if (
    !boundedText(query, 1024) ||
    /[\\/]/.test(query) ||
    /^(?:~|fileos:bytes:)/i.test(query.trim()) ||
    !boundedText(kind, 64) ||
    !boundedText(extension, 1024) ||
    /[\\/]/.test(extension) ||
    !boundedText(min, 32) ||
    !boundedText(max, 32) ||
    !boundedText(days, 32) ||
    textMode !== false ||
    (showHidden !== undefined && typeof showHidden !== "boolean")
  )
    return null;
  const normalizedExtension = extension
    .trim()
    .replace(/^\.+/, "")
    .toLowerCase();
  const size = (value: string) =>
    value === "" ||
    (value.trim() !== "" && Number(value) >= 0 && Number(value) <= 1_000_000);
  if (
    !size(min) ||
    !size(max) ||
    (min && max && Number(min) > Number(max)) ||
    (days !== "" &&
      (!Number.isInteger(Number(days)) ||
        Number(days) < 1 ||
        Number(days) > 36500)) ||
    ![query, kind, normalizedExtension, min, max, days].some((value) =>
      value.trim(),
    )
  )
    return null;
  const { machine, folder, workspace, mount } = row(scope);
  if (
    (machine !== undefined && machine !== true) ||
    (folder !== undefined && !isRecentPath(folder)) ||
    (workspace !== undefined &&
      (!boundedText(workspace, 128) || !workspace.trim())) ||
    (mount !== undefined &&
      (typeof mount !== "boolean" || folder === undefined)) ||
    [machine, folder, workspace].filter((value) => value !== undefined)
      .length !== 1
  )
    return null;
  return {
    filters: {
      query: query.trim(),
      kind,
      extension: normalizedExtension,
      min: min === "" ? "" : String(Number(min)),
      max: max === "" ? "" : String(Number(max)),
      days: days === "" ? "" : String(Number(days)),
      textMode: false,
      ...(showHidden ? { showHidden } : {}),
    },
    scope: {
      ...(machine ? { machine } : {}),
      ...(folder ? { folder } : {}),
      ...(workspace ? { workspace } : {}),
      ...(mount ? { mount } : {}),
    },
  };
}

export function normalizeSearchHistory(value: unknown): SearchHistoryItem[] {
  if (!Array.isArray(value)) return [];
  const items: SearchHistoryItem[] = [];
  const seen = new Set<string>();
  for (const input of value) {
    const { filters, scope } = row(input);
    const item = searchItem(filters, scope);
    if (!item) continue;
    const key = JSON.stringify(item);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length === 30) break;
  }
  return items;
}

export function rememberSearch(
  current: SearchHistoryItem[],
  filters: SearchFilters,
  scope: SavedSearch["scope"],
): SearchHistoryItem[] {
  const item = searchItem(filters, scope);
  return item ? normalizeSearchHistory([item, ...current]) : current;
}

export function normalizeRecentVisits(
  value: unknown,
  legacyFolders?: unknown,
): RecentVisit[] {
  if (!Array.isArray(value))
    return recentFolders(legacyFolders).map((path) => ({
      path,
      kind: "folder",
      name: basename(path),
    }));
  const items: RecentVisit[] = [];
  const seen = new Set<string>();
  for (const input of value) {
    const { path, name, kind, time } = row(input);
    if (
      !isRecentPath(path) ||
      !boundedText(name, 8192) ||
      !name ||
      !boundedText(kind, 64) ||
      !kind ||
      (time !== undefined &&
        (typeof time !== "number" ||
          !Number.isSafeInteger(time) ||
          time < 0 ||
          time > 8.64e15)) ||
      seen.has(path)
    )
      continue;
    seen.add(path);
    items.push({ path, name, kind, ...(time !== undefined ? { time } : {}) });
    if (items.length === 20) break;
  }
  return items;
}
