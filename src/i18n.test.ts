import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getLocale,
  translate,
  setLanguage,
  t,
  languageOptions,
  languageResources,
} from "./i18n";

describe("localization", () => {
  afterEach(() => setLanguage("zh-CN"));
  it("loads only the chosen catalog and ignores stale switches", async () => {
    vi.resetModules();
    const i18n = await import("./i18n");
    expect(languageOptions.map(({ locale }) => locale)).toEqual([
      "zh-CN",
      "en",
      "ja",
      "de",
      "fr",
      "es",
      "ru",
      "ko",
    ]);
    expect(Object.keys(i18n.languageResources)).toEqual(["zh-CN", "en"]);
    const pending = i18n.setLanguage("ko");
    const newer = i18n.setLanguage("en");
    expect(i18n.t("设置")).toBe("Settings");
    await Promise.all([pending, newer]);
    expect(i18n.getLocale()).toBe("en");
    expect(Object.keys(i18n.languageResources)).toEqual(["zh-CN", "en", "ko"]);
    const cached = i18n.setLanguage("ko");
    expect(i18n.t("设置")).toBe("설정");
    await cached;
  });
  it("falls back to English if an optional catalog cannot be loaded", async () => {
    vi.resetModules();
    vi.doMock("./locales/fr.json", () => {
      throw new Error("Missing language chunk");
    });
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const i18n = await import("./i18n");
      await i18n.setLanguage("fr");
      expect(i18n.getLocale()).toBe("en");
      expect(i18n.t("设置")).toBe("Settings");
      expect(i18n.languageResources.fr).toBeUndefined();
    } finally {
      vi.doUnmock("./locales/fr.json");
      warning.mockRestore();
    }
  });
  it("translates interface text and preserves user supplied names exactly", () => {
    expect(translate("打开 {0}", "en", "设计 {1} $&.md")).toBe(
      "Open 设计 {1} $&.md",
    );
    expect(translate("打开 {0}", "zh-CN", "设计 {1} $&.md")).toBe(
      "打开 设计 {1} $&.md",
    );
  });
  it("switches live and retains whitespace around inline labels", () => {
    setLanguage("en");
    expect(t(" 已选择 ")).toBe(" Selected ");
    setLanguage("zh-CN");
    expect(t("已选择")).toBe("已选择");
  });
  it.each([
    ["zh-CN", "设置"],
    ["en", "Settings"],
    ["ja", "設定"],
    ["de", "Einstellungen"],
    ["fr", "Paramètres"],
    ["es", "Ajustes"],
    ["ru", "Настройки"],
    ["ko", "설정"],
  ])(
    "uses the selected catalog and locale for %s",
    async (language, settings) => {
      await setLanguage(language);
      const { name, messages, complete } = languageResources[language];
      expect(complete).toBe(true);
      expect(languageOptions.find(({ locale }) => locale === language)).toEqual(
        {
          locale: language,
          name,
          label: messages["界面语言"] ?? "界面语言",
        },
      );
      expect(getLocale()).toBe(language);
      expect(t("设置")).toBe(settings);
      expect(t("打开 {0}", "보고서 {1} $&.md")).toContain("보고서 {1} $&.md");
    },
  );
  it("ignores inherited properties in settings and dynamic labels", async () => {
    await setLanguage("ru");
    expect(t("constructor")).toBe("constructor");
    expect(t("   ")).toBe("   ");
    setLanguage("__proto__");
    expect(getLocale()).toBe("zh-CN");
    expect(t("设置")).toBe("设置");
  });
});
