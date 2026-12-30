import { useEffect, useMemo, useState } from "react";
import { errorText, request } from "../api";
import { getLocale, t } from "../i18n";
import {
  appendDirectoryPage,
  directoryOffset,
  DIRECTORY_PAGE_SIZE,
} from "../lib/directory-pages";
import { groupLabel, isFolder, kindLabel, shortDate } from "../lib/files";
import type { Directory, Entry } from "../types";

type Branch = { listing?: Directory; loading?: boolean; error?: string };
type Row = {
  heading?: string;
  count?: number;
  entries?: Entry[];
  depth?: number;
  status?: string;
};

export function useFolderRows(
  listing: Directory | null,
  view: "icons" | "list" | "columns",
  columns: number,
  hidden: boolean,
  filter: string,
  sort: string,
  group: string,
  descending: boolean,
) {
  const [branches, setBranches] = useState(new Map<string, Branch>());
  const locale = getLocale();
  // Root pagination retains the first entry. A fresh listing invalidates child snapshots.
  useEffect(() => {
    setBranches((old) => (old.size ? new Map() : old));
  }, [listing?.path, listing?.entries[0], hidden]);

  function collapse(path: string) {
    setBranches((old) => {
      const next = new Map(old);
      const remove = (key: string) => {
        const branch = next.get(key);
        if (!branch) return;
        next.delete(key);
        for (const item of branch.listing?.entries ?? []) {
          if (item.is_dir) remove(item.path);
        }
      };
      remove(path);
      return next;
    });
  }

  async function read(path: string) {
    const previous = branches.get(path);
    if (previous?.loading) return;
    if (previous?.error) collapse(path);
    const current = previous?.error ? undefined : previous?.listing;
    const pending: Branch = { listing: current, loading: true };
    setBranches((old) => new Map(old).set(path, pending));
    function finish(result: Branch) {
      // Collapse, refresh and re-open all supersede an in-flight page.
      setBranches((old) =>
        old.get(path) === pending ? new Map(old).set(path, result) : old,
      );
    }
    try {
      const next = await request<Directory>("list_directory", {
        path,
        show_hidden: hidden,
        limit: DIRECTORY_PAGE_SIZE,
        paged: true,
        ...(current && {
          offset: directoryOffset(current),
          snapshot: current.snapshot,
        }),
      });
      const page = current ? appendDirectoryPage(current, current, next) : next;
      if (!page || page === current || page.path !== path)
        throw new Error(t("目录列表已过期或改变，请刷新后重试"));
      finish({ listing: page });
    } catch (e) {
      finish({ listing: current, error: errorText(e) });
    }
  }

  const compare = useMemo(() => {
    const collator = new Intl.Collator(locale, { numeric: true });
    const direction = descending ? -1 : 1;
    function byField(a: Entry, b: Entry) {
      switch (sort) {
        case "kind":
          return collator.compare(kindLabel(a), kindLabel(b));
        case "extension":
          return collator.compare(
            a.is_dir ? "" : a.extension,
            b.is_dir ? "" : b.extension,
          );
        case "modified":
        case "created":
        case "accessed":
        case "size":
        case "mode":
        case "allocated":
        case "links":
          return (a[sort] ?? -1) - (b[sort] ?? -1);
        case "inode":
          return collator.compare(
            a.inode_text ?? String(a.inode),
            b.inode_text ?? String(b.inode),
          );
        default:
          return collator.compare(a.name, b.name);
      }
    }
    return (a: Entry, b: Entry) =>
      Number(isFolder(b)) - Number(isFolder(a)) ||
      direction * byField(a, b) ||
      collator.compare(a.name, b.name);
  }, [locale, sort, descending]);
  const layout = useMemo(() => {
    const query = filter.toLowerCase();
    const roots = (listing?.entries ?? [])
      .filter((e) => !query || e.name.toLowerCase().includes(query))
      .sort(compare);
    const rows: Row[] = [];
    const parents = new Map<string, string>();
    if (view === "columns") return { rows, entries: roots, parents };
    const groups = new Map<string, Entry[]>();
    for (const entry of roots) {
      const label = isFolder(entry)
        ? t("文件夹")
        : group === "type"
          ? groupLabel(entry)
          : group === "date"
            ? shortDate(entry.modified, true)
            : t("文件");
      const bucket = groups.get(label);
      if (bucket) bucket.push(entry);
      else groups.set(label, [entry]);
    }
    const entries: Entry[] = [];
    const append = (items: Entry[], depth: number, parent?: string) => {
      let cells: Entry[] = [];
      for (const entry of items) {
        if (parent) parents.set(entry.path, parent);
        entries.push(entry);
        if (!cells.length) rows.push({ entries: cells, depth });
        cells.push(entry);
        const branch = entry.is_dir && branches.get(entry.path);
        if (branch) {
          const page = branch.listing;
          if (page)
            append([...page.entries].sort(compare), depth + 1, entry.path);
          if (
            !page?.entries.length ||
            branch.loading ||
            branch.error ||
            directoryOffset(page) < page.total
          )
            rows.push({ status: entry.path, depth: depth + 1 });
        }
        if (branch || depth || cells.length === columns) cells = [];
      }
    };
    for (const [heading, values] of groups) {
      if (view !== "list" || group !== "none")
        rows.push({ heading, count: values.length });
      append(values, 0);
    }
    return { rows, entries, parents };
  }, [listing, view, columns, filter, compare, group, locale, branches]);

  return { ...layout, branches, read, collapse, compare };
}
