import { useId, useState } from "react";
import {
  Database,
  Eye,
  EyeOff,
  HardDrive,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  ServerCog,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import { desktop, errorText, native } from "../api";
import {
  Badge,
  Button,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Modal,
  Toggle,
} from "../components/ui";
import { useApp } from "../context";
import { useAsync } from "../hooks/useAsync";
import { t } from "../i18n";
import { formatBytes, shortDate } from "../lib/files";
import type { Profile } from "./RemoteStorage";
import "../styles/nas.css";
import "../styles/transfer-dialogs.css";

type Account = {
  sid?: string;
  user: string;
  admin: boolean;
  enabled: boolean;
  readOnly: boolean;
};
type Status = {
  volumes: {
    name: string;
    role: "data" | "parity";
    total: number;
    available: number;
  }[];
  array: {
    name: string;
    lastSync: number | null;
    lastScrub: number | null;
    needsSync: boolean | null;
    scrubFailed: boolean;
    parityBytes: number;
  };
  accounts: Account[];
};

export function NasManagement({ profile }: { profile: Profile }) {
  const [open, setOpen] = useState(false);
  if (!native) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <ServerCog size={15} aria-hidden />
        {t("NAS 管理")}
      </Button>
      {open && <NasPanel profile={profile} close={() => setOpen(false)} />}
    </>
  );
}

