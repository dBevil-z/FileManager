import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  FolderOpen,
  QrCode,
  RefreshCw,
  Plus,
  X,
  Wifi,
} from "lucide-react";
import { request, errorText } from "../api";
import { useApp } from "../context";
import { getLocale, t } from "../i18n";
import { formatBytes } from "../lib/files";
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
type SharedFile = { id: string; name: string; path: string; size: number };
type Status = { active: boolean; transfers: Transfer[]; files: SharedFile[] };

export function LanTransfer({
  plugin,
  directory,
  close,
}: {
  plugin: string;
  selection?: string[];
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
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sessionRef = useRef<Session | null>(null);
  const mounted = useRef(true);
  const submitting = useRef(false);
  const completed = useRef(new Set<string>());
  const shareRevision = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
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
        if (revision === shareRevision.current) setStatus(value);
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
      !destination.trim()
    )
      return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const value = await request<Session>("lan_start", {
        plugin,
        bind,
        destination,
      });
      if (!mounted.current) {
        await request("lan_stop", { id: value.id });
        return;
      }
      sessionRef.current = value;
      setSession(value);
      setStatus({ active: true, transfers: [], files: [] });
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
            filesOnly: true,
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
        setStatus(value);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      shareRevision.current++;
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const running = Boolean(session && status?.active);
  return (
    <Modal
      title={t("局域网传输")}
      icon={<Wifi size={16} />}
      wide
      className="lan-transfer"
      onClose={() => {
        if (!busy) void stop(true);
      }}
      footer={
        session ? (
          <>
            <Button disabled={busy} onClick={() => void stop(true)}>
              {t("停止并关闭")}
            </Button>
            <Button disabled={busy} onClick={() => void stop()}>
              {t("重新设置")}
            </Button>
          </>
        ) : (
          <>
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
                !destination.trim()
              }
              onClick={() => void start()}
            >
              {busy ? t("正在生成…") : t("生成二维码")}
            </Button>
          </>
        )
      }
    >
      {session ? (
        <>
          <div className="lan-session">
            <div className={`lan-qr ${running ? "" : "inactive"}`}>
              <img
                alt={t("扫码连接传输")}
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(session.qr_svg)}`}
              />
            </div>
            <div className="lan-session-copy">
              <span className={`lan-state ${running ? "active" : ""}`}>
                <Wifi size={14} />
                {running ? t("等待设备连接 / 传输中") : t("传输已停止或到期")}
              </span>
              <h3>{t("手机扫码，双向传文件")}</h3>
              <p className="muted">
                {t("手机和电脑连接同一 Wi-Fi 或局域网，扫码后用浏览器打开。")}
              </p>
              <code className="lan-address">{session.url.split("#")[0]}</code>
              <Button
                disabled={!running}
                onClick={() => void app.saveText(session.url)}
              >
                {t("复制完整链接")}
              </Button>
              <p className="muted">
                {t(
                  "有效至 {0}，关闭此窗口后停止。",
                  new Date(session.expires_at).toLocaleTimeString(getLocale()),
                )}
              </p>
            </div>
          </div>
          <div className="lan-destination-summary">
            <ArrowDownToLine size={15} />
            <span>
              {t("接收位置")}：{destination}
            </span>
          </div>
          <div className="lan-shared-heading">
            <h3>
              {t("共享文件")} ({status?.files.length || 0})
              {!!status?.files.length && (
                <small className="muted">
                  {" "}
                  ·{" "}
                  {formatBytes(
                    status.files.reduce((sum, file) => sum + file.size, 0),
                  )}
                </small>
              )}
            </h3>
            <div>
              <Button
                disabled={busy || !running}
                onClick={() => void changeShared([], true)}
              >
                <Plus size={14} />
                {t("添加文件")}
              </Button>
              <Button
                disabled={busy || !running || !status?.files.length}
                onClick={() =>
                  void changeShared(status!.files.map((file) => file.id))
                }
              >
                {t("清空共享")}
              </Button>
            </div>
          </div>
          <p className="muted">
            {t(
              "手机仅能看到下方共享文件，可随时添加或移除，无需重新扫码。文件夹请先压缩后添加。",
            )}
          </p>
          <div className="lan-file-list">
            {!status?.files.length ? (
              <p className="muted">
                {t("尚未共享文件，点击“添加文件”后手机即可下载。")}
              </p>
            ) : (
              status.files.map((file) => (
                <div key={file.id}>
                  <span>
                    <strong>{file.name}</strong>
                    <small title={file.path}>
                      {file.path} · {formatBytes(file.size)}
                    </small>
                  </span>
                  <Button
                    disabled={busy || !running}
                    onClick={() => void changeShared([file.id])}
                  >
                    <X size={13} />
                    {t("移除")}
                  </Button>
                </div>
              ))
            )}
          </div>
          <h3 className="lan-log-heading">{t("传输记录")}</h3>
          <div className="lan-transfers" aria-live="polite">
            {!status?.transfers.length ? (
              <p className="muted">
                {t("添加共享文件后，手机可选择下载，也可向电脑上传。")}
              </p>
            ) : (
              status.transfers
                .slice()
                .reverse()
                .map((transfer) => (
                  <div className="lan-transfer-row" key={transfer.id}>
                    {transfer.direction === "upload" ? (
                      <ArrowDownToLine size={17} />
                    ) : (
                      <ArrowUpFromLine size={17} />
                    )}
                    <div>
                      <strong>{transfer.name}</strong>
                      <small>
                        {transfer.error ||
                          `${formatBytes(transfer.bytes)} / ${formatBytes(transfer.total)}`}
                      </small>
                      {transfer.status === "running" && (
                        <progress
                          value={transfer.bytes}
                          max={transfer.total || 1}
                        />
                      )}
                    </div>
                    <span>
                      {t(
                        {
                          running: "进行中",
                          done: "已完成",
                          failed: "失败",
                          cancelled: "已取消",
                        }[transfer.status],
                      )}
                    </span>
                  </div>
                ))
            )}
          </div>
        </>
      ) : (
        <>
          <div className="lan-intro">
            <QrCode size={30} />
            <div>
              <h3>{t("同一网络，扫码互传")}</h3>
              <p className="muted">
                {t(
                  "无需手机安装应用，浏览器即可下载和上传。会话 30 分钟后自动停止。",
                )}
              </p>
            </div>
          </div>
          <Field
            label={t("局域网地址")}
            hint={t("优先选择当前 Wi-Fi 或有线网卡，其他设备需能访问此地址。")}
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
              {network.error}
            </p>
          ) : (
            !network.loading &&
            !interfaces.length && (
              <p className="inline-warning">
                {t("未发现可用的局域网地址，请先连接 Wi-Fi 或有线网络。")}
              </p>
            )
          )}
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
          <div className="lan-share-info">
            <FolderOpen size={22} />
            <div>
              <h3>{t("生成二维码后，随时添加共享文件")}</h3>
              <p className="muted">
                {t(
                  "先生成二维码，手机扫码等待；再在电脑上添加需要传输的文件，共享清单会自动同步。",
                )}
              </p>
              <p className="muted">
                {t(
                  "手机只能下载你手动添加且仍在共享清单中的文件。你可以随时添加、移除或清空共享文件。",
                )}
              </p>
            </div>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </Modal>
  );
}
