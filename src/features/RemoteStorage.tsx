import { useViewMemory, useViewState } from "../hooks/useViewState";
import { viewKey } from "../lib/view-memory";
import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Pin,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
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
import { CloudLink, CloudLogin } from "./CloudLogin";
import { RemoteBrowser } from "./RemoteBrowser";
import { NasManagement } from "./NasManagement";
import { useViewScroll } from "../hooks/useViewScroll";
import {
  RemoteHome,
  details,
  driveKind,
  protocols,
  providerName,
  DriveIcon,
} from "./RemoteHome";
import "../styles/remote-connection.css";
import "../styles/remote.css";

type SshAuth = "agent" | "key" | "password";
type CloudService =
  "clouddrive2" | "openlist" | "nutstore" | "nextcloud" | "other";
type Provider =
  | { kind: "baidu" | "alipan"; client_id: string }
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
  | { kind: "ftp"; user: string }
  | { kind: "webdav"; user: string; service: CloudService };
export type Kind = Provider["kind"];
type Method = Kind | "clouddrive2";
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
  kind?: string;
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

const example: Record<Exclude<Kind, "alipan" | "baidu">, string> = {
  minio: "http://minio.example.com:9000",
  s3: "https://s3.us-east-1.amazonaws.com",
  oss: "https://oss-cn-hangzhou.aliyuncs.com",
  smb: "smb://nas.example.com:445",
  sftp: "sftp://server.example.com:22",
  ftp: "ftps://server.example.com:21",
  webdav: "https://cloud.example.com/dav/",
};

const nutstore = "https://dav.jianguoyun.com/dav";
const cloudDrive = "http://127.0.0.1:19798/";

// Modal moves focus to the element with the native autofocus attribute.
function initialFocus(input: HTMLInputElement | null) {
  if (input) input.autofocus = true;
}

