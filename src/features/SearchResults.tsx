import { useEffect, useRef, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Eye, FolderOpen } from "lucide-react";
import { FileIcon } from "../components/FileIcon";
import { IconButton } from "../components/ui";
import { getLocale, t } from "../i18n";
import {
  basename,
  formatBytes,
  isFolder,
  kindLabel,
  shortDate,
} from "../lib/files";
import type { Entry } from "../types";

export function searchPath(path: string, home: string, parent = false) {
  let display = path;
  if (path.startsWith("fileos:bytes:")) {
    try {
      const bytes = atob(
        path
          .slice("fileos:bytes:".length)
          .replace(/-/g, "+")
          .replace(/_/g, "/"),
      );
      display = new TextDecoder().decode(
        Uint8Array.from(bytes, (char) => char.charCodeAt(0)),
      );
    } catch {
      return path;
    }
  }
  if (parent) display = display.slice(0, display.lastIndexOf("/")) || "/";
  return home && (display === home || display.startsWith(home + "/"))
    ? "~" + display.slice(home.length)
    : display;
}

let relative: Intl.RelativeTimeFormat | undefined;
let relativeLocale: string;
export function visitTime(seconds: number) {
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - seconds) / 60));
  if (!minutes) return t("刚刚");
  if (!relative || relativeLocale !== getLocale()) {
    relativeLocale = getLocale();
    relative = new Intl.RelativeTimeFormat(relativeLocale, { numeric: "auto" });
  }
  if (minutes < 60) return relative.format(-minutes, "minute");
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 10080)
    return relative.format(-Math.floor(minutes / 1440), "day");
  return shortDate(seconds);
}

function SearchName({ entry, query }: { entry: Entry; query: string }) {
  const word = query.includes("/") ? basename(query) : query;
  if (!word) return entry.name;
  const match = new RegExp(
    `(${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`,
    "iu",
  );
  return entry.name
    .split(match)
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}

export function SearchResults({
  entries,
  home,
  query,
  selected,
  listId,
  onSelect,
  onOpen,
  onPeek,
  onReveal,
}: {
  entries: Entry[];
  home: string;
  query: string;
  selected: string | undefined;
  listId: string;
  onSelect: (index: number) => void;
  onOpen: (entry: Entry) => void;
  onPeek: (entry: Entry) => void;
  onReveal: (entry: Entry) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtualized = entries.length > 50;
  const index = entries.findIndex((entry) => entry.path === selected);
  const virtual = useVirtualizer({
    enabled: virtualized,
    count: entries.length,
    getScrollElement: () => scroll.current,
    getItemKey: (at) => entries[at]?.path ?? at,
    estimateSize: () => 62,
    useFlushSync: false,
    overscan: 6,
  });
  useEffect(() => {
    if (!selected || index < 0) return;
    if (virtualized) virtual.scrollToIndex(index, { align: "auto" });
    else
      scroll.current?.children[index]?.scrollIntoView?.({ block: "nearest" });
  }, [selected, index, virtualized, virtual]);
  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const inList = event.target === event.currentTarget;
    const onFile =
      event.target instanceof HTMLElement &&
      event.target.classList.contains("search-file-link");
    if (!inList && !onFile) return;
    const entry = entries[index < 0 ? 0 : index];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      onSelect(
        index < 0 && event.key === "ArrowUp"
          ? entries.length - 1
          : Math.min(
              entries.length - 1,
              Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)),
            ),
      );
      if (!inList) scroll.current?.focus();
    } else if (
      entry &&
      (event.key === " " || (inList && event.key === "Enter"))
    ) {
      event.preventDefault();
      if (event.key === " ") onPeek(entry);
      else onOpen(entry);
    }
  }
  const row = (entry: Entry, at: number) => (
    <div
      className={`search-result-row ${entry.path === selected ? "search-selected" : ""}`}
      onFocus={() => onSelect(at)}
      role="listitem"
      aria-posinset={at + 1}
      aria-setsize={entries.length}
    >
      <button
        type="button"
        className="search-file-link"
        tabIndex={at === Math.max(0, index) ? 0 : -1}
        title={searchPath(entry.path, "")}
        onClick={() => onOpen(entry)}
      >
        <FileIcon entry={entry} />
        <span>
          <span className="search-ellipsis">
            <SearchName entry={entry} query={query} />
          </span>
          <small className="search-ellipsis">
            {searchPath(entry.path, home, true)}
          </small>
        </span>
      </button>
      <small className="search-size">
        {isFolder(entry) ? kindLabel(entry) : formatBytes(entry.size)}
      </small>
      <div className="search-row-tail">
        <time
          className="search-time"
          dateTime={
            entry.modified
              ? new Date(entry.modified * 1000).toISOString()
              : undefined
          }
        >
          {entry.modified ? visitTime(entry.modified) : ""}
        </time>
        <div className="search-row-actions">
          <IconButton
            label={t("快速预览")}
            tabIndex={at === Math.max(0, index) ? 0 : -1}
            onClick={() => onPeek(entry)}
          >
            <Eye size={16} />
          </IconButton>
          <IconButton
            label={t("定位文件")}
            tabIndex={at === Math.max(0, index) ? 0 : -1}
            onClick={() => onReveal(entry)}
          >
            <FolderOpen size={16} />
          </IconButton>
        </div>
      </div>
    </div>
  );
  return (
    <div
      className="search-results-list"
      id={listId}
      role="list"
      aria-label={t("搜索结果")}
      tabIndex={0}
      ref={scroll}
      onKeyDown={handleKey}
    >
      {virtualized ? (
        <div
          role="presentation"
          className="search-virtual-spacer"
          style={{ height: virtual.getTotalSize() }}
        >
          {virtual.getVirtualItems().map((item) => (
            <div
              role="presentation"
              key={item.key}
              className="search-virtual-row"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {row(entries[item.index], item.index)}
            </div>
          ))}
        </div>
      ) : (
        entries.map((entry, at) => (
          <div role="presentation" key={entry.path}>
            {row(entry, at)}
          </div>
        ))
      )}
    </div>
  );
}
