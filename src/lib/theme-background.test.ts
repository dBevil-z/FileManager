import { describe, expect, it } from "vitest";
import {
  isThemeBackground,
  isThemeImageData,
  validateThemeBackground,
} from "./theme-background";

describe("theme backgrounds", () => {
  it("accepts only bounded raster data URLs and known-shaped descriptors", () => {
    const data =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    expect(isThemeImageData(data)).toBe(true);
    expect(isThemeImageData("data:image/svg+xml;base64,AAAA")).toBe(false);
    expect(isThemeBackground({ kind: "image", dataUrl: data })).toBe(true);
    expect(
      isThemeBackground({
        kind: "image",
        dataUrl: data,
        opacity: 0.24,
        blur: 12,
      }),
    ).toBe(true);
    expect(
      isThemeBackground({ kind: "image", dataUrl: data, opacity: 0.41 }),
    ).toBe(false);
    expect(isThemeBackground({ kind: "image", dataUrl: data, blur: 33 })).toBe(
      false,
    );
    expect(
      isThemeBackground({ kind: "image", dataUrl: "file:///tmp/a.png" }),
    ).toBe(false);
    expect(isThemeBackground({ kind: "builtin", id: "mist" })).toBe(true);
  });

  it("rejects decoded images above the pixel budget", async () => {
    const original = globalThis.Image;
    class HugeImage {
      naturalWidth = 5000;
      naturalHeight = 5000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onload?.();
      }
    }
    Object.defineProperty(globalThis, "Image", {
      configurable: true,
      writable: true,
      value: HugeImage,
    });
    try {
      await expect(
        validateThemeBackground({
          kind: "image",
          dataUrl: "data:image/png;base64,AAAA",
        }),
      ).rejects.toThrow("像素");
    } finally {
      Object.defineProperty(globalThis, "Image", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });
});
