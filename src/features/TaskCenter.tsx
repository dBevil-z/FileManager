import { useEffect, useState } from "react";
import {
  Activity,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CirclePause,
  CircleX,
  Clock3,
  Copy,
  FolderOpen,
  History,
  ListChecks,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Undo2,
  Wifi,
  X,
} from "lucide-react";
import { useApp, type AppContextValue } from "../context";
import { useAsync } from "../hooks/useAsync";
import { errorText, request } from "../api";
import { getLocale, t } from "../i18n";
import { applyFileTagChanges } from "../lib/file-tags";
import {
  formatBytes,
  shortDate,
  undoMessage,
  type UndoResult,
} from "../lib/files";
import {
  Button,
  Empty,
  ErrorState,
  IconButton,
  Loading,
  Select,
} from "../components/ui";
import { TransferReport, type TransferSummary } from "./RemoteStorageTools";
import type { HistoryItem, Job, LanTask } from "../types";

import { DevSearch, matchTerms } from "./DevTools";
import "../styles/tasks.css";

const operations: Record<string, string> = {
  operate: "文件操作",
  archive_compress: "压缩文件",
  archive_extract: "解压文件",
  archive_inspect: "查看压缩包内容",
  search: "搜索",
  compare_preview: "比较双栏目录",
  compare_apply: "同步目录",
  remote_sync_preview: "目录同步预览",
  remote_sync_apply: "传输所选缺失文件",
  remote_transfer: "批量远程传输",
  remote_transfer_retry: "重试可恢复文件",
  checksum_verify: "校验清单核对",
  remote_upload: "远程上传",
  remote_download: "远程下载",
  tidy_plan: "整理预览",
  tidy_apply: "整理文件",
  clean_scan: "扫描存储",
  clean_apply: "清理文件",
  batch_tools: "批量工具",
  folder_size: "统计目录大小",
  directory_usage: "目录空间分析",
  remote_usage: "统计远程目录大小",
  remote_bucket_usage: "统计 Bucket 用量",
  packages: "读取软件包",
  plugin_run: "运行插件",
  agent_usage: "用量统计",
  agent_projects: "扫描项目",
  lan_transfer: "局域网传输",
};
const statuses: Record<Job["status"], string> = {
  queued: "等待中",
  running: "进行中",
  paused: "已暂停",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};
const historyStatuses: Record<HistoryItem["status"], string> = {
  ready: "可撤销",
  running: "操作中断或仍在进行",
  partial: "待恢复",
  deferred: "已暂缓",
  empty: "无变更",
  undone: "已撤销",
};
// Only these actions return an output path. Scans and verification report the input.
const outputOperations = new Set([
  "archive_compress",
  "archive_extract",
  "batch_tools",
  "remote_download",
]);
const detailOperations = new Set([
  ...outputOperations,
  "compare_apply",
  "checksum_verify",
  "remote_upload",
  "remote_transfer",
  "remote_transfer_retry",
  "remote_sync_apply",
]);
const checksumStatuses = {
  match: "一致",
  mismatch: "不一致",
  missing: "文件缺失",
  unsafe: "不安全路径",
  error: "读取失败",
};
type TaskResult = Partial<TransferSummary> & {
  count?: number;
  algorithm?: string;
  counts?: Record<string, number>;
  path?: string;
  outputs?: string[];
  requires_confirmation?: boolean;
  failures?: { path: string; error: string }[];
};

function active(job: Job) {
  return (
    job.status === "running" ||
    job.status === "queued" ||
    job.status === "paused"
  );
}
function needsConfirmation(job: Job) {
  return (job.result as TaskResult | undefined)?.requires_confirmation === true;
}
function operation(job: Job) {
  return t(operations[job.op] || job.op);
}
function currentItem(job: Job) {
  return job.op === "clean_scan" && job.current ? t(job.current) : job.current;
}
function timestamp(time: number) {
  return new Date(time).toLocaleString(getLocale());
}

