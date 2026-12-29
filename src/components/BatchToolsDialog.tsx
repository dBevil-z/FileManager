import { useId, useState } from "react";
import {
  Layers,
  ArrowDown,
  ArrowUp,
  ArrowDownAZ,
  ArrowDownUp,
  FolderOpen,
  RotateCcw,
} from "lucide-react";
import { useApp } from "../context";
import { errorText, request } from "../api";
import { getLocale, t } from "../i18n";
import type { Entry } from "../types";
import { displayPath, formatBytes, normalizePath } from "../lib/files";
import { FileIcon } from "./FileIcon";
import { Button, Field, IconButton, Modal, Select } from "./ui";
import "../styles/operation-dialogs.css";

export function BatchToolsDialog({
  entries,
  directory,
  close,
}: {
  entries: Entry[];
  directory: string;
  close: () => void;
}) {
  const app = useApp();
  const id = useId();
  const images = entries.every((entry) => entry.kind === "image");
  const merge = !images && entries.length > 1;
  const [destination, setDestination] = useState(directory);
  const [format, setFormat] = useState("png");
  const [name, setName] = useState(
    images ? t("已转换图片") : merge ? t("合并文档") + ".pdf" : t("PDF 分页"),
  );
  const [order, setOrder] = useState(entries);
  const [first, setFirst] = useState("1");
  const [last, setLast] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mode = images ? "images" : merge ? "merge_pdf" : "split_pdf";
  const title = images ? "转换图片" : merge ? "合并 PDF" : "拆分 PDF";
  const bytes = order.reduce((sum, entry) => sum + (entry.size ?? 0), 0);
  const outputName = name.trim();
  const start = Number(first || 1);
  const end = last ? Number(last) : undefined;
  let issue = "";
  if (!order.length || order.length > 200) issue = t("请选择 1 到 200 个文件");
  else if (!images && bytes > 1024 ** 3) issue = t("PDF 输入总大小超过 1 GiB");
  else if (
    mode === "split_pdf" &&
    (!Number.isSafeInteger(start) ||
      start < 1 ||
      (end !== undefined &&
        (!Number.isSafeInteger(end) || end < start || end - start >= 500)))
  )
    issue = t("页码从 1 开始，每次最多拆分 500 页。");
  else if (
    !outputName ||
    outputName === "." ||
    outputName === ".." ||
    /[\/\0]/.test(outputName) ||
    new TextEncoder().encode(outputName).length > 255
  )
    issue = t("文件名为空、过长，或包含不允许的字符");
  else if (merge && !/\.pdf$/i.test(outputName))
    issue = t("请输入以 .pdf 结尾的文件名");
  const valid = !issue && !!destination.trim();
  function move(index: number, delta: number) {
    setOrder((old) => {
      const next = [...old];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError("");
    try {
      await request("job_start", {
        op: "batch_tools",
        args: {
          mode,
          paths: order.map((entry) => entry.path),
          destination,
          name: outputName,
          format,
          first: start,
          last: end,
        },
      });
      app.notify(t("已加入后台任务，可在底部查看进度"));
      close();
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  }
  const output =
    displayPath(
      normalizePath(destination, app.boot.home),
      app.boot.home,
    ).replace(/\/$/, "") +
    "/" +
    outputName;
  return (
    <Modal
      wide
      className="operation-dialog"
      icon={<Layers size={16} />}
      title={t(title)}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            type="submit"
            form={id}
            disabled={busy || !valid}
            tone="primary"
          >
            {busy ? t("正在提交…") : t("开始处理")}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="operation-form"
        onSubmit={(event) => void submit(event)}
      >
        <div className="operation-bar">
          <strong className="flex-1">
            {order.some((entry) => entry.size == null)
              ? t("已选择 {0} 项", order.length)
              : t("已选 {0} 项 · {1}", order.length, formatBytes(bytes))}
          </strong>
          {merge && order.length <= 200 && (
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  const collator = new Intl.Collator(getLocale(), {
                    numeric: true,
                  });
                  setOrder(
                    [...order].sort((a, b) => collator.compare(a.name, b.name)),
                  );
                }}
              >
                <ArrowDownAZ size={15} />
                {t("按名称排序")}
              </Button>
              <Button
                disabled={busy}
                onClick={() => setOrder([...order].reverse())}
              >
                <ArrowDownUp size={15} />
                {t("反转顺序")}
              </Button>
              <IconButton
                label={t("恢复原顺序")}
                disabled={busy || order === entries}
                onClick={() => setOrder(entries)}
              >
                <RotateCcw size={15} />
              </IconButton>
            </>
          )}
        </div>
        {order.length <= 200 && (
          <div className="operation-list">
            {order.map((entry, index) => (
              <div
                className="operation-row"
                key={entry.path}
                title={displayPath(entry.path, "")}
              >
                {merge && <span className="badge">{index + 1}</span>}
                <FileIcon entry={entry} />
                <span className="flex-1">{entry.name}</span>
                <small className="muted">{formatBytes(entry.size)}</small>
                {images && (
                  <span className="badge">→ {format.toUpperCase()}</span>
                )}
                {merge && (
                  <>
                    <IconButton
                      label={t("上移 {0}", entry.name)}
                      disabled={index === 0 || busy}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={15} />
                    </IconButton>
                    <IconButton
                      label={t("下移 {0}", entry.name)}
                      disabled={index === order.length - 1 || busy}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={15} />
                    </IconButton>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="workflow-fields">
          {images && (
            <Field label={t("图片格式")}>
              <Select
                value={format}
                disabled={busy}
                onChange={(event) => setFormat(event.target.value)}
              >
                <option value="png">PNG</option>
                <option value="jpg">JPEG</option>
                <option value="webp">WebP</option>
              </Select>
            </Field>
          )}
          {mode === "split_pdf" && (
            <>
              <Field label={t("起始页")}>
                <input
                  type="number"
                  min="1"
                  placeholder="1"
                  value={first}
                  disabled={busy}
                  onChange={(event) => setFirst(event.target.value)}
                />
              </Field>
              <Field label={t("结束页（可选）")}>
                <input
                  type="number"
                  min={first || "1"}
                  placeholder={t("末页")}
                  value={last}
                  disabled={busy}
                  onChange={(event) => setLast(event.target.value)}
                />
              </Field>
            </>
          )}
          <Field label={t(merge ? "输出文件名" : "输出文件夹名称")}>
            <input
              required
              disabled={busy}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        </div>
        <Field label={t("保存位置")}>
          <div className="archive-destination">
            <input
              required
              disabled={busy}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            />
            <Button
              disabled={busy}
              onClick={async () => {
                const [path] = await app.pickFiles({
                  directories: true,
                  multiple: false,
                  initial: destination,
                });
                if (path) setDestination(path);
              }}
            >
              <FolderOpen size={15} />
              {t("选择文件夹")}
            </Button>
          </div>
        </Field>
        {valid && (
          <div className="operation-summary">
            <strong>{t("预计输出")}</strong>
            <span className="operation-path">
              {output}
              {mode === "split_pdf"
                ? "/page-" +
                  start +
                  ".pdf" +
                  (end === start ? "" : end ? " … page-" + end + ".pdf" : " …")
                : images
                  ? "/*." + format
                  : ""}
            </span>
          </div>
        )}
        <p className="operation-note">
          {!images && t("PDF 工具使用本机 Poppler。")}{" "}
          {t("同名文件不会被覆盖。")}
        </p>
        {(issue || error) && (
          <p className="error-text" role="alert">
            {issue || error}
          </p>
        )}
      </form>
    </Modal>
  );
}
