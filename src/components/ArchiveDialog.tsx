import { useEffect, useId, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { errorText, request } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import { formatBytes } from "../lib/files";
import { useTask } from "../hooks/useTask";
import { Button, Field, Loading, Modal, Select } from "./ui";

const archiveSuffix = /\.(tar\.gz|tgz|zip|7z|tar)$/i;
export function canExtract(entry: Entry) {
  return !entry.is_dir && !entry.is_symlink && archiveSuffix.test(entry.name);
}

export function ArchiveDialog({
  mode,
  entries,
  directory,
  close,
}: {
  mode: "compress" | "extract" | "browse";
  entries: Entry[];
  directory: string;
  close: () => void;
}) {
  const app = useApp();
  const formId = useId();
  const compress = mode === "compress";
  const [format, setFormat] = useState("zip");
  const [password, setPassword] = useState("");
  const [conflict, setConflict] = useState("number");
  const [members, setMembers] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [stamp, setStamp] = useState("");
  const opened = useRef(false);
  const inspection = useTask<{
    items: {
      id: number;
      name: string;
      path: string;
      is_dir: boolean;
      size: number;
      encrypted: boolean;
    }[];
    stamp: string;
    has_more: boolean;
  }>();
  function browse(at: number) {
    setOffset(at);
    void inspection
      .run("archive_inspect", { path: entries[0].path, offset: at, password })
      .then((result) => {
        if (!result) return;
        if (!opened.current) {
          opened.current = true;
          app.rememberOpenedFile(entries[0]);
        }
        if (stamp && stamp !== result.stamp) setMembers([]);
        setStamp(result.stamp);
      });
  }
  useEffect(() => {
    if (mode === "browse") browse(0);
  }, []);
  const canUsePassword = compress
    ? format === "zip" || format === "7z"
    : /\.(zip|7z)$/i.test(entries[0].name);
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
              ...(canUsePassword && password ? { password } : {}),
            }
          : {
              path: entries[0].path,
              destination,
              name,
              ...(conflict === "stop" ? { conflict } : {}),
              ...(canUsePassword && password ? { password } : {}),
              ...(stamp ? { stamp } : {}),
              ...(members.length ? { members } : {}),
            },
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
      title={
        compress
          ? t("压缩文件")
          : t(mode === "browse" ? "压缩包内容" : "解压文件")
      }
      wide={mode === "browse" || !!inspection.result}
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
            disabled={
              busy ||
              inspection.busy ||
              (mode === "browse" && !inspection.result) ||
              !validName ||
              !destination.trim()
            }
          >
            {busy
              ? t("正在提交…")
              : compress
                ? t("开始压缩")
                : members.length
                  ? t("解压所选")
                  : t("开始解压")}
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
              <option value="7z">7z</option>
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
        {canUsePassword && (
          <Field label={t("压缩包密码（可选）")}>
            <input
              type="password"
              autoComplete="off"
              value={password}
              maxLength={256}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
        )}
        {!compress && (
          <>
            <Field label={t("目标有同名文件夹时")}>
              <Select
                value={conflict}
                onChange={(event) => setConflict(event.target.value)}
              >
                <option value="number">{t("自动编号，保留两者")}</option>
                <option value="stop">{t("停止并保留原文件夹")}</option>
              </Select>
            </Field>
            <div className="workflow-inline">
              <Button onClick={() => browse(0)} disabled={inspection.busy}>
                {t("查看压缩包内容")}
              </Button>
              {inspection.busy && (
                <Button onClick={inspection.cancel}>{t("取消读取")}</Button>
              )}
              {!!members.length && (
                <Button onClick={() => setMembers([])}>
                  {t("清除选择（{0} 项）", members.length)}
                </Button>
              )}
            </div>
            {inspection.busy && <Loading />}
            {inspection.error && (
              <p role="alert" className="error-text">
                {inspection.error}
              </p>
            )}
            {inspection.result && (
              <>
                <div className="workflow-list archive-members">
                  {inspection.result.items.map((item) => (
                    <label className="workflow-row" key={item.id}>
                      <span>
                        <input
                          type="checkbox"
                          checked={members.includes(item.path)}
                          disabled={
                            members.length >= 1000 &&
                            !members.includes(item.path)
                          }
                          onChange={(event) =>
                            setMembers((old) =>
                              event.target.checked
                                ? [...old, item.path]
                                : old.filter((path) => path !== item.path),
                            )
                          }
                        />{" "}
                        {item.name}
                      </span>
                      <small>
                        {item.is_dir ? t("文件夹") : formatBytes(item.size)}{" "}
                        {item.encrypted && t("加密")}
                      </small>
                    </label>
                  ))}
                </div>
                <div className="workflow-inline">
                  <Button
                    disabled={offset === 0}
                    onClick={() => browse(offset - 200)}
                  >
                    {t("上一页")}
                  </Button>
                  <span>{t("第 {0} 页", offset / 200 + 1)}</span>
                  <Button
                    disabled={!inspection.result.has_more}
                    onClick={() => browse(offset + 200)}
                  >
                    {t("下一页")}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        <p className="muted">
          {compress
            ? t("保留源文件，同名压缩包会自动编号。")
            : t("解压到独立文件夹并保留压缩包。选择目录时会解压其子项。")}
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