function TaskHeader({ stats }: { stats: [string, number][] }) {
  return (
    <header className="dev-header">
      {stats.map(([name, count]) => (
        <div key={name}>
          <strong>{count.toLocaleString(getLocale())}</strong>
          {name}
        </div>
      ))}
      <svg className="dev-art" viewBox="0 0 415 144" fill="none" aria-hidden>
        <g stroke="currentColor">
          {Array.from({ length: 13 }, (_, i) => (
            <path
              key={i}
              d={`M0 ${67 + i * 5} C82 ${134 - i * 9}, 117 ${-50 + i * 18}, 205 ${75 + 3 * i} S340 ${86 - i * 7}, 430 ${23 + i * 7}`}
              opacity={0.64 - i * 0.035}
            />
          ))}
          <path
            d="M32 74h106l15-19 18 41 16-22h88l20 19 25-59 18 40h81"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <circle cx="137" cy="74" r="4" fill="currentColor" />
          <circle cx="338" cy="74" r="4" fill="currentColor" />
          <circle cx="240" cy="74" r="49" strokeDasharray="2 5" />
          <circle cx="240" cy="74" r="41" fill="var(--dev-mid)" />
          <circle cx="240" cy="74" r="34" fill="currentColor" />
          <path
            d="m224 74 11 11 22-24"
            stroke="var(--dev-ink)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </header>
  );
}

function Duration({ job }: { job: Job }) {
  const live = active(job);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);
  const end = live ? now : job.finished_at;
  if (!job.created || !end) return null;
  const elapsed = Math.max(0, end - job.created);
  const seconds = Math.floor(elapsed / 1000);
  return (
    <small title={t("耗时（含排队）")}>
      <Clock3 size={12} />
      {elapsed < 1000 && !live
        ? t("{0} 毫秒", elapsed)
        : [
            ...(seconds >= 3600 ? [Math.floor(seconds / 3600)] : []),
            Math.floor(seconds / 60) % 60,
            seconds % 60,
          ]
            .map((n) => String(n).padStart(2, "0"))
            .join(":")}
    </small>
  );
}