function ConnectionEditor({
  profile,
  initial,
  close,
  saved,
}: {
  profile: Profile | null;
  initial: Kind;
  close: () => void;
  saved: (profile: Profile) => void;
}) {
  const old = profile?.config;
  const p = old?.provider;
  const [method, setMethod] = useState<Method>(
    p?.kind === "webdav" && p.service === "clouddrive2"
      ? "clouddrive2"
      : (p?.kind ?? (initial === "alipan" ? "clouddrive2" : initial)),
  );
  const localDrive = method === "clouddrive2";
  const selected = localDrive ? "alipan" : method;
  const kind = localDrive ? "webdav" : method;
  const [cloud, setCloud] = useState<CloudService>(
    p?.kind === "webdav" ? p.service : "openlist",
  );
  const [label, setLabel] = useState(
    old?.label ?? (localDrive ? t("阿里云盘") : ""),
  );
  const [endpoint, setEndpoint] = useState(
    old?.endpoint ?? (localDrive ? cloudDrive + "dav" : ""),
  );
  const [root, setRoot] = useState(old?.root ?? "");
  const [share, setShare] = useState(p?.kind === "smb" ? p.share : "");
  const [bucket, setBucket] = useState(p && "bucket" in p ? p.bucket : "");
  const [region, setRegion] = useState(
    p && "region" in p ? p.region : kind === "oss" ? "cn-hangzhou" : "",
  );
  const [virtualHost, setVirtualHost] = useState(
    p?.kind === "s3" && p.virtual_host,
  );
  const [user, setUser] = useState(
    p ? ("user" in p ? p.user : "access_key" in p ? p.access_key : "") : "",
  );
  const [auth, setAuth] = useState<SshAuth>(
    p?.kind === "sftp" ? p.auth : "agent",
  );
  const [keyFile, setKeyFile] = useState(p?.kind === "sftp" ? p.key_file : "");
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [remember, setRemember] = useState(profile?.remember ?? false);
  const [readOnly, setReadOnly] = useState(old?.read_only ?? localDrive);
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
  const login = kind === "minio" || kind === "smb" || kind === "webdav";
  const hasSecret = kind !== "sftp" || auth !== "agent";
  const needsSecret =
    object ||
    kind === "webdav" ||
    kind === "smb" ||
    (kind === "ftp" && user.trim().toLowerCase() !== "anonymous") ||
    (kind === "sftp" && auth === "password");
  useEffect(() => {
    if (message?.error) errorRef.current?.focus();
  }, [message]);

  function clearCredentials() {
    setSecret("");
    setToken("");
    setReveal(false);
  }

  function linkError(text: string) {
    setMessage({ error: true, text });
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

  function changeProtocol(next: Method) {
    setMethod(next);
    setMessage(null);
    setCloud("openlist");
    setEndpoint(next === "clouddrive2" ? cloudDrive + "dav" : "");
    if (next === "clouddrive2") {
      setLabel(t("阿里云盘"));
      setReadOnly(true);
    } else if (localDrive) {
      setLabel("");
      setReadOnly(false);
    }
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

  const picker = (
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
                checked={selected === id}
                disabled={
                  !!profile &&
                  id !== selected &&
                  ([selected, id].includes("alipan") ||
                    [selected, id].includes("baidu"))
                }
                onChange={() =>
                  changeProtocol(id === "alipan" ? "clouddrive2" : id)
                }
              />
              <Icon size={16} aria-hidden />
              {id === "s3" ? t("S3 兼容") : t(providerName[id])}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
  const methodPicker = !profile && selected === "alipan" && (
    <Field label={t("连接方式")}>
      <Select
        value={method}
        onChange={(e) =>
          changeProtocol(e.target.value === "alipan" ? "alipan" : "clouddrive2")
        }
      >
        <option value="clouddrive2">CloudDrive2 · WebDAV</option>
        <option value="alipan">{t("开发者应用直连")}</option>
      </Select>
    </Field>
  );
  if (kind === "alipan" || kind === "baidu")
    return (
      <CloudLogin
        key={kind}
        kind={kind}
        picker={picker}
        methodPicker={methodPicker}
        profile={profile}
        saved={saved}
        close={close}
      />
    );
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
              : kind === "webdav"
                ? {
                    kind,
                    user: user.trim(),
                    service: localDrive ? "clouddrive2" : cloud,
                  }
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
      icon={<Plug size={16} />}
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
          {picker}
          <div
            className={
              localDrive ? "connection-fields cloud-login" : "connection-fields"
            }
          >
            {methodPicker}
            {localDrive ? (
              <div className="cloud-login-help">
                <p>
                  {t(
                    "在 CloudDrive2 添加「阿里云盘 Open」，启用 WebDAV 并允许账号访问。下方填写 CloudDrive2 账号和密码，勿填阿里云盘密码。",
                  )}
                </p>
                <CloudLink url={cloudDrive} onError={linkError}>
                  {t("打开 CloudDrive2")}
                </CloudLink>
                <CloudLink
                  url="https://www.clouddrive2.com/help"
                  onError={linkError}
                >
                  {t("安装指南")}
                </CloudLink>
              </div>
            ) : (
              kind === "webdav" && (
                <Field
                  label={t("云盘服务")}
                  hint={
                    cloud === "openlist"
                      ? t(
                          "先在自己的 OpenList 中授权网盘并开启 WebDAV 本机代理。填写 /dav/ 地址和网关账号密码，勿填网盘密码。",
                        )
                      : cloud === "nutstore"
                        ? t("使用坚果云账号和在「安全选项」中生成的应用密码。")
                        : t(
                            "粘贴服务提供的完整 WebDAV 地址，填写用户名和应用密码。",
                          )
                  }
                >
                  <Select
                    value={cloud}
                    onChange={(e) => {
                      const service = e.target.value as CloudService;
                      setCloud(service);
                      setEndpoint(service === "nutstore" ? nutstore : "");
                      setRoot("");
                      setUser("");
                      clearCredentials();
                      setRemember(false);
                    }}
                  >
                    <option value="openlist">
                      {t("阿里云盘、百度网盘（OpenList）")}
                    </option>
                    <option value="nutstore">{t("坚果云")}</option>
                    <option value="nextcloud">Nextcloud</option>
                    <option value="other">{t("其他 WebDAV 服务")}</option>
                  </Select>
                </Field>
              )
            )}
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
                  : kind === "webdav" && !localDrive
                    ? t(
                        "请填写完整的 HTTPS WebDAV 地址，勿含凭据或查询参数。本机可用 http://127.0.0.1。",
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
                placeholder={
                  kind === "webdav" && cloud === "nextcloud"
                    ? "https://cloud.example.com/remote.php/dav/files/user/"
                    : example[kind]
                }
                readOnly={
                  localDrive || (kind === "webdav" && cloud === "nutstore")
                }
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
            {!localDrive && /^(ftp|http):\/\//i.test(endpoint) && (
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
                      : kind === "smb" || kind === "webdav"
                        ? t("相对共享目录的路径，留空打开整个共享。")
                        : t("留空使用服务器的登录目录。")
                  }
                >
                  <input
                    value={root}
                    onChange={(e) => setRoot(e.target.value)}
                    placeholder={
                      object || kind === "smb" || kind === "webdav"
                        ? "backups/2026"
                        : "/uploads"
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
  const memory = useViewMemory();
  const profiles = useAsync(() => request<Profile[]>("remote_profiles"), []);
  const [selected, setSelected] = useViewState("remote:selected", "");
  const scrollRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<Profile | Kind>();
  const [pins, setPins] = useViewState<string[]>(
    "remote:pins",
    [],
    (value): value is string[] =>
      Array.isArray(value) && value.every((id) => typeof id === "string"),
  );
  function pin(id: string) {
    setPins((old) =>
      old.includes(id) ? old.filter((p) => p !== id) : [...old, id],
    );
  }
  const connections = profiles.data
    ?.slice()
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)));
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
      setPins((old) => old.filter((id) => id !== item.id));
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
      {profiles.error ? (
        <ErrorState
          error={t(profiles.error)}
          retry={() => void profiles.refresh()}
        />
      ) : !connections ? (
        <Loading />
      ) : !profile ? (
        <RemoteHome
          connections={connections}
          open={setSelected}
          edit={setEditing}
          pins={pins}
          pin={pin}
          loading={profiles.loading}
          refresh={profiles.refresh}
        />
      ) : (
        <div className="remote-layout">
          <nav className="remote-connections" aria-label={t("远程连接")}>
            <div className="remote-connections-head">
              <button
                className="remote-home-link"
                onClick={() => setSelected("")}
                title={t("全部连接")}
              >
                <ArrowLeft size={15} />
                <span>{t("全部连接")}</span>
              </button>
              <IconButton
                label={t("添加连接")}
                onClick={() => setEditing("minio")}
              >
                <Plus size={15} />
              </IconButton>
              <IconButton
                label={t("刷新连接")}
                disabled={profiles.loading}
                onClick={() => void profiles.refresh()}
              >
                <RefreshCw size={14} />
              </IconButton>
            </div>
            {connections.map((item) => (
              <button
                type="button"
                key={item.id}
                className="remote-connection"
                aria-pressed={selected === item.id}
                onClick={() => setSelected(item.id)}
                title={item.config.label + " · " + details(item.config)}
              >
                <DriveIcon kind={driveKind(item.config)} />
                <span>
                  <strong>{item.config.label}</strong>
                  <small>{t(providerName[driveKind(item.config)])}</small>
                </span>
                {item.needs_secret ? (
                  <KeyRound size={14} />
                ) : (
                  pins.includes(item.id) && <Pin size={13} />
                )}
              </button>
            ))}
          </nav>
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
              <IconButton
                label={t(pins.includes(profile.id) ? "取消置顶" : "置顶连接")}
                active={pins.includes(profile.id)}
                aria-pressed={pins.includes(profile.id)}
                onClick={() => pin(profile.id)}
              >
                <Pin size={15} />
              </IconButton>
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
                  {t(
                    "client_id" in profile.config.provider
                      ? "扫码授权"
                      : "输入凭据",
                  )}
                </Button>
              </Empty>
            ) : (
              <RemoteBrowser
                key={`${profile.id}:${profile.revision}`}
                profile={profile}
              />
            )}
          </div>
        </div>
      )}
      {editing !== undefined && (
        <ConnectionEditor
          initial={
            typeof editing === "string" ? editing : editing.config.provider.kind
          }
          profile={typeof editing === "string" ? null : editing}
          close={() => setEditing(undefined)}
          saved={(item) => {
            // Carry folder pins through a login or rename, never across accounts or roots.
            if (
              typeof editing !== "string" &&
              editing.id === item.id &&
              !("client_id" in item.config.provider) &&
              editing.config.endpoint === item.config.endpoint &&
              editing.config.root === item.config.root &&
              JSON.stringify(editing.config.provider) ===
                JSON.stringify(item.config.provider)
            ) {
              memory.set(
                viewKey("remote-place-version", item.id, item.revision),
                memory.get<number>(
                  viewKey("remote-place-version", editing.id, editing.revision),
                ) ?? editing.revision,
              );
            }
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
