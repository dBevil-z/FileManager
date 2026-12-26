import { useId, useState, type RefObject } from "react";
import {
  Check,
  FolderOpen,
  HardDrive,
  Layers,
  TriangleAlert,
} from "lucide-react";
import { Button, IconButton } from "../components/ui";
import { t } from "../i18n";
import type { SavedSearch, SearchFilters } from "../types";

export type SearchScope = SavedSearch["scope"];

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
] as const;

export const defaultFilters: SearchFilters = {
  query: "",
  kind: "",
  extension: "",
  min: "",
  max: "",
  days: "",
  textMode: false,
  showHidden: false,
};

export const hasCriteria = (filters: SearchFilters) =>
  Boolean(
    filters.query.trim() ||
    filters.kind ||
    filters.extension.trim().replace(/^\.+/, "") ||
    filters.min ||
    filters.max ||
    filters.days,
  );

export function filterError(filters: SearchFilters) {
  const size = [filters.min, filters.max].some(
    (value) =>
      value &&
      (!Number.isFinite(Number(value)) ||
        Number(value) < 0 ||
        Number(value) > 1_000_000),
  );
  if (size) return "大小必须在 0 到 1000000 MiB 之间";
  if (filters.min && filters.max && Number(filters.min) > Number(filters.max))
    return "最小大小不能大于最大大小";
  if (
    filters.days &&
    (!Number.isInteger(Number(filters.days)) ||
      Number(filters.days) < 1 ||
      Number(filters.days) > 36500)
  )
    return "最近修改天数必须是 1 到 36500 之间的整数";
  if (filters.textMode && !filters.query.trim()) return "请输入要查找的文本";
  return "";
}

export function filterTags(
  filters: SearchFilters,
): [keyof SearchFilters, string][] {
  const tags: [keyof SearchFilters, string][] = [];
  if (filters.textMode) tags.push(["textMode", t("文本内容")]);
  if (filters.kind)
    tags.push([
      "kind",
      t(kinds.find(([kind]) => kind === filters.kind)?.[1] || filters.kind),
    ]);
  if (filters.extension.trim())
    tags.push([
      "extension",
      `.${filters.extension.trim().replace(/^\.+/, "")}`,
    ]);
  if (filters.days) tags.push(["days", t("近 {0} 天", filters.days)]);
  if (filters.min) tags.push(["min", `≥ ${filters.min} MiB`]);
  if (filters.max) tags.push(["max", `≤ ${filters.max} MiB`]);
  if (filters.showHidden) tags.push(["showHidden", t("包含隐藏项")]);
  return tags;
}

