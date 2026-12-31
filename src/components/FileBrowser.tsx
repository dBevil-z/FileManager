import { shortcutDefaults } from "../lib/shortcuts";
import { applyFileTagChanges, remapFileTags } from "../lib/file-tags";
import "../styles/file-actions-menu.css";
import { addFavourites, removeFavourites } from "../lib/favourites";
import { useViewState } from "../hooks/useViewState";
import { useViewScroll } from "../hooks/useViewScroll";
import { smoothWheel } from "../lib/smooth-wheel";
import { viewKey } from "../lib/view-memory";
import { getLocale, t } from "../i18n";
import {
  dropPath,
  startFileDrag,
  leaveDropTarget,
  webDropPaths,
} from "../lib/drag";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Mail,
  Wifi,
  Smartphone,
  ClipboardCopy,
  CopyPlus,
  FolderInput,
  FolderSymlink,
  FilePen,
  Send,
  Share2,
  RefreshCw,
  Puzzle,
  AppWindow,
  FolderSearch,
  Columns3,
  PanelRight,
  Search,
  Plus,
  ChevronRight,
  ChevronDown,
  FolderPlus,
  ArrowDownAZ,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Copy,
  Scissors,
  ClipboardPaste,
  Pencil,
  Trash2,
  Link2,
  Terminal,
  Code2,
  Star,
  RotateCcw,
  Info,
  Tag,
  ExternalLink,
  Layers,
  Palette,
  ArrowUp,
  Check,
  X,
  LayoutGrid,
  FolderOpen,
  FileArchive,
  PackageOpen,
  FilePlus2,
} from "lucide-react";
import { request, desktop, native, errorText } from "../api";
import { useApp } from "../context";
import { useFolderRows } from "../hooks/useFolderRows";
import "../styles/file-list.css";
import "../styles/file-dialogs.css";
import { useDirectoryListing } from "../hooks/useDirectoryListing";
import { useAsync } from "../hooks/useAsync";
import type { Directory, Entry } from "../types";
import { directoryOffset } from "../lib/directory-pages";
import {
  basename,
  displayPath as readablePath,
  formatBytes,
  isFolder,
  kindColors,
  kindLabel,
  normalizePath,
  shortDate,
  undoMessage,
  type UndoResult,
} from "../lib/files";
import { FileIcon, GlassFolder, SymbolGrid } from "./FileIcon";
import { FileViewSwitch, type FileView } from "./FileViewSwitch";
import { BatchToolsDialog } from "./BatchToolsDialog";
import { TidyRules } from "./TidyRules";
import { NewFileDialog, templates } from "./NewFileDialog";
import { DirectoryUsage } from "./DirectoryUsage";
import { FileTagsDialog } from "./FileTagsDialog";

import { ArchiveDialog, canExtract } from "./ArchiveDialog";
import {
  Badge,
  Button,
  Empty,
  ErrorState,
  IconButton,
  Loading,
  Menu,
  Modal,
  Select,
  Field,
  type MenuItem,
} from "./ui";

function fileSuffix(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot) : "";
}
const fields = [
  ["modified", "修改日期", 120],
  ["created", "创建时间", 120],
  ["accessed", "最近访问", 120],
  ["kind", "种类", 100],
  ["extension", "扩展名", 80],
  ["mode", "访问权限", 85],
  ["links", "硬链接数", 80],
  ["inode", "Inode", 112],
  ["allocated", "占用空间", 96],
  ["size", "大小", 84],
] as const;
type ListField = (typeof fields)[number];
const defaultFields = [
  "size",
  "modified",
  "kind",
  "extension",
  "created",
  "mode",
];
const descendingFirst = (key: string) =>
  ["size", "modified", "accessed", "created", "allocated", "links"].includes(
    key,
  );

function ListFields({ close }: { close: () => void }) {
  const app = useApp();
  const [chosen, setChosen] = useState(
    app.settings.listFields ?? defaultFields,
  );
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={t("列表字段")}
      icon={<Columns3 size={16} />}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={() => setChosen(defaultFields)}>
            {t("恢复默认")}
          </Button>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            tone="primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void app
                .updateSettings({ listFields: chosen })
                .then(close, () => setBusy(false));
            }}
          >
            {t("保存")}
          </Button>
        </>
      }
    >
      <p className="muted">
        {t("名称始终显示。空间不足时优先显示最近勾选的字段。")}
      </p>
      <div className="list-fields">
        {fields.map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              disabled={busy}
              checked={chosen.includes(key)}
              onChange={(e) =>
                setChosen(
                  e.target.checked
                    ? [key, ...chosen]
                    : chosen.filter((k) => k !== key),
                )
              }
            />
            {t(label)}
          </label>
        ))}
      </div>
    </Modal>
  );
}
function fieldContent(entry: Entry, key: ListField[0]) {
  switch (key) {
    case "modified":
    case "accessed":
    case "created": {
      const date = entry[key];
      return (
        <span
          title={
            date ? new Date(date * 1000).toLocaleString(getLocale()) : undefined
          }
        >
          {shortDate(date)}
        </span>
      );
    }
    case "kind":
      return (
        <>
          <i style={{ background: kindColors[entry.kind] }} />
          {kindLabel(entry)}
        </>
      );
    case "extension":
      return (!entry.is_dir && entry.extension) || "—";
    case "inode":
      return entry.inode_text ?? entry.inode;
    case "mode":
      return entry.mode?.toString(8).padStart(4, "0") ?? "—";
    case "allocated":
    case "size":
      return formatBytes(entry[key]);
    default:
      return entry[key] ?? "—";
  }
}
const FileItemContent = memo(function FileItemContent({
  entry,
  icons,
  visible,
}: {
  entry: Entry;
  icons: boolean;
  visible: ListField[];
}) {
  return (
    <>
      <FileIcon entry={entry} thumbnail={icons} />
      <div className="file-name" title={entry.name}>
        {entry.name}
      </div>
      {icons ? (
        <div className="file-subtitle">
          {isFolder(entry)
            ? shortDate(entry.modified)
            : formatBytes(entry.size)}
        </div>
      ) : (
        visible.map(([key]) => (
          <span className={"file-meta file-" + key} key={key}>
            {fieldContent(entry, key)}
          </span>
        ))
      )}
    </>
  );
});
type BrowserProps = {
  path: string;
  memoryKey?: string;
  onNavigate: (path: string) => void;
  active: boolean;
  onActivate: () => void;
  onSelect: (entries: Entry[]) => void;
  onListing?: (entries: Entry[]) => void;
  reveal?: { path: string; at: number; items?: string[] } | null;
  dual?: boolean;
  showPreview: boolean;
  togglePreview: () => void;
};
let clipboard: { kind: "copy" | "move"; paths: string[] } | null = null;
export const command = (name: string) =>
  window.dispatchEvent(
    new CustomEvent("filemanager-command", { detail: name }),
  );
