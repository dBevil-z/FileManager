import { useState } from "react";
import { request, errorText } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import { Button, Field, Modal, Select } from "./ui";

const templates = [
  { id: "txt", label: "纯文本", name: "untitled.txt", text: "" },
  { id: "md", label: "Markdown", name: "untitled.md", text: "# " },
  { id: "json", label: "JSON", name: "untitled.json", text: "{}\n" },
  { id: "csv", label: "CSV", name: "untitled.csv", text: "" },
];

export function NewFileDialog({
  directory,
  close,
  created,
}: {
  directory: string;
  close: () => void;
  created: (entry: Entry) => void;
}) {
  const app = useApp();
  const [template, setTemplate] = useState(templates[0]);
  const [name, setName] = useState(template.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid =
    !!name.trim() && name !== "." && name !== ".." && !/[\/\0]/.test(name);
  async function create() {
    if (busy || !valid) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ entry: Entry }>("create_text", {
        directory,
        name,
        text: template.text,
      });
      app.refreshAll();
      close();
      created(result.entry);
      app.notify(t("文件已创建，可通过撤销移除。"));
    } catch (error) {
      setError(t(errorText(error)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t("新建文件")}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            tone="primary"
            disabled={busy || !valid}
            onClick={() => void create()}
          >
            {t("创建")}
          </Button>
        </>
      }
    >
      <form
        className="workflow-fields"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Field label={t("文件模板")}>
          <Select
            value={template.id}
            disabled={busy}
            onChange={(event) => {
              const next = templates.find(
                (item) => item.id === event.target.value,
              )!;
              setName((value) => (value === template.name ? next.name : value));
              setTemplate(next);
            }}
          >
            {templates.map((item) => (
              <option value={item.id} key={item.id}>
                {t(item.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("文件名")}>
          <input
            autoFocus
            value={name}
            maxLength={255}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
      <p className="muted">{directory}</p>
      <p className="muted">{t("同名文件会保留，请修改文件名后重试。")}</p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </Modal>
  );
}
