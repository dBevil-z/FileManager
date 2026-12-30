import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronRight,
  Copy,
  Database,
  Download,
  Ellipsis,
  Eye,
  Trash2,
} from "lucide-react";
import { RemoteFileIcon } from "../components/FileIcon";
import { IconButton, Menu, type MenuItem } from "../components/ui";
import { useApp } from "../context";
import { t } from "../i18n";
import { formatBytes } from "../lib/files";
import type { RemoteEntry } from "./RemoteStorage";

export type ItemActions = {
  selected: Set<string>;
  toggle: (path: string) => void;
  enter: (path: string) => void;
  preview: (entry: RemoteEntry) => void;
  locked: boolean;
  download: (entry: RemoteEntry) => void;
  remove?: (entry: RemoteEntry) => void;
};

type ItemProps = { entry: RemoteEntry; actions: ItemActions };

export function ItemCheck({ entry, actions }: ItemProps) {
  const selected = actions.selected.has(entry.path);
  return (
    <input
      type="checkbox"
      aria-label={t("选择 {0}", entry.name)}
      checked={selected}
      disabled={!selected && actions.selected.size >= 1000}
      onChange={() => actions.toggle(entry.path)}
    />
  );
}

export function ItemTools({
  entry,
  actions,
  compact = false,
}: ItemProps & { compact?: boolean }) {
  const app = useApp();
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setPoint(undefined);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  const items: MenuItem[] = [];
  if (!entry.is_dir)
    items.push({
      icon: <Eye size={15} />,
      label: compact ? t("预览") : t("预览 {0}", entry.name),
      action: () => actions.preview(entry),
    });
  items.push(
    {
      icon: <Copy size={14} />,
      label: compact ? t("复制相对路径") : t("复制相对路径 {0}", entry.name),
      action: () => void app.saveText(entry.path),
    },
    {
      icon: <Download size={15} />,
      label:
        compact && !entry.is_dir ? t("下载文件") : t("下载 {0}", entry.name),
      disabled: actions.locked,
      action: () => actions.download(entry),
    },
  );
  if (actions.remove)
    items.push({
      icon: <Trash2 size={15} />,
      label: compact ? t("永久删除") : t("删除 {0}", entry.name),
      disabled: actions.locked,
      danger: true,
      action: () => actions.remove?.(entry),
    });
  if (!compact)
    return (
      <div className="remote-row-actions">
        {items.map((item) => (
          <IconButton
            key={item.label}
            label={item.label}
            disabled={item.disabled}
            onClick={item.action}
          >
            {item.icon}
          </IconButton>
        ))}
      </div>
    );
  return (
    <>
      <IconButton
        className="remote-item-tools"
        label={t("操作") + " · " + entry.name}
        aria-haspopup="menu"
        aria-expanded={!!point}
        onClick={(e) => {
          trigger.current = e.currentTarget;
          const box = e.currentTarget.getBoundingClientRect();
          setPoint({ x: box.left, y: box.bottom });
        }}
      >
        <Ellipsis size={16} />
      </IconButton>
      {point &&
        createPortal(
          <Menu
            {...point}
            heading={entry.name}
            items={items}
            autoFocus
            close={close}
          />,
          document.body,
        )}
    </>
  );
}

export function ItemButton({
  entry,
  open,
  large = false,
  bucket = false,
  trail,
  subtitle,
}: {
  entry: RemoteEntry;
  open: () => void;
  large?: boolean;
  bucket?: boolean;
  trail?: boolean;
  subtitle?: string;
}) {
  return (
    <button
      type="button"
      className={large ? "file-item icons" : "remote-entry"}
      title={entry.path}
      aria-label={entry.name}
      aria-current={trail ? "step" : undefined}
      onClick={open}
    >
      {bucket ? (
        <div className="file-visual remote-bucket-symbol">
          <Database size={large ? 46 : 18} strokeWidth={1.6} aria-hidden />
        </div>
      ) : (
        <RemoteFileIcon entry={entry} large={large} />
      )}
      <span className="file-name" dir="auto">
        {entry.name}
      </span>
      {large && <span className="file-subtitle">{subtitle}</span>}
      {!large && trail !== undefined && (entry.is_dir || bucket) && (
        <ChevronRight size={13} aria-hidden />
      )}
    </button>
  );
}

export function RemoteItems({
  rows,
  actions,
  large,
}: {
  rows: RemoteEntry[];
  actions: ItemActions;
  large: boolean;
}) {
  return rows.map((entry) => (
    <div
      key={entry.path}
      className="remote-item"
      data-selected={actions.selected.has(entry.path)}
    >
      <ItemCheck entry={entry} actions={actions} />
      <ItemButton
        entry={entry}
        large={large}
        trail={large ? undefined : false}
        subtitle={
          entry.is_dir
            ? t("文件夹")
            : entry.size === null
              ? "—"
              : formatBytes(entry.size)
        }
        open={() =>
          entry.is_dir ? actions.enter(entry.path) : actions.preview(entry)
        }
      />
      <ItemTools entry={entry} actions={actions} compact />
    </div>
  ));
}
