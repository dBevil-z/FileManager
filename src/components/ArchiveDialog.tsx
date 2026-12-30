import { useEffect, useId, useRef, useState } from "react";
import { Archive, FileArchive, FolderOpen, LockKeyhole } from "lucide-react";
import { errorText, request } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import { formatBytes } from "../lib/files";
import { useTask } from "../hooks/useTask";
import { Button, Field, Loading, Modal, Select } from "./ui";
import "../styles/operation-dialogs.css";

const archiveSuffix = /\.(tar\.gz|tgz|zip|7z|tar)$/i;
export function canExtract(entry: Entry) {
  return !entry.is_dir && !entry.is_symlink && archiveSuffix.test(entry.name);
}

// Archive tokens encode normalized Linux path bytes. Display names can be lossy.
type Members = Map<string, string>;
function hasParent(paths: Members, path: string) {
  if (path && paths.has("")) return true;
  for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
    if (paths.has(path.slice(0, i))) return true;
  }
  return false;
}

function include(paths: Members, items: { bytes: string; path: string }[]) {
  const next = new Map(paths);
  for (const item of items) next.set(item.bytes, item.path);
  for (const path of next.keys()) {
    if (hasParent(next, path)) next.delete(path);
  }
  return next;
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
  const [members, setMembers] = useState<Members>(() => new Map());
  const [filter, setFilter] = useState("");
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
        if (stamp && stamp !== result.stamp) {
          setMembers(new Map());
          app.notify(t("压缩包已变化，请重新选择。"), true);
        }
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
    new TextEncoder().encode(name).length <= 255 &&
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !/[\/\0]/.test(name);
  const suffixMismatch =
    compress &&
    !name.toLowerCase().endsWith("." + format) &&
    !(format === "tar.gz" && /\.tgz$/i.test(name));
  const query = filter.trim().toLowerCase();
  const visible = (inspection.result?.items ?? [])
    .filter((item) => item.name.toLowerCase().includes(query))
    .map((item) => {
      const bytes = atob(item.path.replace(/-/g, "+").replace(/_/g, "/"));
      return { ...item, bytes, inherited: hasParent(members, bytes) };
    });
  const withVisible = include(members, visible);
  const canSubmit =
    !busy &&
    !inspection.busy &&
    (mode !== "browse" || !!inspection.result) &&
    (!query || !!members.size) &&
    validName &&
    !suffixMismatch &&
    !!destination.trim();
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current || !canSubmit) return;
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
              ...(members.size ? { members: [...members.values()] } : {}),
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
      className="operation-dialog"
      icon={<Archive size={16} />}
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
            disabled={!canSubmit}
          >
            {busy
              ? t("正在提交…")
              : compress
                ? t("开始压缩")
                : members.size
                  ? t("解压所选")
                  : inspection.result
                    ? t("解压全部")
                    : t("开始解压")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="operation-form"
        onSubmit={(event) => void submit(event)}
      >
        <div className="operation-summary">
          <FileArchive size={18} />
          <strong className="flex-1">
            {entries.length > 1
              ? t("已选择 {0} 项", entries.length)
              : entries[0].name}
          </strong>
          {entries.length === 1 && entries[0].size != null && (
            <span>{formatBytes(entries[0].size)}</span>
          )}
        </div>
        <div className="workflow-fields">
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
        </div>
        {!validName && (
          <p className="error-text" role="alert">
            {t("文件名为空、过长，或包含不允许的字符")}
          </p>
        )}
        {validName && suffixMismatch && (
          <p className="error-text" role="alert">
            {t("文件名应以 {0} 结尾。", "." + format)}
          </p>
        )}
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
        {(canUsePassword || !compress) && (
          <div className="workflow-fields">
            {canUsePassword && (
              <Field label={t("压缩包密码（可选）")}>
                <input
                  type="password"
                  disabled={busy}
                  autoComplete="off"
                  value={password}
                  maxLength={256}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
            )}
            {!compress && (
              <Field label={t("目标有同名文件夹时")}>
                <Select
                  disabled={busy}
                  value={conflict}
                  onChange={(event) => setConflict(event.target.value)}
                >
                  <option value="number">{t("自动编号，保留两者")}</option>
                  <option value="stop">{t("停止并保留原文件夹")}</option>
                </Select>
              </Field>
            )}
          </div>
        )}
        {!compress && (
          <>
            <div className="operation-bar">
              <Button
                onClick={() => browse(0)}
                disabled={busy || inspection.busy}
              >
                {t("查看压缩包内容")}
              </Button>
              {inspection.busy && (
                <Button onClick={inspection.cancel}>{t("取消读取")}</Button>
              )}
              {(inspection.result || !!query) && (
                <input
                  type="search"
                  className="flex-1"
                  aria-label={t("筛选本页")}
                  placeholder={t("筛选本页")}
                  value={filter}
                  disabled={busy}
                  onKeyDown={(event) => {
                    if (!event.nativeEvent.isComposing && event.key === "Enter")
                      event.preventDefault();
                  }}
                  onChange={(event) => setFilter(event.target.value)}
                />
              )}
              {inspection.result && (
                <Button
                  disabled={
                    busy ||
                    visible.every(
                      (item) => item.inherited || members.has(item.bytes),
                    ) ||
                    withVisible.size > 1000
                  }
                  onClick={() => setMembers(withVisible)}
                >
                  {t("选中本页结果")}
                </Button>
              )}
              {!!members.size && (
                <Button disabled={busy} onClick={() => setMembers(new Map())}>
                  {t("清除选择（{0} 项）", members.size)}
                </Button>
              )}
            </div>
            {inspection.busy && <Loading />}
            {inspection.error && (
              <p role="alert" className="error-text">
                {t(inspection.error)}
              </p>
            )}
            {inspection.result && (
              <>
                <div className="operation-list">
                  {visible.map((item) => (
                    <label className="operation-row" key={item.id}>
                      <input
                        type="checkbox"
                        checked={item.inherited || members.has(item.bytes)}
                        disabled={
                          busy ||
                          item.inherited ||
                          (members.size >= 1000 && !members.has(item.bytes))
                        }
                        title={
                          item.inherited
                            ? t("已选中上级目录，请先取消选择")
                            : undefined
                        }
                        onChange={(event) => {
                          if (event.target.checked)
                            setMembers(include(members, [item]));
                          else {
                            const next = new Map(members);
                            next.delete(item.bytes);
                            setMembers(next);
                          }
                        }}
                      />
                      <span className="flex-1">{item.name}</span>
                      {item.encrypted && (
                        <LockKeyhole size={14} aria-label={t("加密")} />
                      )}
                      {item.inherited && (
                        <small className="muted">{t("已随上级目录选中")}</small>
                      )}
                      <small>
                        {item.is_dir
                          ? t("文件夹（含子项）")
                          : formatBytes(item.size)}
                      </small>
                    </label>
                  ))}
                  {!visible.length && (
                    <p className="operation-row muted">{t("本页没有匹配项")}</p>
                  )}
                </div>
                {withVisible.size > 1000 && (
                  <p className="operation-note">
                    {t("最多选择 1,000 项，请减少勾选或缩小筛选范围。")}
                  </p>
                )}
                <div className="operation-bar">
                  <span className="flex-1">
                    {members.size
                      ? t("已选择 {0} 项", members.size)
                      : query
                        ? t("请勾选要解压的项目")
                        : t("未勾选时解压全部")}
                  </span>
                  <Button
                    disabled={busy || offset === 0}
                    onClick={() => browse(offset - 200)}
                  >
                    {t("上一页")}
                  </Button>
                  <span>{t("第 {0} 页", offset / 200 + 1)}</span>
                  <Button
                    disabled={busy || !inspection.result.has_more}
                    onClick={() => browse(offset + 200)}
                  >
                    {t("下一页")}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        <p className="operation-note">
          {compress
            ? t("保留源文件，同名压缩包会自动编号。")
            : t("解压到独立文件夹并保留压缩包。选择目录时会解压其子项。")}
        </p>
        {error && (
          <p role="alert" className="error-text">
            {t(error)}
          </p>
        )}
      </form>
    </Modal>
  );
}