function TaskDetails({ job }: { job: Job }) {
  const app = useApp();
  const result = useAsync(async () => {
    if (active(job) || job.result_expired || !detailOperations.has(job.op))
      return null;
    const items = await request<Job[]>("jobs", {
      result_id: job.id,
      only_requested: true,
    });
    return (
      items.find((item) => item.id === job.id) ?? {
        result_expired: true,
        result: undefined,
      }
    );
  }, [job.id, job.op, job.status, job.result_expired]);
  const expired = job.result_expired || result.data?.result_expired;
  const value = expired
    ? undefined
    : (result.data?.result as TaskResult | undefined);
  const info = job.details;
  const download =
    job.op === "remote_download" || info?.direction === "download";
  const upload = job.op === "remote_upload" || info?.direction === "upload";
  const reversed = info?.direction === "right";
  const remote = info?.path || t("远程起始目录");
  const source = download
    ? info?.first_path || remote
    : reversed
      ? info?.right
      : info?.first_path ||
        info?.left ||
        info?.local_dir ||
        (!upload ? info?.path : undefined);
  const target = download
    ? info?.local_dir || info?.destination
    : reversed
      ? info?.left
      : upload
        ? value?.path || remote
        : info?.destination || info?.right;
  const batchOutputs =
    (job.op === "batch_tools" || job.op === "compare_apply") &&
    Array.isArray(value?.outputs)
      ? value.outputs
      : [];
  const output = outputOperations.has(job.op) ? value?.path : undefined;
  const outputs = new Set(output ? [output, ...batchOutputs] : batchOutputs);
  if (source) outputs.delete(source);
  if (target) outputs.delete(target);
  const counts = job.op === "checksum_verify" ? value?.counts : undefined;
  const failures =
    job.op === "batch_tools" && Array.isArray(value?.failures)
      ? value.failures
      : [];
  const messages = [
    job.error && t(job.error),
    ...failures.map((item) => `${item.path} · ${t(item.error)}`),
  ]
    .filter(Boolean)
    .join("\n");
  const paths = [
    [
      t("源路径"),
      source,
      !download && (!job.op.startsWith("remote_") || upload),
    ],
    [t("目标路径"), target, !upload],
    ...Array.from(outputs, (path) => [t("产物"), path, true] as const),
  ] as const;
  async function reveal(path: string) {
    try {
      await app.revealFile?.(path);
    } catch (error) {
      app.notify(errorText(error), true);
    }
  }
  return (
    <div className="tasks-detail">
      <div className="tasks-meta">
        {!!job.created && (
          <span>
            {t("创建时间")} · {timestamp(job.created)}
          </span>
        )}
        {!!job.finished_at && (
          <span>
            {t("结束时间")} · {timestamp(job.finished_at)}
          </span>
        )}
        {!!info?.selection_count && (
          <span>{t("已选择 {0} 项", info.selection_count)}</span>
        )}
        <span>{job.id}</span>
      </div>
      {job.current && !paths.some(([, path]) => path === job.current) && (
        <div className="tasks-current">{currentItem(job)}</div>
      )}
      {counts && (
        <div className="tasks-tools">
          <b>{value?.algorithm}</b>
          {Object.entries(checksumStatuses).map(([key, label]) => (
            <span
              key={key}
              className={
                key !== "match" && counts[key] > 0 ? "error-text" : undefined
              }
            >
              {t(label)} {counts[key] ?? 0}
            </span>
          ))}
        </div>
      )}
      {batchOutputs.length > 0 &&
        typeof value?.count === "number" &&
        value.count > batchOutputs.length && (
          <p>
            {t(
              "共生成 {0} 项，仅列出前 {1} 项。",
              value.count,
              batchOutputs.length,
            )}
          </p>
        )}
      {paths.map(
        ([label, path, local], i) =>
          typeof path === "string" &&
          path && (
            <div className="tasks-path" key={i}>
              <span>{label}</span>
              <code>{path}</code>
              <IconButton
                label={t("复制路径")}
                onClick={() => void app.saveText(path)}
              >
                <Copy size={14} />
              </IconButton>
              {local &&
                app.revealFile &&
                (path.startsWith("/") || path.startsWith("fileos:bytes:")) && (
                  <IconButton
                    label={
                      i === 0
                        ? t("定位源文件")
                        : i === 1
                          ? t("定位目标")
                          : t("定位产物")
                    }
                    onClick={() => void reveal(path)}
                  >
                    <FolderOpen size={15} />
                  </IconButton>
                )}
            </div>
          ),
      )}
      {expired && <p>{t("任务详细结果已过期")}</p>}
      {!expired && !active(job) && result.loading && (
        <span>{t("正在载入…")}</span>
      )}
      {result.error && (
        <div className="tasks-tools">
          <span className="error-text">{t(result.error)}</span>
          <Button onClick={() => void result.refresh()}>{t("重新尝试")}</Button>
        </div>
      )}
      {(needsConfirmation(job) || value?.requires_confirmation) && (
        <p>{t("目标出现了新的同名项目，请重试并确认")}</p>
      )}
      {messages && (
        <p role="status" className="error-text">
          {messages}
        </p>
      )}
      <div className="tasks-tools">
        {value?.report_id && (
          <span>
            {t(
              "成功 {0} · 失败 {1} · 未处理 {2}",
              value.completed,
              value.failed,
              value.pending,
            )}
          </span>
        )}
        {messages && (
          <Button onClick={() => void app.saveText(messages)}>
            <Copy size={13} />
            {t("复制错误信息")}
          </Button>
        )}
        {value?.report_id && value.connection_id && (
          <Button
            onClick={() =>
              app.showModal(
                <TransferReport
                  id={value.connection_id!}
                  bucket={value.bucket || undefined}
                  reportId={value.report_id!}
                  close={() => app.showModal(null)}
                />,
              )
            }
          >
            {t("查看逐项结果")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function TaskRow({
  job,
  open,
  toggle,
}: {
  job: Job;
  open: boolean;
  toggle: () => void;
}) {
  const app = useApp();
  const [command, setCommand] = useState<"cancel" | "pause" | "resume" | null>(
    null,
  );
  useEffect(() => {
    if (
      (command === "pause" && job.status === "paused") ||
      (command === "resume" && job.status === "running") ||
      (command === "cancel" && !active(job))
    ) {
      setCommand(null);
    }
  }, [command, job.status]);
  async function runCommand(op: "job_cancel" | "job_pause" | "job_resume") {
    setCommand(
      op === "job_cancel" ? "cancel" : op === "job_pause" ? "pause" : "resume",
    );
    try {
      await request(op, { id: job.id });
    } catch (error) {
      app.notify(errorText(error), true);
      setCommand(null);
    }
  }
  const state = needsConfirmation(job) ? "attention" : job.status;
  const Icon = {
    queued: Clock3,
    running: Activity,
    paused: CirclePause,
    failed: CircleAlert,
    cancelled: CircleX,
    done: CircleCheck,
    attention: CirclePause,
  }[state];
  const summary = job.error
    ? t(job.error)
    : currentItem(job) ||
      job.details?.first_path ||
      job.details?.path ||
      job.details?.name;
  return (
    <article className="tasks-entry" data-status={state}>
      <div className="tasks-line">
        <button className="tasks-expand" aria-expanded={open} onClick={toggle}>
          <ChevronRight className="tasks-chevron" size={14} />
          <span className="tasks-mark">
            <Icon size={17} />
          </span>
          <span className="tasks-name">
            <b>{operation(job)}</b>
            {summary && <small title={summary}>{summary}</small>}
          </span>
          <span className="tasks-progress">
            <span>
              {job.total > 0 && `${job.completed} / ${job.total}`}
              {job.bytes > 0 && <small>{formatBytes(job.bytes)}</small>}
            </span>
            {job.total > 0 && (
              <progress
                aria-label={t("任务进度")}
                max={job.total}
                value={job.completed}
              />
            )}
          </span>
          <span className="tasks-time">
            {shortDate((job.created || 0) / 1000)}
            <Duration job={job} />
          </span>
          <span className="tasks-status">
            {state === "attention" ? t("待确认") : t(statuses[job.status])}
          </span>
        </button>
        {job.status === "running" && (
          <IconButton
            label={t("暂停任务")}
            disabled={command !== null}
            onClick={() => void runCommand("job_pause")}
          >
            <Pause size={14} />
          </IconButton>
        )}
        {job.status === "paused" && (
          <IconButton
            label={t("继续任务")}
            disabled={command !== null}
            onClick={() => void runCommand("job_resume")}
          >
            <Play size={14} />
          </IconButton>
        )}
        {active(job) && (
          <IconButton
            label={t("取消任务")}
            disabled={command !== null}
            onClick={() => void runCommand("job_cancel")}
          >
            <X size={14} />
          </IconButton>
        )}
      </div>
      {open && <TaskDetails job={job} />}
    </article>
  );
}

export function LanTaskRow({
  task,
  open,
  toggle,
  openLan,
  stopLan,
}: {
  task: LanTask;
  open: boolean;
  toggle: () => void;
  openLan?: () => void;
  stopLan?: () => Promise<void>;
}) {
  const app = useApp();
  const [stopping, setStopping] = useState(false);
  const total = task.transfers.reduce((sum, item) => sum + item.total, 0);
  const bytes = task.transfers.reduce((sum, item) => sum + item.bytes, 0);
  async function stop() {
    if (!stopLan || stopping) return;
    setStopping(true);
    try {
      await stopLan();
    } catch (error) {
      app.notify(errorText(error), true);
      setStopping(false);
    }
  }
  return (
    <article
      className="tasks-entry"
      data-status={task.active ? "running" : "cancelled"}
    >
      <div className="tasks-line">
        <button className="tasks-expand" aria-expanded={open} onClick={toggle}>
          <ChevronRight className="tasks-chevron" size={14} />
          <span className="tasks-mark">
            <Wifi size={17} />
          </span>
          <span className="tasks-name">
            <b>{t("局域网传输")}</b>
            <small>
              {t(task.active ? "等待设备连接 / 传输中" : "传输已停止或到期")}
            </small>
          </span>
          <span className="tasks-progress">
            <span>
              {task.transfers.length > 0 &&
                t("{0} 个任务", task.transfers.length)}
              {bytes > 0 && <small>{formatBytes(bytes)}</small>}
            </span>
            {total > 0 && (
              <progress aria-label={t("任务进度")} max={total} value={bytes} />
            )}
          </span>
          <span className="tasks-time">
            <small>
              {t("有效期")} · {timestamp(task.expires_at)}
            </small>
          </span>
          <span className="tasks-status">
            {t(task.active ? "进行中" : "已取消")}
          </span>
        </button>
        <IconButton
          label={t("停止并关闭")}
          disabled={stopping || !stopLan}
          onClick={() => void stop()}
        >
          <X size={14} />
        </IconButton>
      </div>
      {open && (
        <div className="tasks-detail">
          <div className="tasks-meta">
            <span>
              {t("局域网地址")} · {task.url.split("#")[0]}
              {task.url.includes("#") && "#…"}
            </span>
            <span>
              {t("共享文件")} · {t("{0} 项", task.files.length)}
            </span>
          </div>
          {task.transfers.length > 0 ? (
            <div className="tasks-tools">
              {task.transfers.map((transfer) => (
                <span key={transfer.id}>
                  {transfer.name} ·{" "}
                  {t(
                    transfer.status === "running"
                      ? "进行中"
                      : transfer.status === "done"
                        ? "已完成"
                        : transfer.status === "failed"
                          ? "失败"
                          : "已取消",
                  )}
                </span>
              ))}
            </div>
          ) : (
            <p>{t("等待设备连接 / 传输中")}</p>
          )}
          <div className="tasks-tools">
            {openLan && <Button onClick={openLan}>{t("打开")}</Button>}
            <Button disabled={stopping || !stopLan} onClick={() => void stop()}>
              {t("停止并关闭")}
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}

export async function undoOperation(app: AppContextValue, item: HistoryItem) {
  try {
    if (
      !(await app.confirm(
        t("撤销选中的操作"),
        `${t(item.label)} · ${timestamp(item.created)}\n${t("撤销会检查文件状态，并保留之后出现的同名文件。")}`,
      ))
    )
      return;
    if ((await request<Job[]>("jobs")).some(active)) {
      app.notify(t("请等待后台任务结束"), true);
      return;
    }
    if (item.status === "running") {
      const latest = await request<{ items: HistoryItem[] }>("history");
      if (
        !latest.items.some(
          (record) => record.id === item.id && record.status === "running",
        )
      ) {
        app.refreshAll();
        app.notify(t("操作状态已变化，请重新核对。"), true);
        return;
      }
    }
    const result = await request<UndoResult>("undo", { id: item.id });
    if (result.completed?.length) {
      await app.updateCatalog((catalog) => ({
        ...catalog,
        fileTags: applyFileTagChanges(catalog.fileTags, result.completed!),
      }));
    }
    app.refreshAll();
    app.notify(undoMessage(result), result.conflicts.length > 0);
  } catch (error) {
    app.notify(errorText(error), true);
    app.refreshAll();
  }
}

export function TaskCenter({
  lan,
  openLan,
  stopLan,
}: {
  lan?: LanTask | null;
  openLan?: () => void;
  stopLan?: () => Promise<void>;
}) {
  const app = useApp();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const [undoing, setUndoing] = useState(false);
  const history = useAsync(
    async () =>
      showHistory ? request<{ items: HistoryItem[] }>("history") : null,
    [showHistory, app.refresh],
  );
  const records = history.data?.items || [];
  const types = [...new Set(app.jobs.map((job) => job.op))];
  if (lan) types.push("lan_transfer");
  if (type && !types.includes(type)) types.push(type);
  let running = app.jobs.filter(active).length;
  if (lan?.active) running++;
  const filtered = Boolean(status || query || type);
  const jobs = app.jobs
    .filter(
      (job) =>
        (!status ||
          (needsConfirmation(job) ? "attention" : job.status) === status) &&
        (!type || job.op === type) &&
        matchTerms(
          query,
          [
            operation(job),
            job.id,
            t(needsConfirmation(job) ? "待确认" : statuses[job.status]),
            currentItem(job),
            job.error && t(job.error),
            ...Object.values(job.details || {}),
          ].join(" "),
        ),
    )
    .reverse()
    .sort((a, b) => Number(active(b)) - Number(active(a)));
  const lanVisible =
    !showHistory &&
    !!lan &&
    (!status || status === (lan.active ? "running" : "cancelled")) &&
    (!type || type === "lan_transfer") &&
    matchTerms(
      query,
      [
        t("局域网传输"),
        lan.id,
        t(lan.active ? "进行中" : "已取消"),
        ...lan.files.map((file) => file.name),
      ].join(" "),
    );
  const log = records.filter(
    (item) =>
      (!status || item.status === status) &&
      matchTerms(
        query,
        [
          t(item.label),
          t(historyStatuses[item.status]),
          timestamp(item.created),
        ].join(" "),
      ),
  );
  function reset() {
    setQuery("");
    setStatus("");
    setType("");
    setExpanded(undefined);
  }
  function switchTab(history: boolean) {
    if (history !== showHistory) {
      reset();
      setShowHistory(history);
    }
  }
  return (
    <section className="dev-page tasks-page" aria-label={t("任务中心")}>
      <TaskHeader
        stats={
          showHistory
            ? [
                [t("操作历史"), records.length],
                [
                  t("可撤销"),
                  records.filter((i) => i.status === "ready").length,
                ],
                [
                  t("待恢复"),
                  records.filter((i) =>
                    ["running", "partial", "deferred"].includes(i.status),
                  ).length,
                ],
              ]
            : [
                [t("后台任务"), app.jobs.length + (lan ? 1 : 0)],
                [t("运行与排队"), running],
                [
                  t("失败"),
                  app.jobs.filter((j) => j.status === "failed").length,
                ],
              ]
        }
      />
      <div className="dev-bar">
        <nav>
          <button aria-pressed={!showHistory} onClick={() => switchTab(false)}>
            <Activity size={15} />
            {t("后台任务")}
          </button>
          <button aria-pressed={showHistory} onClick={() => switchTab(true)}>
            <History size={15} />
            {t("操作历史")}
          </button>
        </nav>
        {showHistory && (
          <IconButton
            label={t("刷新操作历史")}
            disabled={history.loading || undoing}
            onClick={() => void history.refresh()}
          >
            <RefreshCw size={14} />
          </IconButton>
        )}
        <span className="tasks-count">
          {t(
            "{0} 项",
            showHistory ? log.length : jobs.length + (lanVisible ? 1 : 0),
          )}
        </span>
      </div>
      <div className="dev-body table-scroll" key={String(showHistory)}>
        <div className="page-toolbar">
          <DevSearch
            value={query}
            change={setQuery}
            label={showHistory ? t("搜索操作历史") : t("搜索任务")}
          />
          {!showHistory && (
            <Select
              aria-label={t("任务类型")}
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="">{t("全部类型")}</option>
              {types.map((op) => (
                <option value={op} key={op}>
                  {t(operations[op] || op)}
                </option>
              ))}
            </Select>
          )}
          <Select
            aria-label={showHistory ? t("操作状态") : t("任务状态")}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{t("所有状态")}</option>
            {Object.entries(
              showHistory
                ? historyStatuses
                : { ...statuses, attention: "待确认" },
            ).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </Select>
          <IconButton
            label={t("重置筛选")}
            disabled={!filtered}
            onClick={reset}
          >
            <RotateCcw size={14} />
          </IconButton>
        </div>
        {showHistory && history.error ? (
          <ErrorState
            error={history.error}
            retry={() => void history.refresh()}
          />
        ) : showHistory && !history.data ? (
          <Loading />
        ) : !(showHistory ? log : jobs).length && !lanVisible ? (
          <Empty
            icon={<ListChecks size={24} />}
            title={
              filtered
                ? t("没有匹配的记录")
                : showHistory
                  ? t("暂无操作历史")
                  : t("暂无后台任务")
            }
          >
            {filtered ? (
              <Button onClick={reset}>{t("重置筛选")}</Button>
            ) : (
              !showHistory && (
                <Button onClick={() => switchTab(true)}>
                  <History size={14} />
                  {t("查看操作历史")}
                </Button>
              )
            )}
          </Empty>
        ) : showHistory ? (
          log.map((item) => {
            const recoverable = ["running", "partial", "deferred"].includes(
              item.status,
            );
            return (
              <div
                className="tasks-record"
                key={item.id}
                data-status={item.status}
              >
                <span className="tasks-mark">
                  <History size={16} />
                </span>
                <span className="tasks-name">
                  <b>{t(item.label)}</b>
                  <small>{timestamp(item.created)}</small>
                </span>
                <span className="tasks-status">
                  {t(historyStatuses[item.status])}
                </span>
                <div>
                  {(item.status === "ready" || recoverable) && (
                    <Button
                      disabled={undoing || history.loading || running > 0}
                      title={running ? t("请等待后台任务结束") : undefined}
                      onClick={() => {
                        setUndoing(true);
                        void undoOperation(app, item).finally(() =>
                          setUndoing(false),
                        );
                      }}
                    >
                      <Undo2 size={13} />
                      {recoverable ? t("恢复") : t("撤销")}
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <>
            {lanVisible && (
              <LanTaskRow
                task={lan!}
                open={expanded === lan.id}
                toggle={() =>
                  setExpanded(expanded === lan.id ? undefined : lan.id)
                }
                openLan={openLan}
                stopLan={stopLan}
              />
            )}
            {jobs.map((job) => (
              <TaskRow
                key={job.id}
                job={job}
                open={expanded === job.id}
                toggle={() =>
                  setExpanded(expanded === job.id ? undefined : job.id)
                }
              />
            ))}
          </>
        )}
      </div>
    </section>
  );
}
