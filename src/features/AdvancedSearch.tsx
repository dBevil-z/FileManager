import { useEffect, useState } from "react";
import { FolderOpen, Search } from "lucide-react";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry, SearchFilters } from "../types";
import { useTask } from "../hooks/useTask";
import { basename, formatBytes, shortDate } from "../lib/files";
import { FileIcon } from "../components/FileIcon";
import {
  Button,
  Empty,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Select,
} from "../components/ui";

const kinds = [
  ["", "所有类型"],
  ["folder", "文件夹"],
  ["pdf", "PDF"],
  ["image", "图片"],
  ["document", "文档"],
  ["spreadsheet", "表格"],
  ["presentation", "演示文稿"],
  ["text", "文本"],
  ["markdown", "Markdown"],
  ["code", "代码"],
  ["archive", "压缩包"],
  ["audio", "音频"],
  ["video", "视频"],
];
const defaultFilters: SearchFilters = {
  query: "",
  kind: "",
  extension: "",
  min: "",
  max: "",
  days: "",
  textMode: false,
};

export function AdvancedSearch({
  id,
  folder,
  initialQuery,
  initialWorkspace,
}: {
  id?: string;
  folder: string;
  initialQuery?: string;
  initialWorkspace?: string;
}) {
  const app = useApp();
  const saved = app.catalog.searches.find((item) => item.id === id);
  const [filters, setFilters] = useState<SearchFilters>(
    saved?.filters || {
      ...defaultFilters,
      query: initialQuery || "",
    },
  );
  const [scope, setScope] = useState(
    saved?.scope ||
      (initialWorkspace ? { workspace: initialWorkspace } : { folder }),
  );
  const task = useTask<{
    entries: Entry[];
    truncated: boolean;
    visited: number;
    warnings?: string[];
  }>();
  const workspace = app.catalog.workspaces.find(
    (item) => item.id === scope.workspace,
  );
  const roots = scope.workspace
    ? workspace?.paths || []
    : scope.folder
      ? [scope.folder]
      : [];
  const update = (patch: Partial<SearchFilters>) =>
    setFilters((old) => ({ ...old, ...patch }));
  const applicable = Boolean(
    roots.length &&
    (filters.query.trim() ||
      filters.kind ||
      filters.extension.trim() ||
      filters.min ||
      filters.max ||
      filters.days),
  );
  const validRange =
    !filters.min || !filters.max || Number(filters.min) <= Number(filters.max);
  function run() {
    if (!applicable || !validRange) return;
    void task.run("search", {
      query: filters.query,
      kind: filters.kind,
      extension: filters.extension.trim(),
      min_size: filters.min
        ? Math.round(Number(filters.min) * 1024 * 1024)
        : undefined,
      max_size: filters.max
        ? Math.round(Number(filters.max) * 1024 * 1024)
        : undefined,
      modified_days: filters.days ? Number(filters.days) : undefined,
      text_mode: filters.textMode,
      roots,
      limit: 500,
    });
  }
  useEffect(() => {
    if (saved || initialQuery) run();
  }, []);
  async function save() {
    if (!applicable || !validRange) return;
    if (!saved && app.catalog.searches.length >= 30) {
      app.notify(t("最多保存 30 个智能文件夹"), true);
      return;
    }
    const name = (
      await app.prompt(
        t("智能文件夹名称"),
        saved?.name ||
          filters.query ||
          basename(scope.folder || "") ||
          workspace?.name,
      )
    )?.trim();
    if (!name) return;
    const next = { id: saved?.id || crypto.randomUUID(), name, filters, scope };
    await app.updateCatalog((catalog) => ({
      ...catalog,
      searches: saved
        ? catalog.searches.map((item) => (item.id === id ? next : item))
        : [...catalog.searches, next],
    }));
    app.switchMenu({ type: "search", id: next.id });
  }
  return (
    <section className="tool-page workflow-page">
      <header className="workflow-header">
        <h1>{saved?.name || t("高级搜索")}</h1>
        {saved && (
          <Button
            onClick={async () => {
              if (await app.confirm(t("移除智能文件夹"), saved.name)) {
                await app.updateCatalog((catalog) => ({
                  ...catalog,
                  searches: catalog.searches.filter((item) => item.id !== id),
                }));
                app.switchMenu({ type: "search" });
              }
            }}
          >
            {t("移除智能文件夹")}
          </Button>
        )}
      </header>
      <form
        className="workflow-fields"
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <Field label={t("搜索范围")}>
          <Select
            value={scope.workspace || ""}
            onChange={(event) => {
              const workspace = event.target.value;
              setScope(workspace ? { workspace } : { folder });
            }}
          >
            <option value="">{t("指定目录")}</option>
            {scope.workspace && !workspace && (
              <option value={scope.workspace}>{t("工作空间不可用")}</option>
            )}
            {app.catalog.workspaces.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        {!scope.workspace && (
          <Field label={t("目录")}>
            <div className="workflow-inline">
              <input
                value={scope.folder || ""}
                onChange={(event) => setScope({ folder: event.target.value })}
              />
              <IconButton
                label={t("选择目录")}
                onClick={async () => {
                  const [path] = await app.pickFiles({
                    directories: true,
                    multiple: false,
                    initial: scope.folder,
                  });
                  if (path) setScope({ folder: path });
                }}
              >
                <FolderOpen size={16} />
              </IconButton>
            </div>
          </Field>
        )}
        <Field label={t(filters.textMode ? "包含的文本" : "文件名包含")}>
          <input
            value={filters.query}
            maxLength={1024}
            onChange={(event) => update({ query: event.target.value })}
          />
        </Field>
        <Field label={t("类型")}>
          <Select
            value={filters.kind}
            onChange={(event) => update({ kind: event.target.value })}
          >
            {kinds.map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("扩展名")}>
          <input
            placeholder="pdf"
            value={filters.extension}
            maxLength={32}
            onChange={(event) => update({ extension: event.target.value })}
          />
        </Field>
        <Field label={t("最小大小（MiB）")}>
          <input
            type="number"
            min="0"
            max="1000000"
            step="any"
            value={filters.min}
            onChange={(event) => update({ min: event.target.value })}
          />
        </Field>
        <Field label={t("最大大小（MiB）")}>
          <input
            type="number"
            min="0"
            max="1000000"
            step="any"
            value={filters.max}
            onChange={(event) => update({ max: event.target.value })}
          />
        </Field>
        <Field label={t("最近修改（天）")}>
          <input
            type="number"
            min="1"
            max="36500"
            value={filters.days}
            onChange={(event) => update({ days: event.target.value })}
          />
        </Field>
        <div className="workflow-actions">
          <label>
            <input
              type="checkbox"
              checked={filters.textMode}
              onChange={(event) => update({ textMode: event.target.checked })}
            />{" "}
            {t("搜索文本内容")}
          </label>
          {task.busy ? (
            <Button onClick={task.cancel}>{t("取消")}</Button>
          ) : (
            <Button
              tone="primary"
              type="submit"
              disabled={!applicable || !validRange}
            >
              {t("搜索")}
            </Button>
          )}
          <Button
            disabled={!applicable || !validRange}
            onClick={() => void save()}
          >
            {t(saved ? "保存搜索条件" : "保存为智能文件夹")}
          </Button>
        </div>
      </form>
      {filters.textMode && (
        <p className="muted">
          {t(
            "搜索 UTF-8 文本、代码、Markdown 和 CSV，每个文件最多读取 256 KiB。",
          )}
        </p>
      )}
      {task.busy && <Loading label={t("正在搜索…")} />}
      {task.error && <ErrorState error={task.error} />}
      {task.result && (
        <>
          <p role="status" className="muted">
            {t("找到 {0} 项", task.result.entries.length)}{" "}
            {task.result.truncated && t("已达到搜索限制，请缩小范围。")}
          </p>
          {task.result.warnings?.map((warning) => (
            <p className="error-text" key={warning}>
              {t("部分搜索位置不可用")} · {warning}
            </p>
          ))}
          {task.result.entries.length ? (
            <div className="workflow-list">
              {task.result.entries.map((entry) => (
                <div key={entry.path} className="workflow-row">
                  <button
                    className="job-link"
                    title={entry.path}
                    onClick={() => app.open(entry)}
                  >
                    <FileIcon entry={entry} />{" "}
                    <span>
                      {entry.name}
                      <small>{entry.path}</small>
                    </span>
                  </button>
                  <small>
                    {entry.size === null ? "" : formatBytes(entry.size)}{" "}
                    {shortDate(entry.modified)}
                  </small>
                  <IconButton
                    label={t("定位文件")}
                    onClick={() =>
                      void app
                        .revealFile?.(entry.path)
                        .catch((error) => app.notify(String(error), true))
                    }
                  >
                    <FolderOpen size={15} />
                  </IconButton>
                </div>
              ))}
            </div>
          ) : (
            <Empty icon={<Search size={23} />} title={t("未找到匹配的文件")} />
          )}
        </>
      )}
    </section>
  );
}
