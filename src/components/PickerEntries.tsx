import {
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Check, ChevronRight, FolderOpen } from "lucide-react";
import { useDirectoryListing } from "../hooks/useDirectoryListing";
import { t } from "../i18n";
import {
  basename,
  displayPath,
  formatBytes,
  isFolder,
  shortDate,
} from "../lib/files";
import type { Entry } from "../types";
import { FileIcon } from "./FileIcon";
import type { FileView } from "./FileViewSwitch";
import { Button, ErrorState, IconButton, Loading } from "./ui";

type Navigate = {
  parent?: string | null;
  openFolder: (path: string) => void;
};

// Omit whole rows so the icon grid keeps its natural CSS tracks and file keys.
function usePickerRows(entries: Entry[], view: FileView | "parent") {
  const scroll = useRef<HTMLDivElement>(null);
  const [tracks, setTracks] = useState(1);
  const [focus, setFocus] = useState(-1);
  const grid = view === "icons";
  const enabled = entries.length > 80;
  useLayoutEffect(() => {
    if (!grid) return;
    const el = scroll.current!;
    const measure = () =>
      setTracks(getComputedStyle(el).gridTemplateColumns.split(" ").length);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [grid, entries.length > 0]);
  const columns = grid ? tracks : 1;
  const count = Math.ceil(entries.length / columns);
  const gap = grid ? 9 : 0;
  const stride = { icons: 134 + gap, parent: 34, columns: 31, list: 35 }[view];
  const virtual = useVirtualizer({
    enabled,
    count,
    getScrollElement: () => scroll.current,
    estimateSize: () => stride,
    scrollMargin: view === "parent" ? 32 : 0,
    overscan: grid ? 2 : 4,
    useFlushSync: false,
    initialRect: { width: 0, height: 350 },
    rangeExtractor: (range) => {
      const visible = defaultRangeExtractor(range);
      // Wheel scrolling must not unmount keyboard focus or its arrow-key targets.
      if (focus < 0 || focus >= entries.length) return visible;
      const row = Math.floor(focus / columns);
      for (const i of [row - 1, row, row + 1]) {
        if (i >= 0 && i < count && !visible.includes(i)) visible.push(i);
      }
      return visible.sort((a, b) => a - b);
    },
  });
  const indexes = virtual.getVirtualIndexes();
  const active =
    focus >= 0 && focus < entries.length
      ? focus
      : enabled
        ? (virtual.range?.startIndex ?? 0) * columns
        : undefined;
  const renderRows = (render: (entry: Entry, index: number) => ReactNode) => {
    if (!enabled) return entries.map(render);
    const nodes: ReactNode[] = [];
    let next = 0;
    const skip = (end: number) => {
      if (end > next)
        nodes.push(
          <div
            key={next}
            aria-hidden="true"
            style={{ gridColumn: "1/-1", height: (end - next) * stride - gap }}
          />,
        );
    };
    for (const index of indexes.length ? indexes : [0]) {
      skip(index);
      const start = index * columns;
      for (let i = start; i < Math.min(start + columns, entries.length); i++)
        nodes.push(render(entries[i], i));
      next = index + 1;
    }
    skip(count);
    // A stable total height keeps WebKit from clamping scrollTop as spacers move.
    return (
      <div
        style={{
          height: count * stride - gap,
          gridColumn: "1/-1",
          display: grid ? "grid" : undefined,
          gridTemplateColumns: "inherit",
          gap,
          alignContent: "start",
        }}
      >
        {nodes}
      </div>
    );
  };
  return {
    scroll,
    columns,
    active,
    stride,
    renderRows,
    onFocus: setFocus,
    onBlur: (event: FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocus(-1);
    },
  };
}

export function PickerEntries({
  multiple,
  children,
  rows,
  view,
  chosen,
  filesOnly,
  openFolder,
  toggle,
  acceptFile,
  parent,
}: Navigate & {
  multiple: boolean;
  children: ReactNode;
  rows: Entry[];
  view: FileView;
  chosen: Set<string>;
  filesOnly?: boolean;
  toggle: (path: string) => void;
  acceptFile: (path: string) => void;
}) {
  const grid = view === "icons";
  const columns = view === "columns";
  const firstClick = useRef<string | null>(null);
  const windowed = usePickerRows(rows, view);
  return (
    <div
      className={
        grid && rows.length ? "picker-files file-row icons" : "picker-files"
      }
      ref={windowed.scroll}
      onBlur={windowed.onBlur}
      role="listbox"
      aria-label={t("当前目录")}
      aria-multiselectable={multiple}
    >
      {children ??
        windowed.renderRows((entry, i) => {
          const folder = isFolder(entry);
          const selected = chosen.has(entry.path);
          const subtitle = folder ? t("文件夹") : formatBytes(entry.size);
          return (
            <div
              role="option"
              aria-setsize={rows.length}
              aria-posinset={i + 1}
              onFocus={() => windowed.onFocus(i)}
              tabIndex={i === (windowed.active ?? 0) ? 0 : -1}
              key={entry.path}
              title={entry.name}
              className={`picker-file ${grid ? "file-item icons size-small" : ""} ${selected ? "selected" : ""}`}
              aria-selected={selected}
              onKeyDown={(event) => {
                if (
                  event.target !== event.currentTarget ||
                  event.altKey ||
                  event.nativeEvent.isComposing
                )
                  return;
                const { key } = event;
                if (
                  key === "ArrowDown" ||
                  key === "ArrowUp" ||
                  (grid && (key === "ArrowRight" || key === "ArrowLeft"))
                ) {
                  const step =
                    grid && (key === "ArrowDown" || key === "ArrowUp")
                      ? windowed.columns
                      : 1;
                  const delta =
                    key === "ArrowDown" || key === "ArrowRight" ? step : -step;
                  const next = Math.max(
                    0,
                    Math.min(i + delta, rows.length - 1),
                  );
                  windowed.scroll.current
                    ?.querySelector<HTMLElement>(
                      `[aria-posinset="${next + 1}"]`,
                    )
                    ?.focus();
                } else if (columns && key === "ArrowLeft" && parent)
                  openFolder(parent);
                else if (columns && key === "ArrowRight" && folder)
                  openFolder(entry.path);
                else if (key === "Enter" || key === " ") {
                  if (folder && (key === "Enter" || filesOnly))
                    openFolder(entry.path);
                  else toggle(entry.path);
                } else return;
                event.preventDefault();
              }}
              onClick={(event) => {
                // A folder opens on the first click. The next click can land in the new column.
                if (columns && event.detail > 1) return;
                firstClick.current = entry.path;
                if (columns && folder) openFolder(entry.path);
                else if (!filesOnly || !folder) toggle(entry.path);
              }}
              onDoubleClick={() => {
                if (columns && firstClick.current !== entry.path) return;
                if (!folder) acceptFile(entry.path);
                else if (!columns) openFolder(entry.path);
              }}
            >
              {columns && folder && !filesOnly && (
                <input
                  type="checkbox"
                  tabIndex={-1}
                  checked={selected}
                  aria-label={t("选择 {0}", entry.name)}
                  readOnly
                  onClick={(ev) => {
                    ev.stopPropagation();
                    if (ev.detail <= 1) toggle(entry.path);
                  }}
                />
              )}
              <FileIcon entry={entry} thumbnail={grid} />
              <span className="file-name" dir="auto">
                {entry.name}
              </span>
              {grid ? (
                <small className="file-subtitle">{subtitle}</small>
              ) : (
                !columns && (
                  <>
                    <small className="picker-date">
                      {shortDate(entry.modified)}
                    </small>
                    <small>{subtitle}</small>
                    {!folder && <i aria-hidden="true" />}
                  </>
                )
              )}
              {folder &&
                (columns ? (
                  <ChevronRight size={14} aria-hidden />
                ) : (
                  <IconButton
                    label={t("打开 {0}", entry.name)}
                    tabIndex={-1}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      openFolder(entry.path);
                    }}
                  >
                    <FolderOpen size={15} />
                  </IconButton>
                ))}
              {selected && !(columns && folder) && (
                <Check className="picker-check" size={15} />
              )}
            </div>
          );
        })}
    </div>
  );
}