function NasPanel({ profile, close }: { profile: Profile; close: () => void }) {
  const app = useApp();
  const run = (command: Record<string, unknown>) =>
    desktop<Status>("manage_nas", {
      id: profile.id,
      revision: profile.revision,
      command,
    });
  const status = useAsync(() => run({ action: "status" }), []);
  const [editing, edit] = useState<Account | null>();
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const readOnly = profile.config.read_only;
  const busy = status.loading || !!pending;
  const data = status.data;
  const array = data?.array;
  const accounts =
    data?.accounts.filter(({ user }) =>
      user.toLowerCase().includes(filter.trim().toLowerCase()),
    ) || [];

  async function change(command: Record<string, unknown>, message: string) {
    if (readOnly || busy) return;
    setPending(message);
    setError("");
    try {
      status.setData(await run(command));
      edit(undefined);
      if (command.action === "create") setFilter("");
      app.notify(t("NAS 管理操作已完成"));
    } catch (e) {
      setError(t(errorText(e)));
      await status.refresh();
    } finally {
      setPending("");
    }
  }

  async function remove({ user, sid }: Account) {
    if (
      await app.confirm(
        t("删除 NAS 账号"),
        t("删除账号「{0}」？共享文件会保留。", user),
        true,
      )
    )
      await change(
        { action: "delete", user, expectedSid: sid },
        t("正在删除账号…"),
      );
  }

  async function sync() {
    if (
      await app.confirm(
        t("同步校验"),
        t(
          "将按共享目录的当前内容更新校验数据，包括文件的修改和删除。同步期间请暂停写入。",
        ),
      )
    )
      await change({ action: "sync" }, t("正在同步校验…"));
  }

  return (
    <>
      <Modal
        className="nas-panel"
        icon={<ServerCog size={16} />}
        title={t("NAS 管理 · {0}", profile.config.label)}
        onClose={() => !pending && close()}
        footer={
          editing === undefined && error ? (
            <p role="alert" className="danger-text">
              {error}
            </p>
          ) : undefined
        }
      >
        {status.error ? (
          <ErrorState error={t(status.error)} retry={status.refresh} />
        ) : !data || !array ? (
          <Loading />
        ) : (
          <>
            <div className="nas-row">
              <h3>{t("磁盘与阵列")}</h3>
              <Badge>{array.name}</Badge>
              {readOnly && <Badge>{t("只读")}</Badge>}
              {editing === undefined && pending && (
                <span role="status" className="nas-row">
                  <LoaderCircle className="spin" size={15} />
                  {pending}
                </span>
              )}
              <IconButton
                className="nas-refresh"
                label={t("刷新 NAS 状态")}
                disabled={busy}
                onClick={() => {
                  setError("");
                  void status.refresh();
                }}
              >
                <RefreshCw className={status.loading ? "spin" : ""} size={15} />
              </IconButton>
            </div>
            <div className="nas-volumes">
              {data.volumes.map(({ name, role, total, available }) => (
                <div key={role + name}>
                  <div className="nas-row">
                    {role === "data" ? (
                      <HardDrive size={17} aria-hidden />
                    ) : (
                      <Database size={16} aria-hidden />
                    )}
                    <strong>{t(role === "data" ? "数据卷" : "校验卷")}</strong>
                    <span className="muted">{name}</span>
                    {total > 0 && (
                      <strong className="nas-percent">
                        {Math.round(((total - available) * 100) / total)}%
                      </strong>
                    )}
                  </div>
                  <progress
                    value={total - available}
                    max={total || 1}
                    aria-label={t("磁盘使用率") + " " + name}
                  />
                  <div className="nas-row nas-capacity">
                    <span>
                      {t(
                        "已用 {0} / {1}",
                        formatBytes(total - available),
                        formatBytes(total),
                      )}
                    </span>
                    <span className="muted">
                      {t("可用 {0}", formatBytes(available))}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <p className="nas-note">
              {t("本机两个卷共享磁盘空间，无法防止整盘故障。")}
            </p>
            <div className="nas-row nas-parity">
              <div className="flex-1">
                <strong
                  className={
                    array.needsSync === null || array.scrubFailed
                      ? "danger-text"
                      : ""
                  }
                >
                  {array.needsSync === null
                    ? t("阵列状态不可用")
                    : array.scrubFailed
                      ? t("上次巡检失败，请检查阵列")
                      : array.needsSync || !array.lastSync
                        ? t("待同步校验")
                        : t("校验数据 {0}", formatBytes(array.parityBytes))}
                </strong>
                <p className="nas-note">
                  {t(
                    "上次成功同步 {0} · 巡检 {1}",
                    array.lastSync ? shortDate(array.lastSync) : "—",
                    array.lastScrub ? shortDate(array.lastScrub) : "—",
                  )}
                </p>
              </div>
              {!readOnly && (
                <>
                  <Button
                    disabled={
                      busy ||
                      !array.lastSync ||
                      array.needsSync !== false ||
                      !array.parityBytes
                    }
                    onClick={() =>
                      void change({ action: "scrub" }, t("正在巡检…"))
                    }
                  >
                    <ShieldCheck size={15} aria-hidden />
                    {t("全量巡检")}
                  </Button>
                  <Button
                    disabled={busy || array.needsSync === null}
                    tone={
                      array.needsSync || !array.lastSync ? "primary" : "normal"
                    }
                    onClick={sync}
                  >
                    {t("同步校验")}
                  </Button>
                </>
              )}
            </div>
            <div className="nas-row nas-accounts">
              <h3>
                {t("设备账号")}{" "}
                <span className="muted">
                  {accounts.length} / {data.accounts.length}
                </span>
              </h3>
              <input
                type="search"
                aria-label={t("筛选账号")}
                placeholder={t("筛选账号")}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
              {!readOnly && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    edit(null);
                  }}
                >
                  <Plus size={15} aria-hidden />
                  {t("添加账号")}
                </Button>
              )}
            </div>
            {filter && !accounts.length && (
              <p role="status" className="muted">
                {t("没有匹配的项目")}
              </p>
            )}
            {accounts.map((account) => (
              <div className="nas-row nas-account" key={account.user}>
                <UserRound size={16} aria-hidden />
                <strong className="flex-1">{account.user}</strong>
                <Badge>
                  {t(
                    account.admin
                      ? "管理员"
                      : account.readOnly
                        ? "只读"
                        : "读写",
                  )}
                </Badge>
                <span className={account.enabled ? "nas-enabled" : "muted"}>
                  {t(account.enabled ? "已启用" : "已停用")}
                </span>
                {!readOnly && (
                  <div className="nas-buttons">
                    {!account.admin && (
                      <>
                        <IconButton
                          label={t("编辑账号 {0}", account.user)}
                          disabled={busy}
                          onClick={() => {
                            setError("");
                            edit(account);
                          }}
                        >
                          <Pencil size={15} />
                        </IconButton>
                        <IconButton
                          label={t("删除账号 {0}", account.user)}
                          disabled={busy}
                          onClick={() => void remove(account)}
                        >
                          <Trash2 size={15} />
                        </IconButton>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </>
        )}
      </Modal>
      {editing !== undefined && (
        <AccountEditor
          account={editing}
          pending={pending}
          error={error}
          close={() => {
            setError("");
            edit(undefined);
          }}
          save={(command) => change(command, t("正在保存账号…"))}
        />
      )}
    </>
  );
}

function AccountEditor({
  account,
  pending,
  error,
  close,
  save,
}: {
  account: Account | null;
  pending: string;
  error: string;
  close: () => void;
  save: (command: Record<string, unknown>) => void;
}) {
  const form = useId();
  const [reveal, setReveal] = useState(false);
  const [enabled, setEnabled] = useState(account?.enabled ?? true);
  const [readOnly, setReadOnly] = useState(account?.readOnly ?? true);
  return (
    <Modal
      title={t(account ? "编辑 NAS 账号" : "添加 NAS 账号")}
      icon={<UserRound size={16} />}
      onClose={() => !pending && close()}
      footer={
        <>
          <Button disabled={!!pending} onClick={close}>
            {t("取消")}
          </Button>
          <Button tone="primary" type="submit" form={form} disabled={!!pending}>
            {pending || t("保存账号")}
          </Button>
        </>
      }
    >
      <form
        id={form}
        className="nas-editor"
        inert={Boolean(pending)}
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setReveal(false);
          const password = data.get("password");
          save({
            action: account ? "update" : "create",
            user: account?.user ?? data.get("user"),
            ...(account && { expectedSid: account.sid }),
            ...(account?.readOnly !== readOnly && { readOnly }),
            ...(account?.enabled !== enabled && { enabled }),
            ...(password ? { password } : {}),
          });
        }}
      >
        {account ? (
          <div className="nas-row">
            <UserRound size={16} aria-hidden />
            <strong>{account.user}</strong>
          </div>
        ) : (
          <Field
            label={t("账号")}
            hint={t("小写字母开头，可用数字、短横线和下划线，最多 31 位。")}
          >
            <input
              name="user"
              required
              pattern="[a-z][a-z0-9_\-]{0,30}"
              maxLength={31}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        )}
        <Field label={t(account ? "新密码" : "密码")}>
          <div className="connection-password">
            <input
              type={reveal ? "text" : "password"}
              name="password"
              required={!account}
              minLength={8}
              maxLength={127}
              placeholder={t(account ? "留空保留原密码" : "至少 8 个字符")}
              autoComplete="new-password"
              spellCheck={false}
            />
            <IconButton
              label={t(reveal ? "隐藏密码" : "显示密码")}
              onClick={() => setReveal(!reveal)}
            >
              {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
            </IconButton>
          </div>
        </Field>
        <div className="nas-row">
          <div className="flex-1">
            {t("只读访问")}
            <p className="nas-note">
              {t("关闭后可上传、修改和删除共享文件。")}
            </p>
          </div>
          <Toggle
            checked={readOnly}
            onChange={setReadOnly}
            label={t("只读访问")}
          />
        </div>
        <div className="nas-row">
          <span className="flex-1">{t("启用账号")}</span>
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            label={t("启用账号")}
          />
        </div>
        {error && (
          <p role="alert" className="danger-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
