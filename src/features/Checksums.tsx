import { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  FileCheck2,
  FolderOpen,
  ListChecks,
  LoaderCircle,
  Play,
  Search,
} from "lucide-react";
import { useApp } from "../context";
import { t } from "../i18n";
import { useRetainedTask } from "../hooks/useRetainedTask";
import { useViewState } from "../hooks/useViewState";
import { basename, displayPath } from "../lib/files";
import { Button, Empty, IconButton, Select } from "../components/ui";
import "../styles/checksums.css";

type ChecksumResult = {
  path: string;
  algorithm: string;
  counts: Record<string, number>;
  items: {
    name: string;
    status: string;
    expected: string;
    actual?: string;
    message?: string;
  }[];
};
const labels: Record<string, string> = {
  match: "一致",
  mismatch: "不一致",
  missing: "文件缺失",
  unsafe: "不安全路径",
  error: "读取失败",
};

function ManifestArt() {
  return (
    <svg
      className="manifest-art"
      viewBox="0 0 300 160"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="manifest-paper" x1="0" x2=".8" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#becbff" />
        </linearGradient>
        <linearGradient id="manifest-shield" x1=".3" x2=".55" y2="1">
          <stop stopColor="#53e4d4" />
          <stop offset="1" stopColor="#008da9" />
        </linearGradient>
      </defs>
      <g stroke="var(--accent)" opacity=".42">
        <ellipse
          cx="150"
          cy="82"
          rx="121"
          ry="42"
          transform="rotate(-18 150 82)"
          strokeDasharray="4 5"
        />
        <path d="M38 55h20m-10-10v20m183 52h14m-7-7v14M92 18h10m-5-5v10" />
        <circle cx="236" cy="26" r="3" />
        <circle cx="58" cy="129" r="4" />
      </g>
      <rect
        width="85"
        height="108"
        x="97"
        y="25"
        rx="12"
        fill="#6867e4"
        transform="rotate(-13 139 79)"
      />
      <path
        d="M119 15h46l29 29v72q0 12-12 12h-63q-12 0-12-12V27q0-12 12-12Z"
        fill="url(#manifest-paper)"
        stroke="#acb9ed"
      />
      <path d="M165 15v18q0 11 11 11h18Z" fill="#b4c1f6" />
      <path
        d="M123 46h23m-23 18h52m-52 16h34m-34 16h23"
        stroke="#7b85cc"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path
        d="M191 65q17 11 35 13v20q0 33-35 48-35-15-35-48V78q18-2 35-13Z"
        fill="url(#manifest-shield)"
        stroke="#a1fff0"
        strokeWidth="2.5"
      />
      <path
        d="m175 103 11 11 21-23"
        stroke="#fff"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Checksums() {
  const app = useApp();
  const [selected, setPath] = useViewState("checksums:path", "");
  // A retained job can outlive its input selection, even across navigation.
  const [changed, setChanged] = useViewState(
    "transient:checksums:changed",
    false,
  );
  const task = useRetainedTask<ChecksumResult>("checksum_verify");
  const { job } = task;
  const path =
    selected || (changed ? "" : task.result?.path || job?.details?.path || "");
  const result = !changed && task.result?.path === path ? task.result : null;
  const progress =
    task.busy && job?.status === "running" && job.details?.path === path
      ? job
      : null;
  const file = displayPath(path, app.boot.home);
  const actions = (
    <div className="manifest-actions">
      {!task.busy && (
        <Button
          tone={path ? "normal" : "primary"}
          onClick={async () => {
            const [chosen] = await app.pickFiles({
              multiple: false,
              filesOnly: true,
            });
            if (chosen) {
              setPath(chosen);
              setChanged(true);
            }
          }}
        >
          <FolderOpen size={15} />
          {t("选择校验清单")}
        </Button>
      )}
      {task.busy ? (
        <Button onClick={task.cancel}>{t("取消")}</Button>
      ) : (
        <Button
          tone={path ? "primary" : "normal"}
          disabled={!path}
          onClick={() => {
            setPath(path);
            setChanged(false);
            void task.run({ path });
          }}
        >
          <Play size={14} />
          {t("开始核对")}
        </Button>
      )}
    </div>
  );
  return (
    <section className={"checksums-page" + (result ? " has-report" : "")}>
      {!result && (
        <>
          <ManifestArt />
          <h1>{t("核对文件完整性")}</h1>
          <p>
            {t("选择 SHA256SUMS 或 SHA512SUMS，检查文件是否缺失或发生变化。")}
          </p>
        </>
      )}
      <header>
        {path && (
          <div className="manifest-file">
            <FileCheck2 size={22} />
            <div title={file}>
              <strong>{basename(file)}</strong>
              <span>{file}</span>
            </div>
          </div>
        )}
        {actions}
      </header>
      {task.busy ? (
        <div role="status" className="manifest-progress">
          <strong>
            <LoaderCircle size={15} className="spin" />
            {t("正在核对文件…")}
            {progress && progress.total > 0 && (
              <span>
                {progress.completed} / {progress.total}
              </span>
            )}
          </strong>
          {progress && progress.total > 0 && (
            <>
              <progress
                aria-label={t("正在核对文件…")}
                max={progress.total}
                value={progress.completed}
              />
              <span title={progress.current}>{progress.current}</span>
            </>
          )}
          <small>{t("可以离开此页面，任务会在后台继续。")}</small>
        </div>
      ) : !changed && task.error ? (
        <p className="inline-warning" role="alert">
          {t(task.error)}
        </p>
      ) : result ? (
        <Report result={result} />
      ) : (
        <small>{t("只读核对清单目录内的普通文件，不跟随符号链接。")}</small>
      )}
    </section>
  );
}

const pageSize = 100;
function Report({ result }: { result: ChecksumResult }) {
  const { saveText } = useApp();
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const needle = query.trim().toLowerCase();
  const issues = result.items.filter((row) => row.status !== "match");
  const rows = (filter === "issues" ? issues : result.items).filter(
    (row) =>
      (!filter || filter === "issues" || row.status === filter) &&
      row.name.toLowerCase().includes(needle),
  );
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const summary = issues.length
    ? t("{0} 项异常", issues.length)
    : t("全部一致");
  const status = (key: string) => t(labels[key] || key);
  function copyIssues() {
    const lines = issues.map((row) =>
      [
        status(row.status),
        JSON.stringify(row.name),
        row.message && t(row.message),
      ]
        .filter(Boolean)
        .join(" · "),
    );
    void saveText([result.algorithm + " · " + summary, ...lines].join("\n"));
  }
  return (
    <>
      <div className="manifest-summary" role="status">
        {issues.length ? (
          <CircleAlert size={20} color="var(--danger)" />
        ) : (
          <CircleCheck size={20} color="var(--success)" />
        )}
        <strong>{summary}</strong>
        <span>
          {result.algorithm} · {t("一致")} {result.counts.match || 0} /{" "}
          {result.items.length}
        </span>
        {issues.length > 0 && (
          <Button onClick={copyIssues}>
            <Copy size={14} />
            {t("复制全部异常")}
          </Button>
        )}
      </div>
      <div className="manifest-filters">
        <div className="search-input">
          <Search size={14} />
          <input
            type="search"
            placeholder={t("按文件名筛选")}
            aria-label={t("按文件名筛选")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </div>
        <Select
          aria-label={t("筛选核对结果")}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="">
            {t("全部结果")} · {result.items.length}
          </option>
          <option value="issues">
            {t("仅看异常")} · {issues.length}
          </option>
          {Object.keys(labels).map((key) => (
            <option key={key} value={key}>
              {status(key)} · {result.counts[key] || 0}
            </option>
          ))}
        </Select>
      </div>
      <div
        className="manifest-list"
        key={JSON.stringify([page, query, filter])}
      >
        {rows.length === 0 && (
          <Empty icon={<ListChecks />} title={t("没有匹配的结果")} />
        )}
        {rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => (
          <details key={row.name}>
            <summary>
              <ChevronRight size={15} />
              <span className="checksum-name">
                {row.name}
                {row.message && <small>{t(row.message)}</small>}
              </span>
              <strong className={row.status === "match" ? "match" : "issue"}>
                {status(row.status)}
              </strong>
            </summary>
            {(
              [
                [t("预期"), row.expected, t("复制预期校验值")],
                [t("实际"), row.actual, t("复制实际校验值")],
              ] as const
            ).map(([label, value, copy]) => (
              <div className="checksum-digest" key={label}>
                <span>{label}</span>
                <code>{value || "—"}</code>
                {value && (
                  <IconButton label={copy} onClick={() => void saveText(value)}>
                    <Copy size={14} />
                  </IconButton>
                )}
              </div>
            ))}
          </details>
        ))}
      </div>
      <footer>
        <span>{t("共 {0} 项", rows.length)}</span>
        <IconButton
          label={t("上一页")}
          disabled={page === 0}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
        </IconButton>
        {page + 1} / {pages}
        <IconButton
          label={t("下一页")}
          disabled={page + 1 >= pages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={16} />
        </IconButton>
      </footer>
    </>
  );
}
