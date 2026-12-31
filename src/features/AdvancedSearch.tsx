import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  HardDrive,
  History,
  Image,
  House,
  Layers,
  Clock3,
  LoaderCircle,
  Monitor,
  Search,
  SlidersHorizontal,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import { errorText, request } from "../api";
import {
  Button,
  Empty,
  ErrorState,
  IconButton,
  Select,
} from "../components/ui";
import { useApp } from "../context";
import { useSearch } from "../hooks/useSearch";
import { useViewMemory } from "../hooks/useViewState";
import { getLocale, t } from "../i18n";
import { basename, displayPath, isFolder, normalizePath } from "../lib/files";
import type { Entry, SearchFilters } from "../types";
import { SearchLandscape, SearchShortcuts } from "./SearchDesktop";
import { SearchHistory } from "./SearchHistory";
import type { SearchHistoryItem as HistoryRow } from "../lib/search-history";
import { pageKey } from "../lib/view-memory";
import {
  defaultFilters,
  filterError,
  filterTags,
  hasCriteria,
  SearchFilterPanel,
  SearchScopePanel,
  type ScopeChoice,
  type SearchScope,
} from "./SearchPanels";
import { SearchResults, ResultTypes } from "./SearchResults";
import "../styles/search.css";

const resumeKey = "transient:search:resume";
type Resume = HistoryRow & {
  route: string;
  selected: string;
  resultKind: string;
  sort: string;
};
type Mount = { path: string; name: string };

function sameScope(a: SearchScope, b: SearchScope) {
  return (
    Boolean(a.machine) === Boolean(b.machine) &&
    Boolean(a.mount) === Boolean(b.mount) &&
    a.folder === b.folder &&
    a.workspace === b.workspace
  );
}

function partialReason(reason: string | undefined) {
  switch (reason) {
    case "result_limit":
      return t("已达到结果数量上限");
    case "result_bytes":
      return t("已达到结果大小上限");
    case "visit_limit":
      return t("已达到遍历数量上限");
    case "time_limit":
      return t("已达到搜索时间上限");
    case "depth_limit":
      return t("已达到目录深度上限");
    case "directory_limit":
      return t("已达到待查目录数量上限");
    case "text_budget":
      return t("已达到正文读取总量上限");
    case "text_file_limit":
      return t("部分文件只搜索了前 256 KiB");
    case "index_limit":
      return t("已达到索引候选上限");
    case "scope_unavailable":
      return t("搜索位置不可用");
    default:
      return t("只完成了部分搜索");
  }
}

function rank(entry: Entry, query: string) {
  const name = entry.name.toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  return name.includes(query) ? 2 : 3;
}

