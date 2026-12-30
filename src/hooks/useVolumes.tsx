import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  HardDrive,
  LoaderCircle,
  Power,
  Smartphone,
  Unplug,
  Usb,
} from "lucide-react";
import { errorText, request } from "../api";
import { IconButton, type MenuItem } from "../components/ui";
import { useApp } from "../context";
import { t } from "../i18n";
import { useAsync } from "./useAsync";
import { volumeName, type SystemVolume } from "../lib/system-info";
import type { Place } from "../types";

type Volume = SystemVolume & {
  device?: {
    id: string;
    can_remove: boolean;
    size?: number;
  };
};
export type VolumeRow = Place & { volume: Volume };

export const volumeGroups = [
  { id: "devices", title: "本机存储", icon: HardDrive },
  { id: "external", title: "外接存储", icon: Usb },
  { id: "phone", title: "手机与便携设备", icon: Smartphone },
] as const;

let pending: Promise<Volume[]> | undefined;
function listVolumes() {
  return (pending ??= request<Volume[]>("mounts", { devices: true }).finally(
    () => {
      pending = undefined;
    },
  ));
}

export function useVolumes(enabled = true) {
  const app = useApp();
  const state = useAsync(
    () => (enabled ? listVolumes() : Promise.resolve([])),
    [enabled, app.refresh],
  );
  const [busy, setBusy] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const update = () => {
      if (!document.hidden && !busy) void state.refresh();
    };
    window.addEventListener("focus", update);
    const timer = window.setInterval(update, 10000);
    return () => {
      window.removeEventListener("focus", update);
      window.clearInterval(timer);
    };
  }, [enabled, busy, state.refresh]);

  const rows: VolumeRow[] = (state.error ? [] : (state.data ?? [])).map(
    (volume, i) => ({
      id: volume.device?.id ?? volume.path!,
      name: volumeName(volume, i, false),
      path: volume.path ?? "",
      volume,
    }),
  );

  function actions(p: VolumeRow): MenuItem[] {
    if (!p.volume.device) return [];
    function item(
      action: "mount" | "unmount" | "remove",
      label: string,
      icon: React.ReactNode,
    ) {
      return {
        label,
        icon:
          busy === p.id ? <LoaderCircle className="spin" size={14} /> : icon,
        disabled: !!busy,
        action: async () => {
          if (busy) return;
          if (
            action !== "mount" &&
            !(await app.confirm(
              label,
              t("请先关闭设备上的文件，等待传输完成。"),
            ))
          )
            return;
          setBusy(p.id);
          try {
            const result = await request<{ remove_error?: string } | null>(
              "device_action",
              {
                id: p.id,
                path: p.volume.path,
                action,
              },
            );
            if (p.path) app.volumeUnmounted(p.path);
            if (result?.remove_error)
              app.notify(
                t("已卸载，但安全移除失败。{0}", t(result.remove_error)),
                true,
              );
            else app.notify(t("已完成") + " · " + label);
          } catch (error) {
            app.notify(t(errorText(error)), true);
          } finally {
            setBusy("");
            pending = undefined;
            app.refreshAll();
          }
        },
      };
    }
    const items = [
      p.path
        ? item("unmount", t("卸载卷 {0}", p.name), <Unplug size={15} />)
        : item("mount", t("挂载 {0}", p.name), <ArrowDownToLine size={15} />),
    ];
    if (p.volume.device.can_remove)
      items.push(
        item("remove", t("安全移除 {0}", p.name), <Power size={15} />),
      );
    return items;
  }

  function controls(p: VolumeRow, compact = false) {
    const items = actions(p);
    return (compact && items.length > 1 ? [items[p.path ? 1 : 0]] : items).map(
      (item) => (
        <IconButton
          key={item.label}
          label={item.label}
          disabled={item.disabled}
          onClick={item.action}
        >
          {item.icon}
        </IconButton>
      ),
    );
  }

  return { ...state, rows, actions, controls, busy };
}
