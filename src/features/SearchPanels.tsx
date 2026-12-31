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
  ["installer", "安装包"],
  ["file", "其他"],
] as const;

export function searchKindLabel(value: string) {
  return t(kinds.find(([kind]) => kind === value)?.[1] || value);
}

export const defaultFilters: SearchFilters = {
  query: "",
  kind: "",
  extension: "",
  min: "",
  max: "",
  days: "",
  textMode: false,
  showHidden: false,
  tag: "",
};

export const hasCriteria = (filters: SearchFilters) =>
  Boolean(
    filters.query.trim() ||
    filters.kind ||
    filters.extension.trim().replace(/^\.+/, "") ||
    filters.min ||
    filters.max ||
    filters.days ||
    filters.tag?.trim(),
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
  if (filters.kind) tags.push(["kind", searchKindLabel(filters.kind)]);
  if (filters.extension.trim())
    tags.push([
      "extension",
      `.${filters.extension.trim().replace(/^\.+/, "")}`,
    ]);
  if (filters.days)
    tags.push([
      "days",
      filters.days === "1" ? t("近 24 小时") : t("近 {0} 天", filters.days),
    ]);
  if (filters.min) tags.push(["min", `≥ ${filters.min} MiB`]);
  if (filters.max) tags.push(["max", `≤ ${filters.max} MiB`]);
  if (filters.showHidden) tags.push(["showHidden", t("包含隐藏项")]);
  if (filters.tag?.trim())
    tags.push(["tag", t("标签：{0}", filters.tag.trim())]);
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
        <span>{t("文件标签")}</span>
        <input
          value={draft.tag || ""}
          maxLength={48}
          placeholder={t("例如 重要")}
          onChange={(event) => update({ tag: event.target.value })}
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
