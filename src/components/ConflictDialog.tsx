import { getLocale, t } from "../i18n";
import { useState } from "react";
import { Files, ArrowRight, LockKeyhole } from "lucide-react";
import type { Entry, OperationResult } from "../types";
import { displayPath, formatBytes, kindLabel } from "../lib/files";
import { FileIcon } from "./FileIcon";
import { Button, Modal, Select } from "./ui";
import "../styles/operation-dialogs.css";

const pageSize = 50;
type Policy = "keep_both" | "replace" | "skip";

function ConflictVersion({
  entry,
  label,
  other,
}: {
  entry: Entry;
  label: string;
  other: Entry;
}) {
  const newer =
    entry.modified != null &&
    other.modified != null &&
    entry.modified > other.modified;
  const path = displayPath(entry.path, "");
  return (
    <div className="conflict-version" title={path}>
      <strong>
        {label} {newer && <small>{t("较新")}</small>}
      </strong>
      <span>
        {kindLabel(entry)}
        {entry.size != null && " · " + formatBytes(entry.size)}
      </span>
      <span>
        {entry.modified == null
          ? t("未知")
          : new Date(entry.modified * 1000).toLocaleString(getLocale())}
      </span>
      <span className="operation-path">{path}</span>
    </div>
  );
}

export function ConflictDialog({
  conflicts,
  done,
}: {
  conflicts: NonNullable<OperationResult["conflicts"]>;
  done: (resolutions: Record<string, Policy> | null) => void;
}) {
  function applyPolicy(policy: Policy): Record<string, Policy> {
    return Object.fromEntries(
      conflicts.map((c) => [
        c.source.path,
        policy === "replace" && c.can_replace === false ? "keep_both" : policy,
      ]),
    );
  }
  const [choices, setChoices] = useState(() => applyPolicy("keep_both"));
  const [review, setReview] = useState(false);
  const [page, setPage] = useState(0);
  const counts = { keep_both: 0, replace: 0, skip: 0 };
  for (const policy of Object.values(choices)) counts[policy]++;
  const visible = review
    ? conflicts.filter((c) => choices[c.source.path] === "replace")
    : conflicts;
  const pageCount = Math.ceil(visible.length / pageSize);
  const current = Math.max(0, Math.min(page, pageCount - 1));
  return (
    <Modal
      title={t("目标中已有同名项目")}
      className="operation-dialog"
      icon={<Files size={16} />}
      wide
      onClose={() => done(null)}
      footer={
        <>
          <Button onClick={() => done(null)}>{t("停止")}</Button>
          <Button
            tone={counts.replace ? "danger" : "primary"}
            onClick={() => done(choices)}
          >
            {counts.replace
              ? t("继续并替换 {0} 项", counts.replace)
              : t("继续")}
          </Button>
        </>
      }
    >
      <div className="operation-bar">
        <span className="flex-1" aria-live="polite">
          {t(
            "保留两者 {0} · 跳过 {1} · 替换 {2}",
            counts.keep_both,
            counts.skip,
            counts.replace,
          )}
        </span>
        {(!!counts.replace || review) && (
          <Button
            aria-pressed={review}
            onClick={() => {
              setPage(0);
              setReview(!review);
            }}
          >
            {review ? t("显示全部") : t("复核替换项")}
          </Button>
        )}
        {!review && (
          <label>
            {t("全部采用")}{" "}
            <Select
              aria-label={t("全部采用")}
              value=""
              onChange={(e) => {
                if (e.target.value)
                  setChoices(applyPolicy(e.target.value as Policy));
              }}
            >
              <option value="">{t("逐项选择")}</option>
              <option value="keep_both">{t("保留两者")}</option>
              <option
                value="replace"
                disabled={!conflicts.some((c) => c.can_replace !== false)}
              >
                {t("替换")}
              </option>
              <option value="skip">{t("跳过")}</option>
            </Select>
          </label>
        )}
      </div>
      <div
        className="operation-list conflict-review"
        key={review + ":" + current}
      >
        {visible
          .slice(current * pageSize, (current + 1) * pageSize)
          .map((c) => (
            <div
              key={c.source.path}
              className="conflict-item"
              data-policy={choices[c.source.path]}
            >
              <div className="operation-bar">
                <FileIcon entry={c.source} />
                <strong className="flex-1">{c.source.name}</strong>
                {c.can_replace === false && (
                  <span className="muted">
                    <LockKeyhole size={13} /> {t("不可替换")}
                  </span>
                )}
                <Select
                  aria-label={t("{0} 同名处理", c.source.name)}
                  value={choices[c.source.path]}
                  onChange={(e) => {
                    const policy = e.target.value as Policy;
                    if (policy === "replace" && c.can_replace === false) return;
                    setChoices({ ...choices, [c.source.path]: policy });
                    if (
                      review &&
                      policy !== "replace" &&
                      counts.replace === 1
                    ) {
                      setPage(0);
                      setReview(false);
                    }
                  }}
                >
                  <option value="keep_both">{t("保留两者")}</option>
                  <option value="replace" disabled={c.can_replace === false}>
                    {t("替换")}
                  </option>
                  <option value="skip">{t("跳过")}</option>
                </Select>
              </div>
              <div className="conflict-versions">
                <ConflictVersion
                  label={t("源项目")}
                  entry={c.source}
                  other={c.destination}
                />
                <ArrowRight size={15} />
                <ConflictVersion
                  label={t("已有项目")}
                  entry={c.destination}
                  other={c.source}
                />
              </div>
            </div>
          ))}
      </div>
      {pageCount > 1 && (
        <div className="operation-bar">
          <Button disabled={!current} onClick={() => setPage(current - 1)}>
            {t("上一页")}
          </Button>
          <span aria-live="polite">
            {current + 1} / {pageCount}
          </span>
          <Button
            disabled={current + 1 === pageCount}
            onClick={() => setPage(current + 1)}
          >
            {t("下一页")}
          </Button>
        </div>
      )}
      <p className="operation-note">
        {t("替换的原文件将移到回收站，可随本次操作撤销。")}
      </p>
    </Modal>
  );
}
