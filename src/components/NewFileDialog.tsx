import { useState, type ReactElement } from "react";
import {
  type LucideIcon,
  Braces,
  CodeXml,
  FilePlus2,
  FileCode,
  FileCode2,
  FilePenLine,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileType2,
  Hash,
  FolderOpen,
  ListTree,
  PenTool,
  Presentation,
  SquareCode,
  SquareTerminal,
  Table2,
} from "lucide-react";
import { displayPath, formatBytes, kindColors } from "../lib/files";
import { request, errorText } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import type { Entry } from "../types";
import { Button, Field, Modal, Select } from "./ui";
import "../styles/operation-dialogs.css";

function templateIcon(Icon: LucideIcon, color: string) {
  return (
    <Icon
      size={15}
      color={`color-mix(in srgb, ${color} 78%, var(--text))`}
      aria-hidden="true"
    />
  );
}

export const templates: {
  id: string;
  label: string;
  icon: ReactElement;
  name: string;
  text: string;
  office?: boolean;
}[] = [
  {
    id: "txt",
    icon: templateIcon(FileText, "var(--muted)"),
    label: "纯文本",
    name: "untitled.txt",
    text: "",
  },
  {
    id: "docx",
    icon: templateIcon(FilePenLine, kindColors.document),
    label: "Word (.docx)",
    name: "untitled.docx",
    text: "",
    office: true,
  },
  {
    id: "xlsx",
    icon: templateIcon(FileSpreadsheet, kindColors.spreadsheet),
    label: "Excel (.xlsx)",
    name: "untitled.xlsx",
    text: "",
    office: true,
  },
  {
    id: "pptx",
    icon: templateIcon(Presentation, kindColors.presentation),
    label: "PowerPoint (.pptx)",
    name: "untitled.pptx",
    text: "",
    office: true,
  },
  {
    id: "md",
    icon: templateIcon(FileType2, kindColors.markdown),
    label: "Markdown",
    name: "untitled.md",
    text: "# ",
  },
  {
    id: "json",
    icon: templateIcon(Braces, kindColors.code),
    label: "JSON",
    name: "untitled.json",
    text: "{}\n",
  },
  {
    id: "csv",
    icon: templateIcon(Table2, kindColors.spreadsheet),
    label: "CSV",
    name: "untitled.csv",
    text: "",
  },
  {
    id: "html",
    icon: templateIcon(CodeXml, "#e77f54"),
    label: "HTML",
    name: "untitled.html",
    text: '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Untitled</title></head>\n<body>\n</body>\n</html>\n',
  },
  {
    id: "css",
    icon: templateIcon(Hash, kindColors.document),
    label: "CSS",
    name: "untitled.css",
    text: "",
  },
  {
    id: "js",
    icon: templateIcon(FileCode2, "#d8ac37"),
    label: "JavaScript",
    name: "untitled.js",
    text: "",
  },
  {
    id: "ts",
    icon: templateIcon(SquareCode, kindColors.document),
    label: "TypeScript",
    name: "untitled.ts",
    text: "",
  },
  {
    id: "py",
    icon: templateIcon(FileTerminal, "#579bd0"),
    label: "Python",
    name: "untitled.py",
    text: "",
  },
  {
    id: "sh",
    icon: templateIcon(SquareTerminal, kindColors.spreadsheet),
    label: "Shell",
    name: "untitled.sh",
    text: "#!/bin/sh\n",
  },
  {
    id: "yaml",
    icon: templateIcon(ListTree, kindColors.code),
    label: "YAML",
    name: "untitled.yaml",
    text: "",
  },
  {
    id: "xml",
    icon: templateIcon(FileCode, kindColors.presentation),
    label: "XML",
    name: "untitled.xml",
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<root />\n',
  },
  {
    id: "svg",
    icon: templateIcon(PenTool, kindColors.image),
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
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const text = drafts[template.id] ?? template.text;
  const size = new TextEncoder().encode(text).length;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const suffix = "." + template.id;
  const matches = name.toLowerCase().endsWith(suffix);
  const stem = matches ? name.slice(0, -suffix.length) : name;
  const wrongExtension = template.office && !matches;
  const tooLong = new TextEncoder().encode(name).length > 255;
  const valid =
    available.some((item) => item.id === template.id) &&
    !!stem.trim() &&
    !tooLong &&
    size <= 5 * 1024 ** 2 &&
    name !== "." &&
    name !== ".." &&
    !/[\/\0]/.test(name) &&
    !wrongExtension;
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
          ...(template.office ? { template: template.id } : { text }),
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
      className="operation-dialog"
      icon={<FilePlus2 size={16} />}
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
      <div className="operation-summary">
        <FolderOpen size={16} />
        <span className="operation-path">
          {displayPath(directory, app.boot.home)}
        </span>
      </div>
      <form
        className="workflow-fields new-file-fields"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Field label={t("文件名")}>
          <input
            autoFocus
            onFocus={({ currentTarget: input }) => {
              const dot = name.lastIndexOf(".");
              const end = matches ? stem.length : dot > 0 ? dot : name.length;
              input.setSelectionRange(0, end);
              // WebKit may select everything after Tab. Preserve a mouse click or drag.
              requestAnimationFrame(() => {
                if (
                  document.activeElement === input &&
                  input.value === name &&
                  input.selectionStart === 0 &&
                  input.selectionEnd === name.length
                )
                  input.setSelectionRange(0, end);
              });
            }}
            value={name}
            maxLength={255}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
        </Field>
        <Field label={t("文件模板")}>
          <div className="new-file-template">
            {template.icon}
            <Select
              value={template.id}
              disabled={busy || !available.length}
              onChange={(event) => {
                const next = templates.find(
                  (item) => item.id === event.target.value,
                )!;
                if (matches) setName(stem + "." + next.id);
                setError("");
                setTemplate(next);
              }}
            >
              {available.map((item) => (
                <option value={item.id} key={item.id}>
                  {t(item.label)}
                </option>
              ))}
            </Select>
          </div>
        </Field>
      </form>
      {!template.office && available.length > 0 && (
        <div className="operation-draft">
          <div className="operation-bar">
            <strong className="flex-1">{t("初始内容")}</strong>
            <span className="muted">{formatBytes(size)}</span>
            <Button
              disabled={busy || text === template.text}
              onClick={() => {
                setDrafts({ ...drafts, [template.id]: template.text });
                setError("");
              }}
            >
              {t("恢复模板")}
            </Button>
          </div>
          <textarea
            aria-label={t("初始内容")}
            placeholder={t("留空创建空白文件")}
            value={text}
            rows={4}
            spellCheck={false}
            disabled={busy}
            onChange={(event) => {
              setDrafts({ ...drafts, [template.id]: event.target.value });
              setError("");
            }}
          />
        </div>
      )}
      {size > 5 * 1024 ** 2 && (
        <p className="error-text" role="alert">
          {t("文本不能超过 5 MB")}
        </p>
      )}
      {!available.length && (
        <p className="operation-note">{t("请先在设置中启用新建文件模板。")}</p>
      )}
      {tooLong && (
        <p role="alert" className="error-text">
          {t("文件名不能超过 255 字节。")}
        </p>
      )}
      {wrongExtension && (
        <p className="operation-note">
          {t("文件名应以 {0} 结尾。", "." + template.id)}
        </p>
      )}
      <p className="operation-note">
        {t("同名文件会保留，请修改文件名后重试。")}
      </p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </Modal>
  );
}
