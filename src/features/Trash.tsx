import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FolderInput,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { request, errorText } from "../api";
import {
  applyFileTagChanges,
  type FileTagChange,
} from "../lib/file-tags";
import { useAsync } from "../hooks/useAsync";
import { useViewState } from "../hooks/useViewState";
import { getLocale, t } from "../i18n";
import { displayPath, formatBytes, kindLabel } from "../lib/files";
import { FileIcon } from "../components/FileIcon";
import {
  Button,
  IconButton,
  Empty,
  ErrorState,
  Loading,
  Modal,
  Select,
} from "../components/ui";
import type { Entry } from "../types";
import "../styles/trash.css";

type Row = {
  item: { info: string; original: string; deleted: string };
  entry: Entry;
  token: string;
};
type Result = {
  info: string;
  path?: string;
  error?: string;
  trash_copy_retained?: boolean;
};
type Report = {
  summary: string;
  rows: { row: Row; result: Result }[];
  failed: number;
};
type Pending = { rows: Row[]; clear: boolean; otherPages: number };
const pageSize = 100;

function Basket() {
  return (
    <svg
      className="trash-scene"
      viewBox="0 0 450 160"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="bin-face" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#c1ffdb" />
          <stop offset="1" stopColor="#4dc7ad" />
        </linearGradient>
        <linearGradient id="bin-paper" x2="0.3" y2="1">
          <stop stopColor="#fff9cf" />
          <stop offset="1" stopColor="#e2f1bc" />
        </linearGradient>
      </defs>
      <path
        d="M1 121Q70 147 170 95T450 46V160H0Z"
        fill="#64daac"
        opacity=".15"
      />
      <path
        d="M30 159Q122 106 240 141T450 73V160Z"
        fill="#0a5654"
        opacity=".44"
      />
      <ellipse
        cx="279"
        cy="142"
        rx="103"
        ry="10"
        fill="#093f46"
        opacity=".28"
      />
      <path
        d="M75 55C147 60 163 145 129 117S155 45 188 52"
        stroke="#b5fada"
        strokeDasharray="4 5"
      />
      <path d="m50 44 48-15-24 35-8-14Z" fill="#b9f5df" />
      <path d="m66 50 32-21-34 30Z" fill="#59ceb3" />
      <path
        d="M201 64 219 134Q267 154 328 130L342 61Q273 38 201 64Z"
        fill="#1a796f"
      />
      <ellipse cx="271.5" cy="62" rx="70.5" ry="15" fill="#155a5d" />
      <g transform="rotate(-17 233 53)">
        <path d="M212 27h49l11 12v51h-60Z" fill="#ffb276" />
        <path d="M261 27v13h11" fill="#e47160" />
        <path
          d="M221 42h27m-27 8h39"
          stroke="#fff1c0"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>
      <g transform="rotate(13 291 50)">
        <path d="M262 13h43l16 16v62h-59Z" fill="url(#bin-paper)" />
        <path d="M305 13v16h16" fill="#8cdbbe" />
        <path
          d="M274 31h20m-20 9h35m-35 9h35m-35 9h25"
          stroke="#59b9a7"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>
      <path
        d="M201 62Q270 87 342 62L328 130Q279 154 219 134Z"
        fill="url(#bin-face)"
      />
      <path
        d="M201 62Q270 87 342 62"
        stroke="#e1ffe6"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path
        d="M219 78l9 47m7-43 7 48m82-52-8 47m-7-43-6 47"
        stroke="#298d7c"
        strokeWidth="5"
        opacity=".27"
        strokeLinecap="round"
      />
      <g
        stroke="#166862"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="4"
      >
        <path d="M259 102a16 16 0 1 1 3 18M258 91v12h12" />
      </g>
      <path
        d="M326 146q37-34 30-75 36 25-12 73m-4 1q24-45 64-42-19 32-64 42Z"
        fill="#85daa4"
      />
      <path
        d="M341 144q22-24 47-35m-49 28q24-20 21-49"
        stroke="#297973"
        strokeWidth="2"
      />
      <path
        d="m166 11 3 10 10 3-10 3-3 10-3-10-10-3 10-3Zm201 18 3 9 9 3-9 3-3 9-3-9-9-3 9-3Z"
        fill="#ffdf9a"
      />
    </svg>
  );
}

