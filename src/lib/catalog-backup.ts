import { webAddress } from "./web-address";
import {
  MAX_FILE_TAGS,
  MAX_FILE_TAG_LENGTH,
  normalizeFileTags,
} from "./file-tags";
import type {
  Bookmark,
  Catalog,
  Collection,
  Place,
  SavedSearch,
  Workspace,
} from "../types";

export const backupSections = [
  ["workspaces", "工作空间"],
  ["favourites", "收藏目录"],
  ["collections", "书签集合"],
  ["bookmarks", "书签"],
  ["searches", "智能文件夹"],
] as const;
export type BackupData = Pick<Catalog, (typeof backupSections)[number][0]> & {
  fileTags: Catalog["fileTags"];
};
const maxBytes = 1024 * 1024;
type Row = Record<string, unknown>;
function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("备份字段格式无效");
}
function object(value: unknown, fields: string[]): Row {
  check(value && typeof value === "object" && !Array.isArray(value));
  const row = value as Row;
  check(Object.keys(row).every((key) => fields.includes(key)));
  return row;
}
const string = (value: unknown, max = 8192): value is string =>
  typeof value === "string" && value.length <= max && !value.includes("\0");
const id = (value: unknown) => string(value, 128) && value.length > 0;
const path = (value: unknown) => string(value) && value.trim().length > 0;
const name = (value: unknown) => string(value) && value.trim().length > 0;
const strings = (value: unknown, valid: (value: unknown) => boolean = string) =>
  Array.isArray(value) &&
  value.length <= 2000 &&
  value.every((item) => valid(item));
const optional = (value: unknown, valid: (value: unknown) => boolean) =>
  value === undefined || valid(value);
const color = (value: unknown) =>
  string(value, 7) && /^#[\da-f]{6}$/i.test(value);