export function FileBrowser({
  path,
  memoryKey = "main",
  onNavigate,
  active,
  onActivate,
  onSelect,
  onListing,
  reveal,
  dual,
  showPreview,
  togglePreview,
}: BrowserProps) {
  const app = useApp();
  const newTemplates = templates.filter((template) =>
    app.settings.newFileTemplates.includes(template.id),
  );
  const scope = viewKey("folder", memoryKey, path);
  const [view, setView] = useViewState<FileView>(
    scope + ":view",
    () => (localStorage.getItem("filemanager-view") as FileView) || "icons",
  );
  const [hidden, setHidden] = useViewState(
    scope + ":hidden",
    () => localStorage.getItem("filemanager-browser-hidden") === "true",
  );
  const [filter, setFilter] = useViewState(scope + ":filter", "");
  const [size, setSize] = useViewState(
    scope + ":size",
    () => localStorage.getItem("filemanager-browser-size") || "medium",
  );
  const [sort, setSort] = useViewState(
    scope + ":sort",
    () => localStorage.getItem("filemanager-browser-sort") || "name",
  );
  const [descending, setDescending] = useViewState(
    scope + ":descending",
    () => {
      const stored = localStorage.getItem("filemanager-browser-descending");
      return stored === null ||
        sort !== localStorage.getItem("filemanager-browser-sort")
        ? descendingFirst(sort)
        : stored === "true";
    },
  );
  function changeSort(key: string) {
    setDescending(key === sort ? !descending : descendingFirst(key));
    setSort(key);
  }
  const [group, setGroup] = useViewState(
    scope + ":group",
    () => localStorage.getItem("filemanager-browser-group") || "none",
  );
  const groups = [
    ["none", t("不分组")],
    ["type", t("按种类分组")],
    ["date", t("按日期分组")],
  ];
  const locale = getLocale();
  useEffect(() => {
    if (!active) return;
    localStorage.setItem("filemanager-browser-hidden", String(hidden));
    localStorage.setItem("filemanager-browser-size", size);
    localStorage.setItem("filemanager-browser-sort", sort);
    localStorage.setItem("filemanager-browser-descending", String(descending));
    localStorage.setItem("filemanager-browser-group", group);
  }, [active, hidden, size, sort, descending, group]);
  const [selected, storeSelected] = useViewState<string[]>(
    scope + ":selected",
    [],
    (v): v is string[] =>
      Array.isArray(v) && v.every((p) => typeof p === "string"),
  );
  const [anchor, setAnchor] = useViewState(scope + ":anchor", "");
  const rangeEnd = useRef("");
  const [columnEntries, setColumnEntries] = useState(
    new Map<string, Entry[]>(),
  );
  const reportColumn = useCallback((folder: string, items: Entry[]) => {
    setColumnEntries((old) => {
      if (!items.length && !old.has(folder)) return old;
      const next = new Map(old);
      if (items.length) next.set(folder, items);
      else next.delete(folder);
      return next;
    });
  }, []);
  const [revealReady, setRevealReady] = useState<number | null>(null);
  const [menu, setMenu] = useState<{
    heading?: string;
    x: number;
    y: number;
    items: MenuItem[];
  } | null>(null);
  const [focusSearch, setFocusSearch] = useViewState(
    scope + ":filter-open",
    () => Boolean(filter),
  );
  const [insights, setInsights] = useViewState(scope + ":insights", false);
  const [box, setBox] = useState<{
    x: number;
    y: number;
    endX: number;
    endY: number;
  } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const preference = app.settings.listFields;
  const visible = useMemo(() => {
    let available = width - 235;
    const shown = new Set<string>();
    for (const key of Array.isArray(preference) ? preference : defaultFields) {
      const field = fields.find(([id]) => id === key);
      if (!field || shown.has(key) || field[2] + 8 > available) continue;
      shown.add(key);
      available -= field[2] + 8;
    }
    return fields.filter(([key]) => shown.has(key));
  }, [width, preference]);
  const editFields = () =>
    app.showModal(<ListFields close={() => app.showModal(null)} />);
  const stamp = useRef("");
  const load = useDirectoryListing(path, hidden, app.refresh);
  const { pageError, loadingMore } = load;
  useEffect(() => {
    if (active && load.data?.path === path)
      app.rememberFolder(path, load.data.display_path);
  }, [
    active,
    load.data?.path,
    load.data?.display_path,
    path,
    app.rememberFolder,
  ]);
  useEffect(() => {
    if (!reveal || !active || revealReady === reveal.at) return;
    let alive = true;
    setFilter("");
    void request<Entry>("file_info", { path: reveal.path })
      .then((entry) => {
        if (!alive) return;
        if (
          entry.hidden ||
          reveal.items?.some((p) =>
            basename(readablePath(p, "")).startsWith("."),
          )
        )
          setHidden(true);
        setRevealReady(reveal.at);
      })
      .catch((e) => {
        if (alive) app.notify(t(errorText(e)), true);
      });
    return () => {
      alive = false;
    };
  }, [reveal?.at, reveal?.path, active, revealReady]);
  // A file revealed from search/history may be beyond the initial page.
  useEffect(() => {
    const current = load.data;
    if (
      !reveal ||
      !active ||
      revealReady !== reveal.at ||
      load.loading ||
      !current ||
      current.path !== path ||
      current.show_hidden !== hidden ||
      directoryOffset(current) >= current.total
    )
      return;
    const loaded = new Set(current.entries.map((entry) => entry.path));
    if ((reveal.items ?? [reveal.path]).every((p) => loaded.has(p))) return;
    void load.loadMore();
  }, [reveal, revealReady, active, load.loading, load.data, path, hidden]);
  useViewScroll(
    scroll,
    viewKey(
      scope,
      view,
      size,
      descending ? sort + "-desc" : sort,
      group,
      String(hidden),
    ),
    load.data?.path === path,
    undefined,
    Boolean(reveal),
  );
  const staleListing =
    load.data?.path === path &&
    load.error === "目录列表已过期或改变，请刷新后重试";
  const ready = load.data?.path === path && (!load.error || staleListing);
  useEffect(() => {
    if (
      native &&
      ready &&
      scroll.current &&
      !app.settings.reduceMotion &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return smoothWheel(scroll.current);
  }, [ready, path, view, app.settings.reduceMotion]);
  // Finish the current read before applying changes that arrived during it.
  const [changedPath, setChangedPath] = useState<string | null>(null);
  useEffect(() => {
    if (changedPath === path && !load.loading && !loadingMore) {
      setChangedPath(null);
      void load.refresh();
    }
  }, [changedPath, path, load.loading, loadingMore, load.refresh]);
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail === path) setChangedPath(path);
    };
    window.addEventListener("filemanager-directory-change", changed);
    return () =>
      window.removeEventListener("filemanager-directory-change", changed);
  }, [path]);
  useEffect(() => {
    if (native) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void request<{ stamp: string }>("directory_stamp", { path })
        .then((v) => {
          if (stamp.current && stamp.current !== v.stamp) setChangedPath(path);
          stamp.current = v.stamp;
        })
        .catch(() => {});
    }, 2200);
    return () => window.clearInterval(timer);
  }, [path]);
  useEffect(() => {
    stamp.current = "";
    setChangedPath(null);
    setColumnEntries(new Map());
  }, [path]);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver((v) =>
      setWidth(v[0].contentRect.width),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const columns =
    view === "icons"
      ? Math.max(
          1,
          Math.floor(
            (width - 44) /
              (size === "small" ? 130 : size === "large" ? 248 : 160),
          ),
        )
      : 1;
  const {
    rows,
    entries,
    parents: treeParents,
    branches,
    read,
    collapse,
    compare,
  } = useFolderRows(
    load.data,
    view,
    columns,
    hidden,
    filter,
    sort,
    group,
    descending,
  );
  const { parents, entryIndexes } = useMemo(() => {
    const entryIndexes = new Map(entries.map((e, i) => [e.path, i]));
    if (view !== "columns") return { parents: treeParents, entryIndexes };
    const parents = new Map<string, string>();
    for (const [folder, items] of columnEntries)
      items.forEach((item, index) => {
        parents.set(item.path, folder);
        entryIndexes.set(item.path, index);
      });
    return { parents, entryIndexes };
  }, [entries, treeParents, view, columnEntries]);
  function entriesFor(key: string) {
    const parent = parents.get(key);
    return (
      (view === "columns" && parent && columnEntries.get(parent)) || entries
    );
  }
  const activeEntries = entriesFor(selected.at(-1) ?? "");
  function toggleFolder(path: string) {
    if (!branches.has(path)) return void read(path);
    collapse(path);
    setSelected((old) =>
      old.filter((key) => {
        for (let p = parents.get(key); p; p = parents.get(p))
          if (p === path) return false;
        return true;
      }),
    );
  }
  const selectedPaths = useMemo(() => new Set(selected), [selected]);
  const allSelected =
    view === "list" &&
    entries.length > 0 &&
    entries.every((e) => parents.has(e.path) || selectedPaths.has(e.path));
  function invertSelection() {
    const cursor = selected.at(-1) ?? anchor;
    const parent = parents.get(cursor);
    setSelected(
      entriesFor(cursor)
        .filter(
          (e) => parents.get(e.path) === parent && !selectedPaths.has(e.path),
        )
        .map((e) => e.path),
    );
    setAnchor(cursor);
  }
  function setSelected(update: React.SetStateAction<string[]>) {
    rangeEnd.current = "";
    storeSelected((old) => {
      const keys = typeof update === "function" ? update(old) : update;
      if (keys.length < 2 || !parents.size) return keys;
      // Never keep a second, hidden selection inside a selected directory.
      const paths = new Set(keys);
      return keys.filter((key) => {
        for (let p = parents.get(key); p; p = parents.get(p)) {
          if (paths.has(p)) return false;
        }
        return true;
      });
    });
  }
  const selection = useMemo(() => {
    if (!selected.length) return [];
    if (selected.length === 1) {
      const index = entryIndexes.get(selected[0]);
      return index === undefined ? [] : [entriesFor(selected[0])[index]];
    }
    const matched = new Map<string, Entry>();
    for (const list of view === "columns"
      ? [entries, ...columnEntries.values()]
      : [entries])
      for (const e of list)
        if (selectedPaths.has(e.path)) matched.set(e.path, e);
    return [...matched.values()];
  }, [entries, selected, selectedPaths, columnEntries, view, entryIndexes]);
  useEffect(() => {
    if (active) onSelect(selection);
  }, [selection, active, scope, app.page, onSelect]);
  useEffect(() => {
    if (active && load.data?.path === path) onListing?.(activeEntries);
  }, [active, load.data, path, activeEntries, onListing]);
  const virtualized = view !== "columns" && entries.length > 80;
  const virtual = useVirtualizer({
    enabled: virtualized,
    useFlushSync: false,
    getItemKey: useCallback(
      (i: number) =>
        rows[i]?.entries?.[0].path ??
        (rows[i]?.status ? "status-" + rows[i].status : i),
      [rows, size],
    ),
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: (i) =>
      rows[i]?.heading
        ? 40
        : view === "list" || rows[i]?.depth
          ? 38
          : size === "large"
            ? 240
            : size === "small"
              ? 150
              : 180,
    overscan: 4,
  });
  const scrollToEntry = useCallback(
    (entry: Entry, align: "auto" | "center") => {
      const index = rows.findIndex((row) => row.entries?.includes(entry));
      if (index >= 0) virtual.scrollToIndex(index, { align });
    },
    [rows, virtual],
  );
  const select = (
    e: Entry,
    event: Pick<React.MouseEvent, "ctrlKey" | "metaKey" | "shiftKey">,
  ) => {
    onActivate();
    const start = entryIndexes.get(anchor);
    const end = entryIndexes.get(e.path);
    if (
      event.shiftKey &&
      start !== undefined &&
      end !== undefined &&
      entriesFor(anchor) === entriesFor(e.path)
    ) {
      setSelected(
        entriesFor(e.path)
          .slice(Math.min(start, end), Math.max(start, end) + 1)
          .map((e) => e.path),
      );
      rangeEnd.current = e.path;
    } else if (event.ctrlKey || event.metaKey) {
      const visible = selection.map((item) => item.path);
      setSelected(
        selectedPaths.has(e.path)
          ? visible.filter((p) => p !== e.path)
          : [...visible, e.path],
      );
      setAnchor(e.path);
    } else {
      setSelected([e.path]);
      setAnchor(e.path);
    }
  };
  const open = (e: Entry) => (isFolder(e) ? onNavigate(e.path) : app.open(e));
  async function newFolder(parent = path) {
    const name = await app.prompt(t("新建文件夹"), t("未命名文件夹"));
    if (name) {
      try {
        const result = await request<{ entry: Entry }>("create_folder", {
          parent,
          name,
        });
        app.refreshAll();
        setSelected([result.entry.path]);
      } catch (e) {
        app.notify(String(e), true);
      }
    }
  }
  function newFile(template = newTemplates[0]?.id, directory = path) {
    if (!template) return;
    app.showModal(
      <NewFileDialog
        directory={directory}
        initialTemplate={template}
        close={() => app.showModal(null)}
        created={(entry) => setSelected([entry.path])}
      />,
    );
  }
  async function copy(
    kind: "copy" | "move",
    paths = selection.map((e) => e.path),
  ) {
    if (!paths.length) return;
    const value = { kind, paths };
    if (native) {
      try {
        await desktop("clipboard_write_files", value);
      } catch (e) {
        app.notify(String(e), true);
        return;
      }
    } else clipboard = value;
    app.notify(
      t(
        "{0} {1} 项",
        kind === "copy" ? t("已复制") : t("已剪切"),
        paths.length,
      ),
    );
  }
  async function paste(destination?: string) {
    if (!destination) {
      const parent = parents.get(selection[0]?.path);
      destination =
        parent && selection.every((e) => parents.get(e.path) === parent)
          ? parent
          : path;
    }
    let value = native ? null : clipboard;
    if (native) {
      try {
        const external = await desktop<{
          paths: string[];
          kind: "copy" | "move";
        }>("clipboard_read_files");
        if (external.paths.length) value = external;
      } catch (e) {
        app.notify(String(e), true);
        return;
      }
    }
    if (!value) return;
    const result = await app.operate(value.kind, value.paths, destination);
    if (!native && result && value.kind === "move" && clipboard === value)
      clipboard = null;
  }
  async function rename(items = selection) {
    const selection = items;
    if (!selection.length) return;
    if (selection.length === 1) {
      const entry = selection[0];
      const suffix = isFolder(entry) ? "" : fileSuffix(entry.name);
      const name = await app.prompt(
        t("重新命名"),
        entry.name,
        undefined,
        entry.name.length - suffix.length,
      );
      if (name && name !== entry.name) {
        if (
          !isFolder(entry) &&
          fileSuffix(name) !== suffix &&
          !(await app.confirm(
            t("更改文件扩展名？"),
            t("更改扩展名可能影响关联应用。"),
          ))
        )
          return;
        try {
          await request("rename_apply", {
            items: [{ path: entry.path, name }],
          });
          const parent =
            entry.path.slice(0, entry.path.lastIndexOf("/")) || "/";
          const nextPath = parent === "/" ? `/${name}` : `${parent}/${name}`;
          await app.updateCatalog((catalog) => ({
            ...catalog,
            fileTags: remapFileTags(catalog.fileTags, [
              { from: entry.path, to: nextPath },
            ]),
          }));
          app.refreshAll();
        } catch (e) {
          app.notify(String(e), true);
        }
      }
    } else
      app.showModal(
        <BatchRename entries={selection} close={() => app.showModal(null)} />,
      );
  }
  async function trash() {
    if (!selection.length) return;
    const queued = await app.operate(
      "trash",
      selection.map((entry) => entry.path),
    );
    if (queued) setSelected((current) => (current === selected ? [] : current));
  }
  async function undo() {
    try {
      const result = await request<UndoResult>("undo");
      if (result.completed?.length) {
        await app.updateCatalog((catalog) => ({
          ...catalog,
          fileTags: applyFileTagChanges(catalog.fileTags, result.completed!),
        }));
      }
      app.refreshAll();
      app.notify(undoMessage(result), result.conflicts.length > 0);
    } catch (e) {
      app.notify(String(e), true);
    }
  }
  const commands = {
    newFolder,
    up: () => {
      if (load.data?.path === path && load.data.parent)
        onNavigate(load.data.parent);
      else if (!path.startsWith("fileos:bytes:"))
        onNavigate(path.slice(0, path.lastIndexOf("/")) || "/");
    },
    copy,
    paste,
    rename,
    trash,
    undo,
    peek: () =>
      selection[0] && app.peek(selection[0], entriesFor(selection[0].path)),
  };
  const actions = useRef(commands);
  actions.current = commands;
  useEffect(() => {
    if (!active) return;
    const action = (e: Event) => {
      const name = (e as CustomEvent<string>).detail;
      if (name === "up") actions.current.up();
      if (name === "new") void actions.current.newFolder();
      if (name === "copy") void actions.current.copy("copy");
      if (name === "cut") void actions.current.copy("move");
      if (name === "paste") void actions.current.paste();
      if (name === "rename") void actions.current.rename();
      if (name === "trash") void actions.current.trash();
      if (name === "undo") void actions.current.undo();
      if (name === "peek") actions.current.peek();
      if (name === "path")
        window.dispatchEvent(new CustomEvent("filemanager-edit-path"));
    };
    window.addEventListener("filemanager-command", action);
    return () => window.removeEventListener("filemanager-command", action);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (
        (event.target as HTMLElement).closest(
          'input,textarea,[contenteditable="true"],.modal,.peek-backdrop,[role="menu"],.sidebar,.preview-pane,.jobs-popover,.app-status,.shelf-window',
        )
      )
        return;
      if (
        event.defaultPrevented ||
        document.querySelector(".modal,.peek-backdrop,[role=menu]") ||
        (event.target as HTMLElement).closest("select")
      )
        return;
      if (
        (event.target as HTMLElement).closest("button") &&
        event.key === "Enter"
      )
        return;
      const ctrl = event.ctrlKey || event.metaKey;
      if (
        !ctrl &&
        (event.target as HTMLElement).closest(".folder-tabs,.path-bar")
      )
        return;
      if (
        !event.defaultPrevented &&
        (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
      ) {
        context(
          event,
          selection.find((e) => e.path === selected.at(-1)) ?? selection[0],
        );
        return;
      }
      if (
        ctrl &&
        !event.altKey &&
        ["a", "f", "h", "i"].includes(event.key.toLowerCase())
      ) {
        event.preventDefault();
        switch (event.key.toLowerCase()) {
          case "a":
            setSelected(activeEntries.map((e) => e.path));
            break;
          case "i":
            invertSelection();
            break;
          case "f":
            setFocusSearch(true);
            container.current
              ?.querySelector<HTMLInputElement>(".browser-filter input")
              ?.select();
            break;
          case "h":
            setHidden((v) => !v);
            break;
        }
        return;
      }
      if (event.key === "Enter" && selection[0]) {
        event.preventDefault();
        open(selection[0]);
      } else if (event.key === "Backspace" && load.data?.parent) {
        event.preventDefault();
        onNavigate(load.data.parent);
      } else if (event.altKey && event.key === "ArrowUp" && load.data?.parent) {
        event.preventDefault();
        onNavigate(load.data.parent);
      } else if (
        ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)
      ) {
        event.preventDefault();
        const cursor = event.shiftKey
          ? entryIndexes.get(rangeEnd.current)
          : undefined;
        const current = cursor ?? entryIndexes.get(selected.at(-1) ?? "") ?? -1;
        const entry = activeEntries[current];
        if (
          (event.target as HTMLElement).closest(
            ".tree-toggle,.column-list button",
          )
        )
          (event.target as HTMLElement).blur();
        if (view === "list" && entry && !event.shiftKey && !event.altKey) {
          if (
            event.key === "ArrowRight" &&
            entry.is_dir &&
            !branches.has(entry.path)
          )
            return void read(entry.path);
          if (event.key === "ArrowLeft") {
            if (branches.has(entry.path)) return toggleFolder(entry.path);
            const parent = parents.get(entry.path);
            if (parent) {
              setSelected([parent]);
              setAnchor(parent);
              if (virtualized)
                scrollToEntry(entries[entryIndexes.get(parent)!], "auto");
              return;
            }
          }
        }
        const vertical = event.key === "ArrowDown" || event.key === "ArrowUp";
        const direction =
          event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
        let index =
          current < 0
            ? 0
            : Math.min(
                activeEntries.length - 1,
                Math.max(0, current + direction),
              );
        if (vertical && entry && columns > 1) {
          const row = rows.findIndex((r) => r.entries?.includes(entry));
          const col = rows[row].entries!.indexOf(entry);
          index = current;
          for (let i = row + direction; rows[i]; i += direction) {
            const cells = rows[i].entries;
            if (!cells) continue;
            index = entryIndexes.get(
              cells[Math.min(col, cells.length - 1)].path,
            )!;
            break;
          }
        }
        if (activeEntries[index]) {
          select(activeEntries[index], {
            ctrlKey: false,
            metaKey: false,
            shiftKey: event.shiftKey,
          });
          if (virtualized) scrollToEntry(activeEntries[index], "auto");
          else
            container.current
              ?.querySelector(`[data-index="${index}"]`)
              ?.scrollIntoView({ block: "nearest" });
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    active,
    entries,
    activeEntries,
    selection,
    path,
    selected,
    columns,
    rows,
    view,
    anchor,
    virtualized,
    scrollToEntry,
  ]);
  function favouriteItem(folder: string): MenuItem {
    const target = normalizePath(folder, app.boot.home);
    const pinned = app.catalog.favourites.find(
      (p) => normalizePath(p.path, app.boot.home) === target,
    );
    return {
      label: pinned ? t("移除收藏") : t("加入收藏"),
      icon: <Star size={15} />,
      action: () =>
        void (pinned
          ? removeFavourites(app, [pinned.id])
          : addFavourites(app, [folder])),
    };
  }
  const menuTrigger = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
    menuTrigger.current?.focus({ preventScroll: true });
    menuTrigger.current = null;
  }, []);
  useEffect(() => {
    setMenu(null);
    menuTrigger.current = null;
  }, [path, view, app.refresh, load.data]);
  function context(event: React.MouseEvent | KeyboardEvent, entry?: Entry) {
    event.preventDefault();
    event.stopPropagation();
    onActivate();
    const items: Entry[] = entry
      ? selectedPaths.has(entry.path)
        ? selection
        : [entry]
      : [];
    if (!entry) {
      setSelected([]);
      setAnchor("");
    }
    if (entry && !selectedPaths.has(entry.path)) {
      setSelected([entry.path]);
      setAnchor(entry.path);
    }
    const paths = items.map((e) => e.path);
    const target = entry;
    const origin = event.target as HTMLElement;
    const directory =
      (target
        ? parents.get(target.path)
        : origin.closest<HTMLElement>(
            ".column-list,.tree-status,.file-row[data-drop-path]",
          )?.dataset.dropPath) || path;
    const shortcut = (key: string) =>
      (app.settings.shortcuts[key] || shortcutDefaults[key])
        .replace("Control", "Ctrl")
        .replaceAll("+", " ");
    async function sendTo(kind: "copy" | "move" | "symlink") {
      const [dest] = await app.pickFiles({
        directories: true,
        initial: directory,
      });
      if (dest) await app.operate(kind, paths, dest);
    }
    const terminal: MenuItem = {
      label: t("在终端打开"),
      icon: <Terminal size={15} />,
      action: () =>
        void desktop("terminal", {
          path: target?.path ?? directory,
          app: app.settings.terminal,
        }).catch((e) => app.notify(errorText(e), true)),
    };
    const copyPath: MenuItem = {
      label: t("复制路径"),
      icon: <Link2 size={15} />,
      action: () => void app.saveText(target ? paths.join("\n") : directory),
    };
    const pasteItem: MenuItem = {
      label: t("粘贴"),
      icon: <ClipboardPaste size={15} />,
      key: shortcut("paste"),
      quick: !!target,
      action: () => void paste(directory),
    };
    const menuItems: MenuItem[] = target
      ? [
          {
            label: t("复制"),
            icon: <Copy size={15} />,
            quick: true,
            key: shortcut("copy"),
            action: () => void copy("copy", paths),
          },
          {
            label: t("剪切"),
            icon: <Scissors size={15} />,
            quick: true,
            key: shortcut("cut"),
            action: () => void copy("move", paths),
          },
          pasteItem,
          {
            label: t("重新命名…"),
            icon: <Pencil size={15} />,
            quick: true,
            key: shortcut("rename"),
            action: () => void rename(items),
          },
          {
            label: t("打开"),
            icon: <ExternalLink size={15} />,
            action: () => open(target),
          },
          ...(isFolder(target)
            ? [
                {
                  label: t("在新标签页打开"),
                  icon: <FolderOpen size={15} />,
                  action: () => app.openTab(target.path),
                },
              ]
            : []),
          {
            label: t("快速预览"),
            icon: <Eye size={15} />,
            key: shortcut("peek"),
            action: () => app.peek(target, entriesFor(target.path)),
          },
          {
            label: t("文件信息"),
            icon: <Info size={15} />,
            action: () => app.showProperties(paths),
          },
          {
            label: t("编辑标签…"),
            icon: <Tag size={15} />,
            action: () =>
              app.showModal(
                <FileTagsDialog
                  entries={items}
                  close={() => app.showModal(null)}
                />,
              ),
          },
          {
            label: t("更多打开方式"),
            icon: <AppWindow size={15} />,
            children: [
              {
                label: t("选择应用打开…"),
                icon: <ExternalLink size={15} />,
                action: () =>
                  void desktop("open_with", { path: target.path }).catch((e) =>
                    app.notify(errorText(e), true),
                  ),
              },
              {
                label: t("在 Dolphin 中显示"),
                icon: <FolderOpen size={15} />,
                action: () =>
                  void desktop("reveal", { path: target.path }).catch((e) =>
                    app.notify(errorText(e), true),
                  ),
              },
              terminal,
              {
                label: t("在编辑器打开"),
                icon: <Code2 size={15} />,
                action: () =>
                  void desktop("editor", {
                    path: target.path,
                    app: app.settings.editor,
                  }).catch((e) => app.notify(errorText(e), true)),
              },
            ],
          },
          { separator: true, label: "" },
          copyPath,
          {
            label: t("复制文件名"),
            icon: <ClipboardCopy size={15} />,
            action: () =>
              void app.saveText(items.map((e) => e.name).join("\n")),
          },
          {
            label: t("复制到…"),
            icon: <CopyPlus size={15} />,
            action: () => void sendTo("copy"),
          },
          {
            label: t("移动到…"),
            icon: <FolderInput size={15} />,
            action: () => void sendTo("move"),
          },
          ...(isFolder(target) && items.length === 1
            ? [
                {
                  label: t("粘贴到此文件夹"),
                  icon: <ClipboardPaste size={15} />,
                  action: () => void paste(target.path),
                },
              ]
            : []),
          {
            label: t("制作副本"),
            icon: <FilePen size={15} />,
            action: () => void app.operate("duplicate", paths),
          },
          { separator: true, label: "" },
          {
            label: t("创建局域网分享链接…"),
            icon: <Wifi size={15} />,
            action: () =>
              app.runPlugin("official.lan-transfer", paths, directory),
          },
          {
            label: t("压缩…"),
            icon: <FileArchive size={15} />,
            action: () =>
              app.showModal(
                <ArchiveDialog
                  mode="compress"
                  entries={items}
                  directory={directory}
                  close={() => app.showModal(null)}
                />,
              ),
          },
          ...(items.length === 1 && canExtract(target)
            ? [
                {
                  label: t("解压…"),
                  icon: <PackageOpen size={15} />,
                  action: () =>
                    app.showModal(
                      <ArchiveDialog
                        mode="extract"
                        entries={items}
                        directory={directory}
                        close={() => app.showModal(null)}
                      />,
                    ),
                },
              ]
            : []),
          ...(items.length &&
          items.every(
            (entry) =>
              !entry.is_dir &&
              !entry.is_symlink &&
              entry.kind === items[0].kind,
          ) &&
          ["image", "pdf"].includes(items[0].kind)
            ? [
                {
                  label: t(
                    items[0].kind === "image"
                      ? "转换图片…"
                      : items.length > 1
                        ? "合并 PDF…"
                        : "拆分 PDF…",
                  ),
                  action: () =>
                    app.showModal(
                      <BatchToolsDialog
                        entries={items}
                        directory={directory}
                        close={() => app.showModal(null)}
                      />,
                    ),
                },
              ]
            : []),
          ...(isFolder(target)
            ? [
                favouriteItem(target.path),
                {
                  label: t("颜色与符号…"),
                  icon: <Palette size={15} />,
                  action: () =>
                    app.showModal(
                      <FolderStyle
                        entry={target}
                        close={() => app.showModal(null)}
                      />,
                    ),
                },
              ]
            : []),
          {
            label: t("发送与链接"),
            icon: <Send size={15} />,
            children: [
              {
                label: t("分享…"),
                icon: <Share2 size={15} />,
                action: () =>
                  app.showModal(
                    <Share entry={target} close={() => app.showModal(null)} />,
                  ),
              },
              {
                label: t("创建符号链接…"),
                icon: <FolderSymlink size={15} />,
                action: () => void sendTo("symlink"),
              },
              {
                label: t("添加到 Holding"),
                icon: <Layers size={15} />,
                action: () =>
                  void app
                    .updateCatalog((v) => ({
                      ...v,
                      holding: [...new Set([...v.holding, ...paths])],
                    }))
                    .catch(() => {}),
              },
            ],
          },
        ]
      : [
          {
            label: t("新建"),
            icon: <FilePlus2 size={15} />,
            children: [
              {
                label: t("文件夹"),
                icon: <FolderPlus size={15} />,
                key: shortcut("new"),
                action: () => void newFolder(directory),
              },
              { separator: true, label: "" },
              ...newTemplates.map((template) => ({
                label: t(template.label),
                icon: template.icon,
                action: () => newFile(template.id, directory),
              })),
            ],
          },
          pasteItem,
          {
            label: t("撤销上次操作"),
            icon: <RotateCcw size={15} />,
            key: shortcut("undo"),
            action: () => void undo(),
          },
          { separator: true, label: "" },
          favouriteItem(directory),
          copyPath,
          {
            label: t("在此目录搜索"),
            icon: <FolderSearch size={15} />,
            action: () => app.navigate({ type: "search", folder: directory }),
          },
          terminal,
          { separator: true, label: "" },
          {
            label: t("刷新列表"),
            icon: <RefreshCw size={15} />,
            action: () => app.refreshAll(),
          },
          {
            label: hidden ? t("隐藏点文件") : t("显示隐藏文件"),
            icon: hidden ? <EyeOff size={15} /> : <Eye size={15} />,
            key: "Ctrl H",
            action: () => setHidden((v) => !v),
          },
        ];
    const extensions = app.plugins.filter(
      (p) =>
        p.enabled &&
        p.manifest.placements.includes("context") &&
        !(target && p.manifest.id === "official.lan-transfer"),
    );
    if (extensions.length)
      menuItems.push(
        { label: "", separator: true },
        ...extensions.map((p) => ({
          label: t("插件 · {0}", p.manifest.name),
          icon: <Puzzle size={15} />,
          action: () => app.runPlugin(p.manifest.id, paths, directory),
        })),
      );
    menuItems.push({
      label: t("管理插件…"),
      icon: <Puzzle size={15} />,
      action: () => app.navigate({ type: "plugins" }),
    });
    if (target)
      menuItems.push(
        { label: "", separator: true },
        {
          label: t("移到回收站"),
          icon: <Trash2 size={15} />,
          key: shortcut("trash"),
          danger: true,
          action: () => void app.operate("trash", paths),
        },
      );
    const trigger =
      event instanceof KeyboardEvent
        ? [
            ...(container.current?.querySelectorAll<HTMLElement>(
              "[data-path]",
            ) ?? []),
          ].find((row) => row.dataset.path === target?.path)
        : origin.closest<HTMLElement>("[data-path]");
    menuTrigger.current = trigger ?? container.current;
    const position = menuTrigger.current?.getBoundingClientRect();
    const keyboard =
      event instanceof KeyboardEvent || (!event.clientX && !event.clientY);
    setMenu({
      x: keyboard ? (position?.left ?? 0) + 16 : event.clientX,
      y: keyboard ? (position?.top ?? 0) + 24 : event.clientY,
      heading:
        items.length > 1
          ? t("已选择 {0} 项", items.length)
          : (target?.name ?? readablePath(directory, app.boot.home)),
      items: menuItems,
    });
  }
  const revealed = useRef(0);
  useEffect(() => {
    if (
      !reveal ||
      !active ||
      revealReady !== reveal.at ||
      load.data?.path !== path ||
      load.data.show_hidden !== hidden ||
      revealed.current === reveal.at ||
      !entryIndexes.has(reveal.path)
    )
      return;
    const items = reveal.items ?? [reveal.path];
    if (load.more && items.some((item) => !entryIndexes.has(item))) return;
    revealed.current = reveal.at;
    setSelected(items.filter((item) => entryIndexes.has(item)));
    setAnchor(reveal.path);
    if (virtualized) {
      scrollToEntry(entries[entryIndexes.get(reveal.path)!], "center");
    } else {
      requestAnimationFrame(() => {
        const root = container.current;
        const node =
          root &&
          Array.from(root.querySelectorAll<HTMLElement>("[data-path]")).find(
            (item) => item.dataset.path === reveal.path,
          );
        node?.scrollIntoView({ block: "nearest" });
      });
    }
  }, [
    active,
    reveal,
    revealReady,
    entryIndexes,
    entries,
    scrollToEntry,
    virtualized,
    view,
    load.more,
    load.data,
    path,
    hidden,
  ]);
  function drag(event: React.DragEvent, entry: Entry) {
    const paths = selection.some((item) => item.path === entry.path)
      ? selection.map((item) => item.path)
      : [entry.path];
    startFileDrag(event, paths, event.ctrlKey ? "copy" : "move", app.notify);
  }
  async function drop(event: React.DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (native) return;
    const destination = dropPath(event.target as Element);
    if (!destination) return;
    const paths = webDropPaths(event);
    if (paths.length)
      await app.operate(event.ctrlKey ? "copy" : "move", paths, destination);
  }
  const rowElement = (
    row: (typeof rows)[number],
    index: number,
    style?: React.CSSProperties,
  ) => {
    const indent = Math.min(
      (row.depth ?? 0) * 18,
      Math.max(0, width * 0.24 - 25),
    );
    if (row.status) {
      const key = row.status;
      const branch = branches.get(key)!;
      const page = branch.listing;
      return (
        <div
          key={"status-" + key}
          className="tree-status"
          data-drop-path={key}
          style={{ ...style, paddingLeft: indent + 32 }}
        >
          {branch.loading ? (
            t("正在载入…")
          ) : branch.error ? (
            <>
              <span title={t(branch.error)}>{t(branch.error)}</span>
              <Button onClick={() => void read(key)}>{t("刷新列表")}</Button>
            </>
          ) : page && directoryOffset(page) < page.total ? (
            <Button onClick={() => void read(key)}>
              {t("载入更多 (")}
              {page.entries.length}/{page.total})
            </Button>
          ) : (
            t("这个文件夹是空的")
          )}
        </div>
      );
    }
    const layout = row.depth ? "list" : view;
    const rowParent =
      row.depth && row.entries ? parents.get(row.entries[0].path) : undefined;
    let selectedAncestor = rowParent;
    while (selectedAncestor && !selectedPaths.has(selectedAncestor))
      selectedAncestor = parents.get(selectedAncestor);
    return row.heading ? (
      <div key={`h-${index}`} className="file-group-title" style={style}>
        <span>{row.heading}</span>
        <span>{row.count}</span>
      </div>
    ) : (
      <div
        key={row.entries?.[0].path ?? index}
        className={`file-row ${layout}`}
        data-drop-path={rowParent}
        style={{
          ...style,
          gridTemplateColumns:
            layout === "icons"
              ? `repeat(${columns}, minmax(0,1fr))`
              : undefined,
        }}
      >
        {row.entries?.map((entry) => (
          <div
            key={entry.path}
            role="option"
            aria-selected={selectedPaths.has(entry.path)}
            tabIndex={-1}
            data-path={entry.path}
            data-drop-path={isFolder(entry) ? entry.path : undefined}
            data-index={entryIndexes.get(entry.path)}
            style={layout === "list" ? { paddingLeft: indent + 50 } : undefined}
            className={`file-item ${layout} ${selectedPaths.has(entry.path) ? "selected" : ""} size-${size}`}
            onClick={(e) => select(entry, e)}
            onDoubleClick={() => open(entry)}
            onContextMenu={(e) => context(e, entry)}
            draggable
            onDragStart={(e) => drag(e, entry)}
            onDragOver={(e) => {
              if (native) return;
              if (isFolder(entry)) {
                e.preventDefault();
                e.currentTarget.classList.add("drop-target");
              }
            }}
            onDragLeave={(e) => {
              if (!native) leaveDropTarget(e);
            }}
            onDrop={(e) => {
              if (native) return;
              e.currentTarget.classList.remove("drop-target");
            }}
          >
            {entry.is_dir && (
              <IconButton
                label={t(
                  branches.has(entry.path) ? "收起 {0}" : "展开 {0}",
                  entry.name,
                )}
                className="tree-toggle"
                style={layout === "list" ? { left: indent + 26 } : undefined}
                aria-expanded={branches.has(entry.path)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleFolder(entry.path);
                }}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                {branches.has(entry.path) ? (
                  <ChevronDown size={15} />
                ) : (
                  <ChevronRight size={15} />
                )}
              </IconButton>
            )}
            <FileItemContent
              key={locale}
              entry={entry}
              icons={layout === "icons"}
              visible={visible}
            />
            <input
              className="file-check"
              type="checkbox"
              disabled={!!selectedAncestor}
              title={
                selectedAncestor ? t("已选中上级目录，请先取消选择") : undefined
              }
              checked={selectedPaths.has(entry.path)}
              aria-label={t("选择 {0}", entry.name)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onChange={(e) =>
                select(entry, {
                  ctrlKey: true,
                  metaKey: false,
                  shiftKey: (e.nativeEvent as MouseEvent).shiftKey,
                })
              }
            />
          </div>
        ))}
      </div>
    );
  };
  return (
    <section
      className={`browser-pane ${active ? "active-pane" : ""}`}
      style={
        {
          "--list-fields":
            "minmax(0, 1fr) " + visible.map(([, , w]) => w + "px").join(" "),
        } as React.CSSProperties
      }
      data-columns={
        width < 330
          ? "name"
          : width < 510
            ? "size"
            : width < 660
              ? "date"
              : "all"
      }
      data-drop-path={path}
      ref={container}
      tabIndex={-1}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest(".column-list"))
          context(event);
      }}
      onPointerDown={onActivate}
      onFocus={onActivate}
      onDragOver={(e) => {
        e.preventDefault();
        if (native) return;
        e.dataTransfer.dropEffect = e.ctrlKey ? "copy" : "move";
      }}
      onDrop={(e) => void drop(e)}
    >
      {dual && (
        <button
          className="pane-location"
          title={path}
          onClick={() => {
            onActivate();
          }}
        >
          <FolderOpen size={14} />
          <span>{readablePath(path, app.boot.home)}</span>
          {active && <Check size={14} />}
        </button>
      )}
      <div className="browser-tools" role="group" aria-label={t("文件工具栏")}>
        <FileViewSwitch
          view={view}
          onChange={(value) => {
            setView(value);
            localStorage.setItem("filemanager-view", value);
          }}
        />
        {width >= 420 && (
          <>
            <span className="toolbar-separator" />
            <IconButton
              className="create-folder"
              label={
                app.settings.shortcuts.new
                  ? t("新建文件夹") +
                    " (" +
                    app.settings.shortcuts.new.replace("Control", "Ctrl") +
                    ")"
                  : t("新建文件夹 (Ctrl N)")
              }
              onClick={() => void newFolder()}
            >
              <FolderPlus size={16} />
              {width >= 790 && <span>{t("新建文件夹")}</span>}
            </IconButton>
            <IconButton
              label={t("新建文件…")}
              disabled={!newTemplates.length}
              onClick={() => newFile()}
            >
              <FilePlus2 size={16} />
            </IconButton>
            <IconButton
              label={t("粘贴到当前目录")}
              onClick={() => void paste(path)}
            >
              <ClipboardPaste size={16} />
            </IconButton>
          </>
        )}
        {width >= 610 && selection.length > 0 && (
          <>
            <span className="toolbar-separator" />
            <IconButton
              label={t("复制所选项")}
              onClick={() => void copy("copy")}
            >
              <Copy size={15} />
            </IconButton>
            <IconButton
              label={t("剪切所选项")}
              onClick={() => void copy("move")}
            >
              <Scissors size={15} />
            </IconButton>
            <IconButton label={t("重命名所选项")} onClick={() => void rename()}>
              <Pencil size={15} />
            </IconButton>
            <IconButton
              label={t("移除所选项到回收站")}
              onClick={() => void trash()}
            >
              <Trash2 size={15} />
            </IconButton>
          </>
        )}
        <div className="flex-1" />
        {width >= 420 && (
          <IconButton
            label={t("目录容量与整理")}
            active={insights}
            onClick={() => setInsights((v) => !v)}
          >
            <SlidersHorizontal size={16} />
          </IconButton>
        )}
        {width >= 540 && view !== "columns" && (
          <Select
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            aria-label={t("分组")}
          >
            {groups.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        )}
        <IconButton
          label={t("排序与显示")}
          onClick={(event) => {
            menuTrigger.current = event.currentTarget;
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({
              x: rect.right - 180,
              y: rect.bottom + 4,
              items: [
                ...(width < 420
                  ? [
                      {
                        label: t("新建文件夹"),
                        icon: <FolderPlus size={15} />,
                        action: () => void newFolder(),
                      },
                      {
                        label: t("新建文件…"),
                        icon: <FilePlus2 size={15} />,
                        disabled: !newTemplates.length,
                        action: () => newFile(),
                      },
                      {
                        label: t("粘贴到当前目录"),
                        icon: <ClipboardPaste size={15} />,
                        action: () => void paste(path),
                      },
                      {
                        label: t("目录容量与整理"),
                        icon: <SlidersHorizontal size={15} />,
                        action: () => setInsights((v) => !v),
                      },
                      { label: "", separator: true },
                    ]
                  : []),
                ...(view === "list"
                  ? [
                      {
                        label: t("列表字段"),
                        icon: <Columns3 size={15} />,
                        action: editFields,
                      },
                      { label: "", separator: true },
                    ]
                  : []),
                ...[
                  ["name", t("按名称排序")],
                  ["modified", t("按修改日期排序")],
                  ["kind", t("按种类排序")],
                  ["size", t("按大小排序")],
                ].map(([key, label]) => ({
                  label,
                  icon:
                    sort === key ? (
                      <ArrowUp
                        size={15}
                        style={{
                          transform: descending ? "rotate(180deg)" : undefined,
                        }}
                      />
                    ) : undefined,
                  action: () => changeSort(key),
                })),
                ...(width < 540 && view !== "columns"
                  ? [
                      {
                        label: t("分组"),
                        children: groups.map(([key, label]) => ({
                          label,
                          icon: group === key ? <Check size={14} /> : undefined,
                          action: () => setGroup(key),
                        })),
                      },
                    ]
                  : []),
                { label: "", separator: true },
                ...(view === "icons"
                  ? ["small", "medium", "large"].map((v, i) => ({
                      label: [t("小图标"), t("中图标"), t("大图标")][i],
                      icon: size === v ? <Check size={14} /> : undefined,
                      action: () => setSize(v),
                    }))
                  : []),
                {
                  label: t("显示隐藏文件"),
                  key: "Ctrl H",
                  icon: hidden ? <Check size={14} /> : undefined,
                  action: () => setHidden((v) => !v),
                },
                {
                  label: t("反向选择"),
                  key: "Ctrl I",
                  action: invertSelection,
                },
                ...(selection.length
                  ? [{ label: t("取消选择"), action: () => setSelected([]) }]
                  : []),
              ],
            });
          }}
        >
          <ArrowDownAZ size={16} />
        </IconButton>
        <IconButton
          label={t("筛选文件 (Ctrl F)")}
          active={focusSearch || !!filter}
          onClick={() => {
            if (focusSearch) setFilter("");
            setFocusSearch(!focusSearch);
          }}
        >
          <Search size={16} />
          {width >= 900 && <span>{t("筛选")}</span>}
        </IconButton>
        <IconButton
          label={t("侧边预览")}
          active={showPreview}
          aria-pressed={showPreview}
          onClick={togglePreview}
        >
          <PanelRight size={16} />
        </IconButton>
      </div>
      {(focusSearch || !!filter) && (
        <div className="browser-filter">
          <Search size={15} />
          <input
            autoFocus={active}
            aria-label={t("在此文件夹中筛选…")}
            placeholder={t("在此文件夹中筛选…")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                setFilter("");
                setFocusSearch(false);
                container.current?.focus();
              }
            }}
          />
          {filter && <span>{t("{0} 项", entries.length)}</span>}
          <IconButton
            label={t("结束筛选")}
            onClick={() => {
              setFilter("");
              setFocusSearch(false);
            }}
          >
            <X size={14} />
          </IconButton>
        </div>
      )}
      {insights && <Insights path={path} listing={load.data} />}
      {view === "list" && (
        <div
          className="list-heading"
          role="row"
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            editFields();
          }}
        >
          <IconButton
            className="list-fields-button"
            label={t("列表字段")}
            onClick={editFields}
          >
            <Columns3 size={13} />
          </IconButton>
          <input
            type="checkbox"
            aria-label={allSelected ? t("取消全选") : t("全选")}
            checked={allSelected}
            ref={(el) => {
              if (el) el.indeterminate = !!selection.length && !allSelected;
            }}
            disabled={!entries.length}
            onMouseDown={(e) => e.preventDefault()}
            onChange={() => {
              setSelected(allSelected ? [] : entries.map((e) => e.path));
              setAnchor("");
            }}
          />
          {[
            ["name", t("名称")],
            ...visible.map(([key, label]) => [key, t(label)]),
          ].map(([key, label]) => (
            <div
              role="columnheader"
              key={key}
              className={"sort-" + key}
              aria-sort={
                sort === key
                  ? descending
                    ? "descending"
                    : "ascending"
                  : undefined
              }
            >
              <button title={label} onClick={() => changeSort(key)}>
                <span>{label}</span>
                {sort === key && (
                  <ArrowUp
                    size={13}
                    style={{
                      transform: descending ? "rotate(180deg)" : undefined,
                    }}
                  />
                )}
              </button>
            </div>
          ))}
        </div>
      )}
      {load.loading && !load.data ? (
        <Loading />
      ) : load.error && !staleListing ? (
        <div className="path-error">
          <ErrorState error={load.error} retry={() => void load.refresh()} />
          <Button
            onClick={async () => {
              const pieces = path.split("/");
              const name = pieces.pop();
              if (name && (await app.confirm(t("创建缺失的目录？"), path))) {
                try {
                  await request("create_folder", {
                    parent: pieces.join("/") || "/",
                    name,
                  });
                  void load.refresh();
                } catch (e) {
                  app.notify(String(e), true);
                }
              }
            }}
          >
            {t("创建此目录")}
          </Button>
        </div>
      ) : view === "columns" ? (
        <Columns
          key={path}
          path={path}
          revealPath={selected.at(-1) ?? reveal?.path}
          memoryKey={scope}
          report={reportColumn}
          compare={compare}
          hidden={hidden}
          entries={entries}
          selected={selected}
          select={select}
          drag={drag}
          open={open}
          context={context}
        />
      ) : (
        <div
          className="file-scroll"
          data-virtualized={virtualized || undefined}
          ref={scroll}
          role="listbox"
          aria-label={basename(path)}
          aria-multiselectable="true"
          onContextMenu={(e) => {
            if (!(e.target as HTMLElement).closest(".file-item")) context(e);
          }}
          onMouseDown={(e) => {
            if (
              e.button ||
              (e.target as HTMLElement).closest(".file-item,button")
            )
              return;
            if (!e.ctrlKey && !e.metaKey) {
              setSelected([]);
              setAnchor("");
            }
            const x = e.clientX,
              y = e.clientY;
            setBox({ x, y, endX: x, endY: y });
            const move = (v: MouseEvent) => {
              setBox({ x, y, endX: v.clientX, endY: v.clientY });
              if (Math.abs(v.clientX - x) + Math.abs(v.clientY - y) < 5) return;
              const paths: string[] = [];
              scroll.current
                ?.querySelectorAll<HTMLElement>(".file-item")
                .forEach((node) => {
                  const r = node.getBoundingClientRect();
                  if (
                    r.right >= Math.min(x, v.clientX) &&
                    r.left <= Math.max(x, v.clientX) &&
                    r.bottom >= Math.min(y, v.clientY) &&
                    r.top <= Math.max(y, v.clientY)
                  )
                    paths.push(node.dataset.path!);
                });
              setSelected(paths);
            };
            const up = () => {
              setBox(null);
              window.removeEventListener("mousemove", move);
              window.removeEventListener("mouseup", up);
            };
            window.addEventListener("mousemove", move);
            window.addEventListener("mouseup", up);
          }}
        >
          {!entries.length ? (
            <Empty
              icon={<FolderOpen size={34} />}
              title={filter ? t("没有匹配的文件") : t("这个文件夹是空的")}
            >
              {filter ? (
                t("试试其他名称。")
              ) : (
                <>
                  <p>{t("将文件拖到这里，或创建一个文件夹。")}</p>
                  <Button onClick={() => void newFolder()}>
                    <Plus size={14} />
                    {t("新建文件夹")}
                  </Button>
                </>
              )}
            </Empty>
          ) : virtualized ? (
            <div
              style={{ height: virtual.getTotalSize(), position: "relative" }}
            >
              {virtual.getVirtualItems().map((row) =>
                rowElement(rows[row.index], row.index, {
                  position: "absolute",
                  width: "100%",
                  top: 0,
                  transform: `translateY(${row.start}px)`,
                  height: row.size,
                }),
              )}
            </div>
          ) : (
            rows.map((row, i) => rowElement(row, i))
          )}
        </div>
      )}
      <footer className="pane-status">
        {(pageError || staleListing) && (
          <Button
            title={staleListing ? t(load.error) : pageError}
            onClick={() => {
              void load.refresh();
            }}
          >
            {t("刷新列表")}
          </Button>
        )}
        <span>
          {selection.length
            ? t(
                "已选 {0} 项 · {1}",
                selection.length,
                formatBytes(selection.reduce((n, e) => n + (e.size || 0), 0)),
              )
            : t("{0} 个项目", load.data?.total || 0)}
        </span>
        <span className="flex-1" />
        {load.more && load.data && (
          <small className="muted">
            {t("筛选、排序与全选仅作用于已载入项目。")}
          </small>
        )}
        {load.more && load.data && (
          <Button
            disabled={loadingMore || load.loading}
            onClick={() => void load.loadMore()}
          >
            {t("载入更多 (")}
            {load.data.entries.length}/{load.data.total})
          </Button>
        )}
        {ready && !load.loading && load.data && (
          <DirectoryUsage
            key={scope}
            path={path}
            entries={load.data.entries}
            partial={load.data.entries.length < load.data.total}
          />
        )}
        {hidden && <Eye size={12} />}
        <span>
          {view === "icons"
            ? t("图标")
            : view === "list"
              ? t("列表")
              : t("分栏")}
        </span>
        {load.data && !load.data.writable && <Badge>{t("只读")}</Badge>}
      </footer>
      {menu && <Menu {...menu} autoFocus close={closeMenu} />}
      {box && (
        <div
          className="selection-box"
          style={{
            left: Math.min(box.x, box.endX),
            top: Math.min(box.y, box.endY),
            width: Math.abs(box.endX - box.x),
            height: Math.abs(box.endY - box.y),
          }}
        />
      )}
    </section>
  );
}
function Columns({
  path,
  memoryKey,
  compare,
  revealPath,
  entries,
  selected,
  select,
  drag,
  open,
  context,
  report,
  hidden,
}: {
  path: string;
  memoryKey: string;
  compare: (a: Entry, b: Entry) => number;
  revealPath?: string;
  entries: Entry[];
  selected: string[];
  select: (entry: Entry, event: React.MouseEvent) => void;
  drag: (event: React.DragEvent, entry: Entry) => void;
  open: (entry: Entry) => void;
  context: (event: React.MouseEvent, entry: Entry) => void;
  report: (folder: string, entries: Entry[]) => void;
  hidden: boolean;
}) {
  const [trail, setTrail] = useViewState<Entry[]>(
    memoryKey + ":columns",
    [],
    (v): v is Entry[] =>
      Array.isArray(v) &&
      v.length <= 64 &&
      v.every(
        (e) =>
          e &&
          typeof e.path === "string" &&
          typeof e.name === "string" &&
          typeof e.is_dir === "boolean",
      ),
  );
  const root = useRef<HTMLDivElement>(null);
  useViewScroll(root, memoryKey + ":column-scroll");
  const previousDepth = useRef(trail.length);
  const choose = (entry: Entry, event: React.MouseEvent, level: number) => {
    select(entry, event);
    setTrail((old) => [
      ...old.slice(0, level),
      ...(isFolder(entry) ? [entry] : []),
    ]);
  };
  useEffect(() => {
    if (previousDepth.current === trail.length) return;
    previousDepth.current = trail.length;
    root.current?.scrollTo({
      left: root.current.scrollWidth,
      behavior: "smooth",
    });
  }, [trail.length]);
  const selectedPaths = useMemo(() => new Set(selected), [selected]);
  const render = (entry: Entry, level: number) => (
    <button
      key={entry.path}
      data-path={entry.path}
      data-drop-path={isFolder(entry) ? entry.path : undefined}
      title={entry.name}
      className={
        selectedPaths.has(entry.path)
          ? "selected"
          : trail[level]?.path === entry.path
            ? "trail"
            : ""
      }
      draggable
      onDragStart={(event) => drag(event, entry)}
      onClick={(event) => choose(entry, event, level)}
      onDoubleClick={() => open(entry)}
      onContextMenu={(event) => context(event, entry)}
    >
      <FileIcon entry={entry} />
      <span>{entry.name}</span>
      {isFolder(entry) && <ChevronRight size={13} />}
    </button>
  );
  return (
    <div className="columns-view" ref={root}>
      <ColumnRows path={path} entries={entries} revealPath={revealPath}>
        {(entry) => render(entry, 0)}
      </ColumnRows>
      {trail.map((folder, index) => (
        <DirectoryColumn
          key={folder.path}
          folder={folder}
          revealPath={revealPath}
          hidden={hidden}
          report={report}
          compare={compare}
        >
          {(entry) => render(entry, index + 1)}
        </DirectoryColumn>
      ))}
    </div>
  );
}
function ColumnRows({
  path,
  entries,
  revealPath,
  children,
  footer,
}: {
  path: string;
  entries: Entry[];
  children: (entry: Entry) => React.ReactNode;
  footer?: React.ReactNode;
  revealPath?: string;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 31,
    scrollMargin: 32,
    scrollPaddingStart: 32,
    overscan: 8,
    enabled: entries.length > 150,
  });
  useEffect(() => {
    const index = entries.findIndex((entry) => entry.path === revealPath);
    if (index < 0) return;
    if (entries.length > 150) virtual.scrollToIndex(index, { align: "auto" });
    else
      scroll.current
        ?.querySelectorAll<HTMLElement>("[data-path]")
        [index]?.scrollIntoView({ block: "nearest" });
  }, [revealPath, entries, virtual]);
  return (
    <div className="column-list" data-drop-path={path} ref={scroll}>
      <div className="column-label" title={readablePath(path, "")}>
        <strong>{basename(readablePath(path, ""))}</strong>
        <span>{entries.length}</span>
      </div>
      {entries.length > 150 ? (
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {virtual.getVirtualItems().map((row) => (
            <div
              key={entries[row.index].path}
              style={{
                position: "absolute",
                width: "100%",
                transform: `translateY(${row.start - virtual.options.scrollMargin}px)`,
              }}
            >
              {children(entries[row.index])}
            </div>
          ))}
        </div>
      ) : (
        entries.map(children)
      )}
      {footer}
    </div>
  );
}
function DirectoryColumn({
  folder,
  revealPath,
  hidden,
  report,
  compare,
  children,
}: {
  folder: Entry;
  revealPath?: string;
  hidden: boolean;
  report: (path: string, rows: Entry[]) => void;
  compare: (a: Entry, b: Entry) => number;
  children: (entry: Entry) => React.ReactNode;
}) {
  const app = useApp();
  const data = useDirectoryListing(folder.path, hidden, app.refresh);
  const entries = useMemo(
    () => [...(data.data?.entries || [])].sort(compare),
    [data.data, compare],
  );
  useEffect(() => {
    report(folder.path, entries);
    return () => report(folder.path, []);
  }, [folder.path, entries, report]);
  if (data.loading || data.error) {
    return (
      <div className="column-list" data-drop-path={folder.path}>
        {data.loading ? <Loading /> : <ErrorState error={data.error} />}
      </div>
    );
  }
  const footer = data.more && (
    <>
      {data.pageError && (
        <Button onClick={() => void data.refresh()}>{t("刷新列表")}</Button>
      )}
      <Button disabled={data.loadingMore} onClick={() => void data.loadMore()}>
        {t("载入更多")}
      </Button>
    </>
  );
  return (
    <ColumnRows
      path={folder.path}
      revealPath={revealPath}
      entries={entries}
      footer={footer}
    >
      {children}
    </ColumnRows>
  );
}
const renamePresets = [
  {
    id: "trim-space",
    name: "移除首尾空格",
    pattern: String.raw`^\s+|\s+$`,
    replacement: "",
    keepExtension: true,
  },
  {
    id: "space-to-hyphen",
    name: "空格转连字符",
    pattern: String.raw`\s+`,
    replacement: "-",
    keepExtension: true,
  },
  {
    id: "remove-copy",
    name: "移除副本编号",
    pattern: String.raw`\s*\(\d+\)$`,
    replacement: "",
    keepExtension: true,
  },
];