function Pager({
  page,
  total,
  change,
  disabled,
}: {
  page: number;
  total: number;
  change: (p: number) => void;
  disabled?: boolean;
}) {
  const count = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="trash-pager">
      <IconButton
        label={t("上一页")}
        disabled={disabled || page === 0}
        onClick={() => change(page - 1)}
      >
        <ChevronLeft size={14} />
      </IconButton>
      <span>
        {page + 1} / {count}
      </span>
      <IconButton
        label={t("下一页")}
        disabled={disabled || page + 1 >= count}
        onClick={() => change(page + 1)}
      >
        <ChevronRight size={14} />
      </IconButton>
    </div>
  );
}

function BatchDialog({
  value,
  close,
  remove,
  reveal,
}: {
  value: Pending | Report;
  close: () => void;
  remove: (rows: Row[]) => void;
  reveal: (path: string) => void;
}) {
  const [page, setPage] = useState(0);
  const pending = "clear" in value;
  const title = pending
    ? value.clear
      ? t("永久清空回收站？")
      : t("永久删除所选项目？")
    : t("操作详情");
  return (
    <Modal
      icon={<Trash2 size={16} />}
      title={title}
      onClose={close}
      className={pending ? "trash-dialog dialog-danger" : "trash-dialog"}
      footer={
        <>
          {value.rows.length > pageSize && (
            <Pager page={page} total={value.rows.length} change={setPage} />
          )}
          <Button onClick={close}>{pending ? t("取消") : t("关闭")}</Button>
          {pending && (
            <Button tone="danger" onClick={() => remove(value.rows)}>
              {t("永久删除 {0} 项", value.rows.length)}
            </Button>
          )}
        </>
      }
    >
      {pending ? (
        <p className="trash-warning">
          <AlertTriangle size={18} />
          <span>
            {value.clear
              ? t(
                  "将永久删除回收站列表中所有页面的 {0} 项。",
                  value.rows.length,
                )
              : t("将永久删除勾选的 {0} 项。", value.rows.length)}
            {!value.clear &&
              value.otherPages > 0 &&
              t("其中 {0} 项来自其他页面。", value.otherPages)}
            {t("文件夹中的内容也会删除，此操作无法撤销。")}
          </span>
        </p>
      ) : (
        <p>{value.summary}</p>
      )}
      <ul key={page} className="trash-details">
        {value.rows
          .slice(page * pageSize, (page + 1) * pageSize)
          .map((record) => {
            const { row, result } =
              "row" in record ? record : { row: record, result: undefined };
            const path = result?.path;
            return (
              <li key={row.item.info}>
                <FileIcon entry={row.entry} />
                <div>
                  <strong>{displayPath(row.item.original, "")}</strong>
                  <small>
                    {row.item.deleted.replace("T", " ")} ·{" "}
                    {row.entry.is_dir
                      ? t("文件夹")
                      : formatBytes(row.entry.size)}
                  </small>
                  {result && (
                    <span className={result.error ? "trash-error" : ""}>
                      {(result.error && t(result.error)) ||
                        (path
                          ? t("已恢复到 {0}", displayPath(path, ""))
                          : t("已永久删除"))}
                      {result.trash_copy_retained && (
                        <small>
                          {t("已恢复到其他磁盘，回收站中保留了原件")}
                        </small>
                      )}
                    </span>
                  )}
                </div>
                {path && !result?.error && (
                  <Button onClick={() => reveal(path)}>
                    <FolderOpen size={14} />
                    {t("定位")}
                  </Button>
                )}
              </li>
            );
          })}
      </ul>
    </Modal>
  );
}

