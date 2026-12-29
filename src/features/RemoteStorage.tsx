import { useViewState } from "../hooks/useViewState";
import { viewKey } from "../lib/view-memory";
import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudCog,
  Database,
  Eye,
  EyeOff,
  FolderLock,
  HardDrive,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import { errorText, request } from "../api";
import {
  Badge,
  Button,
  Empty,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Modal,
  Select,
} from "../components/ui";
import { useApp } from "../context";
import { useAsync } from "../hooks/useAsync";
import { t } from "../i18n";
import { RemoteBrowser } from "./RemoteBrowser";
import { NasManagement } from "./NasManagement";
import { useViewScroll } from "../hooks/useViewScroll";
import "../styles/remote-connection.css";

type SshAuth = "agent" | "key" | "password";
type Provider =
  | { kind: "minio"; bucket: string; region: string; user: string }
  | {
      kind: "s3";
      bucket: string;
      region: string;
      access_key: string;
      virtual_host: boolean;
    }
  | { kind: "oss"; bucket: string; region: string; access_key: string }
  | { kind: "smb"; user: string; share: string }
  | { kind: "sftp"; user: string; auth: SshAuth; key_file: string }
  | { kind: "ftp"; user: string };
type Kind = Provider["kind"];
type Config = {
  label: string;
  endpoint: string;
  root: string;
  read_only: boolean;
  provider: Provider;
};
export type Profile = {
  id: string;
  revision: number;
  config: Config;
  remember: boolean;
  needs_secret: boolean;
  nas_admin?: boolean;
};
export type RemoteEntry = {
  name: string;
  path: string;
  is_dir: boolean;
  size: number | null;
  modified: number | null;
};
export type Listing = {
  entries: RemoteEntry[];
  truncated: boolean;
  skipped: number;
  next_cursor: string | null;
};

const providerName: Record<Kind, string> = {
  minio: "MinIO",
  s3: "S3",
  oss: "阿里云 OSS",
  smb: "NAS（SMB）",
  sftp: "SFTP",
  ftp: "FTP / FTPS",
};
const example: Record<Kind, string> = {
  minio: "http://minio.example.com:9000",
  s3: "https://s3.us-east-1.amazonaws.com",
  oss: "https://oss-cn-hangzhou.aliyuncs.com",
  smb: "smb://nas.example.com:445",
  sftp: "sftp://server.example.com:22",
  ftp: "ftps://server.example.com:21",
};

function details(config: Config) {
  const { provider, endpoint, root } = config;
  const scope =
    "bucket" in provider
      ? provider.bucket
      : provider.kind === "smb"
        ? provider.share
        : "";
  return [endpoint, scope, root].filter(Boolean).join(" / ");
}

const protocols = [
  [
    "对象存储",
    [
      ["minio", Database],
      ["s3", Cloud],
      ["oss", CloudCog],
    ],
  ],
  [
    "文件服务器",
    [
      ["smb", HardDrive],
      ["sftp", FolderLock],
      ["ftp", Server],
    ],
  ],
] as const;

// Modal moves focus to the element with the native autofocus attribute.
function initialFocus(input: HTMLInputElement | null) {
  if (input) input.autofocus = true;
}

