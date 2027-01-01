import { customSkins } from "./theme-packages";

export type ThemeBackground =
  | { kind: "builtin"; id: string }
  | { kind: "image"; dataUrl: string; opacity?: number; blur?: number };

export function resolveThemeBackground(
  skin: Skin,
  overrides?: Record<string, ThemeBackground | null>,
  legacy?: ThemeBackground | null,
  scope: "theme" | "global" = "theme",
): ThemeBackground | null {
  if (scope === "global") return legacy ?? null;
  if (overrides && Object.hasOwn(overrides, skin.id))
    return overrides[skin.id] ?? null;
  return legacy === undefined ? (skin.background ?? null) : legacy;
}

function backgroundSvg(colors: [string, string, string]) {
  const [a, b, c] = colors;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient><filter id="b"><feGaussianBlur stdDeviation="42"/></filter></defs><rect width="1200" height="800" fill="url(#g)"/><circle cx="180" cy="160" r="190" fill="#fff" opacity=".18" filter="url(#b)"/><circle cx="1010" cy="620" r="260" fill="#fff" opacity=".13" filter="url(#b)"/></svg>`,
  )}`;
}

export const builtinBackgrounds: Record<
  string,
  { light: string; dark: string }
> = {
  mist: {
    light: backgroundSvg(["#dcecf2", "#f7fbfc", "#c6dce5"]),
    dark: backgroundSvg(["#243b46", "#18272f", "#3d5964"]),
  },
  paper: {
    light: backgroundSvg(["#f5e9d7", "#fffaf2", "#ead7bb"]),
    dark: backgroundSvg(["#493b2d", "#28221d", "#66513b"]),
  },
  tundra: {
    light: backgroundSvg(["#dcebe0", "#f8fcf7", "#c4ddcf"]),
    dark: backgroundSvg(["#294338", "#1c2b25", "#496655"]),
  },
  nightsea: {
    light: backgroundSvg(["#d9e3f3", "#f8fbff", "#bdcfe9"]),
    dark: backgroundSvg(["#283b60", "#18243e", "#4a6590"]),
  },
};