function fileTags(value: unknown): Catalog["fileTags"] {
  check(value && typeof value === "object" && !Array.isArray(value));
  const result: Catalog["fileTags"] = {};
  const rows = value as Record<string, unknown>;
  check(Object.keys(rows).length <= 20000);
  for (const [pathKey, tags] of Object.entries(rows)) {
    check(
      path(pathKey) &&
        Array.isArray(tags) &&
        tags.length <= MAX_FILE_TAGS &&
        tags.every(
          (tag) => string(tag, MAX_FILE_TAG_LENGTH) && tag.trim().length > 0,
        ),
    );
    const clean = normalizeFileTags(tags as string[]);
    if (clean.length) result[pathKey] = clean;
  }
  return result;
}
function url(value: unknown) {
  return string(value) && !!webAddress(value);
}
function rows(value: unknown, valid: (row: unknown) => void) {
  check(Array.isArray(value) && value.length <= 2000);
  const seen = new Set();
  for (const item of value) {
    valid(item);
    check(id(item.id) && !seen.has(item.id));
    seen.add(item.id);
  }
}
function workspace(value: unknown) {
  const v = object(value, [
    "id",
    "name",
    "description",
    "color",
    "paths",
    "links",
    "pinned",
    "archived",
    "view",
    "tab",
    "layout",
  ]);
  check(
    name(v.name) &&
      string(v.description) &&
      color(v.color) &&
      strings(v.paths, path) &&
      strings(v.links, id) &&
      strings(v.pinned, path),
  );
  check(
    optional(v.archived, (v) => typeof v === "boolean") &&
      optional(
        v.view,
        (v) => typeof v === "string" && ["cards", "list", "tiles"].includes(v),
      ) &&
      optional(v.tab, string),
  );
  if (v.layout !== undefined) {
    const layout = object(v.layout, ["tabs", "active", "rightPath", "split"]);
    check(
      strings(layout.tabs, path) &&
        (layout.tabs as unknown[]).length <= 12 &&
        Number.isInteger(layout.active) &&
        Number(layout.active) >= 0 &&
        Number(layout.active) < (layout.tabs as unknown[]).length,
    );
    check(
      (layout.rightPath === null || path(layout.rightPath)) &&
        typeof layout.split === "number" &&
        layout.split >= 25 &&
        layout.split <= 75,
    );
  }
}
function bookmark(value: unknown) {
  const v = object(value, [
    "id",
    "url",
    "title",
    "description",
    "image",
    "site",
    "collections",
    "tags",
    "favourite",
    "created",
    "kind",
  ]);
  check(
    url(v.url) &&
      string(v.title) &&
      strings(v.collections, id) &&
      strings(v.tags) &&
      typeof v.favourite === "boolean" &&
      typeof v.created === "number" &&
      Number.isFinite(v.created) &&
      v.created >= 0,
  );
  check(
    optional(v.description, string) &&
      optional(v.site, string) &&
      optional(v.kind, string) &&
      optional(v.image, (v) => v === null || v === "" || url(v)),
  );
}
function search(value: unknown) {
  const v = object(value, ["id", "name", "filters", "scope"]);
  check(name(v.name));
  const f = object(v.filters, [
    "query",
    "kind",
    "extension",
    "tag",
    "min",
    "max",
    "days",
    "textMode",
    "showHidden",
  ]);
  check(
    [f.query, f.kind, f.extension].every((value) => string(value, 1024)) &&
      optional(f.tag, (value) => string(value, 48)) &&
      typeof f.textMode === "boolean" &&
      optional(f.showHidden, (value) => typeof value === "boolean"),
  );
  check(
    [f.min, f.max, f.days].every(
      (value) =>
        string(value, 32) &&
        (value === "" ||
          (Number.isFinite(Number(value)) && Number(value) >= 0)),
    ),
  );
  check(!f.min || !f.max || Number(f.min) <= Number(f.max));
  const scope = object(v.scope, ["folder", "workspace", "machine", "mount"]);
  check(
    (path(scope.folder) &&
      scope.workspace === undefined &&
      scope.machine === undefined &&
      optional(scope.mount, (value) => typeof value === "boolean")) ||
      (id(scope.workspace) &&
        scope.folder === undefined &&
        scope.machine === undefined &&
        scope.mount === undefined) ||
      (scope.machine === true &&
        scope.folder === undefined &&
        scope.workspace === undefined &&
        scope.mount === undefined),
  );
}
export function parseBackup(text: string): BackupData {
  if (new TextEncoder().encode(text).length > maxBytes)
    throw new Error("资料备份最多 1 MiB");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("备份不是有效的 JSON");
  }
  const root = object(parsed, ["format", "schema_version", "data"]);
  check(
    root.format === "filemanager-catalog" &&
      (root.schema_version === 1 || root.schema_version === 2),
  );
  const data = object(root.data, [
    ...backupSections.map(([key]) => key),
    "fileTags",
  ]);
  rows(data.workspaces, workspace);
  rows(data.bookmarks, bookmark);
  rows(data.collections, (value) => {
    const v = object(value, ["id", "name", "icon", "color"]);
    check(name(v.name) && string(v.icon, 64) && color(v.color));
  });
  rows(data.favourites, (value) => {
    const v = object(value, ["id", "name", "path"]);
    check(name(v.name) && path(v.path));
  });
  rows(data.searches, search);
  const tags = root.schema_version === 2 ? fileTags(data.fileTags) : {};
  return {
    ...(data as unknown as Omit<BackupData, "fileTags">),
    fileTags: tags,
  };
}
export function exportBackup(catalog: Catalog): string {
  const data = Object.fromEntries(
    backupSections.map(([key]) => [key, catalog[key]]),
  );
  Object.assign(data, { fileTags: catalog.fileTags });
  const text =
    JSON.stringify(
      { format: "filemanager-catalog", schema_version: 2, data },
      null,
      2,
    ) + "\n";
  parseBackup(text);
  return text;
}
function merge<T extends { id: string }>(
  current: T[],
  incoming: T[],
  key: (row: T) => string,
) {
  const items = [...current];
  const known = new Map(current.map((row) => [key(row), row.id]));
  const ids = new Map<string, string>();
  for (const row of incoming) {
    const identity = key(row);
    let next = known.get(identity);
    if (!next) {
      next = crypto.randomUUID();
      items.push({ ...row, id: next });
      known.set(identity, next);
    }
    ids.set(row.id, next);
  }
  return { items, ids, added: items.length - current.length };
}
export function mergeBackup(catalog: Catalog, data: BackupData) {
  const collections = merge<Collection>(
    catalog.collections,
    data.collections,
    (row) => row.name,
  );
  const bookmarks = merge<Bookmark>(
    catalog.bookmarks,
    data.bookmarks.map((row) => ({
      ...row,
      collections: row.collections.flatMap(
        (id) => collections.ids.get(id) || [],
      ),
    })),
    (row) => row.url,
  );
  const workspaces = merge<Workspace>(
    catalog.workspaces,
    data.workspaces.map((row) => ({
      ...row,
      links: row.links.flatMap((id) => bookmarks.ids.get(id) || []),
    })),
    (row) => JSON.stringify([row.name, row.paths]),
  );
  const searches = merge<SavedSearch>(
    catalog.searches,
    data.searches
      .filter(
        (row) =>
          !row.scope.workspace || workspaces.ids.has(row.scope.workspace),
      )
      .map((row) => ({
        ...row,
        scope: row.scope.workspace
          ? { workspace: workspaces.ids.get(row.scope.workspace)! }
          : row.scope,
      })),
    (row) =>
      JSON.stringify([
        row.name,
        row.filters.query,
        row.filters.kind,
        row.filters.extension,
        row.filters.tag ?? "",
        row.filters.min,
        row.filters.max,
        row.filters.days,
        row.filters.textMode,
        row.filters.showHidden ?? false,
        row.scope.folder,
        row.scope.workspace,
        row.scope.machine ?? false,
        row.scope.mount ?? false,
      ]),
  );
  const favourites = merge<Place>(
    catalog.favourites,
    data.favourites,
    (row) => row.path,
  );
  const fileTags: Catalog["fileTags"] = { ...catalog.fileTags };
  let fileTagsAdded = 0;
  for (const [pathKey, tags] of Object.entries(data.fileTags)) {
    const before = fileTags[pathKey] || [];
    const merged = normalizeFileTags([...before, ...tags]);
    if (merged.length > before.length) fileTagsAdded++;
    if (merged.length) fileTags[pathKey] = merged;
  }
  return {
    catalog: {
      ...catalog,
      collections: collections.items,
      bookmarks: bookmarks.items,
      workspaces: workspaces.items,
      searches: searches.items,
      favourites: favourites.items,
      fileTags,
    },
    added: {
      collections: collections.added,
      bookmarks: bookmarks.added,
      workspaces: workspaces.added,
      searches: searches.added,
      favourites: favourites.added,
      fileTags: fileTagsAdded,
    },
  };
}
