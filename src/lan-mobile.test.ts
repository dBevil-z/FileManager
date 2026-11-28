// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
const source = readFileSync(
  "crates/filemanager-core/src/lan/web/app.js",
  "utf8",
);
const html = readFileSync(
  "crates/filemanager-core/src/lan/web/index.html",
  "utf8",
);
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
it("automatically syncs only shared files and removes revoked mobile selections", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  location.hash = "token";
  const file = (id: string) => ({ id, name: id + ".txt", size: 5 });
  let files = [file("first")];
  const rpc = vi.fn(async (url: string) => {
    if (url === "/api/files")
      return new Response(
        JSON.stringify({
          files,
          expires_at: Date.now() + 60000,
          upload_enabled: true,
        }),
      );
    throw Error(url);
  });
  vi.stubGlobal("fetch", rpc);
  new Function(source)();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector("#files")?.textContent).toContain("first.txt");
  expect(document.querySelector("#places")).toBeNull();
  document
    .querySelector<HTMLInputElement>('[aria-label="选择 first.txt"]')!
    .click();
  files = [file("second")];
  await vi.advanceTimersByTimeAsync(2500);
  expect(document.querySelector("#files")?.textContent).toContain("second.txt");
  expect(document.querySelector("#files")?.textContent).not.toContain(
    "first.txt",
  );
  expect(document.querySelector("#download-selected")?.textContent).toBe(
    "下载所选 (0)",
  );
  files = [];
  await vi.advanceTimersByTimeAsync(2500);
  expect(document.querySelector("#files")?.textContent).toContain(
    "等待电脑添加共享文件",
  );
  expect(rpc.mock.calls.every(([url]) => url === "/api/files")).toBe(true);
});
