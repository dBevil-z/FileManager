import { Palette } from "lucide-react";
import { useState } from "react";
import { useApp } from "../context";
import { request, errorText } from "../api";
import { t } from "../i18n";
import { Button, Modal } from "../components/ui";
import {
  builtinBackgrounds,
  resolveThemeBackground,
  skins,
  type Skin,
} from "../lib/themes";
import {
  customSkins,
  exportTheme,
  isSettingsWithinLimit,
  MAX_CUSTOM_SKINS,
  parseTheme,
} from "../lib/theme-packages";
import { validateThemeBackground } from "../lib/theme-background";

export function ThemePackages() {
  const app = useApp();
  const [preview, setPreview] = useState<Skin | null>(null);
  const [busy, setBusy] = useState(false);
  const custom = customSkins(app.settings.customSkins);
  const active =
    [...skins, ...custom].find((v) => v.id === app.settings.skin) || skins[1];
  async function importPack() {
    setBusy(true);
    try {
      const [path] = await app.pickFiles({ multiple: false, filesOnly: true });
      if (!path) return;
      const result = await request<{ text: string }>("read_text", { path });
      const skin = parseTheme(result.text);
      if (skin.background) await validateThemeBackground(skin.background);
      setPreview(skin);
    } catch (e) {
      app.notify(t(errorText(e)), true);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!preview) return;
    setBusy(true);
    try {
      await app.updateSettings((value) => {
        const next = {
          ...value,
          customSkins: [...custom, preview],
          skin: preview.id,
          accent: preview.accent,
          folderColor: preview.folder,
          themeBackground:
            value.themeBackgroundScope === "global"
              ? (preview.background ?? null)
              : null,
          themeBackgrounds: {
            ...value.themeBackgrounds,
            [preview.id]: preview.background ?? null,
          },
        };
        if (!isSettingsWithinLimit(next)) throw new Error("本地设置过大");
        return next;
      });
      setPreview(null);
      app.notify(t("主题已导入"));
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      setBusy(false);
    }
  }
  async function exportPack() {
    setBusy(true);
    try {
      const [directory] = await app.pickFiles({
        directories: true,
        multiple: false,
      });
      if (!directory) return;
      const name =
        (active.name.replace(/[\x00-\x1f/\\]/g, "_") || "theme") +
        ".theme.json";
      // Export the current accent/folder overrides as well as the surface palette.
      await request("create_text", {
        directory,
        name,
        text: exportTheme({
          ...active,
          background: (() => {
            const background = resolveThemeBackground(
              active,
              app.settings.themeBackgrounds,
              app.settings.themeBackground,
              app.settings.themeBackgroundScope,
            );
            return background ?? undefined;
          })(),
          accent: /^#[\da-f]{6}$/i.test(app.settings.accent)
            ? app.settings.accent
            : active.accent,
          folder: /^#[\da-f]{6}$/i.test(app.settings.folderColor)
            ? app.settings.folderColor
            : active.folder,
        }),
      });
      app.notify(t("主题已导出"));
    } catch (e) {
      app.notify(t(errorText(e)), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="theme-packages">
      <div className="workflow-actions">
        <Button
          disabled={busy || custom.length >= MAX_CUSTOM_SKINS}
          onClick={() => void importPack()}
        >
          {t("导入主题包")}
        </Button>
        <Button disabled={busy} onClick={() => void exportPack()}>
          {t("导出当前主题")}
        </Button>
        {active.id.startsWith("custom-") && (
          <Button
            disabled={busy}
            onClick={async () => {
              if (!(await app.confirm(t("删除自定义主题"), active.name)))
                return;
              setBusy(true);
              try {
                await app.updateSettings((value) => {
                  const themeBackgrounds = { ...value.themeBackgrounds };
                  delete themeBackgrounds[active.id];
                  return {
                    customSkins: custom.filter((v) => v.id !== active.id),
                    skin: skins[1].id,
                    accent: skins[1].accent,
                    folderColor: skins[1].folder,
                    themeBackground:
                      value.themeBackgroundScope === "global"
                        ? (skins[1].background ?? null)
                        : null,
                    themeBackgrounds,
                  };
                });
              } catch (e) {
                app.notify(errorText(e), true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("删除自定义主题")}
          </Button>
        )}
      </div>
      <p className="muted">
        {t("支持 JSON 颜色与图片主题包，最多 3 MiB、12 个自定义主题。")}
      </p>
      {preview && (
        <Modal
          icon={<Palette size={16} />}
          wide
          title={t("预览主题包")}
          onClose={() => {
            if (!busy) setPreview(null);
          }}
          footer={
            <>
              <Button disabled={busy} onClick={() => setPreview(null)}>
                {t("取消")}
              </Button>
              <Button
                disabled={busy || custom.length >= MAX_CUSTOM_SKINS}
                tone="primary"
                onClick={() => void save()}
              >
                {t("导入并应用")}
              </Button>
            </>
          }
        >
          <h3>{preview.name}</h3>
          <div className="theme-preview-grid">
            {(["light", "dark"] as const).map((mode) => (
              <div
                key={mode}
                style={{
                  background: preview[mode][0],
                  backgroundImage:
                    preview.background?.kind === "image"
                      ? `linear-gradient(#ffffff22, #ffffff22), url("${preview.background.dataUrl}")`
                      : preview.background?.kind === "builtin"
                        ? `linear-gradient(#ffffff22, #ffffff22), url("${builtinBackgrounds[preview.background.id]?.[mode]}")`
                        : undefined,
                  backgroundSize: "cover",
                  color: mode === "dark" ? "#ededf0" : "#26262d",
                  borderRadius: 12,
                  padding: 20,
                }}
              >
                <strong>{t(mode === "dark" ? "深色" : "浅色")}</strong>
                <div className="theme-preview-swatches">
                  {preview[mode].map((bg, i) => (
                    <span key={i} style={{ background: bg }} title={bg}>
                      Aa
                    </span>
                  ))}
                </div>
                <p style={{ color: preview.accent }}>● {t("强调色")}</p>
                <p style={{ color: preview.folder }}>■ {t("文件夹")}</p>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
