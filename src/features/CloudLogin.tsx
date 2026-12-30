import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  ScanLine,
} from "lucide-react";
import { desktop, errorText, request } from "../api";
import { Button, Field, Modal } from "../components/ui";
import { t } from "../i18n";
import { DriveIcon, providerName } from "./RemoteHome";
import type { Profile } from "./RemoteStorage";

type QR = {
  ticket: string;
  image: string;
  interval: number;
  expires_in: number;
};
type Phase = "waiting" | "scanned" | "ready";
// 百度网盘官方文档存放在「使用入门」下，路径使用官网提供的编码。
const baiduDocs = [
  ["创建应用", "%E5%88%9B%E5%BB%BA%E5%BA%94%E7%94%A8"],
  [
    "扫码授权",
    "%E6%8E%A5%E5%85%A5%E6%8E%88%E6%9D%83/%E8%AE%BE%E5%A4%87%E7%A0%81%E6%A8%A1%E5%BC%8F%E6%8E%88%E6%9D%83",
  ],
  [
    "目录权限",
    "%E6%8E%A5%E5%85%A5%E6%8E%88%E6%9D%83/%E7%9B%AE%E5%BD%95%E6%8E%88%E6%9D%83",
  ],
] as const;

export function CloudLink({
  url,
  children,
  onError,
}: {
  url: string;
  children: ReactNode;
  onError: (message: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() =>
        void desktop("open_url", { url }).catch((e) => onError(t(errorText(e))))
      }
    >
      {children} <ExternalLink size={13} aria-hidden />
    </button>
  );
}

function discard(ticket: string) {
  void request("remote_cloud_cancel", { ticket }).catch(() => {});
}

