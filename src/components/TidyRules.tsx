import { useState } from "react";
import {
  ListOrdered,
  ArrowDown,
  ArrowUp,
  Copy,
  FolderOpen,
  Pencil,
  Trash2,
} from "lucide-react";
import { useApp } from "../context";
import { errorText } from "../api";
import { t } from "../i18n";
import { Button, Field, IconButton, Modal } from "./ui";
import type { TidyRule } from "../types";
import { displayPath } from "../lib/files";
import "../styles/operation-dialogs.css";

const newRule = () => ({
  id: crypto.randomUUID(),
  name: "",
  contains: "",
  extension: "",
  destination: "",
  enabled: true,
});
export function TidyRules({
  root,
  close,
  preview,
}: {
  root: string;
  close: () => void;
  preview: (rules: TidyRule[]) => Promise<void>;
}) {
  const app = useApp();
  const rules = app.catalog.tidyRules;
  const [edit, setEdit] = useState<TidyRule | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(update: (old: TidyRule[]) => TidyRule[]) {
    setBusy(true);
    setError("");
    try {
      await app.updateCatalog((catalog) => ({
        ...catalog,
        tidyRules: update(catalog.tidyRules),
      }));
      return true;
    } catch (error) {
      setError(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function reorder(rule: TidyRule, delta: number) {
    void change((old) => {
      const next = [...old];
      const index = next.findIndex((item) => item.id === rule.id);
      if (index >= 0 && next[index + delta])
        [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }
  const enabledCount = rules.filter((rule) => rule.enabled).length;
  const valid =
    !!edit &&
    edit.name.trim() &&
    (edit.contains.trim() || edit.extension.trim().replace(/^\.+/, "")) &&
    edit.destination.trim();
  return (
    <Modal
      wide
      className="operation-dialog"
      icon={<ListOrdered size={16} />}
      title={t("下载整理规则")}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        edit ? (
          <>
            <Button
              disabled={busy}
              onClick={() => {
                setEdit(null);
                setError("");
              }}
            >
              {t("取消")}
            </Button>
            <Button
              tone="primary"
              disabled={busy || !valid}
              onClick={async () => {
                const rule = {
                  ...edit,
                  name: edit.name.trim(),
                  contains: edit.contains.trim(),
                  extension: edit.extension.trim().replace(/^\.+/, ""),
                };
                if (
                  await change((old) =>
                    old.some((item) => item.id === rule.id)
                      ? old.map((item) => (item.id === rule.id ? rule : item))
                      : [...old, rule],
                  )
                )
                  setEdit(null);
              }}
            >
              {t("保存规则")}
            </Button>
          </>
        ) : (
          <>
            <Button disabled={busy} onClick={close}>
              {t("关闭")}
            </Button>
            <Button
              onClick={() => setEdit(newRule())}
              disabled={busy || rules.length >= 50}
            >
              {t("添加规则")}
            </Button>
            <Button
              tone="primary"
              disabled={busy || !enabledCount}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await preview(rules);
                } catch (error) {
                  setError(errorText(error));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("预览匹配文件")}
            </Button>
          </>
        )
      }
    >
      <div className="operation-summary">
        <FolderOpen size={16} />
        <strong>{t("预览目录")}</strong>
        <span className="operation-path flex-1">
          {displayPath(root, app.boot.home)}
        </span>
        <span>
          {t("已启用")} {enabledCount}/{rules.length}
        </span>
      </div>
      <p className="operation-note">
        {t("从上到下使用第一条匹配规则。每次移动前可复核文件和目标。")}
      </p>
      {!edit && (
        <div className="operation-list">
          {!rules.length && (
            <p className="operation-row muted">
              {t("添加第一条规则，按文件名或扩展名整理文件。")}
            </p>
          )}
          {rules.map((rule, index) => (
            <div key={rule.id} className="operation-row">
              <label className="flex-1">
                <input
                  type="checkbox"
                  aria-label={t("启用 {0}", rule.name)}
                  checked={rule.enabled}
                  disabled={busy}
                  onChange={(event) => {
                    const enabled = event.target.checked;
                    void change((old) =>
                      old.map((item) =>
                        item.id === rule.id ? { ...item, enabled } : item,
                      ),
                    );
                  }}
                />{" "}
                {index + 1}. {rule.name}
                <small className="tidy-rule-meta">
                  {[
                    rule.contains,
                    rule.extension && "." + rule.extension,
                    displayPath(rule.destination, app.boot.home),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </label>
              <IconButton
                label={t("上移 {0}", rule.name)}
                disabled={busy || index === 0}
                onClick={() => reorder(rule, -1)}
              >
                <ArrowUp size={14} />
              </IconButton>
              <IconButton
                label={t("下移 {0}", rule.name)}
                disabled={busy || index === rules.length - 1}
                onClick={() => reorder(rule, 1)}
              >
                <ArrowDown size={14} />
              </IconButton>
              <IconButton
                label={t("复制规则 {0}", rule.name)}
                disabled={busy || rules.length >= 50}
                onClick={() =>
                  setEdit({
                    ...rule,
                    id: crypto.randomUUID(),
                    name: t(
                      "{0} 副本",
                      rule.name.slice(0, 94).replace(/[\uD800-\uDBFF]$/, ""),
                    ),
                  })
                }
              >
                <Copy size={14} />
              </IconButton>
              <IconButton
                label={t("编辑 {0}", rule.name)}
                disabled={busy}
                onClick={() => setEdit(rule)}
              >
                <Pencil size={14} />
              </IconButton>
              <IconButton
                label={t("移除 {0}", rule.name)}
                disabled={busy}
                onClick={async () => {
                  if (await app.confirm(t("移除规则"), rule.name)) {
                    await change((old) =>
                      old.filter((item) => item.id !== rule.id),
                    );
                  }
                }}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
      {edit && (
        <div className="workflow-fields operation-rule-edit">
          <Field label={t("规则名称")}>
            <input
              autoFocus
              disabled={busy}
              value={edit.name}
              maxLength={100}
              onChange={(event) =>
                setEdit({ ...edit, name: event.target.value })
              }
            />
          </Field>
          <Field label={t("文件名包含")}>
            <input
              disabled={busy}
              value={edit.contains}
              maxLength={255}
              onChange={(event) =>
                setEdit({ ...edit, contains: event.target.value })
              }
            />
          </Field>
          <Field label={t("扩展名")}>
            <input
              disabled={busy}
              placeholder="pdf"
              value={edit.extension}
              maxLength={32}
              onChange={(event) =>
                setEdit({ ...edit, extension: event.target.value })
              }
            />
          </Field>
          <Field label={t("目标目录")}>
            <div className="archive-destination">
              <input
                disabled={busy}
                value={edit.destination}
                onChange={(event) =>
                  setEdit({ ...edit, destination: event.target.value })
                }
              />
              <Button
                disabled={busy}
                onClick={async () => {
                  const [path] = await app.pickFiles({
                    directories: true,
                    multiple: false,
                    initial: edit.destination || root,
                  });
                  if (path)
                    setEdit((old) => old && { ...old, destination: path });
                }}
              >
                {t("选择文件夹")}
              </Button>
            </div>
          </Field>
          <label className="operation-bar">
            <input
              type="checkbox"
              disabled={busy}
              checked={edit.enabled}
              onChange={(event) =>
                setEdit({ ...edit, enabled: event.target.checked })
              }
            />
            {t("启用此规则")}
          </label>
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {t(error)}
        </p>
      )}
    </Modal>
  );
}
