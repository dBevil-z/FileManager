import { describe, expect, it } from "vitest";
import { skins } from "./themes";
import {
  customSkins,
  exportTheme,
  isSettingsWithinLimit,
  parseTheme,
} from "./theme-packages";

const pack = () => ({
  schema_version: 1,
  name: "My Ocean",
  accent: skins[2].accent,
  folder: skins[2].folder,
  dark: skins[2].dark,
  light: skins[2].light,
});
describe("theme packages", () => {
  it("keeps settings below the native storage limit", () => {
    expect(
      isSettingsWithinLimit({ data: "x".repeat(8 * 1024 * 1024 - 20) }),
    ).toBe(true);
    expect(isSettingsWithinLimit({ data: "x".repeat(8 * 1024 * 1024) })).toBe(
      false,
    );
  });
  it("roundtrips supported tokens without persisting an imported id or code", () => {
    const skin = parseTheme(JSON.stringify(pack()), "custom-test");
    expect(skin.name).toBe("My Ocean");
    expect(parseTheme(exportTheme(skin), "custom-again")).toEqual({
      ...skin,
      id: "custom-again",
    });
    expect(JSON.parse(exportTheme(skin))).not.toHaveProperty("id");
  });
  it("rejects unknown fields, versions, CSS values, excessive size and unreadable surfaces", () => {
    for (const value of [
      { ...pack(), schema_version: 3 },
      { ...pack(), css: "body{}" },
      { ...pack(), accent: "url(https://example.com)" },
      { ...pack(), dark: ["#ffffff", ...skins[2].dark.slice(1)] },
      { ...pack(), light: ["#000000", ...skins[2].light.slice(1)] },
      { ...pack(), name: "\u0000test" },
    ])
      expect(() => parseTheme(JSON.stringify(value))).toThrow();
    expect(() => parseTheme(" ".repeat(3 * 1024 * 1024 + 1))).toThrow();
  });
  it("validates themes restored from storage and excludes built-in ids and duplicates", () => {
    const valid = parseTheme(JSON.stringify(pack()), "custom-test");
    expect(
      customSkins([
        valid,
        valid,
        { ...valid, id: "graphite" },
        { ...valid, id: "custom-bad", accent: "red" },
      ]),
    ).toEqual([valid]);
    expect(customSkins({})).toEqual([]);
    expect(customSkins(null)).toEqual([]);
  });
  it("roundtrips a built-in background without accepting unknown assets", () => {
    const value = {
      ...pack(),
      schema_version: 2,
      background: { kind: "builtin", id: "mist" },
    };
    expect(parseTheme(JSON.stringify(value)).background).toEqual(
      value.background,
    );
    expect(() =>
      parseTheme(
        JSON.stringify({
          ...value,
          background: { kind: "builtin", id: "missing" },
        }),
      ),
    ).toThrow();
  });
});