type ColumnProps = {
  path: string;
  hidden: boolean;
  revision: number;
} & Navigate;

function ParentColumn({
  path,
  hidden,
  revision,
  openFolder,
  current,
}: ColumnProps & { current: string }) {
  const { data, loading, error, refresh, more, loadingMore, loadMore } =
    useDirectoryListing(path, hidden, revision);
  const folders = data?.entries.filter(isFolder) ?? [];
  const windowed = usePickerRows(folders, "parent");
  const { scroll: root, stride } = windowed;
  const activeIndex = Math.max(
    0,
    folders.findIndex((entry) => entry.path === current),
  );
  useLayoutEffect(() => {
    const panel = root.current!;
    panel.scrollTop = 32 + activeIndex * stride - panel.clientHeight / 2;
  }, [current, data, activeIndex, root, stride]);
  return (
    <div className="column-list" ref={root} onBlur={windowed.onBlur}>
      <div className="column-label">
        <button title={path} onClick={() => openFolder(path)}>
          <strong>{basename(displayPath(path, ""))}</strong>
        </button>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState error={error} retry={() => void refresh()} />
      ) : (
        <>
          {windowed.renderRows((entry, i) => (
            <button
              key={entry.path}
              tabIndex={i === (windowed.active ?? activeIndex) ? 0 : -1}
              onFocus={() => windowed.onFocus(i)}
              onKeyDown={(event) => {
                if (
                  event.altKey ||
                  !["ArrowUp", "ArrowDown"].includes(event.key)
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "ArrowUp"
                    ? event.currentTarget.previousElementSibling
                    : event.currentTarget.nextElementSibling;
                if (next instanceof HTMLButtonElement) next.focus();
              }}
              title={entry.name}
              className={entry.path === current ? "trail" : ""}
              aria-current={entry.path === current ? "step" : undefined}
              onClick={(event) => {
                if (event.detail <= 1) openFolder(entry.path);
              }}
            >
              <FileIcon entry={entry} />
              <span dir="auto">{entry.name}</span>
              <ChevronRight size={14} />
            </button>
          ))}
          {more && (
            <Button disabled={loadingMore} onClick={() => void loadMore()}>
              {t("载入更多")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function PickerColumns({
  path,
  parent,
  hidden,
  revision,
  openFolder,
  children,
}: ColumnProps & { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = root.current!;
    const scroll = () => {
      panel.scrollLeft = panel.scrollWidth;
    };
    scroll();
    const observer = new ResizeObserver(scroll);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [path, parent]);
  // Keep the two nearest ancestors; byte paths must use the backend's parent.
  const ancestors: string[] = [];
  if (path.startsWith("/")) {
    const parts = path.split("/").filter(Boolean);
    parts.pop();
    if (parts.length > 1) ancestors.push("/" + parts.slice(0, -1).join("/"));
    if (path !== "/") ancestors.push("/" + parts.join("/"));
  } else if (parent) ancestors.push(parent);
  return (
    <div className="columns-view picker-columns" ref={root}>
      {ancestors.map((folder, i) => (
        <ParentColumn
          key={folder}
          path={folder}
          current={ancestors[i + 1] || path}
          hidden={hidden}
          revision={revision}
          openFolder={openFolder}
        />
      ))}
      <div className="picker-current">
        <div className="column-label" title={path}>
          <strong>{basename(displayPath(path, ""))}</strong>
        </div>
        {children}
      </div>
    </div>
  );
}
