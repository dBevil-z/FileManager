import { expect, it } from "vitest";
import { setLanguage } from "../i18n";
import { normalizePath, shortDate, kindLabel, groupLabel } from "./files";

it.each([
  ["~", "/home/demo"],
  ["~/Downloads/", "/home/demo/Downloads"],
  ["Downloads/./../Downloads", "/home/demo/Downloads"],
  ["/home//demo/Downloads/", "/home/demo/Downloads"],
  ["/../../", "/"],
  ["../中文/ folder ", "/home/中文/ folder "],
  ["fileos:bytes:L3RtcC9yYXct_w", "fileos:bytes:L3RtcC9yYXct_w"],
])("normalizes %s using backend path rules", (path, expected) => {
  expect(normalizePath(path, "/home/demo")).toBe(expected);
});

it("uses one calendar day for all times today, including 12-hour locales", async () => {
  const time = new Date();
  try {
    for (const [language, today, file, group] of [
      ["en", "Today", "Images", "Images"],
      ["ru", "Сегодня", "Изображения", "Изображения"],
      ["ko", "오늘", "이미지", "이미지"],
      ["zh-CN", "今天", "图像", "图像"],
    ]) {
      await setLanguage(language);
      const early = time.setHours(2, 5, 0, 0) / 1000;
      const late = time.setHours(17, 32, 0, 0) / 1000;
      expect(shortDate(early, true)).toBe(today);
      expect(shortDate(late, true)).toBe(today);
      expect(shortDate(early)).not.toBe(shortDate(late));
      const image = {
        kind: "image",
        name: "test.png",
      } as import("../types").Entry;
      expect(kindLabel(image)).toBe(file);
      expect(groupLabel(image)).toBe(group);
    }
  } finally {
    setLanguage("zh-CN");
  }
});