function BatchRename({
  entries,
  close,
}: {
  entries: Entry[];
  close: () => void;
}) {
  const app = useApp();
  const [mode, setMode] = useState("replace");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState(t("文件"));
  const [start, setStart] = useState("1");
  const [padding, setPadding] = useState(2);
  const [changesOnly, setChangesOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState(true);
  const validStart =
    mode !== "number" ||
    (/^\d+$/.test(start) &&
      Number.isSafeInteger(Number(start) + entries.length));
  const args = {
    paths: entries.map((e) => e.path),
    mode,
    find: from,
    text: ["replace", "regex"].includes(mode) ? to : text,
    start: mode === "number" && validStart ? Number(start) : 1,
    padding,
    keep_extension: keep,
  };
  const plan = useAsync(
    () =>
      request<{
        items: {
          path: string;
          name: string;
          old_name: string;
          error?: string;
        }[];
        valid: boolean;
      }>("rename_plan", args),
    [mode, from, to, text, start, padding, keep],
  );
  const rows =
    plan.loading || plan.error || !validStart ? [] : (plan.data?.items ?? []);
  const changed = rows.filter((item) => item.old_name !== item.name);
  const issues = rows.filter((item) => item.error).length;
  return (
    <Modal
      title={t("重新命名 {0} 个项目", entries.length)}
      className="rename-dialog"
      icon={<FilePen size={16} />}
      wide
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <span className="muted flex-1" role="status">
            {rows.length > 0 && t("将修改 {0} 项", changed.length)}
            {issues > 0 && (
              <strong className="danger-text">
                {" "}
                · {t("{0} 项异常", issues)}
              </strong>
            )}
          </span>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            tone="primary"
            disabled={busy || !changed.length || !plan.data?.valid || !!issues}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await request<{
                  completed?: { from: string; to: string }[];
                }>("rename_apply", { items: rows });
                const completed = Array.isArray(result.completed)
                  ? result.completed
                  : [];
                await app.updateCatalog((catalog) => ({
                  ...catalog,
                  fileTags: remapFileTags(catalog.fileTags, completed),
                }));
                app.refreshAll();
                close();
              } catch (e) {
                app.notify(errorText(e), true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("重新命名")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy}>
        <div className="form-row">
          <Select
            aria-label={t("重命名方式")}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="replace">{t("替换文字")}</option>
            <option value="regex">{t("正则替换")}</option>
            <option value="prefix">{t("添加前缀")}</option>
            <option value="suffix">{t("添加后缀")}</option>
            <option value="number">{t("编号")}</option>
          </Select>
          {["replace", "regex"].includes(mode) ? (
            <>
              <input
                placeholder={t("查找")}
                aria-label={t("查找")}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <input
                placeholder={t("替换为")}
                aria-label={t("替换为")}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </>
          ) : (
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("文字")}
              aria-label={t("文字")}
            />
          )}
          {mode === "number" && (
            <>
              <label>
                {t("起始编号")}
                <input
                  type="number"
                  value={start}
                  min="0"
                  step="1"
                  aria-invalid={!validStart}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                {t("位数")}
                <Select
                  value={padding}
                  onChange={(e) => setPadding(Number(e.target.value))}
                >
                  {Array.from({ length: 10 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </Select>
              </label>
            </>
          )}
        </div>
        {mode === "regex" && (
          <div className="workflow-actions">
            <Select
              aria-label={t("选择重命名预设")}
              value=""
              onChange={(event) => {
                const preset = [
                  ...renamePresets,
                  ...app.catalog.renamePresets,
                ].find((item) => item.id === event.target.value);
                if (preset) {
                  setFrom(preset.pattern);
                  setTo(preset.replacement);
                  setKeep(preset.keepExtension);
                }
              }}
            >
              <option value="">{t("选择重命名预设")}</option>
              {[...renamePresets, ...app.catalog.renamePresets].map(
                (preset) => (
                  <option key={preset.id} value={preset.id}>
                    {renamePresets.includes(preset)
                      ? t(preset.name)
                      : preset.name}
                  </option>
                ),
              )}
            </Select>
            <Button
              disabled={
                !from ||
                plan.loading ||
                !!plan.error ||
                app.catalog.renamePresets.length >= 30
              }
              onClick={async () => {
                const name = (await app.prompt(t("重命名预设名称")))?.trim();
                if (!name) return;
                await app.updateCatalog((catalog) => ({
                  ...catalog,
                  renamePresets: [
                    ...catalog.renamePresets,
                    {
                      id: crypto.randomUUID(),
                      name,
                      pattern: from,
                      replacement: to,
                      keepExtension: keep,
                    },
                  ],
                }));
              }}
            >
              {t("保存预设")}
            </Button>
            {!!app.catalog.renamePresets.length && (
              <Select
                aria-label={t("删除重命名预设")}
                value=""
                onChange={async (event) => {
                  const preset = app.catalog.renamePresets.find(
                    (item) => item.id === event.target.value,
                  );
                  if (
                    preset &&
                    (await app.confirm(t("删除重命名预设"), preset.name))
                  )
                    await app.updateCatalog((catalog) => ({
                      ...catalog,
                      renamePresets: catalog.renamePresets.filter(
                        (item) => item.id !== preset.id,
                      ),
                    }));
                }}
              >
                <option value="">{t("删除重命名预设")}</option>
                {app.catalog.renamePresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        )}
        <div className="insights-options">
          <label>
            <input
              type="checkbox"
              checked={keep}
              onChange={(e) => setKeep(e.target.checked)}
            />
            {t("保留扩展名")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={changesOnly}
              onChange={(e) => setChangesOnly(e.target.checked)}
            />
            {t("只看变化")}
          </label>
        </div>
      </fieldset>
      {!validStart || plan.error ? (
        <p role="alert" className="danger-text">
          {!validStart ? t("请输入有效的非负整数") : t(plan.error)}
        </p>
      ) : plan.loading ? (
        <Loading />
      ) : (
        <div className="rename-preview">
          <div className="rename-head">
            <span>{t("原名称")}</span>
            <ChevronRight size={14} />
            <strong>{t("新名称")}</strong>
          </div>
          {rows.map((e) =>
            changesOnly && e.name === e.old_name && !e.error ? null : (
              <div key={e.path} title={readablePath(e.path, app.boot.home)}>
                <span>{e.old_name}</span>
                <ChevronRight size={14} />
                <strong
                  title={e.name}
                  className={
                    e.error
                      ? "danger-text"
                      : e.name !== e.old_name
                        ? "rename-changed"
                        : ""
                  }
                >
                  {e.name}
                </strong>
                {e.error && <Badge>{t(e.error)}</Badge>}
              </div>
            ),
          )}
          {changesOnly && !changed.length && !issues && (
            <p className="muted">{t("没有需要修改的名称")}</p>
          )}
        </div>
      )}
    </Modal>
  );
}
function FolderStyle({ entry, close }: { entry: Entry; close: () => void }) {
  const app = useApp();
  const current = app.catalog.folderStyles[entry.path] || {};
  const [color, setColor] = useState(current.color || app.settings.folderColor);
  const [symbol, setSymbol] = useState(current.symbol || "");
  const [busy, setBusy] = useState(false);
  async function apply(reset = false) {
    setBusy(true);
    try {
      await app.updateCatalog((v) => {
        const folderStyles = { ...v.folderStyles };
        if (reset) delete folderStyles[entry.path];
        else folderStyles[entry.path] = { color, symbol };
        return { ...v, folderStyles };
      });
      close();
    } catch {
      /* updateCatalog reports the error. */
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t("自定义「{0}」", entry.name)}
      className="folder-style-dialog"
      icon={<Palette size={16} />}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={() => void apply(true)}>
            <RotateCcw size={14} />
            {t("恢复自动")}
          </Button>
          <div className="flex-1" />
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button tone="primary" disabled={busy} onClick={() => void apply()}>
            {t("应用")}
          </Button>
        </>
      }
    >
      <div className="file-dialog-summary">
        <GlassFolder
          name={entry.name}
          color={color}
          symbol={symbol}
          style={app.settings.folderStyle}
        />
        <div>
          <strong title={entry.name}>{entry.name}</strong>
          <small>{readablePath(entry.path, app.boot.home)}</small>
        </div>
      </div>
      <div className="folder-colors">
        <label>
          {t("文件夹颜色")}
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        {[
          ...new Set([
            app.settings.folderColor,
            ...[
              "folder",
              "installer",
              "archive",
              "spreadsheet",
              "text",
              "audio",
            ].map((key) => kindColors[key]),
          ]),
        ].map((value) => (
          <button
            key={value}
            style={{ backgroundColor: value }}
            aria-pressed={color === value}
            title={value}
            aria-label={value}
            onClick={() => setColor(value)}
          >
            {color === value && <Check size={13} />}
          </button>
        ))}
      </div>
      <Field label={t("文件夹符号")}>
        <SymbolGrid value={symbol} onChange={setSymbol} />
      </Field>
    </Modal>
  );
}
function Insights({
  path,
  listing,
}: {
  path: string;
  listing: Directory | null;
}) {
  const app = useApp();
  const info = useAsync<{
    groups: { name: string; size: number; count: number }[];
  } | null>(
    () =>
      listing?.path === path
        ? request("insights", { path })
        : Promise.resolve(null),
    [path, listing],
  );
  const total = info.data?.groups.reduce((n, g) => n + g.size, 0) || 0;
  const [screenshotFolder, setScreenshotFolder] = useState("");
  const [trashInstallers, setTrashInstallers] = useState(false);
  const [planning, setPlanning] = useState(false);
  async function tidy() {
    setPlanning(true);
    try {
      const p = await request<TidyPlan>("tidy_plan", {
        path,
        screenshots: screenshotFolder || undefined,
        trash_installers: trashInstallers,
      });
      app.showModal(<TidyReview plan={p} close={() => app.showModal(null)} />);
    } catch (e) {
      app.notify(String(e), true);
    } finally {
      setPlanning(false);
    }
  }
  return (
    <div className="insights">
      <div>
        <strong>{t("文件夹概览")}</strong>
        <span>{formatBytes(total)}</span>
        <div className="flex-1" />
        <Button disabled={planning} onClick={() => void tidy()}>
          <Layers size={13} />
          {t("整理文件…")}
        </Button>
      </div>
      <div className="insights-options">
        <Button
          title={screenshotFolder || undefined}
          onClick={async () => {
            const selected = await app.pickFiles({
              directories: true,
              initial: path,
            });
            if (selected[0]) setScreenshotFolder(selected[0]);
          }}
        >
          {t("截图去向")}
          {screenshotFolder ? ` · ${basename(screenshotFolder)}` : "…"}
        </Button>
        {screenshotFolder && (
          <IconButton
            label={t("恢复自动")}
            onClick={() => setScreenshotFolder("")}
          >
            <RotateCcw size={13} />
          </IconButton>
        )}
        <label>
          <input
            type="checkbox"
            checked={trashInstallers}
            onChange={(e) => setTrashInstallers(e.target.checked)}
          />
          {t("安装包移到回收站")}
        </label>
      </div>
      <div className="storage-bar">
        {info.data?.groups.map((g, i) => (
          <span
            key={g.name}
            title={`${g.name} · ${formatBytes(g.size)}`}
            style={{
              width: `${total ? (g.size / total) * 100 : 0}%`,
              background: [
                "#9b83ed",
                "#689ee5",
                "#dc8ca8",
                "#69bba5",
                "#dcac63",
                "#8d93b0",
              ][i % 6],
            }}
          />
        ))}
      </div>
      <div className="insight-legend">
        {info.data?.groups.map((g) => (
          <span key={g.name}>
            {g.name}
            <b>{g.count}</b>
          </span>
        ))}
      </div>
      <div className="insights-options">
        <Button
          onClick={() =>
            app.showModal(
              <TidyRules
                root={path}
                close={() => app.showModal(null)}
                preview={async (rules) => {
                  const plan = await request<TidyPlan>("tidy_plan", {
                    path,
                    rules_only: true,
                    rules,
                  });
                  app.showModal(
                    <TidyReview
                      plan={plan}
                      close={() => app.showModal(null)}
                    />,
                  );
                }}
              />,
            )
          }
        >
          {t("下载整理规则")}
        </Button>
        {(
          [
            ["duplicates", "找重复文件"],
            ["old", "检查旧下载"],
            ["installers", "检查安装包"],
          ] as const
        ).map(([category, label]) => (
          <Button
            key={category}
            onClick={() =>
              app.navigate({ type: "clean", scope: path, category })
            }
          >
            {t(label)}
          </Button>
        ))}
      </div>
    </div>
  );
}
type TidyPlan = {
  items: {
    entry: Entry;
    category: string;
    selected: boolean;
    rule: boolean;
    destination: string;
    action: "trash" | "move";
  }[];
  skipped: { entry: Entry; reason: string }[];
};
function TidyReview({ plan, close }: { plan: TidyPlan; close: () => void }) {
  const app = useApp();
  const [items, setItems] = useState(plan.items);
  const [busy, setBusy] = useState(false);
  const chosen = items.filter((v) => v.selected);
  const trash = chosen.filter((v) => v.action === "trash").length;
  const all = items.length === chosen.length;
  return (
    <Modal
      title={t("整理文件")}
      icon={<Layers size={16} />}
      className="tidy-review"
      wide
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <span className="muted flex-1" role="status">
            {t(
              "已选 {0} 项 · {1}",
              chosen.length,
              formatBytes(chosen.reduce((n, v) => n + (v.entry.size ?? 0), 0)),
            )}
            {trash > 0 && (
              <strong className="danger-text">
                {" "}
                · {t("移到回收站 {0} 项", trash)}
              </strong>
            )}
          </span>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            tone="primary"
            disabled={busy || !chosen.length}
            onClick={async () => {
              setBusy(true);
              try {
                const started = await request<{ id: string }>("job_start", {
                  op: "tidy_apply",
                  args: { plan: { ...plan, items } },
                });
                app.trackTagJob(started.id);
                close();
              } catch (e) {
                app.notify(String(e), true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("开始整理")}
          </Button>
        </>
      }
    >
      <p className="muted">
        {t(
          items.some((item) => item.rule)
            ? "确认每个文件的目标目录。完成后可以整体撤销。"
            : "按种类移动到子文件夹。完成后可以整体撤销。",
        )}
      </p>
      {!!items.length && (
        <div className="insights-options">
          <Button
            disabled={busy}
            onClick={() =>
              setItems(items.map((item) => ({ ...item, selected: !all })))
            }
          >
            {all ? t("清除选择") : t("全选")}
          </Button>
          {[...new Set(items.map((item) => item.category))].map((category) => {
            const group = items.filter((item) => item.category === category);
            const count = group.filter((item) => item.selected).length;
            return (
              <label key={category} title={category}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={count === group.length}
                  ref={(input) => {
                    if (input)
                      input.indeterminate = count > 0 && count < group.length;
                  }}
                  onChange={(event) => {
                    const selected = event.target.checked;
                    setItems(
                      items.map((item) =>
                        item.category === category
                          ? { ...item, selected }
                          : item,
                      ),
                    );
                  }}
                />
                {group[0].rule ? category : t(category)}{" "}
                <small>
                  {count}/{group.length}
                </small>
              </label>
            );
          })}
        </div>
      )}
      <div className="review-items">
        {!items.length && <p className="muted">{t("没有可整理的文件")}</p>}
        {items.map((v, i) => (
          <label
            key={v.entry.path}
            className={v.action === "trash" ? "tidy-trash" : ""}
          >
            <input
              type="checkbox"
              disabled={busy}
              checked={v.selected}
              onChange={(e) =>
                setItems(
                  items.map((x, k) =>
                    k === i ? { ...x, selected: e.target.checked } : x,
                  ),
                )
              }
            />
            <FileIcon entry={v.entry} />
            <span title={v.entry.name}>{v.entry.name}</span>
            <small className="muted">{formatBytes(v.entry.size)}</small>
            <ChevronRight size={14} />
            {v.action === "trash" ? (
              <Badge>{t("移到回收站")}</Badge>
            ) : (
              <small className="tidy-target" title={v.destination}>
                {v.rule && <strong>{v.category} · </strong>}
                {readablePath(v.destination, app.boot.home)}
              </small>
            )}
          </label>
        ))}
      </div>
      {!!plan.skipped.length && (
        <details>
          <summary>{t("已跳过 {0} 项", plan.skipped.length)}</summary>
          {plan.skipped.map(({ entry, reason }) => (
            <div key={entry.path}>
              <span title={entry.name}>{entry.name}</span>
              <small>{t(reason)}</small>
            </div>
          ))}
        </details>
      )}
    </Modal>
  );
}

function Share({ entry, close }: { entry: Entry; close: () => void }) {
  const app = useApp();
  const load = useAsync(
    () => desktop<{ id: string; name: string }[]>("share_devices"),
    [],
  );
  const [busy, setBusy] = useState(false);
  async function send(device?: string) {
    setBusy(true);
    try {
      if (device !== undefined) {
        await desktop("share", { path: entry.path, device });
        app.notify(t("文件已交给 KDE Connect"));
      } else await desktop("email", { path: entry.path });
      close();
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t("分享文件")}
      icon={<Share2 size={16} />}
      className="share-dialog"
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={() => void send()}>
            <Mail size={15} />
            {t("在邮件应用中添加附件")}
          </Button>
          <div className="flex-1" />
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
        </>
      }
    >
      <div className="file-dialog-summary">
        <FileIcon entry={entry} />
        <div>
          <strong title={entry.name}>{entry.name}</strong>
          <small title={entry.path}>
            {kindLabel(entry)}
            {!isFolder(entry) && " · " + formatBytes(entry.size)} ·{" "}
            {readablePath(entry.path, app.boot.home, true)}
          </small>
        </div>
        <IconButton
          label={t("复制路径")}
          onClick={() => void app.saveText(entry.path)}
        >
          <Copy size={15} />
        </IconButton>
      </div>
      <div className="workflow-actions">
        <strong className="flex-1">KDE Connect</strong>
        <IconButton
          label={t("刷新设备")}
          disabled={busy || load.loading}
          onClick={() => void load.refresh()}
        >
          <RefreshCw size={15} />
        </IconButton>
      </div>
      {load.loading ? (
        <Loading />
      ) : load.error ? (
        <p className="inline-warning">{t(load.error)}</p>
      ) : load.data?.length ? (
        load.data.map((device) => (
          <Button
            disabled={busy}
            className="share-device"
            key={device.id}
            title={device.name || device.id}
            onClick={() => void send(device.id)}
          >
            <Smartphone size={16} />
            <span>{device.name || device.id}</span>
            <Send size={14} />
          </Button>
        ))
      ) : (
        <p className="muted">
          {t("没有可用的已配对设备。请先在 KDE Connect 中配对。")}
        </p>
      )}
    </Modal>
  );
}