export type Skin = {
  id: string;
  name: string;
  subtitle: string;
  accent: string;
  folder: string;
  dark: string[];
  light: string[];
  background?: ThemeBackground;
};
export const skins: Skin[] = [
  {
    id: "iris",
    name: "鸢尾紫",
    subtitle: "柔和 · 经典",
    accent: "#8b73ef",
    folder: "#8870ed",
    dark: ["#1e1c24", "#27232f", "#2d2935", "#35303f", "#40394c"],
    light: ["#fefcff", "#f0ecf6", "#f7f3fb", "#ece6f3", "#e1d9ea"],
  },
  {
    id: "graphite",
    name: "石墨",
    subtitle: "克制 · 专注",
    accent: "#9099b8",
    folder: "#8b94b5",
    dark: ["#1e1e21", "#26262a", "#29292e", "#303036", "#393940"],
    light: ["#ffffff", "#ececee", "#f5f5f7", "#ebebef", "#e0e0e6"],
  },
  {
    id: "ocean",
    name: "深海蓝",
    subtitle: "清晰 · 冷静",
    accent: "#70a9ea",
    folder: "#64a3de",
    dark: ["#19232c", "#202d38", "#263440", "#2e3d4b", "#384a5a"],
    light: ["#f9fcff", "#e7f0f8", "#eff5fb", "#e2ecf6", "#d6e3f0"],
  },
  {
    id: "forest",
    name: "林间",
    subtitle: "自然 · 舒展",
    accent: "#65b79b",
    folder: "#63b69b",
    dark: ["#1b2522", "#22302a", "#29372f", "#314237", "#3a5042"],
    light: ["#fbfdf9", "#eaf1e8", "#f1f6ee", "#e6eee1", "#dce7d6"],
  },
  {
    id: "sand",
    name: "暖砂",
    subtitle: "温暖 · 纸感",
    accent: "#cdac79",
    folder: "#c6a26c",
    dark: ["#25211d", "#302a23", "#373028", "#42392f", "#504536"],
    light: ["#fefbf5", "#f3eadc", "#faf3e8", "#eee3d2", "#e5d7c2"],
  },
  {
    id: "rose",
    name: "暮樱",
    subtitle: "轻盈 · 细腻",
    accent: "#da91ba",
    folder: "#ca8cb4",
    dark: ["#271f27", "#322732", "#3b2d39", "#473545", "#554052"],
    light: ["#fffafd", "#f5e9f1", "#fcf0f7", "#f0e0ec", "#e8d4e2"],
  },
  {
    id: "mist",
    name: "晨雾",
    subtitle: "淡雅 · 宁静",
    accent: "#6f9db8",
    folder: "#6d98b2",
    dark: ["#1e292f", "#26363e", "#2e414a", "#374c56", "#394f58"],
    light: ["#fbfeff", "#e8f2f5", "#f2f8fa", "#e1edf1", "#d3e3e9"],
    background: { kind: "builtin", id: "mist" },
  },
  {
    id: "paper",
    name: "纸页",
    subtitle: "温和 · 轻盈",
    accent: "#bc8d62",
    folder: "#b9875a",
    dark: ["#29231e", "#352d25", "#3e342b", "#493d31", "#534534"],
    light: ["#fffdf9", "#f4ecdf", "#fbf5eb", "#eee3d1", "#e5d5bd"],
    background: { kind: "builtin", id: "paper" },
  },
  {
    id: "tundra",
    name: "苔原",
    subtitle: "清新 · 安静",
    accent: "#71a18a",
    folder: "#6f9d85",
    dark: ["#1d2924", "#26372f", "#2e4036", "#374a3f", "#3b5145"],
    light: ["#fcfffb", "#eaf3eb", "#f2f8f1", "#e2eee2", "#d4e4d4"],
    background: { kind: "builtin", id: "tundra" },
  },
  {
    id: "nightsea",
    name: "夜海",
    subtitle: "深邃 · 柔和",
    accent: "#809bd3",
    folder: "#7895ce",
    dark: ["#1c2437", "#252f47", "#2d3852", "#364362", "#3b4d6b"],
    light: ["#fbfdff", "#e8eef8", "#f1f5fc", "#e0e8f5", "#d1ddef"],
    background: { kind: "builtin", id: "nightsea" },
  },
];
function channel(s: string) {
  const v = parseInt(s, 16) / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
export function luminance(hex: string) {
  return (
    channel(hex.slice(1, 3)) * 0.2126 +
    channel(hex.slice(3, 5)) * 0.7152 +
    channel(hex.slice(5, 7)) * 0.0722
  );
}
export function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function accentInk(hex: string) {
  return contrast(hex, "#ffffff") >= contrast(hex, "#17171c")
    ? "#ffffff"
    : "#17171c";
}
export function applySkin(
  skinId: string,
  mode: "light" | "dark",
  accent: string,
  custom: unknown = [],
  background?: ThemeBackground | null,
) {
  const skin =
    [...skins, ...customSkins(custom)].find((s) => s.id === skinId) || skins[1];
  ["--bg", "--sidebar", "--surface", "--surface-2", "--surface-3"].forEach(
    (v, i) => document.documentElement.style.setProperty(v, skin[mode][i]),
  );
  document.documentElement.style.setProperty(
    "--text-2",
    mode === "dark" ? "#c5c5ce" : "#555561",
  );
  document.documentElement.style.setProperty(
    "--muted",
    mode === "dark" ? "#bcbcc7" : "#5a5a65",
  );
  const safe = /^#[\da-f]{6}$/i.test(accent) ? accent : skin.accent;
  document.documentElement.style.setProperty("--accent", safe);
  document.documentElement.style.setProperty("--selected", safe + "20");
  document.documentElement.style.setProperty("--accent-ink", accentInk(safe));
  applyThemeBackground(
    background === undefined ? skin.background : background,
    mode,
  );
}

export function applyThemeBackground(
  background: ThemeBackground | null | undefined,
  mode: "light" | "dark",
) {
  const style = document.documentElement.style;
  const image =
    background?.kind === "image"
      ? background.dataUrl
      : background?.kind === "builtin"
        ? builtinBackgrounds[background.id]?.[mode]
        : undefined;
  if (image) {
    const opacity =
      background?.kind === "image" && typeof background.opacity === "number"
        ? Math.min(0.4, Math.max(0, background.opacity))
        : mode === "dark"
          ? 0.1
          : 0.13;
    const blur =
      background?.kind === "image" && typeof background.blur === "number"
        ? Math.min(32, Math.max(0, background.blur))
        : 0;
    style.setProperty("--theme-image", `url("${image}")`);
    style.setProperty("--theme-image-opacity", String(opacity));
    style.setProperty("--theme-image-blur", `${blur}px`);
    style.setProperty(
      "--theme-image-wash",
      mode === "dark" ? "rgb(11 15 22 / 0.42)" : "rgb(255 255 255 / 0.48)",
    );
  } else {
    style.removeProperty("--theme-image");
    style.removeProperty("--theme-image-opacity");
    style.removeProperty("--theme-image-blur");
    style.removeProperty("--theme-image-wash");
  }
}