export function TrashPage() {
  const app = useApp();
  const load = useAsync(
    () => request<{ items: Row[]; size: number }>("list_trash"),
    [app.refresh],
  );
  const all = load.data?.items;
  const [query, setQuery] = useViewState("transient:trash:query", "");
  const [type, setType] = useViewState("trash:type", "all");
  const [time, setTime] = useViewState("trash:time", "all");
  const [sort, setSort] = useViewState("trash:sort", "newest");
  const [requestedPage, setPage] = useViewState(
    "trash:page",
    0,
    (v): v is number =>
      typeof v === "number" && Number.isSafeInteger(v) && v >= 0,
  );
  // Object identity binds selection to one listing, even if a trash name is reused.
  const [chosen, setChosen] = useState(new Set<Row>());
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [dialog, setDialog] = useState<Pending | Report | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const filtered = !!query || type !== "all" || time !== "all";
  const ready = !busy && !load.loading && !load.error && !!all && !dialog;
  const folders = useMemo(
    () => all?.filter((r) => r.entry.is_dir).length,
    [all],
  );
  const locale = getLocale();
  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(locale);
    const now = Date.now();
    const day = 86400000;
    const collator = new Intl.Collator(locale, {
      numeric: true,
      sensitivity: "base",
    });
    return (all || [])
      .filter(({ item, entry }) => {
        if (
          (type === "folder" && !entry.is_dir) ||
          (type === "file" && (entry.is_dir || entry.is_symlink)) ||
          (type === "link" && !entry.is_symlink)
        )
          return false;
        if (time !== "all") {
          const age = now - Date.parse(item.deleted);
          if (
            !Number.isFinite(age) ||
            (time === "old"
              ? age < 30 * day
              : age > Number(time) * day || age < 0)
          )
            return false;
        }
        return (
          !needle ||
          entry.name.toLocaleLowerCase(locale).includes(needle) ||
          displayPath(item.original, "")
            .toLocaleLowerCase(locale)
            .includes(needle) ||
          displayPath(item.original, app.boot.home)
            .toLocaleLowerCase(locale)
            .includes(needle)
        );
      })
      .sort((a, b) => {
        if (sort === "name")
          return collator.compare(a.entry.name, b.entry.name);
        if (sort === "largest" || sort === "smallest") {
          if (a.entry.size === null) return b.entry.size === null ? 0 : 1;
          if (b.entry.size === null) return -1;
          return (a.entry.size - b.entry.size) * (sort === "largest" ? -1 : 1);
        }
        return (
          a.item.deleted.localeCompare(b.item.deleted) *
          (sort === "oldest" ? 1 : -1)
        );
      });
  }, [all, query, type, time, sort, locale, app.boot.home]);
  const page = Math.min(
    requestedPage,
    Math.max(0, Math.ceil(rows.length / pageSize) - 1),
  );
  const shown = rows.slice(page * pageSize, (page + 1) * pageSize);
  const checked = rows.filter((r) => chosen.has(r));
  const onPage = shown.filter((r) => chosen.has(r)).length;
  const canClear = ready && !filtered && !checked.length && !!all.length;
  function goto(p: number) {
    setPage(p);
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  function resetSelection() {
    setChosen(new Set());
    goto(0);
  }
  function resetFilters() {
    setQuery("");
    setType("all");
    setTime("all");
    resetSelection();
  }
  function toggle(group: Row[], select: boolean) {
    if (!ready) return;
    setChosen((old) => {
      const next = new Set(old);
      for (const row of group) {
        if (select) next.add(row);
        else next.delete(row);
      }
      return next;
    });
  }
  function reveal(path: string) {
    void app.revealFile?.(path).catch((e) => app.notify(errorText(e), true));
  }

  async function run(
    targets: Row[],
    action: "restore" | "delete",
    pick = false,
  ) {
    if (busy || !targets.length) return;
    setDialog(null);
    setBusy(true);
    let submitted = false;
    try {
      const destination = pick
        ? (await app.pickFiles({ directories: true, multiple: false }))[0]
        : undefined;
      if (pick && !destination) return;
      setReport(null);
      submitted = true;
      const { results } = await request<{ results: Result[] }>("trash_batch", {
        action,
        items: targets.map(({ item, token }) => ({ info: item.info, token })),
        ...(destination ? { destination } : {}),
        ...(action === "delete" ? { confirmation: "DELETE" } : {}),
      });
      const byInfo = new Map(results.map((result) => [result.info, result]));
      const details = targets.map((row) => {
        const result = byInfo.get(row.item.info);
        return {
          row,
          result:
            result && (result.error || action === "delete" || result.path)
              ? result
              : {
                  info: row.item.info,
                  error: t("未收到操作结果，请刷新核对。"),
                },
        };
      });
      const failed = details.filter((d) => d.result.error).length;
      const tagChanges = details.flatMap(({ row, result }): FileTagChange[] => {
        if (result.error) return [];
        if (action === "delete") {
          return [{ from: row.item.original, remove: true }];
        }
        return typeof result.path === "string"
          ? [{ from: row.item.original, to: result.path }]
          : [];
      });
      if (tagChanges.length) {
        await app.updateCatalog((catalog) => ({
          ...catalog,
          fileTags: applyFileTagChanges(catalog.fileTags, tagChanges),
        }));
      }
      const retained = details.filter(
        (d) => d.result.trash_copy_retained,
      ).length;
      const success = details.length - failed;
      const summary = [
        action === "delete"
          ? t("已永久删除 {0} 项", success)
          : t("已恢复 {0} 项", success),
        retained ? t("跨盘恢复，回收站保留 {0} 项原件", retained) : "",
        failed ? t("{0} 项失败", failed) : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const next = { rows: details, summary, failed };
      setReport(next);
      if (failed) setDialog(next);
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      setBusy(false);
      if (submitted) {
        setChosen(new Set());
        app.refreshAll();
      }
    }
  }

  const single =
    report?.rows.length === 1 && !report.failed
      ? report.rows[0].result.path
      : undefined;
  return (
    <div className="trash-page">
      <div className="trash-hero">
        <Basket />
        <dl>
          <div>
            <dt>{t("全部项目")}</dt>
            <dd>{all?.length.toLocaleString(locale) ?? "—"}</dd>
          </div>
          <div>
            <dt>{t("文件夹")}</dt>
            <dd>{folders?.toLocaleString(locale) ?? "—"}</dd>
          </div>
          <div>
            <dt>{t("文件大小（不含目录内容）")}</dt>
            <dd>{formatBytes(load.data?.size)}</dd>
          </div>
        </dl>
      </div>
      <div className="trash-actions">
        <Button
          tone="primary"
          disabled={!ready || !checked.length}
          onClick={() => run(checked, "restore")}
        >
          <Undo2 size={14} />
          {t("恢复所选")}
        </Button>
        <Button
          disabled={!ready || !checked.length}
          title={t("同名项目自动重命名，跨盘恢复保留原件")}
          onClick={() => run(checked, "restore", true)}
        >
          <FolderInput size={14} />
          {t("恢复到…")}
        </Button>
        <Button
          className="trash-destructive"
          disabled={!ready || !checked.length}
          onClick={() =>
            setDialog({
              rows: checked,
              clear: false,
              otherPages: checked.length - onPage,
            })
          }
        >
          <Trash2 size={14} />
          {t("永久删除")}
        </Button>
        <Button
          className="trash-clear"
          disabled={!canClear}
          title={
            filtered || checked.length
              ? t("先重置筛选并取消选择，才能清空回收站")
              : t("清空回收站")
          }
          onClick={() =>
            canClear && setDialog({ rows, clear: true, otherPages: 0 })
          }
        >
          {t("清空回收站")}
        </Button>
        <IconButton
          label={t("刷新")}
          disabled={busy || load.loading || !!dialog}
          onClick={() => {
            setChosen(new Set());
            void load.refresh();
          }}
        >
          <RefreshCw size={15} className={load.loading ? "spin" : ""} />
        </IconButton>
      </div>
      <div className="trash-filters">
        <div className="search-input">
          <Search size={14} />
          <input
            type="search"
            aria-label={t("搜索文件名或原位置")}
            placeholder={t("搜索文件名或原位置")}
            value={query}
            disabled={busy}
            onChange={(e) => {
              setQuery(e.target.value);
              resetSelection();
            }}
          />
          {query && (
            <IconButton
              label={t("清除搜索")}
              disabled={busy}
              onClick={() => {
                setQuery("");
                resetSelection();
              }}
            >
              <X size={13} />
            </IconButton>
          )}
        </div>
        <Select
          aria-label={t("类型")}
          value={type}
          disabled={busy}
          onChange={(e) => {
            setType(e.target.value);
            resetSelection();
          }}
        >
          <option value="all">{t("全部类型")}</option>
          <option value="file">{t("文件")}</option>
          <option value="folder">{t("文件夹")}</option>
          <option value="link">{t("符号链接")}</option>
        </Select>
        <Select
          aria-label={t("删除时间")}
          value={time}
          disabled={busy}
          onChange={(e) => {
            setTime(e.target.value);
            resetSelection();
          }}
        >
          <option value="all">{t("全部时间")}</option>
          <option value="1">{t("近 24 小时")}</option>
          <option value="7">{t("近 7 天")}</option>
          <option value="30">{t("近 30 天")}</option>
          <option value="old">{t("30 天前")}</option>
        </Select>
        <Select
          aria-label={t("排序")}
          value={sort}
          disabled={busy}
          onChange={(e) => {
            setSort(e.target.value);
            resetSelection();
          }}
        >
          <option value="newest">{t("最近删除")}</option>
          <option value="oldest">{t("最早删除")}</option>
          <option value="largest">{t("从大到小")}</option>
          <option value="smallest">{t("从小到大")}</option>
          <option value="name">{t("按名称")}</option>
        </Select>
        <IconButton
          label={t("重置筛选")}
          disabled={!filtered || busy}
          onClick={resetFilters}
        >
          <RotateCcw size={14} />
        </IconButton>
      </div>
      {busy ? (
        <div className="trash-status" role="status">
          {t("正在处理…")}
        </div>
      ) : (
        report && (
          <div role="status" className="trash-status">
            <span className={report.failed ? "trash-error" : ""}>
              {report.summary}
            </span>
            {single && (
              <Button onClick={() => reveal(single)}>
                <FolderOpen size={14} />
                {t("定位")}
              </Button>
            )}
            <Button onClick={() => setDialog(report)}>{t("查看详情")}</Button>
            <IconButton label={t("关闭")} onClick={() => setReport(null)}>
              <X size={13} />
            </IconButton>
          </div>
        )
      )}
      {load.loading ? (
        <Loading />
      ) : load.error ? (
        <ErrorState error={load.error} retry={load.refresh} />
      ) : !all?.length ? (
        <Empty icon={<Trash2 size={29} />} title={t("回收站是空的")}>
          {t("移到回收站的文件会显示在这里。")}
        </Empty>
      ) : !rows.length ? (
        <Empty icon={<Search size={27} />} title={t("没有匹配的项目")}>
          <Button onClick={resetFilters}>{t("重置筛选")}</Button>
        </Empty>
      ) : (
        <>
          <div ref={scroll} className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="trash-check">
                    <input
                      type="checkbox"
                      aria-label={t("全选本页")}
                      title={t("全选本页")}
                      disabled={!ready}
                      checked={onPage === shown.length}
                      ref={(node) => {
                        if (node)
                          node.indeterminate =
                            onPage > 0 && onPage < shown.length;
                      }}
                      onChange={(e) => toggle(shown, e.target.checked)}
                    />
                  </th>
                  <th>{t("名称")}</th>
                  <th>{t("原位置")}</th>
                  <th className="trash-size">{t("大小")}</th>
                  <th className="trash-time">{t("删除时间")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const { entry, item } = row;
                  const selected = chosen.has(row);
                  return (
                    <tr
                      key={item.info}
                      className={selected ? "selected" : ""}
                      onClick={() => toggle([row], !selected)}
                    >
                      <td className="trash-check">
                        <input
                          type="checkbox"
                          aria-label={entry.name}
                          checked={selected}
                          disabled={!ready}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => toggle([row], e.target.checked)}
                        />
                      </td>
                      <td title={entry.name + " · " + kindLabel(entry)}>
                        <div className="trash-name">
                          <FileIcon entry={entry} />
                          <span>{entry.name}</span>
                        </div>
                      </td>
                      <td title={displayPath(item.original, "")}>
                        {displayPath(item.original, app.boot.home, true)}
                      </td>
                      <td className="trash-size">{formatBytes(entry.size)}</td>
                      <td
                        className="trash-time"
                        title={item.deleted.replace("T", " ")}
                      >
                        {item.deleted.replace("T", " ").slice(0, 16)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <footer className="trash-footer">
            <span>{t("共 {0} 项", rows.length)}</span>
            {checked.length > 0 && (
              <>
                <strong>
                  {t("已选 {0} 项", checked.length)}
                  {checked.length > onPage &&
                    t("（其他页 {0} 项）", checked.length - onPage)}
                </strong>
                <Button disabled={busy} onClick={() => setChosen(new Set())}>
                  {t("取消选择")}
                </Button>
              </>
            )}
            <Pager
              page={page}
              total={rows.length}
              change={goto}
              disabled={!ready}
            />
          </footer>
        </>
      )}
      {dialog && (
        <BatchDialog
          value={dialog}
          close={() => setDialog(null)}
          remove={(targets) => run(targets, "delete")}
          reveal={reveal}
        />
      )}
    </div>
  );
}
