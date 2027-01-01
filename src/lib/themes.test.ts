import { it, expect } from "vitest";
import { skins, contrast, accentInk, resolveThemeBackground } from "./themes";
it("keeps normal and muted text readable on every skin surface in both modes", () => {
  for (const skin of skins) {
    for (const bg of skin.dark) {
      expect(contrast("#ededf0", bg), skin.id).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#bcbcc7", bg), skin.id).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of skin.light) {
      expect(contrast("#26262d", bg), skin.id).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#5a5a65", bg), skin.id).toBeGreaterThanOrEqual(4.5);
    }
    expect(
      contrast(skin.accent, accentInk(skin.accent)),
      skin.id,
    ).toBeGreaterThanOrEqual(4.5);
  }
});

it("resolves a background per theme and supports an explicit clear", () => {
  const image = {
    kind: "image" as const,
    dataUrl: "data:image/png;base64,AAAA",
  };
  expect(resolveThemeBackground(skins[6], { [skins[6].id]: image })).toEqual(
    image,
  );
  expect(resolveThemeBackground(skins[6], { [skins[6].id]: null })).toBeNull();
  expect(resolveThemeBackground(skins[6], undefined, image, "global")).toEqual(
    image,
  );
});
