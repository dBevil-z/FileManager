import { builtinBackgrounds, contrast, type Skin } from "./themes";
import { isThemeBackground } from "./theme-background";

export const MAX_CUSTOM_SKINS = 12;
const MAX_THEME_BYTES = 3 * 1024 * 1024;
export const MAX_SETTINGS_BYTES = 8 * 1024 * 1024;

export function isSettingsWithinLimit(value: unknown): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(value)).length <= MAX_SETTINGS_BYTES
  );
}
const fields = [
  "schema_version",
  "name",
  "accent",
  "folder",
  "dark",
  "light",
  "background",
];
const color = (v: unknown): v is string =>
  typeof v === "string" && /^#[\da-f]{6}$/i.test(v);

export function parseTheme(
  text: string,
  id = `custom-${crypto.randomUUID()}`,
): Skin {
  if (new TextEncoder().encode(text).length > MAX_THEME_BYTES)
    throw new Error("主题包最多 3 MiB");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("主题包不是有效的 JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("主题包格式无效");
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some((key) => !fields.includes(key)) ||
    ![1, 2].includes(v.schema_version as number) ||
    typeof v.name !== "string" ||
    !v.name.trim() ||
    v.name.length > 64 ||
    /[\x00-\x1f\x7f]/.test(v.name) ||
    !color(v.accent) ||
    !color(v.folder)
  )
    throw new Error("主题包字段或版本无效");
  for (const mode of ["dark", "light"] as const) {
    const colors = v[mode];
    if (!Array.isArray(colors) || colors.length !== 5 || !colors.every(color))
      throw new Error("主题包需要五级明暗背景颜色");
    const textColor = mode === "dark" ? "#ededf0" : "#26262d";
    const muted = mode === "dark" ? "#bcbcc7" : "#5a5a65";
    if (
      colors.some(
        (bg) => contrast(textColor, bg) < 4.5 || contrast(muted, bg) < 4.5,
      )
    )
      throw new Error("主题背景与文字对比度不足");
  }
  let background = undefined;
  if (v.background !== undefined) {
    if (v.schema_version !== 2 || !isThemeBackground(v.background))
      throw new Error("主题背景字段无效");
    if (
      v.background.kind === "builtin" &&
      !Object.hasOwn(builtinBackgrounds, v.background.id)
    )
      throw new Error("主题背景字段无效");
    background = v.background;
  }
  return {
    id,
    name: v.name.trim(),
    subtitle: "自定义主题",
    accent: v.accent,
    folder: v.folder,
    dark: [...(v.dark as string[])],
    light: [...(v.light as string[])],
    ...(background ? { background } : {}),
  };
}

export function exportTheme(skin: Skin): string {
  return (
    JSON.stringify(
      {
        schema_version: skin.background ? 2 : 1,
        name: skin.name,
        accent: skin.accent,
        folder: skin.folder,
        dark: skin.dark,
        light: skin.light,
        ...(skin.background ? { background: skin.background } : {}),
      },
      null,
      2,
    ) + "\n"
  );
}

export function customSkins(value: unknown): Skin[] {
  if (!Array.isArray(value)) return [];
  const result: Skin[] = [];
  for (const item of value.slice(0, MAX_CUSTOM_SKINS)) {
    if (
      !item ||
      typeof item.id !== "string" ||
      !/^custom-[a-zA-Z0-9-]{1,80}$/.test(item.id) ||
      result.some((v) => v.id === item.id)
    )
      continue;
    try {
      result.push(parseTheme(exportTheme(item), item.id));
    } catch {
      /* Ignore invalid old settings. */
    }
  }
  return result;
}
