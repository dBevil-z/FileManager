import { t } from "../i18n";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import {
  Archive,
  Copy,
  Layers,
  MinusCircle,
  Plus,
  QrCode,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { desktop, errorText, native, request } from "../api";
import { useAsync } from "../hooks/useAsync";
import type { Entry } from "../types";
import { addShelfFolders } from "../lib/shelf";
import { basename } from "../lib/files";
import {
  startFileDrag,
  webDropPaths,
  nativeDropTarget,
  leaveDropTarget,
  highlightNativeDropTarget,
} from "../lib/drag";
import { FileIcon, GlassFolder } from "../components/FileIcon";
import { Button, IconButton } from "../components/ui";
import { ArchiveDialog } from "../components/ArchiveDialog";
export function Shelf({
  close,
  standalone = false,
}: {
  close: () => void;
  standalone?: boolean;
}) {
  const app = useApp();
  const targets = app.catalog.shelf.length
    ? app.catalog.shelf.slice(0, 9)
    : app.boot.places
        .filter((p) => !["root", "home", "music"].includes(p.id))
        .slice(0, 6)
        .map((p) => p.path);
  const [selected, setSelected] = useState<string[]>([]);
  const [sharing, setSharing] = useState(false);

  const files = useAsync(async () => {
    const results = await Promise.allSettled(
      app.catalog.holding.map((path) => request<Entry>("file_info", { path })),
    );
    return results.map((v, i) => ({
      path: app.catalog.holding[i],
      entry: v.status === "fulfilled" ? v.value : null,
    }));
  }, [app.catalog.holding.join("\0"), app.refresh]);
  const available =
    files.data?.flatMap(({ entry }) => (entry ? [entry] : [])) || [];
  const selection = available.filter((entry) => selected.includes(entry.path));
  const selectedPaths = selection.map((entry) => entry.path);
  const shortcutPaths = selected.length ? selectedPaths : app.catalog.holding;
  async function removeReferences(paths: string[]) {
    const removed = new Set(paths);
    try {
      await app.updateCatalog((v) => ({
        ...v,
        holding: v.holding.filter((p) => !removed.has(p)),
      }));
      setSelected((old) => old.filter((p) => !removed.has(p)));
    } catch {
      /* updateCatalog reports the error. */
    }
  }
  async function shareSelection() {
    if (sharing || !selection.length) return;
    setSharing(true);
    try {
      const session = await request<{ id: string; address: string }>(
        "lan_active_session",
      );
      if (
        !(await app.confirm(
          t("加入扫码共享"),
          t("将以下文件加入 {0} 的共享清单？", session.address) +
            "\n" +
            selection.map((entry) => entry.name).join("\n"),
        ))
      )
        return;
      await request("lan_share", {
        id: session.id,
        add: selectedPaths,
        remove: [],
      });
      app.notify(t("共享清单已更新"));
    } catch (error) {
      app.notify(errorText(error), true);
    } finally {
      setSharing(false);
    }
  }
  const addHolding = (paths: string[]) =>
    app.updateCatalog((v) => ({
      ...v,
      holding: [...new Set([...v.holding, ...paths])],
    }));
  const send = async (destination: string, paths: string[], move = false) => {
    if (paths.length)
      await app.operate(move ? "move" : "copy", paths, destination);
    else {
      if (standalone) {
        await desktop("navigate", { path: destination });
        close();
      } else {
        app.navigate({ type: "folder", path: destination });
        close();
      }
    }
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.isComposing ||
        e.repeat ||
        (e.key !== "Escape" &&
          (e.target as HTMLElement).closest(
            "input:not([type=checkbox]),textarea",
          )) ||
        document.querySelector(".modal")
      )
        return;
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      if (/^[1-9]$/.test(e.key) && targets[Number(e.key) - 1]) {
        e.preventDefault();
        void send(targets[Number(e.key) - 1], shortcutPaths, e.altKey);
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [targets.join("\0"), shortcutPaths.join("\0"), close, send]);
  useEffect(() => {
    if (!native || !standalone) return;
    let off: (() => void) | undefined;
    let alive = true;
    void (async () => {
      const win = getCurrentWindow();
      const scale = await win.scaleFactor();
      return win.onDragDropEvent((e) => {
        if (e.payload.type === "leave" || document.querySelector(".modal")) {
          highlightNativeDropTarget(null);
          return;
        }
        const hit = nativeDropTarget(e.payload.position, scale);
        const target = hit?.closest<HTMLElement>("[data-shelf-path]");
        if (e.payload.type !== "drop") {
          highlightNativeDropTarget(target ?? null);
          return;
        }
        highlightNativeDropTarget(null);
        if (!hit?.closest(".shelf-window") || !e.payload.paths.length) return;
        if (target?.dataset.shelfPath)
          void send(target.dataset.shelfPath, e.payload.paths);
        else void addHolding(e.payload.paths);
      });
    })()
      .then((fn) => {
        if (alive) off = fn;
        else fn();
      })
      .catch((e) => app.notify(String(e), true));
    return () => {
      alive = false;
      off?.();
      highlightNativeDropTarget(null);
    };
  }, [standalone, app.catalog.holding.join("\0")]);
  const content = (
    <section className={`shelf-window ${standalone ? "shelf-standalone" : ""}`}>
      <header data-tauri-drag-region>
        <Layers size={17} />
        <h2>Drop Shelf</h2>
        <span>{t("把文件，放到顺手的地方。")}</span>
        <div className="flex-1" />
        <IconButton
          label={t("设置固定目录")}
          disabled={app.catalog.shelf.length >= 9}
          onClick={() => void addShelfFolders(app)}
        >
          <Plus size={15} />
        </IconButton>
        <IconButton label={t("关闭 Shelf")} onClick={close}>
          <X size={16} />
        </IconButton>
      </header>
      <div
        className="shelf-targets"
        style={{
          gridTemplateColumns: `repeat(${Math.min(9, Math.max(1, targets.length))},minmax(0,1fr))`,
        }}
      >
        {targets.map((path, i) => (
          <button
            data-shelf-path={path}
            className="shelf-target"
            title={path}
            key={path}
            onClick={() => void send(path, shortcutPaths)}
            onDragOver={(e) => {
              if (native) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = e.altKey ? "move" : "copy";
              e.currentTarget.classList.add("drop-target");
            }}
            onDragLeave={(e) => {
              if (!native) leaveDropTarget(e);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (native) return;
              e.currentTarget.classList.remove("drop-target");
              const paths = webDropPaths(e);
              if (paths.length) void send(path, paths, e.altKey);
            }}
          >
            <kbd>{i + 1}</kbd>
            <GlassFolder
              name={basename(path)}
              color={app.settings.folderColor}
            />
            <span>
              {app.boot.places.find((p) => p.path === path)?.name ||
                basename(path)}
            </span>
          </button>
        ))}
      </div>
      <div className="shelf-tools">
        <strong>{t("暂存文件")}</strong>
        <span className="badge">{app.catalog.holding.length}</span>
        {!!available.length && (
          <Button
            onClick={() =>
              setSelected(
                selection.length === available.length
                  ? []
                  : available.map((entry) => entry.path),
              )
            }
          >
            {t(selection.length === available.length ? "取消全选" : "全选")}
          </Button>
        )}
        {!!selection.length && (
          <>
            <span>{t("已选择 {0} 项", selection.length)}</span>
            <IconButton
              label={t("复制所选路径")}
              onClick={() => void app.saveText(selectedPaths.join("\n"))}
            >
              <Copy size={15} />
            </IconButton>
            <IconButton
              label={t("移除所选引用")}
              onClick={() => void removeReferences(selectedPaths)}
            >
              <MinusCircle size={15} />
            </IconButton>
            <IconButton
              label={t("压缩所选")}
              onClick={() =>
                app.showModal(
                  <ArchiveDialog
                    mode="compress"
                    entries={selection}
                    directory={
                      app.boot.places.find((place) => place.id === "downloads")
                        ?.path || app.boot.home
                    }
                    close={() => app.showModal(null)}
                  />,
                )
              }
            >
              <Archive size={15} />
            </IconButton>
            <IconButton
              label={t("加入扫码共享")}
              disabled={
                sharing ||
                selection.some((entry) => entry.is_dir || entry.is_symlink)
              }
              onClick={() => void shareSelection()}
            >
              <QrCode size={15} />
            </IconButton>
          </>
        )}
        <div className="flex-1" />
        {app.catalog.holding.length > 0 && (
          <button
            className="muted"
            onClick={() => void removeReferences(app.catalog.holding)}
          >
            {t("清空引用")}
          </button>
        )}
      </div>
      <div
        className="shelf-holding"
        onDragOver={(e) => {
          e.preventDefault();
          if (native) return;
          e.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (native) return;
          const paths = webDropPaths(e);
          if (paths.length) void addHolding(paths);
        }}
      >
        {files.data?.length ? (
          files.data.map(({ path, entry }) => (
            <div
              className="holding-item"
              key={path}
              draggable
              onDragStart={(e) => {
                if (!entry) {
                  e.preventDefault();
                  return;
                }
                const paths = selectedPaths.includes(path)
                  ? selectedPaths
                  : [path];
                startFileDrag(e, paths, "copy", app.notify);
              }}
              title={path}
            >
              <input
                type="checkbox"
                checked={selected.includes(path) && !!entry}
                disabled={!entry}
                aria-label={t("选择 {0}", entry?.name || basename(path))}
                onChange={(event) =>
                  setSelected((old) =>
                    event.target.checked
                      ? [...old, path]
                      : old.filter((item) => item !== path),
                  )
                }
              />
              {entry ? (
                <FileIcon entry={entry} />
              ) : (
                <Layers size={25} className="muted" />
              )}
              <span>{entry?.name || basename(path)}</span>
              <IconButton
                label={t("移除引用")}
                onClick={() => void removeReferences([path])}
              >
                <X size={10} />
              </IconButton>
            </div>
          ))
        ) : (
          <p>{t("将文件暂存在这里，再拖到其他应用或固定目录。")}</p>
        )}
      </div>
      <footer>
        <span>{t("文件保留在原位置")}</span>
        <div className="flex-1" />
        <span>
          {native
            ? t("1–9 复制到目录 · Alt+1–9 移动 · Esc 关闭")
            : t("1–9 复制到目录 · Alt 拖动移动 · Esc 关闭")}
        </span>
      </footer>
    </section>
  );
  return standalone ? (
    content
  ) : (
    <div
      className="shelf-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {content}
    </div>
  );
}