export function CloudLogin({
  kind,
  picker,
  methodPicker,
  profile,
  close,
  saved,
}: {
  kind: "alipan" | "baidu";
  picker: ReactNode;
  methodPicker?: ReactNode;
  profile: Profile | null;
  close: () => void;
  saved: (profile: Profile) => void;
}) {
  const name = t(providerName[kind]);
  const ali = kind === "alipan";
  const old = profile?.config.provider;
  const [label, setLabel] = useState(profile?.config.label ?? name);
  const [app, setApp] = useState(
    old && "client_id" in old ? old.client_id : "",
  );
  const [secret, setSecret] = useState("");
  const [remember, setRemember] = useState(profile?.remember ?? false);
  const [qr, setQR] = useState<QR>();
  const [phase, setPhase] = useState<Phase>("waiting");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = useId();
  const active = useRef(true);
  const portal = ali
    ? "https://www.alipan.com/developer"
    : "https://pan.baidu.com/union";
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  useEffect(() => {
    if (!qr) return;
    let done = false;
    let timer: number;
    async function poll(ticket: string) {
      try {
        const next = await request<{ status: Phase; interval: number }>(
          "remote_cloud_poll",
          { ticket },
        );
        if (done) return;
        setPhase(next.status);
        if (next.status !== "ready")
          timer = window.setTimeout(
            () => void poll(ticket),
            next.interval * 1000,
          );
      } catch (e) {
        if (!done) {
          setQR(undefined);
          setError(t(errorText(e)));
        }
      }
    }
    timer = window.setTimeout(() => void poll(qr.ticket), qr.interval * 1000);
    return () => {
      done = true;
      window.clearTimeout(timer);
      discard(qr.ticket);
    };
  }, [qr]);

  async function submit() {
    if (busy || (qr && phase !== "ready")) return;
    if (new TextEncoder().encode(label.trim()).length > 100) {
      setError(t("连接名称或地址无效"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (qr) {
        const profile = await request<Profile>("remote_cloud_finish", {
          ticket: qr.ticket,
          label: label.trim(),
          remember,
        });
        if (active.current) saved(profile);
      } else {
        const code = await request<QR>("remote_cloud_start", {
          provider: { kind, client_id: app.trim() },
          client_secret: secret.trim(),
          id: profile?.id,
          revision: profile?.revision,
        });
        if (!active.current) {
          discard(code.ticket);
          return;
        }
        setPhase("waiting");
        setQR(code);
      }
    } catch (e) {
      if (errorText(e) === "授权已取消或过期，请重新扫码") {
        setQR(undefined);
        setPhase("waiting");
      }
      setError(t(errorText(e)));
    } finally {
      if (active.current) setBusy(false);
    }
  }
  const ready = phase === "ready" && qr;
  return (
    <Modal
      className="remote-connection-editor"
      title={t(profile ? "编辑远程连接" : "添加远程连接")}
      icon={<ScanLine size={16} />}
      onClose={() => {
        if (!busy || !qr) close();
      }}
      footer={
        <>
          {error && (
            <p className="connection-feedback" role="alert">
              <AlertCircle size={16} />
              {error}
            </p>
          )}
          {qr && (
            <Button
              className="connection-test"
              disabled={busy}
              onClick={() => {
                setQR(undefined);
                setError("");
                setPhase("waiting");
              }}
            >
              {t("重新设置")}
            </Button>
          )}
          <Button disabled={busy && !!qr} onClick={close}>
            {t("取消")}
          </Button>
          {(!qr || ready) && (
            <Button
              form={form}
              type="submit"
              tone="primary"
              disabled={
                busy ||
                !label.trim() ||
                !app.trim() ||
                (!(profile && !profile.needs_secret) && !secret.trim())
              }
            >
              {busy ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <ScanLine size={16} />
              )}
              {t(ready ? "登录并保存" : "生成二维码")}
            </Button>
          )}
        </>
      }
    >
      <form
        id={form}
        className="remote-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={busy}>
          {picker}
          <div className="connection-fields cloud-login">
            {methodPicker}
            <div className="cloud-login-title">
              <DriveIcon kind={kind} />
              <div>
                <strong>{name}</strong>
                <small>{t("扫码授权 · 只读")}</small>
              </div>
            </div>
            {!qr ? (
              <>
                <Field label={t("连接名称")}>
                  <input
                    required
                    value={label}
                    maxLength={100}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </Field>
                <div className="cloud-login-help">
                  <p>
                    {t(
                      "请填写已获批的应用凭据来生成二维码。请勿输入网盘密码。",
                    )}
                  </p>
                  <CloudLink url={portal} onError={setError}>
                    {t("打开开发者平台")}
                  </CloudLink>
                </div>
                <Field label={ali ? "Client ID" : "App Key"}>
                  <input
                    required
                    value={app}
                    readOnly={!!profile}
                    spellCheck={false}
                    maxLength={256}
                    autoComplete="off"
                    onChange={(e) => {
                      setApp(e.target.value);
                      if (secret) setSecret("");
                    }}
                  />
                </Field>
                <Field label={ali ? "Client Secret" : "Secret Key"}>
                  <input
                    required={!profile || profile.needs_secret}
                    placeholder={
                      profile && !profile.needs_secret
                        ? t("留空沿用原凭据")
                        : undefined
                    }
                    type="password"
                    value={secret}
                    maxLength={1024}
                    autoComplete="new-password"
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </Field>
              </>
            ) : (
              <div className="cloud-qr" role="status">
                {ready ? (
                  <>
                    <CheckCircle2 size={52} />
                    <strong>{t("连接成功，可以读取起始目录。")}</strong>
                    <span>{label}</span>
                  </>
                ) : (
                  <>
                    <img
                      width="200"
                      height="200"
                      src={qr.image}
                      alt={t("扫码授权")}
                    />
                    <strong>
                      {phase === "scanned"
                        ? t("已扫码，请在手机上确认")
                        : t("请用{0} App 扫码确认", name)}
                    </strong>
                    <small>{t("请核对手机上的应用名称和授权范围。")}</small>
                  </>
                )}
              </div>
            )}
            <div className="connection-settings">
              <label>
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span>
                  {t("在系统钥匙串中记住凭据")}
                  <small>{t("不勾选时，凭据仅在本次运行有效。")}</small>
                </span>
              </label>
            </div>
            {!ali && (
              <nav className="cloud-docs" aria-label={t("百度网盘官方文档")}>
                <span>
                  <BookOpen size={15} aria-hidden />
                  {t("百度网盘官方文档")}
                </span>
                {baiduDocs.map(([title, path]) => (
                  <CloudLink
                    key={path}
                    url={`https://pan.baidu.com/union/doc/%E4%BD%BF%E7%94%A8%E5%85%A5%E9%97%A8/${path}/`}
                    onError={setError}
                  >
                    {t(title)}
                  </CloudLink>
                ))}
              </nav>
            )}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
