import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  File,
  FolderOpen,
  Pencil,
  RefreshCw,
  Star,
} from "lucide-react";
import { useApp } from "../context";
import { desktop, errorText, request } from "../api";
import { t } from "../i18n";
import type { Entry } from "../types";
import { displayPath, normalizePath, isFolder } from "../lib/files";
import { addFavourites, removeFavourites } from "../lib/favourites";
import { Breadcrumbs } from "./Breadcrumbs";
import { IconButton } from "./ui";

type Completion = {
  parent: string;
  path: string;
  name: string;
  is_dir: boolean;
};
export function PathBar({
  path,
  onNavigate,
  up,
}: {
  path: string;
  onNavigate: (path: string, file?: string) => void;
  up: () => void;
}) {
  const app = useApp();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(path);
  const [options, setOptions] = useState<Completion[]>([]);
  const [index, setIndex] = useState(-1);
  const saved = app.catalog.favourites.find(
    (p) => normalizePath(p.path, app.boot.home) === path,
  );
  const shortcut = (app.settings.shortcuts.path || "Control+L").replace(
    "Control",
    "Ctrl",
  );
  const pending = useRef(0);
  const edit = () => {
    pending.current++;
    setValue(path);
    setEditing(true);
  };
  useEffect(() => {
    window.addEventListener("filemanager-edit-path", edit);
    return () => {
      pending.current++;
      window.removeEventListener("filemanager-edit-path", edit);
    };
  }, [path]);
  useEffect(() => {
    setIndex(-1);
    setOptions([]);
    if (!editing || !value.trim() || value.startsWith("fileos:bytes:")) return;
    let alive = true;
    const timer = setTimeout(() => {
      void request<{ parent: string; items: Omit<Completion, "parent">[] }>(
        "path_complete",
        { text: value },
      )
        .then((result) => {
          if (alive)
            setOptions(
              (result.items || [])
                .slice(0, 8)
                .map((item) => ({ ...item, parent: result.parent })),
            );
        })
        .catch(() => {});
    }, 120);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [editing, value]);
  function choose(item?: Completion) {
    if (item) {
      if (item.is_dir === false && item.parent)
        onNavigate(item.parent, item.path);
      else onNavigate(item.path);
    } else {
      const match = value
        .trim()
        .match(/^(term|terminal|code|editor|cursor|zed|idea)(?::\s*(.*))?$/i);
      if (match) {
        const alias = match[1].toLowerCase();
        const terminal = alias === "term" || alias === "terminal";
        void desktop(terminal ? "terminal" : "editor", {
          path: match[2] || path,
          app: terminal
            ? app.settings.terminal
            : alias === "editor"
              ? app.settings.editor
              : alias,
        }).catch((e) => app.notify(errorText(e), true));
      } else if (value.trim()) {
        const token = ++pending.current;
        const destination = normalizePath(value, app.boot.home);
        // A pasted file path can be submitted before completion suggestions arrive.
        void request<{ parent: string; entry: Entry }>("reveal_info", {
          path: destination,
        })
          .catch(() => null)
          .then((info) => {
            if (token !== pending.current) return;
            if (info?.entry && !isFolder(info.entry))
              onNavigate(info.parent, info.entry.path);
            else onNavigate(destination);
          });
      }
    }
    setEditing(false);
  }
  return (
    <>
      <IconButton
        label={t("上级目录 (Alt ↑)")}
        disabled={path === "/"}
        onClick={up}
      >
        <ArrowUp size={16} />
      </IconButton>
      <div
        className="path-bar"
        onDoubleClick={() => {
          if (!editing) edit();
        }}
      >
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              choose(
                options[index] ??
                  options.find(
                    (option) => option.path === value && !option.is_dir,
                  ),
              );
            }}
          >
            <FolderOpen size={15} />
            <input
              autoFocus
              aria-label={t("输入路径")}
              role="combobox"
              aria-autocomplete="list"
              aria-controls="address-options"
              aria-expanded={!!options.length}
              aria-activedescendant={
                index >= 0 ? "address-" + index : undefined
              }
              value={value}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setValue(e.target.value)}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                }
                if (!options.length) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setIndex((i) =>
                    e.key === "ArrowDown"
                      ? (i + 1) % options.length
                      : i <= 0
                        ? options.length - 1
                        : i - 1,
                  );
                }
                if (e.key === "Tab" && !e.shiftKey) {
                  const next = options[Math.max(index, 0)];
                  if (
                    next &&
                    next.is_dir !== false &&
                    !next.path.startsWith("fileos:bytes:")
                  ) {
                    e.preventDefault();
                    setValue(next.path + "/");
                  }
                }
              }}
            />
            {options.length > 0 && (
              <div className="path-options" role="listbox" id="address-options">
                {options.map((item, i) => (
                  <button
                    type="button"
                    role="option"
                    id={"address-" + i}
                    key={item.path}
                    tabIndex={-1}
                    aria-selected={index === i}
                    title={displayPath(item.path, "")}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(item)}
                  >
                    {item.is_dir === false ? (
                      <File size={15} />
                    ) : (
                      <FolderOpen size={15} />
                    )}
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
        ) : (
          <>
            <Breadcrumbs
              path={path}
              displayPath={displayPath(path, "")}
              onNavigate={onNavigate}
            />
            <IconButton
              className="path-edit"
              label={t("输入路径") + " (" + shortcut + ")"}
              onClick={edit}
            >
              <Pencil size={13} />
            </IconButton>
            <IconButton
              className="path-star"
              active={!!saved}
              label={saved ? t("移除当前目录收藏") : t("收藏当前目录")}
              onClick={() =>
                saved
                  ? void removeFavourites(app, [saved.id])
                  : void addFavourites(app, [path])
              }
            >
              <Star size={15} fill={saved ? "currentColor" : "none"} />
            </IconButton>
            <IconButton label={t("刷新目录")} onClick={app.refreshAll}>
              <RefreshCw size={14} />
            </IconButton>
          </>
        )}
      </div>
    </>
  );
}
