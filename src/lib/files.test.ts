import { expect, it } from "vitest";
import { normalizePath } from "./files";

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
