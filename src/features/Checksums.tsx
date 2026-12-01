import { useState } from "react";
import { useApp } from "../context";
import { t } from "../i18n";
import { useRetainedTask } from "../hooks/useRetainedTask";
import { useViewState } from "../hooks/useViewState";
import {
  Button,
  Empty,
  ErrorState,
  Field,
  Loading,
  Select,
} from "../components/ui";
import { ListChecks } from "lucide-react";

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

export function Checksums() {
  const app = useApp();
  const [path, setPath] = useViewState("checksums:path", "");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const task = useRetainedTask<ChecksumResult>("checksum_verify");
  const rows =
    task.result?.items.filter((v) => !filter || v.status === filter) || [];
  return (
    <section className="tool-page workflow-page">
      <header className="workflow-header">
        <h1>{t("校验清单核对")}</h1>
      </header>
      <p className="muted">
        {t(
          "核对 SHA256SUMS 或 SHA512SUMS，仅读取清单所在目录内的普通文件，不跟随符号链接。",
        )}
      </p>
      <Field label={t("清单文件")}>
        <div className="workflow-inline">
          <input readOnly value={path} />
          <Button
            disabled={task.busy}
            onClick={async () => {
              const [chosen] = await app.pickFiles({
                multiple: false,
                filesOnly: true,
              });
              if (chosen) setPath(chosen);
            }}
          >
            {t("选择校验清单")}
          </Button>
        </div>
      </Field>
      <div className="workflow-actions">
        {task.busy ? (
          <Button onClick={task.cancel}>{t("取消")}</Button>
        ) : (
          <Button
            tone="primary"
            disabled={!path}
            onClick={() => {
              setPage(0);
              setFilter("");
              void task.run({ path });
            }}
          >
            {t("开始核对")}
          </Button>
        )}
      </div>
      {task.busy && <Loading label={t("正在核对文件…")} />}
      {task.error && <ErrorState error={task.error} />}
      {task.result && (
        <>
          <p role="status">
            {task.result.algorithm} · {task.result.path}
          </p>
          <p>
            {Object.entries(labels)
              .map(
                ([key, label]) =>
                  `${t(label)} ${task.result!.counts[key] || 0}`,
              )
              .join(" · ")}
          </p>
          <Select
            aria-label={t("筛选核对结果")}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="">{t("全部结果")}</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {t(label)}
              </option>
            ))}
          </Select>
          {rows.length ? (
            <div className="workflow-list">
              {rows.slice(page * 100, (page + 1) * 100).map((row, i) => (
                <div className="workflow-row" key={i}>
                  <span className="checksum-name">
                    {row.name}
                    <small>{row.message ? t(row.message) : ""}</small>
                  </span>
                  <strong
                    className={row.status === "match" ? "" : "error-text"}
                  >
                    {t(labels[row.status] || row.status)}
                  </strong>
                  <details>
                    <summary>{t("校验值")}</summary>
                    <small className="checksum-digest">
                      {t("预期")} {row.expected}
                      <br />
                      {t("实际")} {row.actual || "—"}
                    </small>
                  </details>
                </div>
              ))}
            </div>
          ) : (
            <Empty icon={<ListChecks />} title={t("没有匹配的结果")} />
          )}
          <div className="workflow-actions">
            <Button disabled={page === 0} onClick={() => setPage((v) => v - 1)}>
              {t("上一页")}
            </Button>
            <span>
              {page + 1} / {Math.max(1, Math.ceil(rows.length / 100))}
            </span>
            <Button
              disabled={(page + 1) * 100 >= rows.length}
              onClick={() => setPage((v) => v + 1)}
            >
              {t("下一页")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
