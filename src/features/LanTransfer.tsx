import { useEffect, useId, useRef, useState } from "react";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  File,
  Files,
  FolderOpen,
  History,
  Inbox,
  Link2,
  LoaderCircle,
  LockKeyhole,
  PanelBottomClose,
  Plus,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Square,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { request, errorText } from "../api";
import { useApp } from "../context";
import { getLocale, t } from "../i18n";
import { basename, formatBytes, displayPath } from "../lib/files";
import type { LanTask } from "../types";
import { Button, Field, IconButton, Modal, Select } from "../components/ui";
import { useAsync } from "../hooks/useAsync";
import "../styles/transfer-dialogs.css";

type Interface = { name: string; address: string };
type Session = { id: string; url: string; qr_svg: string; expires_at: number };
type Transfer = {
  id: string;
  name: string;
  direction: "upload" | "download";
  total: number;
  bytes: number;
  status: "running" | "done" | "failed" | "cancelled";
  error?: string;
};
type SharedFile = {
  folder?: boolean;
  id: string;
  name: string;
  path: string;
  size: number;
};
type Status = { active: boolean; transfers: Transfer[]; files: SharedFile[] };

export function LanTransfer({
  plugin,
  selection: initialSelection = [],
  minimized,
  minimize,
  onTask,
  directory,
  close,
}: {
  plugin: string;
  selection?: string[];
  minimized?: boolean;
  minimize?: () => void;
  onTask?: (task: LanTask | null) => void;
  directory: string;
  close: () => void;
}) {
  const app = useApp();
  const network = useAsync(
    () => request<{ interfaces: Interface[] }>("lan_interfaces"),
    [],
  );
  const interfaces = network.data?.interfaces || [];
  const [address, setAddress] = useState<string | null>(null);
  const bind =
    address === null
      ? interfaces[0]?.address
      : interfaces.find((item) => item.address === address)?.address;
  const downloads = app.boot.places.find(
    (place) => place.id === "downloads",
  )?.path;
  const [destination, setDestination] = useState(downloads || directory);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const passwordError = useId();
  const [minutes, setMinutes] = useState(30);
  const [selection, setSelection] = useState(initialSelection);
  const [upload, setUpload] = useState(!selection.length);
  const invalidPassword = password !== "" && [...password.trim()].length < 6;
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sessionRef = useRef<Session | null>(null);
  const mounted = useRef(true);
  const submitting = useRef(false);
  const completed = useRef(new Set<string>());
  const shareRevision = useRef(0);
  const taskCallback = useRef(onTask);
  useEffect(() => {
    taskCallback.current = onTask;
  }, [onTask]);
  function updateStatus(value: Status) {
    setStatus(value);
    // Expiry clears the server list. Reconfigure from the last active list, including Shelf edits.
    if (value.active) setSelection(value.files.map((file) => file.path));
    const current = sessionRef.current;
    if (current)
      taskCallback.current?.({
        id: current.id,
        url: current.url,
        expires_at: current.expires_at,
        active: value.active,
        transfers: value.transfers,
        files: value.files,
      });
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      taskCallback.current?.(null);
      const current = sessionRef.current;
      if (current) void request("lan_stop", { id: current.id }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!session) return;
    let disposed = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const revision = shareRevision.current;
        const value = await request<Status>("lan_status", { id: session.id });
        if (disposed) return;
        if (revision === shareRevision.current) updateStatus(value);
        let received = false;
        for (const transfer of value.transfers) {
          if (
            transfer.status === "done" &&
            !completed.current.has(transfer.id)
          ) {
            completed.current.add(transfer.id);
            if (transfer.direction === "upload") received = true;
          }
        }
        if (received) app.refreshAll();
        if (value.active) timer = window.setTimeout(() => void poll(), 1000);
      } catch (e) {
        if (!disposed) {
          setError(errorText(e));
          timer = window.setTimeout(() => void poll(), 2000);
        }
      }
    };
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [session, app.refreshAll]);
  async function start() {
    if (
      submitting.current ||
      network.loading ||
      network.error ||
      !bind ||
      invalidPassword ||
      (upload && !destination.trim())
    )
      return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const value = await request<Session>("lan_start", {
        plugin,
        bind,
        ...(upload ? { destination } : {}),
        upload_enabled: upload,
        paths: selection,
        minutes,
        ...(password ? { password } : {}),
      });
      if (!mounted.current) {
        await request("lan_stop", { id: value.id });
        return;
      }
      setPassword("");
      setShowPassword(false);
      sessionRef.current = value;
      setSession(value);
      setStatus({ active: true, transfers: [], files: [] });
      taskCallback.current?.({
        id: value.id,
        url: value.url,
        expires_at: value.expires_at,
        active: true,
        transfers: [],
        files: [],
      });
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function stop(closeAfter = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (sessionRef.current)
        await request("lan_stop", { id: sessionRef.current.id });
      sessionRef.current = null;
      setSession(null);
      setStatus(null);
      taskCallback.current?.(null);
      completed.current.clear();
      if (closeAfter) close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function changeShared(remove: string[] = [], pick = false) {
    const current = sessionRef.current;
    if (submitting.current || !current || !status?.active) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const add = pick
        ? await app.pickFiles({
            multiple: true,
            limit: 256,
            initial: directory,
          })
        : [];
      if (
        !mounted.current ||
        sessionRef.current !== current ||
        (pick && !add.length)
      )
        return;
      shareRevision.current++;
      const value = await request<Status>("lan_share", {
        id: current.id,
        add,
        remove,
      });
      if (mounted.current && sessionRef.current?.id === current.id)
        updateStatus(value);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      shareRevision.current++;
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const running = Boolean(session && status?.active);
  const shared = status?.files ?? [];
  const transfers = status?.transfers ?? [];
  const protectedLink = !!session && !session.url.includes("#");
  const zipHint = t("文件夹按 ZIP 下载，跳过隐藏项、符号链接和子挂载点。");
  useEffect(() => {
    if (minimized && status && !status.active) close();
  }, [minimized, status, close]);
  if (minimized) return null;
  return (
    <Modal
      title={t("局域网传输")}
      icon={<Wifi size={16} />}
      wide
      className="lan-transfer"
      onClose={() => {
        if (busy) return;
        // Keep an active share alive when the user clicks another menu. The
        // explicit stop button still tears down the session.
        if (session && minimize) minimize();
        else void stop(true);
      }}
      footer={
        <>
          {error && (
            <p role="alert" className="error-text lan-error">
              {t(error)}
            </p>
          )}
          {session ? (
            <>
              <Button
                className="lan-end"
                disabled={busy}
                onClick={() => void stop(true)}
              >
                <Square size={13} />
                {t("停止并关闭")}
              </Button>
              <Button disabled={busy} onClick={() => void stop()}>
                {t("重新设置")}
              </Button>
              {running && minimize && (
                <Button disabled={busy} tone="primary" onClick={minimize}>
                  <PanelBottomClose size={15} />
                  {t("收起并继续分享")}
                </Button>
              )}
            </>
          ) : (
            <>
              <p className="lan-notice">
                <ShieldAlert size={16} />
                {t("请仅在可信局域网使用。HTTP 未加密，请勿复用常用密码。")}
              </p>
              <Button disabled={busy} onClick={close}>
                {t("取消")}
              </Button>
              <Button
                tone="primary"
                disabled={
                  busy ||
                  network.loading ||
                  !!network.error ||
                  !bind ||
                  invalidPassword ||
                  (upload && !destination.trim())
                }
                onClick={() => void start()}
              >
                {busy ? (
                  <LoaderCircle className="spin" size={15} />
                ) : selection.length ? (
                  <Link2 size={15} />
                ) : (
                  <QrCode size={15} />
                )}
                {busy
                  ? t("正在生成…")
                  : selection.length
                    ? t("创建分享链接")
                    : t("生成二维码")}
              </Button>
            </>
          )}
        </>
      }
    >
      {session ? (
        <>
          <aside className="lan-side lan-connect">
            <strong className="lan-state" role="status" data-active={running}>
              {running ? t("等待设备连接 / 传输中") : t("传输已停止或到期")}
            </strong>
            {running ? (
              <>
                <div className="lan-qr">
                  <img
                    alt={t("扫码连接传输")}
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(session.qr_svg)}`}
                  />
                </div>
                <p>
                  {t("手机和电脑连接同一 Wi-Fi 或局域网，扫码后用浏览器打开。")}
                </p>
                <code className="lan-address" data-protected={protectedLink}>
                  {session.url.split("#")[0]}
                  {!protectedLink && "#…"}
                </code>
                <Button onClick={() => void app.saveText(session.url)}>
                  <Copy size={15} />
                  {t("复制完整链接")}
                </Button>
                {protectedLink && (
                  <p className="lan-protected">
                    <LockKeyhole size={14} />
                    {t("已启用密码，请单独告知对方。")}
                  </p>
                )}
              </>
            ) : (
              <WifiOff size={46} />
            )}
          </aside>
          <div className="lan-main">
            {running && (
              <>
                <div className="lan-summary">
                  <h3>{t(upload ? "手机扫码，双向传文件" : "仅允许下载")}</h3>
                  <p>
                    <Clock3 size={14} />
                    {t(
                      "有效至 {0}，关闭此窗口后停止。",
                      new Date(session.expires_at).toLocaleString(getLocale()),
                    )}
                  </p>
                  {upload && (
                    <p title={destination}>
                      <Inbox size={14} />
                      <span>
                        {t("接收位置")} ·{" "}
                        {displayPath(destination, app.boot.home)}
                      </span>
                    </p>
                  )}
                </div>
                <section>
                  <div className="lan-shared-heading">
                    <h3>
                      {t("共享文件")} ({shared.length})
                    </h3>
                    {!!shared.length && (
                      <small>
                        {formatBytes(
                          shared.reduce((sum, file) => sum + file.size, 0),
                        )}
                      </small>
                    )}
                    <div>
                      <Button
                        disabled={busy}
                        onClick={() => void changeShared([], true)}
                      >
                        <Plus size={14} />
                        {t("添加文件")}
                      </Button>
                      {!!shared.length && (
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void changeShared(shared.map((file) => file.id))
                          }
                        >
                          {t("清空共享")}
                        </Button>
                      )}
                    </div>
                  </div>
                  {shared.length ? (
                    <ul
                      className="lan-list"
                      aria-label={t("共享文件")}
                      tabIndex={0}
                    >
                      {shared.map((file) => (
                        <li key={file.id}>
                          {file.folder ? (
                            <FolderOpen size={19} />
                          ) : (
                            <File size={18} />
                          )}
                          <div>
                            <strong title={file.name}>
                              {file.name}
                              {file.folder && " · ZIP"}
                            </strong>
                            <small title={file.path}>
                              {displayPath(file.path, app.boot.home)}
                            </small>
                          </div>
                          <small>{formatBytes(file.size)}</small>
                          <IconButton
                            label={t("移除")}
                            disabled={busy}
                            onClick={() => void changeShared([file.id])}
                          >
                            <X size={15} />
                          </IconButton>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="lan-empty">
                      <Files size={20} />
                      {t("尚未共享文件，点击“添加文件”后手机即可下载。")}
                    </p>
                  )}
                  {shared.some((file) => file.folder) && (
                    <p className="lan-hint">{zipHint}</p>
                  )}
                </section>
              </>
            )}
            <TransferHistory transfers={transfers} running={running} />
          </div>
        </>
      ) : (
        <>
          <aside className="lan-side">
            {selection.length ? (
              <>
                <h3>
                  <Files size={18} />
                  {t("已选择 {0} 项", selection.length)}
                </h3>
                <ul
                  className="lan-list lan-selection"
                  tabIndex={0}
                  aria-label={t("共享文件")}
                >
                  {selection.map((path) => {
                    const display = displayPath(path, app.boot.home);
                    const name = basename(display);
                    return (
                      <li key={path}>
                        <div>
                          <strong title={name}>{name}</strong>
                          <small title={path}>{display}</small>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="lan-archive">
                  <Archive size={15} />
                  {zipHint}
                </p>
              </>
            ) : (
              <div className="lan-intro">
                <QrCode size={40} />
                <h3>{t("同一网络，扫码互传")}</h3>
                <p>{t("生成二维码后，随时添加共享文件")}</p>
              </div>
            )}
          </aside>
          <div className="lan-main">
            <h3>
              <LockKeyhole size={17} />
              {t("访问权限")}
            </h3>
            <Field
              label={t("局域网地址")}
              hint={t(
                "优先选择当前 Wi-Fi 或有线网卡，其他设备需能访问此地址。",
              )}
            >
              <div className="lan-network">
                <Select
                  value={bind || ""}
                  disabled={busy || network.loading}
                  onChange={(e) => setAddress(e.target.value)}
                >
                  <option value="" disabled>
                    {t("选择可用网卡")}
                  </option>
                  {interfaces.map((item) => (
                    <option value={item.address} key={item.address}>
                      {item.address} · {item.name}
                    </option>
                  ))}
                </Select>
                <IconButton
                  disabled={busy || network.loading}
                  label={t("刷新网卡")}
                  onClick={() => {
                    setError("");
                    void network.refresh();
                  }}
                >
                  <RefreshCw
                    size={15}
                    className={network.loading ? "spin" : ""}
                  />
                </IconButton>
              </div>
            </Field>
            {network.error ? (
              <p role="alert" className="error-text">
                {t(network.error)}
              </p>
            ) : (
              !network.loading &&
              !interfaces.length && (
                <p className="inline-warning">
                  {t("未发现可用的局域网地址，请先连接 Wi-Fi 或有线网络。")}
                </p>
              )
            )}
            <div className="lan-options">
              <Field label={t("访问密码（可选）")}>
                <div className="lan-password">
                  <input
                    name="lan-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    maxLength={64}
                    value={password}
                    disabled={busy}
                    placeholder={t("6 至 64 个字符")}
                    aria-invalid={invalidPassword}
                    aria-describedby={
                      invalidPassword ? passwordError : undefined
                    }
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <IconButton
                    disabled={busy}
                    label={t(showPassword ? "隐藏密码" : "显示密码")}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </IconButton>
                </div>
              </Field>
              <Field label={t("有效期")}>
                <Select
                  value={minutes}
                  disabled={busy}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                >
                  {[5, 15, 30, 60, 240, 1440].map((m) => (
                    <option key={m} value={m}>
                      {m < 60 ? t("{0} 分钟", m) : t("{0} 小时", m / 60)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {invalidPassword && (
              <p role="alert" className="error-text" id={passwordError}>
                {t("访问密码需为 6 至 64 个字符")}
              </p>
            )}
            <label className="lan-upload">
              <Inbox size={16} />
              {t("允许浏览器上传文件")}
              <input
                type="checkbox"
                disabled={busy}
                checked={upload}
                onChange={(e) => setUpload(e.target.checked)}
              />
            </label>
            {upload && (
              <Field label={t("接收位置")}>
                <div className="archive-destination">
                  <input
                    name="receive-directory"
                    value={destination}
                    disabled={busy}
                    onChange={(e) => setDestination(e.target.value)}
                  />
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      const selected = await app.pickFiles({
                        directories: true,
                        multiple: false,
                        initial: destination,
                      });
                      if (selected[0]) setDestination(selected[0]);
                    }}
                  >
                    <FolderOpen size={14} />
                    {t("选择文件夹")}
                  </Button>
                </div>
                {downloads && directory && downloads !== directory && (
                  <div className="lan-shortcuts">
                    <Button
                      disabled={busy || destination === directory}
                      title={directory}
                      onClick={() => setDestination(directory)}
                    >
                      {t("当前目录")}
                    </Button>
                    <Button
                      disabled={busy || destination === downloads}
                      title={downloads}
                      onClick={() => setDestination(downloads)}
                    >
                      {t("下载目录")}
                    </Button>
                  </div>
                )}
              </Field>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

function TransferHistory({
  transfers,
  running,
}: {
  transfers: Transfer[];
  running: boolean;
}) {
  return (
    <section>
      <h3>
        {t("传输记录")}
        {!!transfers.length && ` (${transfers.length})`}
      </h3>
      {transfers.length ? (
        <ul
          className="lan-list"
          tabIndex={0}
          aria-label={t("传输记录")}
          aria-live="polite"
        >
          {transfers
            .slice()
            .reverse()
            .map((transfer) => (
              <li key={transfer.id} data-status={transfer.status}>
                {transfer.direction === "upload" ? (
                  <ArrowDownToLine size={17} aria-label={t("上传文件")} />
                ) : (
                  <ArrowUpFromLine size={17} aria-label={t("下载")} />
                )}
                <div>
                  <strong title={transfer.name}>{transfer.name}</strong>
                  <small>
                    {(transfer.error && t(transfer.error)) ||
                      `${formatBytes(transfer.bytes)} / ${formatBytes(transfer.total)}`}
                  </small>
                  {running && transfer.status === "running" && (
                    <progress
                      aria-label={transfer.name}
                      value={transfer.bytes}
                      max={transfer.total || 1}
                    />
                  )}
                </div>
                <span>
                  {t(
                    {
                      running: running ? "进行中" : "传输已停止或到期",
                      done: "已完成",
                      failed: "失败",
                      cancelled: "已取消",
                    }[transfer.status],
                  )}
                </span>
              </li>
            ))}
        </ul>
      ) : (
        <p className="lan-empty">
          <History size={18} />
          {t("暂无传输记录")}
        </p>
      )}
    </section>
  );
}
