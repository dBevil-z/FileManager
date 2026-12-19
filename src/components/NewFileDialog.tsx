import { useState } from "react";
import { request, errorText } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import { Button, Field, Modal, Select } from "./ui";

export const templates: {
  id: string;
  label: string;
  name: string;
  text: string;
  office?: boolean;
}[] = [
  { id: "txt", label: "纯文本", name: "untitled.txt", text: "" },
  {
    id: "docx",
    label: "Word (.docx)",
    name: "untitled.docx",
    text: "",
    office: true,
  },
  {
    id: "xlsx",
    label: "Excel (.xlsx)",
    name: "untitled.xlsx",
    text: "",
    office: true,
  },
  {
    id: "pptx",
    label: "PowerPoint (.pptx)",
    name: "untitled.pptx",
    text: "",
    office: true,
  },
  { id: "md", label: "Markdown", name: "untitled.md", text: "# " },
  { id: "json", label: "JSON", name: "untitled.json", text: "{}\n" },
  { id: "csv", label: "CSV", name: "untitled.csv", text: "" },
  {
    id: "html",
    label: "HTML",
    name: "untitled.html",
    text: '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Untitled</title></head>\n<body>\n</body>\n</html>\n',
  },
  { id: "css", label: "CSS", name: "untitled.css", text: "" },
  { id: "js", label: "JavaScript", name: "untitled.js", text: "" },
  { id: "ts", label: "TypeScript", name: "untitled.ts", text: "" },
  { id: "py", label: "Python", name: "untitled.py", text: "" },
  { id: "sh", label: "Shell", name: "untitled.sh", text: "#!/bin/sh\n" },
  { id: "yaml", label: "YAML", name: "untitled.yaml", text: "" },
  {
    id: "xml",
    label: "XML",
    name: "untitled.xml",
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<root />\n',
  },
  {
    id: "svg",
    label: "SVG",
    name: "untitled.svg",
    text: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>\n',
  },
];

export function NewFileDialog({
  directory,
  initialTemplate = "txt",
  close,
  created,
}: {
  directory: string;
  initialTemplate?: string;
  close: () => void;
  created: (entry: Entry) => void;
}) {
  const app = useApp();
  const available = templates.filter((item) =>
    app.settings.newFileTemplates.includes(item.id),
  );
  const [template, setTemplate] = useState(
    available.find((item) => item.id === initialTemplate) ||
      available[0] ||
      templates[0],
  );
  const [name, setName] = useState(template.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid =
    available.some((item) => item.id === template.id) &&
    !!name.trim() &&
    name !== "." &&
    name !== ".." &&
    !/[\/\0]/.test(name) &&
    (!template.office || name.toLowerCase().endsWith("." + template.id));
  async function create() {
    if (busy || !valid) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ entry: Entry }>(
        template.office ? "create_document" : "create_text",
        {
          directory,
          name,
          ...(template.office
            ? { template: template.id }
            : { text: template.text }),
        },
      );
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
            disabled={busy || !available.length}
            onChange={(event) => {
              const next = templates.find(
                (item) => item.id === event.target.value,
              )!;
              setName((value) => (value === template.name ? next.name : value));
              setTemplate(next);
            }}
          >
            {available.map((item) => (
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
      {template.office && (
        <p className="muted">{t("文件名应以 {0} 结尾。", "." + template.id)}</p>
      )}
      <p className="muted">{t("同名文件会保留，请修改文件名后重试。")}</p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </Modal>
  );
}