export function SearchFilterPanel({
  filters,
  machine,
  onApply,
  panelRef,
  panelId,
}: {
  filters: SearchFilters;
  machine: boolean;
  onApply: (draft: SearchFilters) => void;
  panelRef: RefObject<HTMLFormElement | null>;
  panelId: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState(filters);
  const [attempted, setAttempted] = useState(false);
  const error = filterError({ ...draft, query: filters.query });
  const update = (patch: Partial<SearchFilters>) =>
    setDraft((old) => ({ ...old, ...patch }));
  return (
    <form
      id={panelId}
      ref={panelRef}
      className="search-panel search-filter-panel"
      role="dialog"
      aria-label={t("筛选条件")}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setAttempted(true);
        // A text filter without a keyword can be applied so the query field can be filled.
        if (
          error &&
          (!draft.textMode ||
            filters.query.trim() ||
            filterError({ ...draft, textMode: false }))
        )
          return;
        onApply({ ...draft, query: filters.query });
      }}
    >
      <div className="search-panel-heading">
        <strong>{t("筛选条件")}</strong>
        <button
          type="button"
          className="search-tertiary"
          onClick={() => {
            setDraft({ ...defaultFilters, query: filters.query });
            setAttempted(false);
          }}
        >
          {t("重置")}
        </button>
      </div>
      <label className="search-field">
        <span>{t("搜索方式")}</span>
        <select
          value={draft.textMode ? "content" : "name"}
          onChange={(event) =>
            update({ textMode: event.target.value === "content" })
          }
        >
          <option value="name">{t("名称与路径")}</option>
          <option value="content">{t("文本内容")}</option>
        </select>
      </label>
      {draft.textMode && (
        <p className="search-form-hint">
          {t(
            "搜索 UTF-8 文本、代码、Markdown 和 CSV，每个文件最多读取 256 KiB。",
          )}{" "}
          {t("正文查询不计入搜索历史。")}
          {machine && <> {t("正文搜索需要选择目录或工作空间。")}</>}
        </p>
      )}
      <label className="search-field">
        <span>{t("文件类型")}</span>
        <select
          value={draft.kind}
          onChange={(event) => update({ kind: event.target.value })}
        >
          {kinds.map(([kind, label]) => (
            <option key={kind} value={kind}>
              {t(label)}
            </option>
          ))}
        </select>
      </label>
      <label className="search-field">
        <span>{t("扩展名")}</span>
        <input
          value={draft.extension}
          placeholder={t("例如 pdf")}
          maxLength={32}
          onChange={(event) => update({ extension: event.target.value })}
        />
      </label>
      <label className="search-field">
        <span>{t("最近修改")}</span>
        <span className="search-field-inline">
          <input
            type="number"
            min="1"
            max="36500"
            placeholder={t("不限")}
            value={draft.days}
            aria-invalid={(attempted && error.includes("天数")) || undefined}
            aria-describedby={
              attempted && error.includes("天数") ? `${id}-error` : undefined
            }
            onChange={(event) => update({ days: event.target.value })}
          />
          {t("天内")}
        </span>
      </label>
      <div className="search-field">
        <span>{t("大小（MiB）")}</span>
        <div className="search-field-inline">
          <input
            type="number"
            min="0"
            max="1000000"
            step="any"
            aria-label={t("最小大小（MiB）")}
            placeholder={t("最小")}
            value={draft.min}
            aria-invalid={(attempted && error.includes("大小")) || undefined}
            aria-describedby={
              attempted && error.includes("大小") ? `${id}-error` : undefined
            }
            onChange={(event) => update({ min: event.target.value })}
          />
          {t("至")}
          <input
            type="number"
            min="0"
            max="1000000"
            step="any"
            aria-label={t("最大大小（MiB）")}
            placeholder={t("最大")}
            value={draft.max}
            aria-invalid={(attempted && error.includes("大小")) || undefined}
            aria-describedby={
              attempted && error.includes("大小") ? `${id}-error` : undefined
            }
            onChange={(event) => update({ max: event.target.value })}
          />
        </div>
      </div>
      {attempted && error && (
        <p
          id={`${id}-error`}
          className="search-form-hint danger-text"
          role="alert"
        >
          {t(error)}
        </p>
      )}
      <div className="search-panel-heading">
        <label className="search-checkbox">
          <input
            type="checkbox"
            checked={Boolean(draft.showHidden)}
            onChange={(event) => update({ showHidden: event.target.checked })}
          />
          {t("包含隐藏目录和文件")}
        </label>
        <Button type="submit" tone="primary">
          {t("应用")}
        </Button>
      </div>
    </form>
  );
}

export type ScopeChoice = {
  key: string;
  label: string;
  detail?: string;
  scope: SearchScope;
  Icon: typeof FolderOpen;
};

export function SearchScopePanel({
  choices,
  workspaces,
  mounts,
  mountsUnavailable,
  active,
  panelRef,
  panelId,
  onChoose,
  onPick,
}: {
  choices: ScopeChoice[];
  workspaces: ScopeChoice[];
  mounts: ScopeChoice[];
  mountsUnavailable: boolean;
  active: (scope: SearchScope) => boolean;
  panelRef: RefObject<HTMLDivElement | null>;
  panelId: string;
  onChoose: (scope: SearchScope) => void;
  onPick: (value: string) => Promise<string | undefined>;
}) {
  const [path, setPath] = useState("");
  const row = ({ key, label, detail, scope, Icon }: ScopeChoice) => (
    <button
      type="button"
      className="search-scope-row"
      key={key}
      aria-pressed={active(scope)}
      title={detail}
      onClick={() => onChoose(scope)}
    >
      <Icon size={17} />
      <span>
        <span className="search-ellipsis">{label}</span>
        {detail && <small className="search-ellipsis">{detail}</small>}
      </span>
      {active(scope) && <Check size={15} />}
    </button>
  );
  return (
    <div
      id={panelId}
      ref={panelRef}
      role="dialog"
      aria-label={t("选择搜索范围")}
      className="search-panel search-scope-panel"
    >
      {choices.map(row)}
      {workspaces.length > 0 && (
        <section>
          <h3>
            <Layers size={13} />
            {t("工作空间")}
          </h3>
          {workspaces.map(row)}
        </section>
      )}
      {(mounts.length > 0 || mountsUnavailable) && (
        <section>
          <h3>
            <HardDrive size={13} />
            {t("设备")}
          </h3>
          {mounts.map(row)}
          {mountsUnavailable && (
            <p className="search-scope-warning">
              <TriangleAlert size={14} />
              {t("无法获取磁盘列表")}
            </p>
          )}
        </section>
      )}
      <form
        className="search-scope-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (path.trim()) onChoose({ folder: path.trim() });
        }}
      >
        <label>
          <span>{t("指定目录")}</span>
          <input
            value={path}
            maxLength={8192}
            placeholder="~/..."
            onChange={(event) => setPath(event.target.value)}
          />
        </label>
        <IconButton
          label={t("选择目录")}
          onClick={() => {
            void onPick(path).then((picked) => {
              if (picked) onChoose({ folder: picked });
            });
          }}
        >
          <FolderOpen size={17} />
        </IconButton>
        <Button type="submit" disabled={!path.trim()}>
          {t("应用")}
        </Button>
      </form>
    </div>
  );
}

