import { useEffect, useRef, useState } from "react";
import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import { desktop, errorText, native } from "../api";
import { useApp } from "../context";
import { Button, Field, Select, Toggle } from "../components/ui";
import { t } from "../i18n";
import { applySkin, resolveThemeBackground, skins } from "../lib/themes";
import { customSkins } from "../lib/theme-packages";
import { keyString, shortcutDefaults, shortcutLabels } from "../lib/shortcuts";
import type { Settings } from "../types";
import "../styles/onboarding.css";

type AvailableApp = { id: string; path: string };
type Draft = Pick<
  Settings,
  | "theme"
  | "skin"
  | "accent"
  | "folderColor"
  | "themeBackground"
  | "themeBackgrounds"
  | "themeBackgroundScope"
  | "terminal"
  | "editor"
  | "showTray"
  | "startAtLogin"
  | "shelfOnDrag"
  | "shelfOnHover"
  | "openShortcut"
  | "shelfShortcut"
  | "shortcuts"
>;

const terminalApps = [
  "konsole",
  "gnome-terminal",
  "kgx",
  "gnome-console",
  "ptyxis",
  "kitty",
  "alacritty",
  "xfce4-terminal",
  "mate-terminal",
  "terminator",
  "tilix",
  "qterminal",
  "foot",
  "xterm",
  "x-terminal-emulator",
];
const editorApps = [
  "code",
  "cursor",
  "zed",
  "idea",
  "webstorm",
  "pycharm",
  "subl",
  "kate",
  "gnome-text-editor",
  "gedit",
  "mousepad",
  "xed",
  "pluma",
];

