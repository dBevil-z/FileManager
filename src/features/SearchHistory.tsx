import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Clock3,
  Eye,
  File,
  FolderOpen,
  FolderSearch,
  History,
  X,
} from "lucide-react";
import { errorText, request } from "../api";
import { FileIcon } from "../components/FileIcon";
import { Button, IconButton, Modal } from "../components/ui";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import type {
  RecentVisit as Visit,
  SearchHistoryItem as HistoryRow,
} from "../lib/search-history";
import { filterTags, type ScopeChoice, type SearchScope } from "./SearchPanels";
import { displayPath } from "../lib/files";
import { visitTime } from "./SearchResults";

type HistoryView = "queries" | "visits";

function queryTitle({ filters }: HistoryRow) {
  return (
    filters.query ||
    filterTags(filters)
      .map(([, label]) => label)
      .join(" · ")
  );
}

function queryDetail(
  { scope, filters }: HistoryRow,
  scopeTitle: (scope: SearchScope) => string,
) {
  return [
    scopeTitle(scope),
    ...filterTags(filters).map(([, label]) => label),
  ].join(" · ");
}

function recentIcon(entry: Visit) {
  const isFolder = entry.kind === "folder";
  // FileIcon resolves native desktop launcher icons even in icon-only mode.
  if (entry.name.toLowerCase().endsWith(".desktop") && !isFolder)
    return <File className="search-recent-placeholder" size={25} />;
  return (
    <FileIcon
      entry={{
        ...entry,
        is_dir: isFolder,
        extension: "",
        is_symlink: false,
        target_is_dir: false,
        hidden: false,
        writable: false,
        inode: 0,
        device: 0,
        size: null,
        modified: null,
        created: null,
        accessed: null,
      }}
    />
  );
}

