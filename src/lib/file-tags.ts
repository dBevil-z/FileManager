import type { Catalog } from "../types";

export const MAX_FILE_TAGS = 20;
export const MAX_FILE_TAG_LENGTH = 48;

export function normalizeFileTags(values: Iterable<string>) {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const tag = value.trim().replace(/\s+/g, " ");
    if (!tag || tag.length > MAX_FILE_TAG_LENGTH || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= MAX_FILE_TAGS) break;
  }
  return tags;
}

export function tagsForPath(catalog: Catalog, path: string) {
  return normalizeFileTags(catalog.fileTags[path] || []);
}

/** Remap exact files and all descendants when a file or folder changes path. */
export function remapFileTags(
  fileTags: Catalog["fileTags"],
  mappings: { from: string; to: string }[],
) {
  const next = { ...fileTags };
  for (const { from, to } of mappings) {
    if (!from || !to || from === to) continue;
    const prefix = from.endsWith("/") ? from : `${from}/`;
    for (const [path, tags] of Object.entries(fileTags)) {
      if (path !== from && !path.startsWith(prefix)) continue;
      const suffix = path === from ? "" : path.slice(from.length);
      const target = `${to}${suffix}`;
      next[target] = [...tags];
      delete next[path];
    }
  }
  return next;
}

export function pruneFileTags(fileTags: Catalog["fileTags"]) {
  const next: Catalog["fileTags"] = {};
  for (const [path, tags] of Object.entries(fileTags)) {
    const clean = normalizeFileTags(tags);
    if (clean.length) next[path] = clean;
  }
  return next;
}
