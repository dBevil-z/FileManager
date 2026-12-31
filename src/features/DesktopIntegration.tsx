import { useState } from "react";
import {
  Check,
  FileInput,
  FolderOpen,
  FolderSearch,
  Keyboard,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { desktop, errorText } from "../api";
import { Button, ErrorState, Loading } from "../components/ui";
import { useAsync } from "../hooks/useAsync";
import { t } from "../i18n";
import "../styles/desktop-integration.css";

type IntegrationStatus = {
  desktop: "GNOME" | "KDE" | "";
  supported: boolean;
  enabled: boolean;
  folder: boolean;
  reveal: "active" | "queued" | "disabled";
  shortcut: boolean;
  shortcutConflict: boolean;
  chooser: boolean;
};

function integration(operation: "status" | "enable" | "disable" | "takeover") {
  return desktop<IntegrationStatus>("desktop_integration", { operation });
}

export function DesktopIntegration() {
  const { data, setData, loading, error, refresh } = useAsync(
    () => integration("status"),
    [],
  );
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  if (!data)
    return error ? <ErrorState error={error} retry={refresh} /> : <Loading />;

  const {
    desktop,
    enabled,
    supported,
    folder,
    reveal,
    shortcut,
    shortcutConflict,
    chooser,
  } = data;
  const busy = saving || loading;
  const rows = [
    { icon: FolderOpen, title: t("打开文件夹"), active: folder },
    {
      icon: FolderSearch,
      title: t("在文件夹中显示"),
      active: reveal === "active",
      queued: reveal === "queued",
      description:
        reveal === "queued" &&
        desktop &&
        t(
          "关闭所有 {0} 窗口或重新登录后，点击刷新以接管文件定位。",
          desktop === "GNOME" ? "Nautilus" : "Dolphin",
        ),
    },
    {
      icon: Keyboard,
      title: "Win+E",
      active: shortcut,
      description:
        shortcutConflict &&
        !shortcut &&
        t("Win+E 已被占用。保留原快捷键，其他功能不受影响。"),
    },
    {
      icon: FileInput,
      title: t("系统文件选择器"),
      active: chooser,
      description: t(
        "支持通过系统窗口打开、保存和上传文件。应用自带的选择窗口保持不变。",
      ),
    },
  ];
  async function change() {
    setSaving(true);
    setFailure("");
    try {
      setData(await integration(enabled ? "disable" : "enable"));
    } catch (e) {
      setFailure(errorText(e));
      await refresh();
    } finally {
      setSaving(false);
    }
  }
  async function takeover() {
    setSaving(true);
    setFailure("");
    try {
      setData(await integration("takeover"));
    } catch (e) {
      setFailure(errorText(e));
      await refresh();
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="desktop-integration" aria-busy={busy}>
      <div className="setting-row">
        <div className="setting-copy">
          <strong>
            FileManager · {desktop && `${desktop} · `}
            {t("当前用户")}
          </strong>
          <p>
            {supported || enabled
              ? t("切换时会重启桌面 Portal 服务。可随时恢复切换前的设置。")
              : desktop
                ? t(
                    "请检查 FileManager 的桌面入口是否指向当前版本，并确认已安装 {0} 的文件选择器 Portal 组件。",
                    desktop,
                  )
                : t("请在 GNOME 或 KDE 桌面中使用一键替换。")}
          </p>
        </div>
        <Button
          disabled={busy}
          onClick={() => {
            setFailure("");
            void refresh();
          }}
        >
          <RefreshCw size={13} className={loading ? "spin" : ""} />
          {t("刷新")}
        </Button>
        <Button
          tone={enabled ? "normal" : "primary"}
          disabled={busy || !!error || (!supported && !enabled)}
          onClick={change}
        >
          {enabled && <RotateCcw size={13} />}
          {saving ? t("正在处理…") : enabled ? t("恢复原设置") : t("一键替换")}
        </Button>
      </div>
      {(failure || error) && (
        <div className="inline-warning" role="alert">
          {failure || error}
        </div>
      )}
      <div aria-live="polite">
        {rows.map(({ icon: Icon, title, active, queued, description }) => (
          <div key={title} className="setting-row">
            <Icon size={16} aria-hidden />
            <div className="setting-copy">
              <strong>{title}</strong>
              {description && <p>{description}</p>}
              {queued && (
                <Button disabled={busy} onClick={takeover}>
                  {t("停用现有文件管理器并接管")}
                </Button>
              )}
            </div>
            <span className="badge" data-active={active}>
              {active && <Check size={12} aria-hidden />}
              {active ? "FileManager" : queued ? t("等待中") : t("未启用")}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