function ConnectionEditor({
  profile,
  close,
  saved,
}: {
  profile: Profile | null;
  close: () => void;
  saved: (profile: Profile) => void;
}) {
  const old = profile?.config;
  const p = old?.provider;
  const [kind, setKind] = useState<Kind>(p?.kind ?? "minio");
  const [label, setLabel] = useState(old?.label ?? "");
  const [endpoint, setEndpoint] = useState(old?.endpoint ?? "");
  const [root, setRoot] = useState(old?.root ?? "");
  const [share, setShare] = useState(p?.kind === "smb" ? p.share : "");
  const [bucket, setBucket] = useState(p && "bucket" in p ? p.bucket : "");
  const [region, setRegion] = useState(p && "region" in p ? p.region : "");
  const [virtualHost, setVirtualHost] = useState(
    p?.kind === "s3" && p.virtual_host,
  );
  const [user, setUser] = useState(
    p ? ("user" in p ? p.user : p.access_key) : "",
  );
  const [auth, setAuth] = useState<SshAuth>(
    p?.kind === "sftp" ? p.auth : "agent",
  );
  const [keyFile, setKeyFile] = useState(p?.kind === "sftp" ? p.key_file : "");
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [remember, setRemember] = useState(profile?.remember ?? false);
  const [readOnly, setReadOnly] = useState(old?.read_only ?? false);
  const [reveal, setReveal] = useState(false);
  const [advanced, setAdvanced] = useState(
    Boolean(root || virtualHost || (kind !== "oss" && (bucket || region))),
  );
  const [status, setStatus] = useState<"test" | "save" | null>(null);
  const [message, setMessage] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const form = useId();
  const object = kind === "minio" || kind === "s3" || kind === "oss";
  const login = kind === "minio" || kind === "smb";
  const hasSecret = kind !== "sftp" || auth !== "agent";
  const needsSecret =
    object ||
    kind === "smb" ||
    (kind === "ftp" && user.trim().toLowerCase() !== "anonymous") ||
    (kind === "sftp" && auth === "password");
  const provider: Provider =
    kind === "minio"
      ? {
          kind,
          bucket: bucket.trim(),
          region: region.trim(),
          user: user.trim(),
        }
      : kind === "s3"
        ? {
            kind,
            bucket: bucket.trim(),
            region: region.trim(),
            access_key: user.trim(),
            virtual_host: virtualHost,
          }
        : kind === "oss"
          ? {
              kind,
              bucket: bucket.trim(),
              region: region.trim().replace(/^oss-/, ""),
              access_key: user.trim(),
            }
          : kind === "sftp"
            ? {
                kind,
                user: user.trim(),
                auth,
                key_file: auth === "key" ? keyFile.trim() : "",
              }
            : kind === "smb"
              ? { kind, user: user.trim(), share: share.trim() }
              : { kind, user: user.trim() };
  const keep = Boolean(
    profile &&
    !profile.needs_secret &&
    endpoint.trim().replace(/\/$/, "") === old?.endpoint &&
    Object.entries(provider).every(([key, value]) =>
      Object.entries(p ?? {}).some(
        ([oldKey, oldValue]) => key === oldKey && value === oldValue,
      ),
    ),
  );

  useEffect(() => {
    if (message?.error) errorRef.current?.focus();
  }, [message]);

  function clearCredentials() {
    setSecret("");
    setToken("");
    setReveal(false);
  }

  // Allow the user to fill a blank target after typing the password, but
  // never carry a draft password or hidden session token to another target.
  const fillingBlank = useRef<HTMLInputElement | null>(null);
  function targetField(value: string, set: (next: string) => void) {
    return {
      value,
      onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
        fillingBlank.current = value ? null : e.currentTarget;
      },
      onBlur: () => {
        fillingBlank.current = null;
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        if (value && fillingBlank.current !== e.currentTarget)
          clearCredentials();
        set(e.currentTarget.value);
      },
    };
  }

  function changeProtocol(next: Kind) {
    setKind(next);
    setEndpoint("");
    setRoot("");
    setBucket("");
    setRegion(next === "oss" ? "cn-hangzhou" : "");
    setVirtualHost(false);
    setShare("");
    setUser("");
    setAuth("agent");
    setKeyFile("");
    clearCredentials();
    setRemember(false);
    setAdvanced(false);
  }

  async function submit(action: "test" | "save") {
    if (status) return;
    fillingBlank.current = null;
    const args = {
      id: profile?.id,
      revision: profile?.revision,
      config: {
        label,
        endpoint,
        root,
        provider,
        read_only: readOnly,
      } satisfies Config,
      secret:
        hasSecret && (secret.length || (object && token.length))
          ? { value: secret, token: object ? token : "" }
          : undefined,
      remember: hasSecret && remember,
    };
    setReveal(false);
    setStatus(action);
    setMessage(null);
    try {
      if (action === "test") {
        await request("remote_test", args);
        setMessage({
          error: false,
          text: t(
            object && !bucket.trim()
              ? "登录成功，可以查看 Bucket 列表。"
              : "连接成功，可以读取起始目录。",
          ),
        });
      } else {
        if (login) await request("remote_test", args);
        saved(await request<Profile>("remote_save", args));
      }
    } catch (e) {
      setMessage({ error: true, text: t(errorText(e)) });
    } finally {
      setStatus(null);
    }
  }

  const locationFields = (
    <>
      <Field label={kind === "oss" ? "Bucket" : t("Bucket（可选）")}>
        <input
          required={kind === "oss"}
          value={bucket}
          onChange={(e) => setBucket(e.target.value)}
          placeholder={kind === "oss" ? "my-bucket" : t("留空列出所有可用桶")}
          spellCheck={false}
        />
      </Field>
      <Field label={kind === "oss" ? "Region" : t("Region（可选）")}>
        <input
          required={kind === "oss"}
          value={region}
          onChange={(e) => setRegion(e.target.value)}
          placeholder={kind === "oss" ? "cn-hangzhou" : t("自动识别")}
          spellCheck={false}
        />
      </Field>
    </>
  );
  const passphrase = kind === "sftp" && auth === "key";
  const advancedLabel =
    kind === "minio" || kind === "s3"
      ? t("Bucket、Region、起始目录和令牌")
      : kind === "oss"
        ? t("起始目录和令牌")
        : t("起始目录");
  return (
    <Modal
      className="remote-connection-editor"
      title={t(profile ? "编辑远程连接" : "添加远程连接")}
      onClose={() => !status && close()}
      footer={
        <>
          {message && (
            <p
              tabIndex={-1}
              ref={errorRef}
              role={message.error ? "alert" : "status"}
              className="connection-feedback"
            >
              {message.error ? (
                <AlertCircle size={16} aria-hidden />
              ) : (
                <CheckCircle2 size={16} aria-hidden />
              )}
              {message.text}
            </p>
          )}
          <Button
            form={form}
            onClick={(e) => {
              if (e.currentTarget.form?.reportValidity()) void submit("test");
            }}
            disabled={Boolean(status)}
            className="connection-test"
          >
            {status === "test" ? (
              <LoaderCircle size={15} className="spin" aria-hidden />
            ) : (
              <Plug size={15} aria-hidden />
            )}
            {t(status === "test" ? "正在测试…" : "测试连接")}
          </Button>
          <Button onClick={close} disabled={Boolean(status)}>
            {t("取消")}
          </Button>
          <Button
            type="submit"
            form={form}
            value="save"
            tone="primary"
            disabled={Boolean(status)}
          >
            {status === "save" && (
              <LoaderCircle size={15} className="spin" aria-hidden />
            )}
            {t(
              status === "save"
                ? login
                  ? "正在登录…"
                  : "正在保存…"
                : login
                  ? "登录并保存"
                  : "保存连接",
            )}
          </Button>
        </>
      }
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          void submit("save");
        }}
        onChange={() => setMessage(null)}
        className="remote-form"
        aria-busy={Boolean(status)}
      >
        <fieldset disabled={Boolean(status)}>
          <div
            className="connection-protocols"
            role="radiogroup"
            aria-label={t("协议")}
          >
            {protocols.map(([group, items]) => (
              <div key={group}>
                <h3>{t(group)}</h3>
                {items.map(([id, Icon]) => (
                  <label key={id}>
                    <input
                      type="radio"
                      name="protocol"
                      value={id}
                      checked={kind === id}
                      onChange={() => changeProtocol(id)}
                    />
                    <Icon size={16} aria-hidden />
                    {id === "s3" ? t("S3 兼容") : t(providerName[id])}
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="connection-fields">
            <div
              className={
                kind === "smb" || kind === "sftp"
                  ? "connection-pair"
                  : undefined
              }
            >
              <Field label={t("连接名称")}>
                <input
                  ref={profile?.needs_secret ? undefined : initialFocus}
                  required
                  maxLength={100}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={t("例如：项目归档")}
                />
              </Field>
              {kind === "smb" && (
                <Field label={t("共享名称")}>
                  <input
                    required
                    {...targetField(share, setShare)}
                    placeholder={t("例如：Public")}
                    spellCheck={false}
                  />
                </Field>
              )}
              {kind === "sftp" && (
                <Field label={t("认证方式")}>
                  <Select
                    value={auth}
                    onChange={(e) => {
                      setAuth(e.target.value as SshAuth);
                      clearCredentials();
                    }}
                  >
                    <option value="agent">SSH Agent</option>
                    <option value="key">{t("SSH 私钥文件")}</option>
                    <option value="password">{t("密码")}</option>
                  </Select>
                </Field>
              )}
            </div>
            <Field
              label={t("服务器地址")}
              hint={
                kind === "minio"
                  ? t(
                      "使用 MinIO API 地址，通常为 9000 端口；请勿填写控制台地址。",
                    )
                  : kind === "smb"
                    ? t("默认端口为 445，共享名称请单独填写。")
                    : kind === "sftp"
                      ? t("SFTP 仅连接已记录在 SSH known_hosts 的主机。")
                      : undefined
              }
            >
              <input
                type="url"
                required
                maxLength={2048}
                {...targetField(endpoint, setEndpoint)}
                placeholder={example[kind]}
                spellCheck={false}
              />
            </Field>
            {kind === "oss" && (
              <div className="connection-pair">{locationFields}</div>
            )}
            <div className={hasSecret ? "connection-pair" : undefined}>
              <Field
                label={
                  kind === "minio"
                    ? t("账号 / 用户名")
                    : object
                      ? "Access Key ID"
                      : t("用户名")
                }
              >
                <input
                  required
                  {...targetField(user, setUser)}
                  autoComplete={object && kind !== "minio" ? "off" : "username"}
                  placeholder={
                    kind === "minio" ? t("用户名或 Access Key") : undefined
                  }
                  spellCheck={false}
                />
              </Field>
              {hasSecret && (
                <Field
                  label={
                    kind === "s3" || kind === "oss"
                      ? "Secret Access Key"
                      : passphrase
                        ? t("私钥口令（可选）")
                        : t("密码")
                  }
                >
                  <div className="connection-password">
                    <input
                      ref={profile?.needs_secret ? initialFocus : undefined}
                      type={reveal ? "text" : "password"}
                      autoComplete={login ? "current-password" : "new-password"}
                      required={
                        (needsSecret && !keep) || Boolean(object && token)
                      }
                      maxLength={4096}
                      value={secret}
                      placeholder={
                        keep
                          ? t("留空沿用原凭据")
                          : kind === "minio"
                            ? t("密码或 Secret Key")
                            : undefined
                      }
                      spellCheck={false}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                    <IconButton
                      label={t(reveal ? "隐藏密码" : "显示密码")}
                      onClick={() => setReveal(!reveal)}
                    >
                      {reveal ? (
                        <EyeOff size={16} aria-hidden />
                      ) : (
                        <Eye size={16} aria-hidden />
                      )}
                    </IconButton>
                  </div>
                </Field>
              )}
            </div>
            {passphrase && (
              <Field label={t("SSH 私钥文件")}>
                <input
                  required
                  {...targetField(keyFile, setKeyFile)}
                  placeholder="~/.ssh/id_ed25519"
                  spellCheck={false}
                />
              </Field>
            )}
            {/^(ftp|http):\/\//i.test(endpoint) && (
              <p className="inline-warning">
                {t(
                  "此地址没有传输加密。公网连接请优先使用 HTTPS、FTPS 或 SFTP。",
                )}
              </p>
            )}
            <div className="connection-settings">
              {hasSecret && (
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
              )}
              <label>
                <input
                  type="checkbox"
                  checked={readOnly}
                  onChange={(e) => setReadOnly(e.target.checked)}
                />
                {t("只读连接")}
              </label>
            </div>
            <div className="connection-advanced">
              <button
                type="button"
                aria-expanded={advanced}
                aria-controls={form + "-options"}
                onClick={() => setAdvanced(!advanced)}
              >
                <span>{t("高级设置")}</span>
                <small>{advancedLabel}</small>
                <ChevronDown size={16} aria-hidden />
              </button>
              <div
                id={form + "-options"}
                className={object ? "connection-pair" : undefined}
                hidden={!advanced}
              >
                {object && kind !== "oss" && locationFields}
                <Field
                  label={t("起始目录（可选）")}
                  hint={
                    object
                      ? t("相对于 Bucket 的对象前缀。")
                      : kind === "smb"
                        ? t("相对共享目录的路径，留空打开整个共享。")
                        : t("留空使用服务器的登录目录。")
                  }
                >
                  <input
                    value={root}
                    onChange={(e) => setRoot(e.target.value)}
                    placeholder={
                      object || kind === "smb" ? "backups/2026" : "/uploads"
                    }
                    spellCheck={false}
                  />
                </Field>
                {object && (
                  <Field label={t("会话令牌（可选）")}>
                    <input
                      type="password"
                      autoComplete="new-password"
                      maxLength={16384}
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                  </Field>
                )}
                {kind === "s3" && (
                  <label className="remote-check">
                    <input
                      type="checkbox"
                      checked={virtualHost}
                      onChange={(e) => setVirtualHost(e.target.checked)}
                    />
                    {t("Bucket 使用子域名寻址（MinIO 通常留空）")}
                  </label>
                )}
              </div>
            </div>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

export function RemoteStoragePage() {
  const app = useApp();
  const profiles = useAsync(() => request<Profile[]>("remote_profiles"), []);
  const [selected, setSelected] = useViewState("remote:selected", "");
  const scrollRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<Profile | null | undefined>();
  const [removing, setRemoving] = useState(false);
  const profile = profiles.data?.find((item) => item.id === selected);
  useViewScroll(
    scrollRef,
    viewKey("remote", selected),
    Boolean(profiles.data) && (!profile || profile.needs_secret),
  );
  useEffect(() => {
    if (profiles.data && selected && !profile) setSelected("");
  }, [profiles.data, selected, profile, setSelected]);
  async function remove(item: Profile) {
    setRemoving(true);
    try {
      if (
        !(await app.confirm(
          t("移除远程连接"),
          t(
            "移除「{0}」的本地配置和凭据？服务器上的文件不受影响。",
            item.config.label,
          ),
          true,
        ))
      )
        return;
      await request("remote_remove", { id: item.id, revision: item.revision });
      setSelected("");
      await profiles.refresh();
      app.notify(t("已移除远程连接"));
    } catch (e) {
      app.notify(t(errorText(e)), true);
    } finally {
      setRemoving(false);
    }
  }
  return (
    <section className="feature-page remote-page" ref={scrollRef}>
      <header className="page-heading remote-heading">
        <div className="heading-copy">
          <h2>{t("远程存储")}</h2>
          <p>
            {t("连接 NAS、对象存储或文件服务器，浏览目录、预览和传输文件。")}
          </p>
        </div>
        <Button tone="primary" onClick={() => setEditing(null)}>
          <Plus size={16} aria-hidden="true" />
          {t("添加连接")}
        </Button>
      </header>
      {profiles.error ? (
        <ErrorState
          error={t(profiles.error)}
          retry={() => void profiles.refresh()}
        />
      ) : !profiles.data ? (
        <Loading />
      ) : profiles.data.length === 0 ? (
        <Empty
          icon={<Cloud size={29} aria-hidden="true" />}
          title={t("还没有远程连接")}
        >
          {t(
            "添加 NAS（SMB）、MinIO、S3 兼容存储、阿里云 OSS、SFTP 或 FTP / FTPS。",
          )}
        </Empty>
      ) : (
        <div className="remote-layout">
          <nav className="remote-connections" aria-label={t("远程连接")}>
            <div className="remote-connections-head">
              <h2>{t("远程连接")}</h2>
              <IconButton
                label={t("刷新连接")}
                disabled={profiles.loading}
                onClick={() => void profiles.refresh()}
              >
                <RefreshCw size={14} />
              </IconButton>
            </div>
            {profiles.data.map((item) => (
              <button
                type="button"
                key={item.id}
                className="remote-connection"
                aria-pressed={selected === item.id}
                onClick={() => setSelected(item.id)}
                title={details(item.config)}
              >
                <Server size={16} aria-hidden="true" />
                <span>
                  <strong>{item.config.label}</strong>
                  <small>{t(providerName[item.config.provider.kind])}</small>
                </span>
                {item.needs_secret && <KeyRound size={14} aria-hidden="true" />}
              </button>
            ))}
          </nav>
          {!profile ? (
            <Empty
              icon={<Server size={26} aria-hidden="true" />}
              title={t("选择一个连接")}
            >
              {t("选中连接后加载远程目录。")}
            </Empty>
          ) : (
            <div className="remote-browser">
              <header className="remote-browser-head">
                <div className="remote-profile-info">
                  <h2>
                    {profile.config.label}
                    {profile.config.read_only && <Badge>{t("只读")}</Badge>}
                  </h2>
                  <p className="muted" title={details(profile.config)}>
                    {details(profile.config)}
                  </p>
                </div>
                {profile.nas_admin && !profile.needs_secret && (
                  <NasManagement
                    key={`${profile.id}:${profile.revision}`}
                    profile={profile}
                  />
                )}
                <IconButton
                  label={t("编辑远程连接")}
                  disabled={removing}
                  onClick={() => setEditing(profile)}
                >
                  <Pencil size={16} />
                </IconButton>
                <IconButton
                  label={t("移除远程连接")}
                  disabled={removing}
                  onClick={() => void remove(profile)}
                >
                  <Trash2 size={16} />
                </IconButton>
              </header>
              {profile.needs_secret ? (
                <Empty
                  icon={<KeyRound size={24} aria-hidden="true" />}
                  title={t("此连接需要凭据")}
                >
                  <Button onClick={() => setEditing(profile)}>
                    {t("输入凭据")}
                  </Button>
                </Empty>
              ) : (
                <RemoteBrowser
                  key={`${profile.id}:${profile.revision}`}
                  profile={profile}
                />
              )}
            </div>
          )}
        </div>
      )}
      {editing !== undefined && (
        <ConnectionEditor
          profile={editing}
          close={() => setEditing(undefined)}
          saved={(item) => {
            setEditing(undefined);
            profiles.setData((old) =>
              old?.some((p) => p.id === item.id)
                ? old.map((p) => (p.id === item.id ? item : p))
                : [...(old ?? []), item],
            );
            setSelected(item.id);
            app.notify(t("远程连接已保存"));
          }}
        />
      )}
    </section>
  );
}