export function SearchArt() {
  const id = useId();
  return (
    <>
      <div className="search-sky" aria-hidden="true">
        <svg viewBox="0 0 1200 460" preserveAspectRatio="none">
          <defs>
            <linearGradient id={`${id}-wave`}>
              <stop stopColor="var(--accent)" />
              <stop offset=".44" stopColor="var(--accent)" stopOpacity="0" />
              <stop offset=".56" stopColor="var(--accent)" stopOpacity="0" />
              <stop offset="1" stopColor="var(--accent)" />
            </linearGradient>
          </defs>
          {Array.from({ length: 26 }, (_, i) => (
            <path
              key={i}
              d={`M-10 ${123 + i * 5} C 190 ${95 + i * 9} 194 ${430 - i * 6} 600 265 S 993 ${75 + i * 2} 1210 ${138 + i * 6}`}
              stroke={`url(#${id}-wave)`}
              fill="none"
              opacity={0.27 - i * 0.009}
              strokeWidth=".85"
            />
          ))}
        </svg>
      </div>
      <svg className="search-art" viewBox="0 0 114 96" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-back`} x2=".8" y2="1">
            <stop stopColor="#e2d9ff" />
            <stop offset=".32" stopColor="#ac91ff" />
            <stop offset="1" stopColor="#6340c8" />
          </linearGradient>
          <linearGradient id={`${id}-front`} x1=".05" x2=".85" y2=".9">
            <stop stopColor="#ccbcff" />
            <stop offset=".6" stopColor="#9475fb" />
            <stop offset="1" stopColor="#6645d9" />
          </linearGradient>
          <linearGradient id={`${id}-glass`} x1=".18" x2=".72" y2="1">
            <stop stopColor="#fff" stopOpacity=".72" />
            <stop offset="1" stopColor="#c9caff" stopOpacity=".15" />
          </linearGradient>
        </defs>
        <g transform="rotate(-8 54 48)">
          <path
            d="M15 66V27Q15 19 23 19H39Q43 19 46 23L51 29H80Q88 29 88 37V66Q88 74 80 74H23Q15 74 15 66Z"
            fill={`url(#${id}-back)`}
            stroke="#d5c3ff"
          />
          <rect x="21" y="32" rx="4" width="63" height="36" fill="#ece7ff" />
          <path
            d="M15 42Q15 36 22 36H85Q93 36 92 44L88 67Q87 75 79 75H23Q16 75 16 68Z"
            fill={`url(#${id}-front)`}
            stroke="#dfd3ff"
          />
        </g>
        <path
          d="M88 69L102 82"
          stroke="#b6a4ff"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M88 68L102 81"
          stroke="#f0ebff"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <circle
          cx="75"
          cy="57"
          r="19"
          fill="#8d7be8"
          fillOpacity=".72"
          stroke="#6044ba"
          strokeOpacity=".5"
          strokeWidth="7"
        />
        <circle
          cx="75"
          cy="56"
          r="19"
          fill={`url(#${id}-glass)`}
          stroke="#f3efff"
          strokeWidth="5"
        />
        <path
          d="M64 54Q66 47 73 46"
          fill="none"
          stroke="white"
          opacity=".8"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M93 8q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9M10 61q1 5 5 6-4 1-5 6-1-5-5-6 4-1 5-6"
          fill="#c2aeff"
        />
        <circle cx="68" cy="11" r="2" fill="#9681ee" />
      </svg>
    </>
  );
}
