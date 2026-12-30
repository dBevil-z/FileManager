import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpCircle,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  History,
  Package,
  PackageOpen,
  RefreshCw,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { request } from "../api";
import { useAsync } from "../hooks/useAsync";
import { useViewState } from "../hooks/useViewState";
import { getLocale, t } from "../i18n";
import { formatBytes } from "../lib/files";
import {
  packageSections,
  packageSize,
  packageVersion,
  reasons,
  type PackageReport,
  type SoftwarePackage,
} from "../lib/packages";
import {
  Button,
  Empty,
  ErrorState,
  IconButton,
  Loading,
  Select,
} from "../components/ui";
import { PackageDetail, PackageIcon } from "./PackageDetail";
import { PackageCaches, PackageExport } from "./PackageActions";
import { PackageScene } from "./PackageScene";
import "../styles/packages.css";

const tabs = [
  ["installed", "已安装", Boxes],
  ["updates", "可更新", ArrowUpCircle],
  ["versions", "多个版本", History],
  ["residual", "残留配置", PackageOpen],
  ["caches", "软件缓存", Database],
] as const;
const pageSize = 100;

export function Packages() {
  const app = useApp();
  const load = useAsync(
    () => request<PackageReport>("packages"),
    [app.refresh],
  );
  const data = load.data;
  const groups = useMemo(() => packageSections(data?.items || []), [data]);
  const [tab, setTab] = useViewState<(typeof tabs)[number][0]>(
    "packages:tab",
    "installed",
    (v): v is (typeof tabs)[number][0] => tabs.some(([id]) => v === id),
  );
  const [query, setQuery] = useViewState("packages:query", "");
  const [manager, setManager] = useViewState("packages:manager", "all");
  const [reason, setReason] = useViewState("packages:reason", "all");
  const [sort, setSort] = useViewState("packages:sort", "name");
  const [selectedId, setSelected] = useViewState("packages:selected", "");
  const [page, setPage] = useViewState("packages:page", 0);
  const [checked, setChecked] = useState(new Set<string>());
  const search = useRef<HTMLInputElement>(null);
  const source = tab === "caches" ? [] : groups[tab];
  const cause =
    (tab === "installed" || tab === "updates") &&
    ["manual", "dependency", "unknown"].includes(reason)
      ? reason
      : "all";
  const available = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of source)
      counts.set(p.manager, (counts.get(p.manager) || 0) + 1);
    return counts;
  }, [source]);
  const locale = getLocale();
  const items = useMemo(() => {
    const names = new Intl.Collator(locale, {
      numeric: true,
      sensitivity: "base",
    });
    const words = query.toLowerCase().trim().split(/\s+/);
    const rows = source.filter((p) => {
      if (
        (manager !== "all" && p.manager !== manager) ||
        (cause !== "all" && p.reason !== cause)
      )
        return false;
      if (!words[0]) return true;
      const text = [
        p.name,
        p.description,
        t(p.description),
        p.manager,
        p.version,
        p.update_version,
        p.architecture,
        p.revision,
        p.branch,
        p.origin,
      ]
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    });
    const byName = (a: SoftwarePackage, b: SoftwarePackage) =>
      names.compare(a.name, b.name) ||
      a.manager.localeCompare(b.manager, locale);
    return rows.sort((a, b) => {
      if (sort === "size")
        return (b.size ?? -1) - (a.size ?? -1) || byName(a, b);
      if (sort === "manager")
        return a.manager.localeCompare(b.manager, locale) || byName(a, b);
      return sort === "desc" ? byName(b, a) : byName(a, b);
    });
  }, [source, manager, cause, query, sort, locale]);
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1);
  const current = Math.min(last, Math.max(0, Math.floor(page) || 0));
  const visible = items.slice(current * pageSize, (current + 1) * pageSize);
  const selected = visible.find((p) => p.id === selectedId);
  const picked = items.filter((p) => checked.has(p.id));
  const all = visible.length > 0 && visible.every((p) => checked.has(p.id));
  const canUpdate =
    data?.managers.includes("apt") &&
    !data.errors.some((e) => e.manager === "apt" && e.kind !== "manual");
  const filtered = !!query || cause !== "all" || manager !== "all";
  const ready = data && !load.loading && !load.error;
  const [problems, setProblems] = useState(false);
  function reset(clearFilters = false) {
    if (clearFilters) {
      setQuery("");
      setManager("all");
      setReason("all");
    }
    setPage(0);
    setSelected("");
    setChecked(new Set());
  }
  function toggle(list: SoftwarePackage[], value: boolean) {
    const next = new Set(checked);
    for (const p of list) value ? next.add(p.id) : next.delete(p.id);
    setChecked(next);
  }
  useEffect(() => {
    if (load.loading) setChecked((old) => (old.size ? new Set() : old));
  }, [load.loading]);
  useEffect(() => {
    if (!ready) return;
    if (current !== page) setPage(current);
    if (selectedId && !selected) setSelected("");
  }, [ready, current, page, selectedId, selected, setPage, setSelected]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector(".modal,.peek-backdrop"))
        return;
      if (e.key === "Escape" && selectedId) {
        setSelected("");
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "f" &&
        search.current
      ) {
        e.preventDefault();
        search.current.focus();
        search.current.select();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [selectedId, setSelected]);
  const resetButton = (
    <Button onClick={() => reset(true)}>{t("重置筛选")}</Button>
  );
  return (
    <section className="packages-page">
      <header className="pkg-banner">
        <PackageScene />
        <div className="pkg-stats">
          <div>
            <strong>
              {data ? groups.installed.length.toLocaleString(locale) : "—"}
            </strong>
            {t("已安装软件包")}
          </div>
          <div title={t("未知大小不计入")}>
            <strong>
              {groups.installed.some((p) => p.size != null)
                ? formatBytes(packageSize(groups.installed))
                : "—"}
            </strong>
            {t("已知磁盘占用")}
          </div>
          <div>
            <strong>{data?.managers.length ?? "—"}</strong>
            {t("已识别来源")}
          </div>
        </div>
      </header>
      <div className="pkg-nav">
        <nav aria-label={t("软件包分类")}>
          {tabs.map(([id, label, Icon]) => (
            <button
              key={id}
              aria-label={t(label)}
              aria-pressed={id === tab}
              onClick={() => {
                if (id !== tab) {
                  setTab(id);
                  reset(true);
                }
              }}
            >
              <Icon size={15} />
              {t(label)}
              {data && (
                <small>
                  {id === "caches"
                    ? data.caches.length
                    : id === "updates" && !canUpdate
                      ? "—"
                      : groups[id].length}
                </small>
              )}
            </button>
          ))}
        </nav>
        {ready && data.errors.length > 0 && (
          <IconButton
            label={t("{0} 项来源读取异常", data.errors.length)}
            active={problems}
            aria-expanded={problems}
            onClick={() => setProblems(!problems)}
          >
            <TriangleAlert size={16} className="pkg-alert" />
          </IconButton>
        )}
        <IconButton
          label={t("刷新软件包")}
          disabled={load.loading}
          onClick={() => void load.refresh()}
        >
          <RefreshCw size={15} className={load.loading ? "spin" : ""} />
        </IconButton>
        {tab !== "caches" && (
          <PackageExport
            items={
              ready && (tab !== "updates" || canUpdate)
                ? picked.length
                  ? picked
                  : items
                : []
            }
            selected={!!picked.length}
          />
        )}
      </div>
      {ready && problems && data.errors.length > 0 && (
        <div className="pkg-problems">
          {data.errors.map((e, i) => (
            <p key={i}>
              <strong>
                {e.manager}
                {e.kind === "updates"
                  ? " · " + t("可更新")
                  : e.kind === "manual"
                    ? " · " + t("安装类型")
                    : ""}
              </strong>{" "}
              {t(e.error)}
            </p>
          ))}
        </div>
      )}
      {load.loading ? (
        <Loading label={t("正在读取本机软件包…")} />
      ) : load.error || !data ? (
        <ErrorState error={load.error} retry={load.refresh} />
      ) : tab === "caches" ? (
        <PackageCaches caches={data.caches} />
      ) : tab === "updates" && !canUpdate ? (
        <Empty
          icon={<ArrowUpCircle size={26} />}
          title={t("无法获取 APT 更新信息")}
        >
          {t("仅检查本机 APT 索引。请检查来源状态后刷新。")}
        </Empty>
      ) : (
        <div className="pkg-workbench">
          <div className="pkg-browser">
            <div className="pkg-filters">
              <div className="search-input">
                <Search size={15} />
                <input
                  ref={search}
                  type="search"
                  placeholder={t("搜索名称、版本或描述")}
                  aria-label={t("搜索软件包…")}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    reset();
                  }}
                />
                {!query && <kbd>Ctrl F</kbd>}
              </div>
              <Select
                value={manager}
                aria-label={t("来源")}
                onChange={(e) => {
                  setManager(e.target.value);
                  reset();
                }}
              >
                <option value="all">{t("全部来源")}</option>
                {manager !== "all" && !data.managers.includes(manager) && (
                  <option value={manager}>{manager} · 0</option>
                )}
                {data.managers.map((m) => (
                  <option key={m} value={m}>
                    {m} · {available.get(m) || 0}
                  </option>
                ))}
              </Select>
              {(tab === "installed" || tab === "updates") && (
                <Select
                  value={cause}
                  aria-label={t("安装原因")}
                  onChange={(e) => {
                    setReason(e.target.value);
                    reset();
                  }}
                >
                  <option value="all">{t("所有类型")}</option>
                  <option value="manual">{t("手动安装")}</option>
                  <option value="dependency">{t("依赖")}</option>
                  <option value="unknown">{t("未知")}</option>
                </Select>
              )}
              <Select
                value={sort}
                aria-label={t("软件包排序")}
                onChange={(e) => {
                  setSort(e.target.value);
                  setPage(0);
                  setSelected("");
                }}
              >
                <option value="name">{t("名称 A–Z")}</option>
                <option value="desc">{t("名称 Z–A")}</option>
                <option value="size">{t("由大到小")}</option>
                <option value="manager">{t("按来源")}</option>
              </Select>
              {filtered && (
                <IconButton label={t("重置筛选")} onClick={() => reset(true)}>
                  <X size={14} />
                </IconButton>
              )}
            </div>
            {tab === "updates" && (
              <div className="pkg-note">
                {t("仅显示本机 APT 索引中的候选版本。刷新清单不会更新软件源。")}
              </div>
            )}
            {!items.length ? (
              <Empty icon={<Package size={24} />} title={t("没有匹配的软件包")}>
                {filtered && resetButton}
              </Empty>
            ) : (
              <>
                <div
                  className="pkg-list"
                  key={JSON.stringify([
                    tab,
                    query,
                    manager,
                    cause,
                    sort,
                    current,
                  ])}
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>
                          <input
                            type="checkbox"
                            aria-label={t("全选本页")}
                            checked={all}
                            ref={(node) => {
                              if (node)
                                node.indeterminate =
                                  !all &&
                                  visible.some((p) => checked.has(p.id));
                            }}
                            onChange={() => toggle(visible, !all)}
                          />
                        </th>
                        <th>{t("名称")}</th>
                        <th className="pkg-version">{t("版本")}</th>
                        <th className="pkg-manager">{t("来源")}</th>
                        <th className="pkg-reason">{t("安装类型")}</th>
                        <th className="pkg-size">{t("大小")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((p) => {
                        const version = packageVersion(p);
                        const description = t(p.description);
                        return (
                          <tr
                            key={p.id}
                            className={
                              selected === p
                                ? "selected"
                                : checked.has(p.id)
                                  ? "checked"
                                  : ""
                            }
                            onClick={() => setSelected(p.id)}
                          >
                            <td onClick={(e) => e.stopPropagation()}>
                              <input
                                aria-label={t("选择 {0}", p.name)}
                                type="checkbox"
                                checked={checked.has(p.id)}
                                onChange={(e) => toggle([p], e.target.checked)}
                              />
                            </td>
                            <td>
                              <button
                                className="pkg-name"
                                title={p.name + "\n" + description}
                              >
                                <PackageIcon pkg={p} />
                                <span className="flex-1">
                                  <b>{p.name}</b>
                                  {description && <small>{description}</small>}
                                </span>
                              </button>
                            </td>
                            <td
                              className="pkg-version"
                              title={
                                version +
                                (p.update_version
                                  ? " → " + p.update_version
                                  : "")
                              }
                            >
                              {version}
                              {p.update_version && (
                                <small>↑ {p.update_version}</small>
                              )}
                            </td>
                            <td className="pkg-manager">
                              <span>{p.manager}</span>
                            </td>
                            <td className="pkg-reason">
                              {t(reasons[p.reason])}
                            </td>
                            <td className="pkg-size">{formatBytes(p.size)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <footer>
                  {picked.length ? (
                    <div className="pkg-bulk">
                      <span>{t("已选 {0} 项", picked.length)}</span>
                      <IconButton
                        label={t("取消全选")}
                        onClick={() => setChecked(new Set())}
                      >
                        <X size={13} />
                      </IconButton>
                      <Button
                        onClick={() =>
                          void app.saveText(
                            [...new Set(picked.map((p) => p.name))].join("\n"),
                          )
                        }
                      >
                        <Copy size={13} />
                        {t("复制包名")}
                      </Button>
                      {tab === "updates" &&
                        picked.every((p) => p.update_command) && (
                          <Button
                            onClick={() =>
                              void app.saveText(
                                picked.map((p) => p.update_command).join("\n"),
                              )
                            }
                          >
                            {t("复制更新命令")}
                          </Button>
                        )}
                    </div>
                  ) : (
                    <span>
                      {t("共 {0} 项", items.length)}
                      {items.some((p) => p.size != null) &&
                        " · " +
                          t("已知占用 {0}", formatBytes(packageSize(items)))}
                    </span>
                  )}
                  <div className="pkg-pages">
                    <IconButton
                      label={t("上一页")}
                      disabled={current === 0}
                      onClick={() => setPage(current - 1)}
                    >
                      <ChevronLeft size={15} />
                    </IconButton>
                    <Select
                      aria-label={t("跳转到页")}
                      value={current}
                      onChange={(e) => setPage(+e.target.value)}
                    >
                      {Array.from({ length: last + 1 }, (_, i) => (
                        <option key={i} value={i}>
                          {i + 1} / {last + 1}
                        </option>
                      ))}
                    </Select>
                    <IconButton
                      label={t("下一页")}
                      disabled={current === last}
                      onClick={() => setPage(current + 1)}
                    >
                      <ChevronRight size={15} />
                    </IconButton>
                  </div>
                </footer>
              </>
            )}
          </div>
          {selected && (
            <>
              <button
                className="pkg-scrim"
                aria-label={t("关闭")}
                onClick={() => setSelected("")}
              />
              <PackageDetail
                key={selected.id}
                item={selected}
                items={data.items}
                close={() => setSelected("")}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}
