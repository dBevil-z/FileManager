import { expect, it } from "vitest";
import {
  displayInfo,
  encryptedVolume,
  systemSummary,
  uptimeText,
  usagePercent,
  usedBytes,
  type SystemInfo,
} from "./system-info";

it("formats short/long uptimes and bounds resource meters without inventing missing values", () => {
  expect(uptimeText(0)).toBe("0 分钟");
  expect(uptimeText(3900)).toBe("1 小时 5 分钟");
  expect(uptimeText(2 * 86400 + 3 * 3600)).toBe("2 天 3 小时");
  expect(uptimeText(null)).toBe("未知");
  expect(usagePercent(120, 100)).toBe(100);
  expect(usagePercent(0, 0)).toBeNull();
  expect(usagePercent(NaN, 10)).toBeNull();
  expect(usedBytes(100, null)).toBeNull();
  expect(usedBytes(100, 200)).toBe(0);
});
it("copies a readable summary and removes private names/paths even from an unredacted response", () => {
  const data: SystemInfo = {
    hostname: "alice-laptop",
    user: "alice",
    cpu: "Test CPU",
    hardware: { model: "Laptop 13", architecture: "x86_64" },
    disks: [
      {
        name: "private-volume",
        path: "/media/alice/private",
        filesystem: "ext4",
        disk: { total: 100, free: 50, used: 50 },
      },
    ],
  };
  const hidden = systemSummary(data, true, "0.2.7");
  expect(hidden).not.toContain("alice");
  expect(hidden).not.toContain("private-volume");
  expect(hidden).toContain("存储卷 1");
  expect(hidden).toContain("Test CPU");
  const revealed = systemSummary(data, false, "0.2.7");
  expect(revealed).toContain("alice-laptop");
  expect(revealed).toContain("/media/alice/private");
});
it("recognizes real encrypted block-device types and normalizes display geometry", () => {
  expect(
    encryptedVolume({ blockdevices: [{ name: "crypt", type: "disk" }] }),
  ).toBe(false);
  expect(
    encryptedVolume({ blockdevices: [{ children: [{ type: "crypt" }] }] }),
  ).toBe(true);
  expect(displayInfo("DP-1 connected primary 2560x1440+0+0 normal")).toEqual({
    name: "DP-1",
    resolution: "2560 × 1440",
    primary: true,
  });
  expect(displayInfo("HDMI-1 connected").resolution).toBeNull();
});
