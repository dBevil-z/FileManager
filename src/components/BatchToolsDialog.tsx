import { useId, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useApp } from "../context";
import { errorText, request } from "../api";
import { t } from "../i18n";
import type { Entry } from "../types";
import { Button, Field, IconButton, Modal, Select } from "./ui";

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
  const [destination, setDestination] = useState(directory);
  const [format, setFormat] = useState("png");
  const [name, setName] = useState(
    images
      ? t("已转换图片")
      : entries.length > 1
        ? t("合并文档") + ".pdf"
        : t("PDF 分页"),
  );
  const [order, setOrder] = useState(entries);
  const [first, setFirst] = useState("1");
  const [last, setLast] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mode = images
    ? "images"
    : entries.length > 1
      ? "merge_pdf"
      : "split_pdf";
  const title =
    mode === "images"
      ? "转换图片"
      : mode === "merge_pdf"
        ? "合并 PDF"
        : "拆分 PDF";
  function move(index: number, delta: number) {
    setOrder((old) => {
      const next = [...old];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || !destination.trim()) return;
    setBusy(true);
    setError("");
    try {
      await request("job_start", {
        op: "batch_tools",
        args: {
          mode,
          paths: order.map((entry) => entry.path),
          destination,
          name: name.trim(),
          format,
          first: first ? Number(first) : undefined,
          last: last ? Number(last) : undefined,
        },
      });
      app.notify(t("已加入后台任务，可在底部查看进度"));
      close();
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  }
  return (
    <Modal
      wide
      title={t(title)}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button type="submit" form={id} disabled={busy} tone="primary">
            {t("开始处理")}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="archive-form"
        onSubmit={(event) => void submit(event)}
      >
        {mode === "merge_pdf" && (
          <div className="workflow-list archive-members">
            {order.map((entry, index) => (
              <div className="workflow-row" key={entry.path}>
                <span>
                  {index + 1}. {entry.name}
                </span>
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
              </div>
            ))}
          </div>
        )}
        {mode !== "merge_pdf" && (
          <p className="muted">
            {mode === "images"
              ? t("已选择 {0} 项", entries.length)
              : entries[0].name}
          </p>
        )}
        {images && (
          <Field label={t("图片格式")}>
            <Select
              value={format}
              onChange={(event) => setFormat(event.target.value)}
            >
              <option value="png">PNG</option>
              <option value="jpg">JPEG</option>
              <option value="webp">WebP</option>
            </Select>
          </Field>
        )}
        {mode === "split_pdf" && (
          <div className="workflow-fields">
            <Field label={t("起始页")}>
              <input
                type="number"
                min="1"
                value={first}
                onChange={(event) => setFirst(event.target.value)}
              />
            </Field>
            <Field label={t("结束页（可选）")}>
              <input
                type="number"
                min={first || "1"}
                value={last}
                onChange={(event) => setLast(event.target.value)}
              />
            </Field>
          </div>
        )}
        <Field
          label={t(mode === "merge_pdf" ? "输出文件名" : "输出文件夹名称")}
        >
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label={t("保存位置")}>
          <div className="workflow-inline">
            <input
              required
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            />
            <Button
              onClick={async () => {
                const [path] = await app.pickFiles({
                  directories: true,
                  multiple: false,
                  initial: destination,
                });
                if (path) setDestination(path);
              }}
            >
              {t("选择文件夹")}
            </Button>
          </div>
        </Field>
        {!images && <p className="muted">{t("PDF 工具使用本机 Poppler。")}</p>}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
