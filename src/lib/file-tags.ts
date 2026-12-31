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

export type FileTagChange = {
  from: string;
  to?: string;
  remove?: boolean;
};

/** Apply path changes in order so a later move sees the previous result. */
export function applyFileTagChanges(
  fileTags: Catalog["fileTags"],
  changes: FileTagChange[],
) {
  const next = { ...fileTags };
  for (const change of changes) {
    const from = change.from;
    if (!from) continue;
    if (!change.remove && change.to === from) continue;
    const prefix = from.endsWith("/") ? from : `${from}/`;
    for (const [path, tags] of Object.entries(next)) {
      if (path !== from && !path.startsWith(prefix)) continue;
      if (change.remove || !change.to) {
        delete next[path];
        continue;
      }
      const suffix = path === from ? "" : path.slice(from.length);
      const target = `${change.to}${suffix}`;
      next[target] = normalizeFileTags([...(next[target] || []), ...tags]);
      if (target !== path) delete next[path];
    }
  }
  return next;
}

/** Remap exact files and all descendants when a file or folder changes path. */
export function remapFileTags(
  fileTags: Catalog["fileTags"],
  mappings: { from: string; to: string }[],
) {
  return applyFileTagChanges(fileTags, mappings);
}

export function pruneFileTags(fileTags: Catalog["fileTags"]) {
  const next: Catalog["fileTags"] = {};
  for (const [path, tags] of Object.entries(fileTags)) {
    const clean = normalizeFileTags(tags);
    if (clean.length) next[path] = clean;
  }
  return next;
}