export function Onboarding({
  onComplete,
  close,
}: {
  onComplete?: () => void;
  close?: () => void;
}) {
  const app = useApp();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [apps, setApps] = useState<AvailableApp[]>([]);
  const [shelfAutoSupported, setShelfAutoSupported] = useState(true);
  const [draft, setDraft] = useState<Draft>(() => ({
    theme: app.settings.theme,
    skin: app.settings.skin,
    accent: app.settings.accent,
    folderColor: app.settings.folderColor,
    themeBackground: app.settings.themeBackground,
    themeBackgrounds: app.settings.themeBackgrounds,
    themeBackgroundScope: app.settings.themeBackgroundScope,
    terminal: app.settings.terminal,
    editor: app.settings.editor,
    showTray: app.settings.showTray,
    startAtLogin: app.settings.startAtLogin,
    shelfOnDrag: app.settings.shelfOnDrag,
    shelfOnHover: app.settings.shelfOnHover,
    openShortcut: app.settings.openShortcut,
    shelfShortcut: app.settings.shelfShortcut,
    shortcuts: { ...app.settings.shortcuts },
  }));
  const saved = useRef(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const applyPreview = () => {
      const mode =
        draft.theme === "system"
          ? media.matches
            ? "dark"
            : "light"
          : draft.theme;
      document.documentElement.dataset.theme = mode;
      const skin =
        [...skins, ...customSkins(app.settings.customSkins)].find(
          (value) => value.id === draft.skin,
        ) || skins[1];
      applySkin(
        draft.skin,
        mode,
        draft.accent,
        app.settings.customSkins,
        resolveThemeBackground(
          skin,
          draft.themeBackgrounds,
          draft.themeBackground,
          draft.themeBackgroundScope,
        ),
      );
    };
    applyPreview();
    if (draft.theme === "system")
      media.addEventListener("change", applyPreview);
    return () => {
      media.removeEventListener("change", applyPreview);
      if (saved.current) return;
      const originalMode =
        app.settings.theme === "system"
          ? media.matches
            ? "dark"
            : "light"
          : app.settings.theme;
      document.documentElement.dataset.theme = originalMode;
      const skin =
        [...skins, ...customSkins(app.settings.customSkins)].find(
          (value) => value.id === app.settings.skin,
        ) || skins[1];
      applySkin(
        app.settings.skin,
        originalMode,
        app.settings.accent,
        app.settings.customSkins,
        resolveThemeBackground(
          skin,
          app.settings.themeBackgrounds,
          app.settings.themeBackground,
          app.settings.themeBackgroundScope,
        ),
      );
    };
  }, [
    app.settings.accent,
    app.settings.customSkins,
    app.settings.skin,
    app.settings.themeBackground,
    app.settings.themeBackgrounds,
    app.settings.themeBackgroundScope,
    app.settings.theme,
    draft.accent,
    draft.skin,
    draft.themeBackground,
    draft.themeBackgrounds,
    draft.themeBackgroundScope,
    draft.theme,
  ]);
  useEffect(() => {
    if (!native) return;
    let active = true;
    void desktop<AvailableApp[]>("apps")
      .then((value) => {
        if (active) setApps(Array.isArray(value) ? value : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!native) return;
    void desktop<boolean>("shelf_auto_supported")
      .then((supported) => setShelfAutoSupported(supported !== false))
      .catch(() => {});
  }, []);
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const appIds = (kind: "terminal" | "editor") => {
    const values = kind === "terminal" ? terminalApps : editorApps;
    const selected = draft[kind];
    return selected && !values.includes(selected)
      ? [selected, ...values]
      : values;
  };
  const installed = (id: string) =>
    !apps.length || apps.some((item) => item.id === id);
  const shortcutValue = (id: string) =>
    draft.shortcuts[id] || shortcutDefaults[id];
  const setShortcut = (id: string, value: string) =>
    update("shortcuts", { ...draft.shortcuts, [id]: value });
  const finish = async () => {
    if (saving) return;
    const values = [
      [t("全局打开文件管理器"), draft.openShortcut],
      [t("Drop Shelf 全局快捷键"), draft.shelfShortcut],
      ...Object.entries(shortcutLabels).map(([id, label]) => [
        t(label),
        shortcutValue(id),
      ]),
    ];
    const seen = new Map<string, string>();
    const duplicate = values.find(([label, value]) => {
      const key = value.toLowerCase();
      const previous = seen.get(key);
      if (previous) return previous;
      seen.set(key, label);
      return false;
    });
    if (duplicate) {
      setError(t("这个组合键已分配给 {0}。", duplicate[0]));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await app.updateSettings(draft);
      saved.current = true;
      (onComplete ?? close)?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="onboarding">
      <div className="onboarding-heading">
        <div className="onboarding-mark" aria-hidden="true">
          <Palette size={19} />
        </div>
        <div>
          <h3>{t("设置")}</h3>
          <p>
            {t("外观")} · {t("打开方式")} · {t("桌面与 Drop Shelf")} ·{" "}
            {t("快捷键")}
          </p>
        </div>
        <span className="onboarding-progress">{step + 1} / 4</span>
      </div>
      <div className="onboarding-steps" aria-label={t("设置")}>
        {[t("外观"), t("打开方式"), t("桌面与 Drop Shelf"), t("快捷键")].map(
          (label, index) => (
            <span key={label} className={index <= step ? "active" : ""}>
              {index < step ? <Check size={11} /> : index + 1} {label}
            </span>
          ),
        )}
      </div>
      <div className="onboarding-content">
        {step === 0 && (
          <section
            className="onboarding-section"
            aria-labelledby="onboarding-appearance"
          >
            <h4 id="onboarding-appearance">{t("外观")}</h4>
            <div className="onboarding-mode-options">
              {(
                [
                  ["system", Monitor, t("系统")],
                  ["light", Sun, t("浅色")],
                  ["dark", Moon, t("深色")],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  type="button"
                  key={value}
                  className={draft.theme === value ? "selected" : ""}
                  aria-pressed={draft.theme === value}
                  onClick={() => update("theme", value)}
                >
                  <Icon size={15} /> {label}
                </button>
              ))}
            </div>
            <div className="onboarding-skins">
              {skins.map((skin) => (
                <button
                  type="button"
                  key={skin.id}
                  className={draft.skin === skin.id ? "selected" : ""}
                  aria-pressed={draft.skin === skin.id}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      skin: skin.id,
                      accent: skin.accent,
                      folderColor: skin.folder,
                    }))
                  }
                >
                  <span
                    className="onboarding-skin-preview"
                    style={{
                      background: `linear-gradient(135deg, ${skin.dark[0]}, ${skin.dark[2]})`,
                    }}
                  >
                    <i style={{ background: skin.dark[1] }} />
                    <b style={{ background: skin.accent }} />
                  </span>
                  <strong>{t(skin.name)}</strong>
                  <small>{t(skin.subtitle)}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        {step === 1 && (
          <section
            className="onboarding-section"
            aria-labelledby="onboarding-open"
          >
            <h4 id="onboarding-open">{t("打开方式")}</h4>
            <p className="onboarding-muted">
              {t("打开当前目录，或在项目中启动 Agent。")}
            </p>
            <div className="onboarding-fields">
              {(["terminal", "editor"] as const).map((kind) => (
                <Field
                  key={kind}
                  label={t(kind === "terminal" ? "默认终端" : "默认编辑器")}
                >
                  <Select
                    value={draft[kind]}
                    onChange={(event) => update(kind, event.target.value)}
                  >
                    {appIds(kind).map((id) => (
                      <option key={id} value={id} disabled={!installed(id)}>
                        {id}
                        {!installed(id) ? t(" · 未安装") : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
          </section>
        )}
        {step === 2 && (
          <section
            className="onboarding-section"
            aria-labelledby="onboarding-shelf"
          >
            <h4 id="onboarding-shelf">{t("桌面与 Drop Shelf")}</h4>
            <p className="onboarding-muted">
              {shelfAutoSupported
                ? t(
                    "默认避开 KDE 的 Alt Space。Wayland 下在 FileManager 获得焦点时可用。",
                  )
                : t("Wayland 下在 FileManager 获得焦点时可用。")}
            </p>
            <div className="onboarding-options">
              {(
                [
                  ["showTray", "显示系统托盘"],
                  ["startAtLogin", "登录时启动"],
                  ["shelfOnDrag", "拖动显示 Shelf"],
                  ["shelfOnHover", "顶边触发"],
                ] as const
              ).map(([key, label]) => (
                <div className="onboarding-toggle" key={key}>
                  <span>{t(label)}</span>
                  <Toggle
                    label={t(label)}
                    checked={draft[key]}
                    disabled={
                      !shelfAutoSupported &&
                      (key === "shelfOnDrag" || key === "shelfOnHover")
                    }
                    onChange={(value) => update(key, value)}
                  />
                </div>
              ))}
            </div>
          </section>
        )}
        {step === 3 && (
          <section
            className="onboarding-section"
            aria-labelledby="onboarding-shortcuts"
          >
            <h4 id="onboarding-shortcuts">{t("快捷键")}</h4>
            <p className="onboarding-muted">
              {t("点击输入框，然后按下组合键。")}
            </p>
            <div className="onboarding-shortcuts">
              <ShortcutField
                label={t("全局打开文件管理器")}
                value={draft.openShortcut}
                onChange={(value) => update("openShortcut", value)}
              />
              <ShortcutField
                label={t("Drop Shelf 全局快捷键")}
                value={draft.shelfShortcut}
                onChange={(value) => update("shelfShortcut", value)}
              />
              {Object.entries(shortcutLabels).map(([id, label]) => (
                <ShortcutField
                  key={id}
                  label={t(label)}
                  value={shortcutValue(id)}
                  onChange={(value) => setShortcut(id, value)}
                />
              ))}
            </div>
          </section>
        )}
      </div>
      {error && (
        <p className="onboarding-error" role="alert">
          {error}
        </p>
      )}
      <div className="onboarding-actions">
        {step > 0 && (
          <Button
            disabled={saving}
            onClick={() => setStep((value) => value - 1)}
          >
            {t("返回")}
          </Button>
        )}
        <span />
        {step < 3 ? (
          <Button tone="primary" onClick={() => setStep((value) => value + 1)}>
            {t("继续")}
          </Button>
        ) : (
          <Button
            tone="primary"
            disabled={saving}
            onClick={() => void finish()}
          >
            {saving ? t("正在保存…") : t("保存")}
          </Button>
        )}
      </div>
    </div>
  );
}

function ShortcutField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} hint={t("点击输入框，然后按下组合键。")}>
      <input
        value={value}
        readOnly
        onKeyDown={(event) => {
          if (event.key === "Tab") return;
          event.preventDefault();
          event.stopPropagation();
          const shortcut = keyString(event.nativeEvent);
          if (shortcut) onChange(shortcut);
        }}
      />
    </Field>
  );
}
