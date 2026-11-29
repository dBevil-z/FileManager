import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { useApp } from "../context";
import { errorText } from "../api";
import { t } from "../i18n";
import { Button, Field, IconButton, Modal } from "./ui";
import type { TidyRule } from "../types";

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
  const valid =
    !!edit &&
    edit.name.trim() &&
    (edit.contains.trim() || edit.extension.trim().replace(/^\.+/, "")) &&
    edit.destination.trim();
  return (
    <Modal
      wide
      title={t("下载整理规则")}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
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
            disabled={busy || !rules.some((rule) => rule.enabled)}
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
      }
    >
      <p className="muted">
        {t("预览目录")} {root}
      </p>
      <p className="muted">
        {t("从上到下使用第一条匹配规则。每次移动前可复核文件和目标。")}
      </p>
      <div className="workflow-list">
        {rules.map((rule, index) => (
          <div key={rule.id} className="workflow-row">
            <span>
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
              {rule.name}
              <small className="tidy-rule-meta">
                {[
                  rule.contains,
                  rule.extension && "." + rule.extension,
                  rule.destination,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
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
              label={t("编辑 {0}", rule.name)}
              onClick={() => setEdit(rule)}
            >
              <Pencil size={14} />
            </IconButton>
            <IconButton
              label={t("移除 {0}", rule.name)}
              disabled={busy}
              onClick={async () => {
                if (await app.confirm(t("移除规则"), rule.name)) {
                  if (edit?.id === rule.id) setEdit(null);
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
      {edit && (
        <div className="workflow-fields tidy-rule-edit">
          <Field label={t("规则名称")}>
            <input
              value={edit.name}
              maxLength={100}
              onChange={(event) =>
                setEdit({ ...edit, name: event.target.value })
              }
            />
          </Field>
          <Field label={t("文件名包含")}>
            <input
              value={edit.contains}
              maxLength={255}
              onChange={(event) =>
                setEdit({ ...edit, contains: event.target.value })
              }
            />
          </Field>
          <Field label={t("扩展名")}>
            <input
              placeholder="pdf"
              value={edit.extension}
              maxLength={32}
              onChange={(event) =>
                setEdit({ ...edit, extension: event.target.value })
              }
            />
          </Field>
          <Field label={t("目标目录")}>
            <div className="workflow-inline">
              <input
                value={edit.destination}
                onChange={(event) =>
                  setEdit({ ...edit, destination: event.target.value })
                }
              />
              <Button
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
          <div className="workflow-actions">
            <Button onClick={() => setEdit(null)}>{t("取消")}</Button>
            <Button
              tone="primary"
              disabled={busy || !valid}
              onClick={async () => {
                const rule = {
                  ...edit,
                  name: edit.name.trim(),
                  contains: edit.contains.trim(),
                  extension: edit.extension.trim().replace(/^\.+/, ""),
                  destination: edit.destination.trim(),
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
          </div>
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
