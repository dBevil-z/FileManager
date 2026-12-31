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
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("keeps download errors in the sharing page without navigating away from uploads", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  location.hash = "session";
  vi.stubGlobal("fetch", async () =>
    Response.json({
      files: [{ id: "one", name: "one.txt", size: 1 }],
      expires_at: Date.now() + 60000,
      upload_enabled: true,
    }),
  );
  const submit = vi
    .spyOn(HTMLFormElement.prototype, "submit")
    .mockImplementation(() => {});
  new Function(source)();
  await vi.advanceTimersByTimeAsync(0);
  document.querySelector<HTMLButtonElement>(".file button.download")!.click();
  const form = submit.mock.instances[0] as HTMLFormElement;
  expect(form.method).toBe("post");
  expect(form.getAttribute("action")).toBe("/api/download/one");
  expect(new FormData(form).get("token")).toBe("session");
  const frame = document.querySelector<HTMLIFrameElement>(
    `iframe[name="${form.target}"]`,
  )!;
  expect(frame).not.toBeNull();
  frame.contentDocument!.body.textContent = JSON.stringify({
    error: "文件已改变",
  });
  frame.dispatchEvent(new Event("load"));
  expect(document.querySelector("#share-status")?.textContent).toBe(
    "文件已改变",
  );
  expect(document.querySelector<HTMLInputElement>("#upload")!.disabled).toBe(
    false,
  );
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

it("unlocks a password URL and keeps the upload panel hidden on a read-only link", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  location.hash = "";
  const rpc = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/unlock" && init.body === "123456")
      return Response.json({ token: "session" });
    if (
      url === "/api/files" &&
      new Headers(init.headers).get("Authorization") === "Bearer session"
    )
      return Response.json({
        files: [{ id: "a", name: "project", size: 5, folder: true }],
        expires_at: Date.now() + 30000,
        upload_enabled: false,
      });
    throw Error(url);
  });
  vi.stubGlobal("fetch", rpc);
  new Function(source)();
  expect(document.querySelector<HTMLElement>("#access")!.hidden).toBe(false);
  expect(rpc).not.toHaveBeenCalled();
  document.querySelector<HTMLInputElement>("#password")!.value = "123456";
  document
    .querySelector("#unlock")!
    .dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector<HTMLElement>("#access")!.hidden).toBe(true);
  expect(document.querySelector<HTMLElement>("#receive")!.hidden).toBe(true);
  expect(document.querySelector("#files")!.textContent).toContain("下载 ZIP");
  expect(location.href).not.toContain("session");
});

it("keeps file labels literal and clears the active selection when a share expires", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  location.hash = "session";
  const rpc = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        files: [
          { id: "one", name: "<button>test</button>.png", size: 512 },
          { id: "two", name: "folder", size: 512, folder: true },
        ],
        expires_at: Date.now() + 1500,
        upload_enabled: true,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: "分享已过期" }, { status: 410 }),
    );
  vi.stubGlobal("fetch", rpc);
  new Function(source)();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector("#summary")?.textContent).toBe("2 项 · 1.0 KB");
  expect(document.querySelectorAll(".file")).toHaveLength(2);
  expect(document.querySelector(".file strong button")).toBeNull();
  expect(document.querySelector(".file strong")?.textContent).toBe(
    "<button>test</button>.png",
  );
  document.querySelector<HTMLButtonElement>("#select-all")!.click();
  expect(document.querySelectorAll("#selected-items li")).toHaveLength(2);
  document.querySelector<HTMLButtonElement>("#selected-items button")!.click();
  expect(document.querySelectorAll("#files input:checked")).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(7000);
  expect(document.querySelector<HTMLElement>("#disconnected")!.hidden).toBe(
    false,
  );
  expect(document.querySelector("#error")?.textContent).toBe("分享已过期");
  expect(document.querySelector(".file")).toBeNull();
  expect(document.querySelector("#selected-items")?.textContent).toBe("");
  expect(document.querySelector<HTMLInputElement>("#upload")!.disabled).toBe(
    true,
  );
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("rejects dropped folders and uploads a dropped file only with permission", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  location.hash = "session";
  let enabled = false;
  vi.stubGlobal("fetch", async () =>
    Response.json({
      files: [],
      expires_at: Date.now() + 10000,
      upload_enabled: enabled,
    }),
  );
  const open = vi.fn();
  const setRequestHeader = vi.fn();
  const send = vi.fn();
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      upload = {};
      open = open;
      setRequestHeader = setRequestHeader;
      send = send;
      status = 200;
      responseText = '{"name":"example.txt"}';
    },
  );
  new Function(source)();
  await vi.advanceTimersByTimeAsync(0);
  const file = new File(["hello"], "example.txt");
  function drop(isDirectory = false) {
    const event = Object.assign(new Event("drop", { cancelable: true }), {
      dataTransfer: {
        items: [{ webkitGetAsEntry: () => ({ isDirectory }) }],
        files: [file],
      },
    });
    document.querySelector(".choose")!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  drop();
  expect(send).not.toHaveBeenCalled();
  enabled = true;
  await vi.advanceTimersByTimeAsync(2100);
  drop(true);
  expect(send).not.toHaveBeenCalled();
  expect(document.querySelector("#upload-status")?.textContent).toContain(
    "文件夹",
  );
  drop();
  drop();
  expect(open).toHaveBeenCalledWith("POST", "/api/upload?name=example.txt");
  expect(setRequestHeader).toHaveBeenCalledWith(
    "Authorization",
    "Bearer session",
  );
  expect(send).toHaveBeenCalledExactlyOnceWith(file);
  expect(document.querySelector<HTMLProgressElement>("#progress")!.hidden).toBe(
    false,
  );
  (send.mock.instances[0] as { onload: () => void }).onload();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector("#upload-status")?.textContent).toContain(
    "已发送 example.txt",
  );
  expect(document.querySelector<HTMLInputElement>("#upload")!.disabled).toBe(
    false,
  );
});
