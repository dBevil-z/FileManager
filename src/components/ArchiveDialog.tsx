import { useId, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { errorText, request } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import { Button, Field, Modal, Select } from "./ui";

const archiveSuffix = /\.(tar\.gz|tgz|zip|tar)$/i;
export function canExtract(entry: Entry) {
  return !entry.is_dir && !entry.is_symlink && archiveSuffix.test(entry.name);
}

export function ArchiveDialog({
  mode,
  entries,
  directory,
  close,
}: {
  mode: "compress" | "extract";
  entries: Entry[];
  directory: string;
  close: () => void;
}) {
  const app = useApp();
  const formId = useId();
  const compress = mode === "compress";
  const [format, setFormat] = useState("zip");
  const [name, setName] = useState(() =>
    compress
      ? `${entries.length === 1 ? entries[0].name : t("归档")}.zip`
      : entries[0].name.replace(archiveSuffix, "") || t("解压文件"),
  );
  const [destination, setDestination] = useState(directory);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const validName =
    name.length > 0 && name !== "." && name !== ".." && !/[\/\0]/.test(name);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current || !validName || !destination.trim()) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await request("job_start", {
        op: compress ? "archive_compress" : "archive_extract",
        args: compress
          ? {
              paths: entries.map((entry) => entry.path),
              destination,
              name,
              format,
            }
          : { path: entries[0].path, destination, name },
      });
      app.notify(t("已加入后台任务，可在底部查看进度"));
      close();
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
      submitting.current = false;
    }
  }
  return (
    <Modal
      title={compress ? t("压缩文件") : t("解压文件")}
      onClose={() => {
        if (!submitting.current) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            type="submit"
            form={formId}
            tone="primary"
            disabled={busy || !validName || !destination.trim()}
          >
            {busy ? t("正在提交…") : compress ? t("开始压缩") : t("开始解压")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="archive-form"
        onSubmit={(event) => void submit(event)}
      >
        <p className="muted archive-selection">
          {compress ? t("已选择 {0} 项", entries.length) : entries[0].name}
        </p>
        {compress && (
          <Field label={t("压缩格式")}>
            <Select
              value={format}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value;
                setName(
                  (value) => `${value.replace(archiveSuffix, "")}.${next}`,
                );
                setFormat(next);
              }}
            >
              <option value="zip">ZIP</option>
              <option value="tar">TAR</option>
              <option value="tar.gz">TAR.GZ</option>
            </Select>
          </Field>
        )}
        <Field label={compress ? t("压缩包名称") : t("解压文件夹名称")}>
          <input
            name="archive-name"
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            autoFocus
            required
          />
        </Field>
        <Field label={t("保存位置")}>
          <div className="archive-destination">
            <input
              name="archive-destination"
              value={destination}
              disabled={busy}
              onChange={(event) => setDestination(event.target.value)}
              required
            />
            <Button
              disabled={busy}
              onClick={async () => {
                const paths = await app.pickFiles({
                  directories: true,
                  multiple: false,
                  initial: destination,
                });
                if (paths[0]) setDestination(paths[0]);
              }}
            >
              <FolderOpen size={15} />
              {t("选择文件夹")}
            </Button>
          </div>
        </Field>
        <p className="muted">
          {compress
            ? t("保留源文件，同名压缩包会自动编号。")
            : t(
                "解压到独立文件夹，同名文件夹会自动编号，保留压缩包。支持 ZIP、TAR、TAR.GZ/TGZ。",
              )}
        </p>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
