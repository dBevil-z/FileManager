import { useMemo, useState, type ReactNode } from "react";
import { request, errorText } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import { isFolder } from "../lib/files";
import type { Entry } from "../types";
import { FilePicker } from "./FilePicker";

type Filter = { name: string; patterns: [number, string][] };
export type PortalRequest = {
  appId: string;
  title: string;
  directory: boolean;
  multiple: boolean;
  save: boolean;
  initial?: string;
  name?: string;
  accept?: string;
  filters?: Filter[];
  filter?: number;
};
export type PortalResult = {
  action: "accept" | "cancel" | "kde";
  paths?: string[];
  filter?: number;
  overwrite?: boolean;
};
export type PortalControls = {
  title: string;
  accept: string;
  fields: ReactNode;
  fallback: () => void;
  name?: string;
  setName: (name: string) => void;
  busy: boolean;
  invalid: boolean;
  filter?: number;
  matches: (entry: Entry) => boolean;
};

// Match application-supplied patterns without building a backtracking regular expression.
function glob(pattern: string, name: string) {
  let p = 0,
    i = 0,
    star = -1,
    retry = 0;
  while (i < name.length) {
    if (pattern[p] === "*") {
      star = p++;
      retry = i;
      continue;
    }
    let match = pattern[p] === "?" || pattern[p] === name[i];
    if (pattern[p] === "[") {
      const end = pattern.indexOf("]", p + 1);
      if (end > p + 1) {
        const group = pattern.slice(p + 1, end);
        const negate = group[0] === "!" || group[0] === "^";
        match = false;
        for (let j = negate ? 1 : 0; j < group.length; j++) {
          if (group[j + 1] === "-" && j + 2 < group.length) {
            match ||= group[j] <= name[i] && name[i] <= group[j + 2];
            j += 2;
          } else match ||= group[j] === name[i];
        }
        match = negate !== match;
        p = end;
      }
    }
    if (match) {
      i++;
      p++;
    } else if (star !== -1) {
      p = star + 1;
      i = ++retry;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}
// The portal backend also supplies exact filename globs from shared-mime-info.
function mime(type: string, entry: Entry) {
  if (type === "*/*") return true;
  if (type === "text/*")
    return ["text", "markdown", "code"].includes(entry.kind);
  if (type.endsWith("/*")) return type === entry.kind + "/*";
  if (type === "image/jpeg")
    return ["jpg", "jpeg", "jpe"].includes(entry.extension);
  if (type === "text/plain")
    return ["txt", "text", "log"].includes(entry.extension);
  return type.split("/")[1] === entry.extension;
}
function matcher(filter?: Filter) {
  if (!filter?.patterns.length) return () => true;
  const extensions = new Set<string>();
  const patterns: ((entry: Entry) => boolean)[] = [];
  for (const [kind, pattern] of filter.patterns) {
    const value = pattern.toLowerCase();
    if (kind === 1) patterns.push((entry) => mime(value, entry));
    else if (/^\*\.[\w+-]+$/.test(value)) extensions.add(value.slice(2));
    else patterns.push((entry) => glob(value, entry.name.toLowerCase()));
  }
  return (entry: Entry) =>
    isFolder(entry) ||
    extensions.has(entry.extension) ||
    patterns.some((matches) => matches(entry));
}

const unsafeText = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
function label(value?: string) {
  return value && !unsafeText.test(value) ? value.slice(0, 128) : "";
}
function validName(name: string) {
  return (
    !!name.trim() &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !unsafeText.test(name) &&
    new TextEncoder().encode(name).length <= 255
  );
}
export function PortalPicker({
  request: options,
  done,
}: {
  request: PortalRequest;
  done: (result: PortalResult) => void;
}) {
  const { confirm, notify } = useApp();
  const { appId, save, directory, multiple, filters } = options;
  const [name, setName] = useState(options.name ?? "");
  const [busy, setBusy] = useState(false);
  const [index, setIndex] = useState(options.filter ?? 0);
  const filter = filters?.length ? (filters[index] ? index : 0) : undefined;
  const matches = useMemo(
    () => matcher(filters?.[filter ?? 0]),
    [filters, filter],
  );
  const invalid = save && !validName(name);
  async function finish(paths: string[]) {
    if (!paths.length) return done({ action: "cancel" });
    if (busy || invalid) return;
    let overwrite = false;
    if (save) {
      if (!paths[0].startsWith("/")) {
        notify(t("请选择普通文件，或使用 KDE 选择器"), true);
        return;
      }
      const path = paths[0].replace(/\/$/, "") + "/" + name;
      setBusy(true);
      try {
        const { exists } = await request<{ exists: boolean }>("path_complete", {
          text: path,
        });
        if (exists) {
          const entry = await request<Entry>("file_info", { path });
          if (isFolder(entry) || entry.is_symlink) {
            notify(t("请选择普通文件，或使用 KDE 选择器"), true);
            return;
          }
          if (!(await confirm(t("替换现有文件？"), path, true))) return;
          overwrite = true;
        }
        paths = [path];
      } catch (e) {
        notify(t(errorText(e)), true);
        return;
      } finally {
        setBusy(false);
      }
    }
    done({
      action: "accept",
      paths,
      filter,
      overwrite: overwrite || undefined,
    });
  }
  const operation = t(save ? "保存" : directory ? "选择文件夹" : "打开");
  return (
    <FilePicker
      initial={options.initial}
      directories={directory && !save}
      filesOnly={!directory || save}
      multiple={multiple && !save}
      done={(paths) => void finish(paths)}
      portal={{
        title: [
          ...new Set(
            [label(appId), operation, label(options.title)].filter(Boolean),
          ),
        ].join(" · "),
        accept: label(options.accept)?.replace(/^_/, "") || operation,
        fallback: () => done({ action: "kde" }),
        name: save ? name : undefined,
        setName,
        busy,
        invalid,
        filter,
        matches,
        fields: (save || filter !== undefined) && (
          <div className="portal-fields">
            {save && (
              <label>
                {t("文件名")}
                <input
                  autoFocus
                  value={name}
                  aria-invalid={invalid}
                  title={invalid ? t("请输入有效的文件名") : name}
                  onFocus={(event) =>
                    event.target.setSelectionRange(
                      0,
                      name.lastIndexOf(".") > 0
                        ? name.lastIndexOf(".")
                        : name.length,
                    )
                  }
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
            )}
            {filter !== undefined && (
              <label>
                {t("文件类型")}
                <select
                  value={filter}
                  onChange={(event) => setIndex(Number(event.target.value))}
                >
                  {filters?.map((item, i) => (
                    <option value={i} key={i}>
                      {label(item.name) || t("文件类型")}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ),
      }}
    />
  );
}