export function AdvancedSearch({
  id,
  folder,
  initialQuery,
  initialFolder,
  initialWorkspace,
}: {
  id?: string;
  folder: string;
  initialQuery?: string;
  initialFolder?: string;
  initialWorkspace?: string;
}) {
  const app = useApp();
  const memory = useViewMemory();
  const saved = app.catalog.searches.find((item) => item.id === id);
  const [resume] = useState(() => {
    const cached = memory.get<Resume | null>(resumeKey);
    return cached?.route === pageKey(app.page) ? cached : null;
  });
  const [filters, setFilters] = useState<SearchFilters>(
    resume?.filters ??
      saved?.filters ?? { ...defaultFilters, query: initialQuery || "" },
  );
  const [scope, setScope] = useState<SearchScope>(
    resume?.scope ??
      saved?.scope ??
      (initialWorkspace
        ? { workspace: initialWorkspace }
        : initialFolder
          ? { folder: initialFolder }
          : { machine: true }),
  );
  const [selected, setSelected] = useState(resume?.selected);
  const autoStart = useRef(Boolean(resume || saved || initialQuery));
  const [resultsView, setResultsView] = useState(autoStart.current);
  const [sort, setSort] = useState(resume?.sort ?? "rank");
  const [resultKind, setResultKind] = useState(resume?.resultKind ?? "");
  const [indexBusy, setIndexBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [panel, setPanel] = useState<"scope" | "filters" | null>(null);
  const [historyView, setHistoryView] = useState<"queries" | "visits" | null>(
    null,
  );
  const [mounts, setMounts] = useState<Mount[] | null>(null);
  const [mountsUnavailable, setMountsUnavailable] = useState(false);
  const { run, cancel, reset, busy, error, result } = useSearch();
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const scopePanel = useRef<HTMLDivElement>(null);
  const filterPanel = useRef<HTMLFormElement>(null);
  const scopeButton = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const composing = useRef(false);
  const explicit = useRef<HistoryRow | null>(null);
  const submitted = useRef(false);
  const resultId = useId();
  const scopeId = useId();
  const filterId = useId();

  const workspace = app.catalog.workspaces.find(
    (item) => item.id === scope.workspace,
  );
  const mount = mounts?.find((item) => item.path === scope.folder);
  const unavailable =
    scope.workspace && !workspace
      ? t("工作空间已删除")
      : scope.mount && mounts && !mount
        ? t("磁盘未连接")
        : "";
  const canSave =
    hasCriteria(filters) &&
    !filterError(filters) &&
    (Boolean(scope.machine || scope.workspace) ||
      Boolean(scope.folder?.trim())) &&
    !(filters.textMode && scope.machine);
  const canSubmit =
    canSave &&
    !unavailable &&
    (!scope.workspace || Boolean(workspace?.paths.length)) &&
    (!scope.mount || (Boolean(mount) && !mountsUnavailable));

  const counts = useMemo(() => {
    const byKind = new Map<string, number>();
    for (const entry of result?.entries ?? [])
      byKind.set(entry.kind, (byKind.get(entry.kind) ?? 0) + 1);
    return byKind;
  }, [result?.entries]);
  const activeKind = counts.has(resultKind) ? resultKind : "";
  const locale = getLocale();
  const entries = useMemo(() => {
    const query = filters.textMode ? "" : filters.query.trim().toLowerCase();
    const names =
      sort === "name"
        ? new Intl.Collator(locale, { numeric: true, sensitivity: "base" })
        : null;
    const items = result?.entries ?? [];
    const visible = activeKind
      ? items.filter((item) => item.kind === activeKind)
      : [...items];
    function compare(a: Entry, b: Entry) {
      if (names) return names.compare(a.name, b.name);
      if (sort === "size") return (b.size ?? -1) - (a.size ?? -1);
      if (sort === "rank") return rank(a, query) - rank(b, query);
      return 0;
    }
    return visible.sort(
      (a, b) =>
        compare(a, b) ||
        (b.modified ?? 0) - (a.modified ?? 0) ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
  }, [
    result?.entries,
    filters.query,
    filters.textMode,
    sort,
    activeKind,
    locale,
  ]);

  const loadMounts = panel === "scope" || Boolean(scope.mount);
  useEffect(() => {
    if (!loadMounts) return;
    let active = true;
    setMountsUnavailable(false);
    void request<Mount[]>("mounts")
      .then((items) => {
        if (active) setMounts(items);
      })
      .catch(() => {
        if (active) setMountsUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [loadMounts, app.refresh]);

  function namedScope(current: SearchScope) {
    if (current.machine) return t("本机");
    if (current.workspace)
      return (
        app.catalog.workspaces.find((item) => item.id === current.workspace)
          ?.name || t("工作空间已删除")
      );
    if (!current.folder) return t("指定目录");
    if (current.mount)
      return (
        mounts?.find((item) => item.path === current.folder)?.name ||
        basename(current.folder)
      );
    const path = normalizePath(current.folder, app.boot.home);
    const place = app.boot.places.find((item) => item.path === path);
    return place
      ? t(place.name)
      : path === folder
        ? t("当前目录")
        : basename(displayPath(path, ""));
  }
  const currentScopeTitle = namedScope(scope);
  const currentScopePath = scope.folder
    ? displayPath(scope.folder, "")
    : currentScopeTitle;
  const ScopeIcon = scope.machine
    ? Monitor
    : scope.workspace
      ? Layers
      : scope.mount
        ? HardDrive
        : Folder;

  const normalizedScope = (scope: SearchScope): SearchScope =>
    scope.folder?.trim()
      ? { ...scope, folder: normalizePath(scope.folder.trim(), app.boot.home) }
      : scope;

  function start(
    next = filters,
    nextScope = scope,
    mode: "full" | "index" | "restore" = "full",
  ) {
    clearTimeout(timer.current);
    const work = app.catalog.workspaces.find(
      (item) => item.id === nextScope.workspace,
    );
    const roots = nextScope.machine
      ? [
          ...new Set([
            app.boot.home,
            ...app.catalog.workspaces
              .filter((item) => !item.archived)
              .flatMap((item) => item.paths),
            ...app.recentFolders,
          ]),
        ].slice(0, 256)
      : nextScope.workspace
        ? work?.paths || []
        : nextScope.folder?.trim()
          ? [normalizePath(nextScope.folder.trim(), app.boot.home)]
          : [];
    if (
      nextScope.mount &&
      (mountsUnavailable ||
        !mounts?.some((item) => item.path === nextScope.folder))
    )
      return;
    if (
      !roots.length ||
      !hasCriteria(next) ||
      filterError(next) ||
      (nextScope.machine && next.textMode)
    )
      return;
    explicit.current =
      mode === "full"
        ? { filters: next, scope: normalizedScope(nextScope) }
        : null;
    submitted.current = mode !== "index";
    setIndexBusy(mode === "index");
    setStopped(false);
    if (mode !== "index") setResultsView(true);
    if (mode !== "restore") setSelected(undefined);
    run({
      roots,
      query: next.query.trim(),
      kind: next.kind,
      extension: next.extension.trim().replace(/^\.+/, ""),
      tag: next.tag?.trim() || undefined,
      min_size: next.min
        ? Math.round(Number(next.min) * 1024 * 1024)
        : undefined,
      max_size: next.max
        ? Math.round(Number(next.max) * 1024 * 1024)
        : undefined,
      modified_days: next.days ? Number(next.days) : undefined,
      text_mode: next.textMode,
      show_hidden: Boolean(next.showHidden),
      machine: Boolean(nextScope.machine),
      index_only: mode === "index",
      limit: 500,
    });
  }

  useEffect(() => {
    memory.set(resumeKey, null);
    return () => clearTimeout(timer.current);
  }, [memory]);
  useEffect(() => {
    if (!autoStart.current) return;
    if (scope.mount && !mounts && !mountsUnavailable) return;
    autoStart.current = false;
    setResultsView(true);
    start(filters, scope, initialQuery && !resume ? "full" : "restore");
  });
  useEffect(() => {
    if (busy || !explicit.current || (!result && !error)) return;
    const record = explicit.current;
    explicit.current = null;
    if (!error && !result?.cancelled && result?.reason !== "scope_unavailable")
      app.rememberSearch(record.filters, record.scope);
  }, [busy, error, result, app.rememberSearch]);

  function clearResults() {
    autoStart.current = false;
    explicit.current = null;
    clearTimeout(timer.current);
    reset();
    setResultKind("");
    setSelected(undefined);
    setStopped(false);
  }
  function changeQuery(query: string) {
    const next = { ...filters, query };
    submitted.current = false;
    setFilters(next);
    clearResults();
    if (!saved) setResultsView(false);
    if (!query.trim() || composing.current || !scope.machine || next.textMode)
      return;
    timer.current = setTimeout(() => start(next, scope, "index"), 250);
  }
  function replaceFilters(next: SearchFilters, searchNow: boolean) {
    clearResults();
    setFilters(next);
    setResultsView(Boolean(saved) || hasCriteria(next));
    if (searchNow || submitted.current) start(next);
    input.current?.focus();
  }
  function changeScope(next: SearchScope) {
    clearResults();
    const normalized = normalizedScope(next);
    setScope(normalized);
    setPanel(null);
    if (submitted.current) start(filters, normalized);
    input.current?.focus();
  }
  function restoreSearch(record: HistoryRow) {
    clearResults();
    setScope(record.scope);
    setFilters(record.filters);
    setPanel(null);
    setResultsView(true);
    if (record.scope.mount && !mounts) autoStart.current = true;
    else start(record.filters, record.scope);
    requestAnimationFrame(() => input.current?.focus());
  }
  function home() {
    setPanel(null);
    clearResults();
    submitted.current = false;
    if (saved) {
      app.switchMenu({ type: "search" }, true);
      return;
    }
    setSort("rank");
    setFilters(defaultFilters);
    setResultsView(false);
    input.current?.focus();
  }
  function closePanel() {
    setPanel(null);
    const button =
      panel === "scope"
        ? scopeButton.current
        : form.current?.querySelector<HTMLButtonElement>(
            ".search-filter-button",
          );
    button?.focus();
  }

  useEffect(() => {
    if (!panel) return;
    const popup = panel === "scope" ? scopePanel.current : filterPanel.current;
    // Land on the filter mode instead of the header's Reset button.
    popup
      ?.querySelector<HTMLElement>(panel === "scope" ? "button" : "select")
      ?.focus();
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !popup?.contains(event.target) &&
        !form.current?.contains(event.target)
      )
        setPanel(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [panel]);

  function rememberReturn(entry: Entry) {
    memory.set(resumeKey, {
      route: pageKey(app.page),
      filters,
      scope,
      selected: entry.path,
      resultKind: activeKind,
      sort,
    } satisfies Resume);
  }
  function openEntry(entry: Entry) {
    if (result?.index_only) app.rememberSearch(filters, normalizedScope(scope));
    if (isFolder(entry) || entry.kind === "markdown") rememberReturn(entry);
    app.open(entry);
  }
  function revealEntry(entry: Entry) {
    if (!app.revealFile) return;
    rememberReturn(entry);
    void app.revealFile(entry.path).catch((reason) => {
      memory.set(resumeKey, null);
      app.notify(errorText(reason), true);
    });
  }

  function stop() {
    explicit.current = null;
    setStopped(true);
    cancel();
  }

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (
      event.nativeEvent.isComposing ||
      composing.current ||
      event.keyCode === 229 ||
      event.defaultPrevented
    )
      return;
    if (event.key === "Escape") {
      if (historyView || document.querySelector(".peek-backdrop,.modal"))
        return;
      event.stopPropagation();
      event.preventDefault();
      if (panel) closePanel();
      else if (busy) stop();
      else home();
      return;
    }
    if (panel) return;
    if (!resultState && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      const links = [
        ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
          ".search-home-section :is(.search-chip, .search-file-link, .search-scope-row)",
        ),
      ];
      const at = links.indexOf(event.target as HTMLButtonElement);
      if (links.length && (at >= 0 || event.target === input.current)) {
        event.preventDefault();
        const next =
          event.key === "ArrowDown"
            ? at + 1
            : at < 0
              ? links.length - 1
              : at - 1;
        (links[next] || input.current)?.focus();
      }
      return;
    }
    if (event.target !== input.current) return;
    const index = entries.findIndex((entry) => entry.path === selected);
    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      entries.length
    ) {
      event.preventDefault();
      const next =
        index < 0
          ? event.key === "ArrowUp"
            ? entries.length - 1
            : 0
          : index + (event.key === "ArrowUp" ? -1 : 1);
      setSelected(
        entries[Math.max(0, Math.min(entries.length - 1, next))].path,
      );
    }
    if (
      event.key === " " &&
      index >= 0 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      document.getElementById(resultId)?.focus({ preventScroll: true });
      app.peek(entries[index], entries);
    }
    if (event.key === "Enter") {
      if (index >= 0) {
        event.preventDefault();
        openEntry(entries[index]);
      } else if (busy && indexBusy && canSubmit) {
        event.preventDefault();
        start();
      }
    }
  }

  async function save() {
    if (!canSave) return;
    if (!saved && app.catalog.searches.length >= 30) {
      app.notify(t("最多保存 30 个智能文件夹"), true);
      return;
    }
    const name = (
      await app.prompt(
        t("智能文件夹名称"),
        saved?.name || filters.query || currentScopeTitle,
        filters.textMode
          ? t("保存后，正文关键词会包含在资料备份中。")
          : undefined,
      )
    )?.trim();
    if (!name) return;
    const next = {
      id: saved?.id || crypto.randomUUID(),
      name,
      filters: activeKind ? { ...filters, kind: activeKind } : filters,
      scope: normalizedScope(scope),
    };
    await app.updateCatalog((catalog) => ({
      ...catalog,
      searches: saved
        ? catalog.searches.map((item) => (item.id === id ? next : item))
        : [...catalog.searches, next],
    }));
    if (!saved) app.switchMenu({ type: "search", id: next.id });
    else if (activeKind) {
      setFilters(next.filters);
      setResultKind("");
      start(next.filters, next.scope, "restore");
    }
  }
  async function removeSaved() {
    if (!saved || !(await app.confirm(t("移除智能文件夹"), saved.name, true)))
      return;
    await app.updateCatalog((catalog) => ({
      ...catalog,
      searches: catalog.searches.filter((item) => item.id !== id),
    }));
    app.switchMenu({ type: "search" });
  }

  const common: ScopeChoice[] = app.boot.places
    .filter((place) =>
      ["downloads", "documents", "pictures"].includes(place.id),
    )
    .map((place) => ({
      key: place.id,
      label: t(place.name),
      detail: place.path,
      scope: { folder: place.path },
      Icon:
        place.id === "downloads"
          ? Download
          : place.id === "pictures"
            ? Image
            : FileText,
    }));
  const workspaces: ScopeChoice[] = app.catalog.workspaces
    .filter((item) => !item.archived || item.id === scope.workspace)
    .map((item) => ({
      key: item.id,
      label: item.name,
      detail: t("{0} 个位置", item.paths.length),
      scope: { workspace: item.id },
      Icon: Layers,
    }));
  const choices: ScopeChoice[] = [
    {
      key: "machine",
      label: t("本机"),
      detail: t("本地磁盘 · 含系统目录"),
      scope: { machine: true },
      Icon: Monitor,
    },
    ...(folder
      ? [
          {
            key: "current",
            label: t("当前目录"),
            detail: folder,
            scope: { folder },
            Icon: FolderOpen,
          },
        ]
      : []),
    {
      key: "home",
      label: t("主目录"),
      detail: app.boot.home,
      scope: { folder: app.boot.home },
      Icon: House,
    },
    ...common,
  ];
  const quickScopes = [
    ...common,
    ...choices.filter(
      (item) =>
        item.key === "current" &&
        folder !== app.boot.home &&
        !common.some((place) => place.scope.folder === folder),
    ),
    ...workspaces.slice(0, 2),
    ...choices.filter((item) => item.key === "home"),
  ];
  const mounted: ScopeChoice[] = (mounts ?? []).map((item) => ({
    key: `mount-${item.path}`,
    label: item.path === "/" ? t("文件系统") : item.name,
    detail: item.path,
    scope: { folder: item.path, mount: true },
    Icon: HardDrive,
  }));
  const tags = filterTags(filters);
  const partial = Boolean(
    busy ||
    result?.truncated ||
    result?.index_only ||
    result?.cancelled ||
    result?.skipped ||
    result?.warnings?.length ||
    error,
  );
  const indexUnavailable =
    result?.index_only && result.index_status === "unavailable";
  const inputError =
    unavailable ||
    (scope.mount && mountsUnavailable ? t("无法获取磁盘列表") : "") ||
    (scope.workspace && workspace?.paths.length === 0
      ? t("工作空间没有可搜索的目录")
      : "") ||
    (filters.textMode && scope.machine
      ? t("正文搜索需要选择目录或工作空间。")
      : "") ||
    (filters.textMode && !filters.query.trim() ? t("请输入要查找的文本") : "");
  const errorTextId = `${resultId}-error`;
  const resultState =
    resultsView || (busy && !indexBusy) || Boolean(error || entries.length);
  const waitingForScan = !resultState && !busy && result?.index_only;
  return (
    <section
      className={`advanced-search ${resultState ? "search-has-results" : ""}`}
      aria-label={t("高级搜索")}
      onKeyDown={keyboard}
    >
      <div className="search-stage">
        <div className="search-desk">
          {!resultState && <SearchLandscape />}
          <div className="search-controls">
            <form
              ref={form}
              className="search-bar"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                if (canSubmit && !composing.current && (!busy || indexBusy)) {
                  setPanel(null);
                  start();
                }
              }}
            >
              {resultState ? (
                <IconButton label={t("返回首页")} onClick={home}>
                  <ArrowLeft size={20} />
                </IconButton>
              ) : (
                <Search className="search-main-icon" size={23} />
              )}
              <input
                type="search"
                ref={input}
                autoFocus
                autoComplete="off"
                maxLength={1024}
                aria-label={t("搜索关键词")}
                aria-controls={entries.length ? resultId : undefined}
                aria-describedby={inputError ? errorTextId : undefined}
                placeholder={t(
                  filters.textMode
                    ? "输入要查找的文本…"
                    : "搜索文件、文件夹或路径…",
                )}
                value={filters.query}
                onPointerDown={() => setSelected(undefined)}
                onChange={(event) => changeQuery(event.target.value)}
                onCompositionStart={() => {
                  composing.current = true;
                  clearResults();
                }}
                onCompositionEnd={(event) => {
                  composing.current = false;
                  changeQuery(event.currentTarget.value);
                }}
              />
              {filters.query && (
                <IconButton
                  label={t("清空关键词")}
                  onClick={() => {
                    changeQuery("");
                    input.current?.focus();
                  }}
                >
                  <X size={17} />
                </IconButton>
              )}
              <button
                ref={scopeButton}
                className="search-scope-button"
                type="button"
                title={currentScopePath}
                aria-label={t("搜索范围 · {0}", currentScopeTitle)}
                aria-haspopup="dialog"
                aria-expanded={panel === "scope"}
                aria-controls={panel === "scope" ? scopeId : undefined}
                onClick={() => setPanel(panel === "scope" ? null : "scope")}
              >
                <ScopeIcon size={17} />
                <span className="search-ellipsis">{currentScopeTitle}</span>
                <ChevronDown size={13} />
              </button>
              <span className="search-divider" />
              <IconButton
                label={t("筛选条件")}
                aria-haspopup="dialog"
                aria-expanded={panel === "filters"}
                aria-controls={panel === "filters" ? filterId : undefined}
                className="search-filter-button"
                active={Boolean(tags.length) || panel === "filters"}
                onClick={() => setPanel(panel === "filters" ? null : "filters")}
              >
                <SlidersHorizontal size={17} />
              </IconButton>
              {busy && !indexBusy ? (
                <IconButton
                  label={t("停止搜索")}
                  className="search-go"
                  onClick={stop}
                >
                  <Square size={17} />
                </IconButton>
              ) : (
                <button
                  type="submit"
                  className="search-go"
                  title={t("搜索 (Enter)")}
                  aria-label={t("搜索")}
                  disabled={!canSubmit}
                >
                  <ArrowRight size={21} />
                </button>
              )}
            </form>
            {panel === "scope" && (
              <SearchScopePanel
                panelRef={scopePanel}
                panelId={scopeId}
                choices={choices}
                workspaces={workspaces}
                mounts={mounted}
                mountsUnavailable={mountsUnavailable}
                active={(item) => sameScope(scope, item)}
                onChoose={changeScope}
                onPick={async (value) => {
                  try {
                    const [picked] = await app.pickFiles({
                      directories: true,
                      multiple: false,
                      initial: value || scope.folder || folder,
                    });
                    return picked;
                  } catch (reason) {
                    app.notify(errorText(reason), true);
                  }
                }}
              />
            )}
            {panel === "filters" && (
              <SearchFilterPanel
                panelRef={filterPanel}
                panelId={filterId}
                filters={filters}
                machine={Boolean(scope.machine)}
                onApply={(next) => {
                  setPanel(null);
                  replaceFilters(next, true);
                }}
              />
            )}
          </div>
          {tags.length > 0 && (
            <div className="search-chips search-active-filters">
              {tags.map(([key, label]) => (
                <button
                  type="button"
                  className="search-chip"
                  key={key}
                  title={t("移除筛选 · {0}", label)}
                  onClick={() =>
                    replaceFilters(
                      { ...filters, [key]: defaultFilters[key] },
                      false,
                    )
                  }
                >
                  <span>{label}</span>
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          {inputError && (
            <p id={errorTextId} role="status" className="search-input-notice">
              <TriangleAlert size={15} />
              {inputError}
              {scope.machine && filters.textMode && (
                <button
                  type="button"
                  className="search-tertiary"
                  onClick={() => setPanel("scope")}
                >
                  {t("选择搜索范围")}
                </button>
              )}
            </p>
          )}
          {!resultState && !tags.length && (
            <SearchShortcuts
              filters={filters}
              onSearch={(next) => {
                setSort(next.min ? "size" : next.days ? "time" : "rank");
                replaceFilters(next, true);
              }}
            />
          )}
          {waitingForScan && (
            <p className="search-input-notice" role="status">
              {t(
                indexUnavailable
                  ? "索引不可用，按 Enter 开始搜索。"
                  : "索引中暂无匹配，按 Enter 搜索本机。",
              )}
            </p>
          )}
          <SearchHistory
            query={filters.query}
            view={historyView}
            onView={setHistoryView}
            showHome={!resultState}
            scopeTitle={namedScope}
            scopes={quickScopes}
            onChooseScope={changeScope}
            onRestore={restoreSearch}
          />
          {resultState && (
            <>
              <div className="search-result-heading">
                <div role="status" className="search-result-summary">
                  {busy && <LoaderCircle size={16} className="spin" />}
                  {result
                    ? t(
                        partial ? "已找到 {0} 项" : "找到 {0} 项",
                        entries.length,
                      )
                    : busy
                      ? t("正在搜索…")
                      : error
                        ? t("搜索失败")
                        : stopped
                          ? t("搜索已停止")
                          : inputError
                            ? t("请选择可用的搜索范围")
                            : t("按 Enter 搜索")}
                </div>
                <div className="search-result-options">
                  <button
                    type="button"
                    className="search-tertiary"
                    onClick={() => void save().catch(() => {})}
                    disabled={!canSave}
                  >
                    <FolderSearch size={15} />
                    {t(saved ? "保存搜索条件" : "保存为智能文件夹")}
                  </button>
                  {saved && (
                    <IconButton
                      label={t("移除智能文件夹")}
                      onClick={() => void removeSaved().catch(() => {})}
                    >
                      <X size={15} />
                    </IconButton>
                  )}
                  {entries.length > 0 && (
                    <label className="search-sort">
                      <ArrowUpDown size={15} />
                      <Select
                        aria-label={t("切换搜索排序")}
                        value={sort}
                        onChange={(event) => setSort(event.target.value)}
                      >
                        <option value="rank">{t("相关度")}</option>
                        <option value="time">{t("修改时间")}</option>
                        <option value="size">{t("大小")}</option>
                        <option value="name">{t("文件名")}</option>
                      </Select>
                    </label>
                  )}
                </div>
              </div>
              {result && counts.size > 1 && (
                <ResultTypes
                  counts={counts}
                  total={result.entries.length}
                  active={activeKind}
                  onChange={(value) => {
                    setSelected(undefined);
                    setResultKind(value);
                  }}
                />
              )}
              {entries.length > 0 && (
                <SearchResults
                  key={activeKind}
                  entries={entries}
                  home={app.boot.home}
                  query={filters.textMode ? "" : filters.query.trim()}
                  listId={resultId}
                  selected={selected}
                  onSelect={(at) => setSelected(entries[at]?.path)}
                  onOpen={openEntry}
                  onPeek={(entry) => app.peek(entry, entries)}
                  onReveal={revealEntry}
                />
              )}
              {error && (
                <ErrorState
                  error={error}
                  retry={canSubmit ? () => start() : undefined}
                />
              )}
              {!busy && !error && !entries.length && !inputError && (
                <Empty
                  icon={<Search size={30} />}
                  title={
                    result?.reason === "scope_unavailable"
                      ? t("搜索位置不可用")
                      : result?.cancelled || stopped
                        ? t("搜索已停止")
                        : result
                          ? t(
                              partial
                                ? "已查位置没有匹配项"
                                : "未找到匹配的文件",
                            )
                          : t("准备搜索")
                  }
                >
                  <div className="search-empty-actions">
                    {canSubmit && (!result || partial) && (
                      <Button tone="primary" onClick={() => start()}>
                        {t(!result || result.index_only ? "搜索" : "重新搜索")}
                      </Button>
                    )}
                    {tags.length > 0 && (
                      <Button
                        onClick={() =>
                          replaceFilters(
                            { ...defaultFilters, query: filters.query },
                            false,
                          )
                        }
                      >
                        {t("清除筛选")}
                      </Button>
                    )}
                    {!scope.machine && (
                      <Button onClick={() => changeScope({ machine: true })}>
                        {t("改查本机")}
                      </Button>
                    )}
                  </div>
                </Empty>
              )}
              <div className="search-result-footer">
                <button
                  type="button"
                  className="search-tertiary"
                  onClick={() => setPanel("scope")}
                >
                  <ScopeIcon size={16} />
                  <span className="search-ellipsis">
                    {t("{0} · 搜索范围", currentScopeTitle)}
                  </span>
                  <ChevronRight size={15} />
                </button>
                {busy && result?.current && (
                  <small
                    className="search-ellipsis"
                    title={displayPath(result.current, "")}
                  >
                    {t(
                      "正在查找 {0}",
                      displayPath(result.current, app.boot.home),
                    )}
                  </small>
                )}
                {!busy && result && (
                  <small>{t("已检查 {0} 项", result.visited)}</small>
                )}
              </div>
              {!busy && result && partial && !error && (
                <div className="search-partial">
                  <TriangleAlert size={16} />
                  <div>
                    <strong>
                      {indexUnavailable
                        ? t("索引不可用，按 Enter 开始搜索。")
                        : result.cancelled
                          ? t("搜索已停止")
                          : !result.index_only || result.reason
                            ? partialReason(result.reason)
                            : t("索引只显示已有候选")}
                    </strong>
                    {!!result.skipped && (
                      <span>{t("跳过 {0} 个位置", result.skipped)}</span>
                    )}
                    {result.warnings?.length ? (
                      <details>
                        <summary>{t("部分搜索位置不可用")}</summary>
                        <ul>
                          {result.warnings.slice(0, 5).map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </div>
                  {entries.length > 0 && result.index_only && canSubmit && (
                    <Button onClick={() => start()}>{t("按目录补查")}</Button>
                  )}
                  {!result.index_only && (
                    <Button onClick={() => setPanel("scope")}>
                      {t("选择位置继续查找")}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <footer className="search-keyboard-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          {t("选择")}
        </span>
        <span>
          <kbd>Enter</kbd>
          {t(resultState ? "搜索 / 打开" : "搜索")}
        </span>
        <span>
          <kbd>Esc</kbd>
          {t(resultState ? "返回首页" : "清空")}
        </span>
        {entries.length > 0 && (
          <span className="search-peek-hint">
            <kbd>Space</kbd>
            {t("预览")}
          </span>
        )}
        <IconButton
          label={t("搜索历史")}
          onClick={() => setHistoryView("queries")}
        >
          <History size={16} />
        </IconButton>
        <IconButton
          label={t("最近访问")}
          onClick={() => setHistoryView("visits")}
        >
          <Clock3 size={16} />
        </IconButton>
      </footer>
    </section>
  );
}
