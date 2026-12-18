import { expect, it } from "vitest";
import { devicePhoto } from "./device-image";

it("matches the manufacturer and exact model/family, including Lenovo machine types", () => {
  const expected = devicePhoto({ vendor: "LENOVO", model: "82WK" });
  expect(expected?.source).toBe(
    "https://www.lenovo.com/us/en/p/laptops/legion-laptops/legion-pro-series/legion-pro-5i-gen-8-%2816-inch-intel%29/len101g0024",
  );
  expect(devicePhoto({ vendor: " Lenovo ", model: "82wk007pcd" })).toBe(
    expected,
  );
  expect(devicePhoto({ vendor: "LENOVO", family: "Legion Y9000P IRX8" })).toBe(
    expected,
  );
  expect(devicePhoto({ vendor: "Lenovo", family: "Legion Pro 5 16IRX8" })).toBe(
    expected,
  );
  expect(
    devicePhoto({ vendor: "LENOVO", family: "Legion Y9000P IRX8H" }),
  ).toBeUndefined();
  expect(
    devicePhoto({ vendor: "LENOVO", model: "82WK-malicious" }),
  ).toBeUndefined();
  expect(devicePhoto({ vendor: "Other", model: "82WK" })).toBeUndefined();
  expect(devicePhoto({ vendor: "Lenovo", model: "Unknown" })).toBeUndefined();
  expect(devicePhoto(undefined)).toBeUndefined();
});
it("uses fixed HTTPS official URLs and falls back for unsupported models", () => {
  for (const hardware of [
    { vendor: "Dell Inc.", model: "XPS 13 9340" },
    ...["Laptop 13", "Laptop 16", "Desktop"].map((model) => ({
      vendor: "Framework",
      model,
    })),
  ]) {
    const photo = devicePhoto(hardware);
    expect(photo?.image.startsWith("https://")).toBe(true);
    expect(photo?.source.startsWith("https://")).toBe(true);
  }
  expect(devicePhoto({ vendor: "Dell", model: "XPS 13 9350" })).toBeUndefined();
  expect(
    devicePhoto({ vendor: "Framework", model: "Laptop 13 Pro" }),
  ).toBeUndefined();
});
