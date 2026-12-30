import { useMemo, Fragment } from "react";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { getLocale, t } from "../i18n";
import { errorText } from "../api";
import type { Entry } from "../types";
import { useViewState } from "../hooks/useViewState";
import { FileIcon } from "../components/FileIcon";
import { Button, Empty, IconButton, Select } from "../components/ui";
import { displayPath, formatBytes, shortDate } from "../lib/files";

type Item = { entry: Entry; reason: string; keeper?: boolean; hash?: string };
type Group = { hash: string; size: number; items: Item[] };
type Category = { id: string; name: string; items: Item[]; groups?: Group[] };
export type CleanReport = {
  visited: number;
  seconds: number;
  categories: Category[];
  truncated: boolean;
  errors: string[];
};
const pageSize = 150;
const size = (item: Item) => item.entry.size || 0;
const sum = (items: Item[]) =>
  items.reduce((n, item) => n + (item.keeper ? 0 : size(item)), 0);

function summarize(report: CleanReport) {
  // A duplicate can also be a cache, download, etc. Only offer it with its verified group.
  const duplicates = report.categories.find((c) => c.id === "duplicates");
  const grouped = new Set(duplicates?.items.map((item) => item.entry.path));
  return report.categories
    .filter((c) => c.id !== "idle" && c.id !== "leftovers")
    .map((c) => {
      const items =
        c === duplicates
          ? c.items
          : c.items.filter((item) => !grouped.has(item.entry.path));
      return { ...c, items, bytes: sum(items) };
    })
    .filter((c) => c.items.length > 0 || report.categories.length === 1)
    .sort((a, b) => b.bytes - a.bytes);
}