export function SearchHistory({
  view,
  onView,
  showHome,
  query,
  scopeTitle,
  scopes,
  onChooseScope,
  onRestore,
}: {
  view: HistoryView | null;
  onView: (view: HistoryView | null) => void;
  showHome: boolean;
  query: string;
  scopeTitle: (scope: SearchScope) => string;
  scopes: ScopeChoice[];
  onChooseScope: (scope: SearchScope) => void;
  onRestore: (record: HistoryRow) => void;
}) {
  const app = useApp();
  const [lookup, setLookup] = useState("");
  const [unavailable, setUnavailable] = useState<
    Record<string, "missing" | "offline">
  >({});
  const pending = useRef(new Set<string>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const history = app.searchHistory;
  const visits = app.recentVisits;
  async function visit(entry: Visit, action: "open" | "peek" | "reveal") {
    if (pending.current.has(entry.path)) return;
    pending.current.add(entry.path);
    try {
      if (action === "reveal") {
        await app.revealFile?.(entry.path);
        if (mounted.current) onView(null);
        return;
      }
      const { entry: current } = await request<{ entry: Entry }>(
        "reveal_info",
        { path: entry.path },
      );
      if (!mounted.current) return;
      setUnavailable((old) => {
        const next = { ...old };
        delete next[entry.path];
        return next;
      });
      onView(null);
      if (action === "open") app.open(current);
      else app.peek(current);
    } catch (error) {
      const onPossibleDevice = /^\/(?:mnt|media|run\/media)\//.test(entry.path);
      const mounts = onPossibleDevice
        ? await request<{ path: string }[]>("mounts").catch(() => null)
        : null;
      if (!mounted.current) return;
      const offline =
        mounts &&
        !mounts.some(
          ({ path }) =>
            path !== "/" &&
            (entry.path === path || entry.path.startsWith(path + "/")),
        );
      setUnavailable((old) => ({
        ...old,
        [entry.path]: offline ? "offline" : "missing",
      }));
      app.notify(errorText(error), true);
    } finally {
      pending.current.delete(entry.path);
    }
  }
  function visitRow(entry: Visit, manage = false) {
    const state = unavailable[entry.path];
    const hint = state === "offline" ? t("磁盘未连接") : t("位置不可用");
    const path = displayPath(entry.path, app.boot.home, true);
    return (
      <div
        className={`search-recent-row ${manage ? "search-manage-row" : ""}`}
        key={entry.path}
      >
        <button
          type="button"
          className="search-file-link"
          title={displayPath(entry.path, "")}
          onClick={() => void visit(entry, "open")}
        >
          {recentIcon(entry)}
          <span>
            <span className="search-ellipsis">{entry.name}</span>
            {!manage && (
              <small className="search-ellipsis">{state ? hint : path}</small>
            )}
            {manage && state && <small>{hint}</small>}
          </span>
        </button>
        {manage && (
          <small className="search-visit-path search-ellipsis" title={path}>
            {path}
          </small>
        )}
        <div className="search-row-tail">
          <time
            className="search-time"
            dateTime={
              entry.time ? new Date(entry.time).toISOString() : undefined
            }
          >
            {entry.time ? visitTime(entry.time / 1000) : ""}
          </time>
          <div className="search-row-actions">
            <IconButton
              label={t("快速预览")}
              onClick={() => void visit(entry, "peek")}
            >
              <Eye size={16} />
            </IconButton>
            <IconButton
              label={t("定位文件")}
              onClick={() => void visit(entry, "reveal")}
            >
              <FolderOpen size={16} />
            </IconButton>
          </div>
        </div>
        {(manage || state === "missing") && (
          <IconButton
            label={t("移除此记录")}
            onClick={() => app.forgetVisit(entry.path)}
          >
            <X size={16} />
          </IconButton>
        )}
      </div>
    );
  }
  function openView(next: HistoryView) {
    setLookup("");
    onView(next);
  }
  function restore(record: HistoryRow) {
    onView(null);
    onRestore(record);
  }
  const word = query.trim().toLowerCase();
  const suggestions = showHome
    ? history
        .filter((item) => queryTitle(item).toLowerCase().includes(word))
        .slice(0, 4)
    : [];
  const recent = showHome
    ? visits
        .filter((item) => item.name.toLowerCase().includes(word))
        .slice(0, 5)
    : [];
  const saved = showHome
    ? app.catalog.searches
        .filter((item) => item.name.toLowerCase().includes(word))
        .slice(0, 3)
    : [];
  const locations = showHome && !word && (!recent.length || !saved.length) && (
    <section className="search-home-section search-quick-scopes">
      <div className="search-section-heading">
        <h2>{t("选择搜索范围")}</h2>
      </div>
      <div>
        {scopes
          .slice(0, recent.length && suggestions.length ? 3 : 6)
          .map(({ key, label, detail, scope, Icon }) => (
            <button
              key={key}
              type="button"
              className="search-scope-row"
              title={detail}
              onClick={() => onChooseScope(scope)}
            >
              <Icon size={17} />
              <span className="search-ellipsis">{label}</span>
              <small className="search-ellipsis">
                {scope.folder
                  ? displayPath(scope.folder, app.boot.home)
                  : detail}
              </small>
            </button>
          ))}
      </div>
    </section>
  );
  const matched =
    view === "queries"
      ? history
          .map((record, index) => ({ record, index }))
          .filter(({ record }) =>
            [
              queryTitle(record),
              queryDetail(record, scopeTitle),
              record.scope.folder,
            ]
              .join(" ")
              .toLowerCase()
              .includes(lookup.trim().toLowerCase()),
          )
      : [];
  return (
    <>
      {showHome && (
        <div className="search-activity">
          {(suggestions.length > 0 ||
            saved.length > 0 ||
            (recent.length > 0 && locations)) && (
            <div>
              {suggestions.length > 0 && (
                <section className="search-home-section">
                  <div className="search-section-heading">
                    <h2>{t("最近搜索")}</h2>
                    <button
                      type="button"
                      className="search-tertiary"
                      onClick={() => openView("queries")}
                    >
                      {t("全部历史")}
                      <ChevronRight size={14} />
                    </button>
                  </div>
                  <div className="search-chips">
                    {suggestions.map((record, index) => {
                      const title = queryTitle(record);
                      const detail = queryDetail(record, scopeTitle);
                      const repeated = history.some(
                        (other) =>
                          other !== record && queryTitle(other) === title,
                      );
                      return (
                        <button
                          type="button"
                          className="search-chip"
                          key={index}
                          title={`${title} · ${detail}`}
                          aria-label={`${title} · ${detail}`}
                          onClick={() => restore(record)}
                        >
                          <History size={14} />
                          <span className="search-ellipsis">
                            {repeated
                              ? `${title} · ${scopeTitle(record.scope)}`
                              : title}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
              {saved.length > 0 && (
                <section className="search-home-section">
                  <div className="search-section-heading">
                    <h2>{t("智能文件夹")}</h2>
                  </div>
                  {saved.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="search-scope-row"
                      onClick={() =>
                        app.switchMenu({ type: "search", id: item.id }, true)
                      }
                      title={item.name}
                    >
                      <FolderSearch size={17} />
                      <span className="search-ellipsis">{item.name}</span>
                      <small className="search-ellipsis">
                        {scopeTitle(item.scope)}
                      </small>
                    </button>
                  ))}
                </section>
              )}
              {recent.length > 0 && locations}
            </div>
          )}
          {!recent.length && locations}
          {recent.length > 0 && (
            <section className="search-home-section">
              <div className="search-section-heading">
                <h2>{t("最近访问")}</h2>
                <button
                  type="button"
                  className="search-tertiary"
                  onClick={() => openView("visits")}
                >
                  {t("查看全部")}
                  <ChevronRight size={14} />
                </button>
              </div>
              {recent.map((entry) => visitRow(entry))}
            </section>
          )}
        </div>
      )}
      {view === "queries" && (
        <Modal
          icon={<History size={16} />}
          className="search-history-modal"
          title={t("搜索历史")}
          onClose={() => onView(null)}
          footer={
            <>
              <label className="search-checkbox">
                <input
                  type="checkbox"
                  checked={app.settings.rememberSearchHistory}
                  onChange={(event) =>
                    void app
                      .updateSettings({
                        rememberSearchHistory: event.target.checked,
                      })
                      .catch(() => {})
                  }
                />
                {t("记录搜索历史")}
              </label>
              <Button
                disabled={!history.length}
                onClick={async () => {
                  if (
                    await app.confirm(
                      t("清空搜索历史？"),
                      t("将移除全部搜索记录，保留最近访问和智能文件夹。"),
                      true,
                    )
                  )
                    app.clearSearchHistory();
                }}
              >
                {t("清空历史")}
              </Button>
            </>
          }
        >
          <input
            className="search-history-lookup"
            type="search"
            value={lookup}
            onChange={(event) => setLookup(event.target.value)}
            placeholder={t("查找搜索记录…")}
            aria-label={t("查找搜索记录")}
          />
          <div className="search-history-list">
            {matched.length ? (
              matched.map(({ record, index }) => (
                <div className="search-history-record" key={index}>
                  <button
                    type="button"
                    className="search-file-link"
                    title={queryDetail(record, scopeTitle)}
                    onClick={() => restore(record)}
                  >
                    <History size={16} />
                    <span>
                      <span className="search-ellipsis">
                        {queryTitle(record)}
                      </span>
                      <small className="search-ellipsis">
                        {queryDetail(record, scopeTitle)}
                      </small>
                    </span>
                  </button>
                  <IconButton
                    label={t("移除此记录")}
                    onClick={() => app.forgetSearch(index)}
                  >
                    <X size={16} />
                  </IconButton>
                </div>
              ))
            ) : (
              <p className="muted">
                {t(lookup ? "没有匹配的搜索记录" : "没有搜索记录")}
              </p>
            )}
          </div>
        </Modal>
      )}
      {view === "visits" && (
        <Modal
          icon={<Clock3 size={16} />}
          className="search-history-modal"
          title={t("最近访问")}
          onClose={() => onView(null)}
          footer={
            <>
              <div className="search-visit-settings">
                <label className="search-checkbox">
                  <input
                    type="checkbox"
                    checked={app.settings.rememberRecentFiles}
                    onChange={(event) =>
                      void app
                        .updateSettings({
                          rememberRecentFiles: event.target.checked,
                        })
                        .catch(() => {})
                    }
                  />
                  {t("记录最近访问文件")}
                </label>
                <label className="search-checkbox">
                  <input
                    type="checkbox"
                    checked={app.settings.rememberRecentFolders}
                    onChange={(event) =>
                      void app
                        .updateSettings({
                          rememberRecentFolders: event.target.checked,
                        })
                        .catch(() => {})
                    }
                  />
                  {t("记录最近访问目录")}
                </label>
              </div>
              <Button
                disabled={!visits.length}
                onClick={async () => {
                  if (
                    await app.confirm(
                      t("清空最近访问？"),
                      t("将移除全部最近访问记录。"),
                      true,
                    )
                  )
                    app.clearVisits();
                }}
              >
                {t("清空最近访问")}
              </Button>
            </>
          }
        >
          <div className="search-history-list">
            {visits.length ? (
              visits.map((entry) => visitRow(entry, true))
            ) : (
              <p className="muted">{t("没有最近访问记录")}</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