export function CleanReview({
  report,
  id,
  mode,
  location,
  paths,
  large,
  days,
  pending,
  back,
  again,
  apply,
}: {
  report: CleanReport;
  id: string;
  mode: string;
  location: string;
  paths: string[];
  large: number;
  days: number;
  pending: boolean;
  back: () => void;
  again: () => void;
  apply: (args: {
    category: string;
    items: Item[];
    groups: Group[];
  }) => Promise<void>;
}) {
  const app = useApp();
  const key = "transient:clean:" + id;
  const categories = useMemo(() => summarize(report), [report]);
  const [category, setCategory] = useViewState(key + ":category", mode);
  const current = categories.find((c) => c.id === category) || categories[0];
  const [query, setQuery] = useViewState(key + ":query", "");
  const [sort, setSort] = useViewState(key + ":sort", "size");
  const [page, setPage] = useViewState(key + ":page", 0);
  const [chosen, setChosen] = useViewState<string[]>(key + ":chosen", []);
  const [keepers, setKeepers] = useViewState<Record<string, string>>(
    key + ":keep",
    {},
  );
  const selected = useMemo(() => new Set(chosen), [chosen]);
  const groups = useMemo(
    () =>
      current?.groups?.map((group) => {
        const path = keepers[group.hash];
        if (!path) return group;
        return {
          ...group,
          items: group.items.map((item) => ({
            ...item,
            keeper: item.entry.path === path,
          })),
        };
      }) || [],
    [current, keepers],
  );
  const locale = getLocale();
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matches = (i: Item) =>
      !term ||
      i.entry.path.toLowerCase().includes(term) ||
      displayPath(i.entry.path, app.boot.home).toLowerCase().includes(term) ||
      i.entry.name.toLowerCase().includes(term);
    const compare = (a: Item, b: Item) =>
      sort === "name"
        ? a.entry.name.localeCompare(b.entry.name, locale)
        : sort === "old"
          ? (a.entry.modified || 0) - (b.entry.modified || 0)
          : size(b) - size(a);
    // Keep the other copies visible when the query only matches one name.
    if (groups.length)
      return groups
        .filter((g) => g.items.some(matches))
        .sort((a, b) => compare(a.items[0], b.items[0]))
        .flatMap((g) => g.items);
    return current?.items.filter(matches).sort(compare) || [];
  }, [current, groups, query, sort, app.boot.home, locale]);
  const groupNumbers = useMemo(
    () =>
      new Map(
        groups.map((g, index) => [
          g.hash,
          {
            count: g.items.length,
            keep: g.items.find((i) => i.keeper)?.entry.path,
            n: index + 1,
          },
        ]),
      ),
    [groups],
  );
  const offset = page * pageSize;
  const visible = rows.slice(offset, offset + pageSize);
  const selectable = visible.filter((item) => !item.keeper);
  const all =
    selectable.length > 0 &&
    selectable.every((item) => selected.has(item.entry.path));
  const picked = rows.filter((i) => !i.keeper && selected.has(i.entry.path));
  const total = categories.reduce((n, c) => n + c.bytes, 0);
  const incomplete = report.truncated || !!report.errors?.length;
  const reason =
    current?.id === "large"
      ? t("查找大于 {0} 的文件", formatBytes(large * 1024 ** 2))
      : current?.id === "old"
        ? t("下载目录中超过 {0} 天未修改", days)
        : current?.id === "duplicates"
          ? t("内容相同，每组至少保留一份。")
          : t(current?.items[0]?.reason || "");
  function toggle(items: Item[], on: boolean) {
    const next = new Set(selected);
    for (const { entry, keeper } of items)
      if (!keeper) {
        if (on) next.add(entry.path);
        else next.delete(entry.path);
      }
    setChosen([...next]);
  }
  async function clean() {
    if (!picked.length || pending) return;
    if (picked.length > 20000)
      return app.notify(t("每次最多清理 20,000 项，请分批处理。"), true);
    const confirmed = await app.confirm(
      t("移到回收站？"),
      t(
        "将「{0}」中选中的 {1} 个文件（{2}）移到回收站。可以撤销，清空回收站后才会释放空间。",
        t(current.name),
        picked.length,
        formatBytes(sum(picked)),
      ),
      true,
    );
    if (!confirmed) return;
    const hashes = new Set(picked.map((i) => i.hash));
    await apply({
      category: current.id,
      items: picked,
      groups: groups.filter((g) => hashes.has(g.hash)),
    });
  }
  return (
    <section className="clean-page">
      <div className="clean-review">
        <header className="clean-summary">
          <IconButton
            label={t("返回扫描首页")}
            onClick={back}
            disabled={pending}
          >
            <ArrowLeft size={18} />
          </IconButton>
          <div className="flex-1">
            <h2>{t("待核对 {0}", formatBytes(total))}</h2>
            <p title={paths.join("\n") || location}>
              {location} · {t("已检查 {0} 项", report.visited)} ·{" "}
              {report.seconds < 0.1
                ? t("{0} 毫秒", Math.round(report.seconds * 1000))
                : t("{0} 秒", report.seconds?.toFixed(1))}
            </p>
          </div>
          <Button onClick={again} disabled={pending}>
            <RefreshCw size={14} />
            {t("重新扫描")}
          </Button>
        </header>
        {incomplete && (
          <div className="inline-warning">
            {report.truncated &&
              t("达到扫描或报告上限，仅显示部分结果。请缩小扫描范围。")}
            {!!report.errors?.length && (
              <details>
                <summary>
                  {t("{0} 个位置无法读取", report.errors.length)}
                </summary>
                <pre>{report.errors.join("\n")}</pre>
              </details>
            )}
          </div>
        )}
        {categories.length > 1 && (
          <div className="clean-tabs">
            {categories.map((c) => (
              <button
                key={c.id}
                disabled={pending}
                aria-pressed={current === c}
                onClick={() => {
                  if (c !== current) {
                    setCategory(c.id);
                    setChosen([]);
                    setQuery("");
                    setPage(0);
                  }
                }}
              >
                {t(c.name)} <b>{formatBytes(c.bytes)}</b>
              </button>
            ))}
          </div>
        )}
        {current && (
          <div className="clean-toolbar">
            <div className="flex-1">
              <h3>
                {t(current.name)}{" "}
                <span>
                  {groups.length
                    ? t("{0} 组", groups.length)
                    : t("{0} 项", current.items.length)}
                </span>
              </h3>
              <p title={reason}>{reason}</p>
            </div>
            <div className="clean-filter">
              <Search size={14} />
              <input
                aria-label={t("筛选名称或路径")}
                placeholder={t("筛选名称或路径")}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setChosen([]);
                  setPage(0);
                }}
              />
              {!!query && (
                <IconButton
                  label={t("清空")}
                  onClick={() => {
                    setQuery("");
                    setChosen([]);
                    setPage(0);
                  }}
                >
                  <X size={13} />
                </IconButton>
              )}
            </div>
            <Select
              aria-label={t("排序")}
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(0);
              }}
            >
              <option value="size">{t("由大到小")}</option>
              <option value="old">{t("最早修改")}</option>
              <option value="name">{t("名称")}</option>
            </Select>
          </div>
        )}
        {!rows.length ? (
          <Empty
            icon={query ? <Search size={24} /> : <Check size={24} />}
            title={
              query
                ? t("没有匹配的文件")
                : incomplete
                  ? t("已检查的文件中没有匹配项")
                  : t("没有发现待处理项目")
            }
          >
            {query
              ? t("请尝试其他名称或路径。")
              : t("可以返回首页更换扫描目录或调整规则。")}
          </Empty>
        ) : (
          <>
            <div
              className="clean-list"
              key={JSON.stringify([current.id, page, sort, query])}
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label={t("全选本页可清理项")}
                        checked={all}
                        disabled={!selectable.length}
                        ref={(node) => {
                          if (node)
                            node.indeterminate =
                              !all &&
                              selectable.some((i) =>
                                selected.has(i.entry.path),
                              );
                        }}
                        onChange={() => toggle(selectable, !all)}
                      />
                    </th>
                    <th>{t("名称")}</th>
                    {groups.length > 0 && (
                      <th className="clean-protect">{t("保留副本")}</th>
                    )}
                    <th className="clean-date">{t("修改时间")}</th>
                    <th className="clean-size">{t("大小")}</th>
                    <th className="clean-file-actions">{t("操作")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item, index) => {
                    const { entry, keeper, hash } = item;
                    const checked = !keeper && selected.has(entry.path);
                    const group = hash ? groupNumbers.get(hash) : undefined;
                    return (
                      <Fragment key={entry.path}>
                        {group && visible[index - 1]?.hash !== hash && (
                          <tr className="clean-group">
                            <th colSpan={6} scope="rowgroup">
                              {t("第 {0} 组 · {1} 份", group.n, group.count)}
                              <span>
                                {t(
                                  "保留 {0}",
                                  displayPath(group.keep || "", app.boot.home),
                                )}
                              </span>
                            </th>
                          </tr>
                        )}
                        <tr
                          className={
                            checked ? "selected" : keeper ? "protected" : ""
                          }
                          onClick={() => toggle([item], !checked)}
                        >
                          <td>
                            <input
                              type="checkbox"
                              aria-label={t("选择 {0}", entry.name)}
                              checked={checked}
                              disabled={keeper}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggle([item], !checked)}
                            />
                          </td>
                          <td>
                            <div
                              className="clean-file"
                              title={displayPath(entry.path, "")}
                            >
                              <FileIcon entry={entry} />
                              <div className="flex-1">
                                <p>{entry.name}</p>
                                <small>
                                  {displayPath(entry.path, app.boot.home, true)}
                                </small>
                              </div>
                            </div>
                          </td>
                          {groups.length > 0 && (
                            <td
                              className="clean-protect"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {keeper ? (
                                <span>
                                  <ShieldCheck size={14} />
                                  {t("已保留")}
                                </span>
                              ) : (
                                <button
                                  aria-label={t("改为保留 {0}", entry.name)}
                                  onClick={() => {
                                    if (hash) {
                                      setKeepers({
                                        ...keepers,
                                        [hash]: entry.path,
                                      });
                                      toggle([item], false);
                                    }
                                  }}
                                >
                                  {t("改为保留")}
                                </button>
                              )}
                            </td>
                          )}
                          <td
                            className="clean-date"
                            title={
                              entry.modified
                                ? new Date(
                                    entry.modified * 1000,
                                  ).toLocaleString(locale)
                                : undefined
                            }
                          >
                            {shortDate(entry.modified)}
                          </td>
                          <td className="clean-size">
                            {formatBytes(entry.size)}
                          </td>
                          <td
                            className="clean-file-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <IconButton
                              label={t("预览 {0}", entry.name)}
                              onClick={() =>
                                app.peek(
                                  entry,
                                  visible.map((i) => i.entry),
                                )
                              }
                            >
                              <Eye size={15} />
                            </IconButton>
                            <IconButton
                              label={t("显示所在位置")}
                              onClick={() =>
                                void app
                                  .revealFile?.(entry.path)
                                  .catch((e) => app.notify(errorText(e), true))
                              }
                            >
                              <FolderOpen size={15} />
                            </IconButton>
                          </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <footer>
              <div className="flex-1">
                {t(
                  "已选 {0} 项 · {1}",
                  picked.length,
                  formatBytes(sum(picked)),
                )}
                {picked.length > 0 && (
                  <IconButton
                    label={t("取消全选")}
                    onClick={() => setChosen([])}
                  >
                    <X size={14} />
                  </IconButton>
                )}
              </div>
              {rows.length > pageSize && (
                <div className="clean-pagination">
                  <IconButton
                    label={t("上一页")}
                    disabled={page === 0}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft size={15} />
                  </IconButton>
                  {offset + 1}–{offset + visible.length} / {rows.length}
                  <IconButton
                    label={t("下一页")}
                    disabled={offset + pageSize >= rows.length}
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight size={15} />
                  </IconButton>
                </div>
              )}
              <Button
                tone="danger"
                disabled={!picked.length || pending}
                onClick={clean}
              >
                <Trash2 size={14} />
                {t("移到回收站")}
              </Button>
            </footer>
          </>
        )}
      </div>
    </section>
  );
}
