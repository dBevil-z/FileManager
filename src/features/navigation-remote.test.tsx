// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RemoteStoragePage, type Listing, type Profile } from "./RemoteStorage";
import { desktop, request } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
  cleanupUI,
  settle,
} from "../test/view-ui";

vi.mock("../api", () => ({
  native: false,
  request: vi.fn(),
  desktop: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(request);
let profiles: Profile[];
let serial = 0;
const cursors = new Map<string, number>();
const list = (names: string[], path = "", dirs = false): Listing => ({
  entries: names.map((name) => ({
    name,
    path: path + name + (dirs ? "/" : ""),
    is_dir: dirs,
    size: dirs ? null : 12,
    modified: null,
  })),
  truncated: false,
  skipped: 0,
  next_cursor: null,
});

it("closes a late remote cursor when its page was left while loading", async () => {
  const memory = new ViewMemory();
  const original = rpc.getMockImplementation()!;
  let resolve!: (value: Listing) => void;
  rpc.mockImplementation(async (op, args: any) => {
    if (op === "remote_list" && args.path === "projects/deep/")
      return (await new Promise<Listing>((done) => {
        resolve = done;
      })) as any;
    return original(op, args);
  });
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(ui.container);
  await ui.render(providers(memory, <div />));
  await act(async () => {
    resolve({
      ...list(["late.txt"], "projects/deep/"),
      next_cursor: "late-cursor",
    });
  });
  await settle();
  expect(rpc).toHaveBeenCalledWith("remote_list_close", {
    id: "alpha",
    cursor: "late-cursor",
  });
  expect(JSON.stringify(memory.snapshot())).not.toContain("late-cursor");
  await ui.unmount();
  memory.dispose();
});
beforeEach(() => {
  installViewDOM();
  vi.mocked(desktop).mockReset().mockResolvedValue(undefined);
  serial = 0;
  cursors.clear();
  rpc.mockReset();
  profiles = ["alpha", "beta"].map((id) => ({
    id,
    revision: 1,
    remember: false,
    needs_secret: false,
    config: {
      label: id,
      endpoint: "http://localhost:9000",
      root: "",
      read_only: true,
      provider: { kind: "minio", bucket: "", region: "", user: "demo" },
    },
  }));
  rpc.mockImplementation(async (op, args: any = {}) => {
    if (op === "remote_profiles") return profiles as any;
    if (op === "remote_list_close") {
      cursors.delete(args.cursor);
      return null as any;
    }
    if (op !== "remote_list") throw new Error("Unexpected RPC: " + op);
    if (!args.bucket) return list(["assets", "documents"], "", true) as any;
    if (!args.path) return list(["projects"], "", true) as any;
    if (args.path === "projects/")
      return list(["deep"], args.path, true) as any;
    let page = 1;
    if (args.cursor) {
      if (!cursors.has(args.cursor)) throw new Error("Stale cursor was reused");
      page = cursors.get(args.cursor)!;
      cursors.delete(args.cursor);
    }
    const result = list([`chapter-${page}.txt`], args.path);
    if (page < 3) {
      result.next_cursor = `cursor-${++serial}`;
      cursors.set(result.next_cursor, page + 1);
    }
    return result as any;
  });
});
afterEach(async () => {
  await cleanupUI();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function openDeep(container: HTMLElement) {
  await click(container.querySelectorAll(".remote-connection")[0]);
  await click(button(container, "assets"));
  await click(button(container, "projects"));
  await click(button(container, "deep"));
}
const filter = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>(".remote-list-filter input")!;

it("drops stale cursors when a background upload finishes outside the current folder", async () => {
  const memory = new ViewMemory();
  const app = appContext();
  const ui = await mount(providers(memory, <RemoteStoragePage />, app));
  await openDeep(ui.container);
  const token = [...cursors.keys()][0];
  await click(button(ui.container, "上级目录"));
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any) =>
    op === "remote_list" && args.path === "projects/deep/"
      ? list(["uploaded.txt"], args.path)
      : original(op, args),
  );
  const completed = {
    id: "upload",
    op: "remote_transfer",
    status: "failed" as const,
    completed: 1,
    total: 2,
    bytes: 42,
    current: "",
    finished_at: Date.now(),
    remote_write: { id: "alpha", bucket: "assets" },
  };
  await ui.render(
    providers(memory, <RemoteStoragePage />, { ...app, jobs: [completed] }),
  );
  await click(button(ui.container, "deep"));
  expect(ui.container.textContent).toContain("uploaded.txt");
  expect(cursors.has(token)).toBe(false);
  await ui.unmount();
  memory.dispose();
});

it("returns to the same connection, Bucket, directory, filter, selection and page after a menu switch", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(ui.container);
  await input(filter(ui.container), "chapter");
  await click(button(ui.container, "下一页"));
  const checkbox = ui.container.querySelector<HTMLInputElement>(
    'input[type="checkbox"]',
  )!;
  await click(checkbox);
  expect(checkbox.checked).toBe(true);
  const requestsBefore = rpc.mock.calls.filter(
    ([op]) => op === "remote_list",
  ).length;
  await ui.render(providers(memory, <div>Other menu</div>));
  await ui.render(providers(memory, <RemoteStoragePage />));
  expect(
    ui.container.querySelector('.remote-connection[aria-pressed="true"]')
      ?.textContent,
  ).toContain("alpha");
  expect(
    ui.container.querySelector('.remote-breadcrumbs [aria-current="location"]')
      ?.textContent,
  ).toBe("deep");
  expect(ui.container.textContent).toContain("第 2 页");
  expect(ui.container.textContent).toContain("chapter-2.txt");
  expect(filter(ui.container).value).toBe("chapter");
  expect(
    ui.container.querySelector<HTMLInputElement>('input[type="checkbox"]')
      ?.checked,
  ).toBe(true);
  expect(rpc.mock.calls.filter(([op]) => op === "remote_list").length).toBe(
    requestsBefore,
  );
  await click(button(ui.container, "所有 Bucket"));
  await click(button(ui.container, "documents"));
  expect(
    ui.container.querySelector('.remote-breadcrumbs [aria-current="location"]')
      ?.textContent,
  ).toBe("起始目录");
  await click(ui.container.querySelectorAll(".remote-connection")[1]);
  expect(ui.container.querySelector(".remote-buckets-table")).not.toBeNull();
  await click(ui.container.querySelectorAll(".remote-connection")[0]);
  expect(
    ui.container.querySelector(".remote-bucket-nav strong")?.textContent,
  ).toBe("documents");
  await click(button(ui.container, "所有 Bucket"));
  await click(button(ui.container, "assets"));
  expect(
    ui.container.querySelector('.remote-breadcrumbs [aria-current="location"]')
      ?.textContent,
  ).toBe("deep");
  expect(ui.container.textContent).toContain("第 2 页");
  await ui.unmount();
  memory.dispose();
  expect(rpc.mock.calls.some(([op]) => op === "remote_list_close")).toBe(true);
});

it("replays fresh pages after restart without storing or reusing old server cursors", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(ui.container);
  await click(button(ui.container, "下一页"));
  await input(filter(ui.container), "chapter");
  const snapshot = JSON.parse(JSON.stringify(memory.snapshot()));
  expect(JSON.stringify(snapshot)).not.toContain("cursor-");
  await ui.unmount();
  memory.dispose();
  cursors.clear();
  rpc.mockClear();
  const restored = new ViewMemory(snapshot);
  const next = await mount(providers(restored, <RemoteStoragePage />));
  expect(next.container.textContent).toContain("第 2 页");
  expect(filter(next.container).value).toBe("chapter");
  const lists = rpc.mock.calls.filter(([op]) => op === "remote_list");
  expect(lists).toHaveLength(2);
  expect(lists[0][1]).toMatchObject({
    id: "alpha",
    bucket: "assets",
    path: "projects/deep/",
  });
  expect(lists[0][1]).not.toHaveProperty("cursor");
  expect(lists[1][1]).toHaveProperty("cursor");
  await next.unmount();
  restored.dispose();
});

it("keeps credentials required after restart and isolates edited connection revisions", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(ui.container);
  await ui.render(providers(memory, <div />));
  profiles = profiles.map((p) =>
    p.id === "alpha" ? { ...p, needs_secret: true } : p,
  );
  rpc.mockClear();
  await ui.render(providers(memory, <RemoteStoragePage />));
  expect(ui.container.textContent).toContain("此连接需要凭据");
  expect(rpc.mock.calls.some(([op]) => op === "remote_list")).toBe(false);
  await click(button(ui.container, "输入凭据"));
  const password = ui.container.querySelector<HTMLInputElement>(
    '.connection-password input[type="password"]',
  )!;
  await vi.waitFor(() => expect(document.activeElement).toBe(password));
  await input(password, "not-a-real-secret");
  expect(JSON.stringify(memory.snapshot())).not.toContain("not-a-real-secret");
  await ui.render(providers(memory, <div />));
  profiles = profiles.map((p) =>
    p.id === "alpha" ? { ...p, revision: 2, needs_secret: false } : p,
  );
  await ui.render(providers(memory, <RemoteStoragePage />));
  expect(ui.container.querySelector(".remote-buckets-table")).not.toBeNull();
  expect(ui.container.querySelector(".remote-breadcrumbs")).toBeNull();
  await ui.unmount();
  memory.dispose();
});

const editorFields = (container: HTMLElement) => (name: string) =>
  [...container.querySelectorAll<HTMLLabelElement>(".remote-form label")].find(
    (label) => label.textContent === name,
  )!.control as HTMLInputElement;

async function selectAliMethod(
  container: HTMLElement,
  method: "alipan" | "clouddrive2",
) {
  await act(async () => {
    const select = editorFields(container)("连接方式");
    select.value = method;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("keeps required fields visible, masks credentials on submit and clears them when switching protocols", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  const { container } = ui;
  await click(button(container, "添加连接"));
  const field = editorFields(container);
  expect(container.querySelector('.modal button[type="submit"]')).toBe(
    button(container, "登录并保存"),
  );
  const choose = (kind: string) =>
    click(container.querySelector(`input[value="${kind}"]`));
  expect(field("Bucket（可选）").closest("[hidden]")).not.toBeNull();
  await input(field("连接名称"), "demo");
  await input(field("服务器地址"), "https://demo.example");
  await input(field("账号 / 用户名"), "tester");
  await input(field("密码"), "secret");
  await click(button(container, "显示密码"));
  expect(field("密码").type).toBe("text");
  rpc.mockRejectedValueOnce("登录失败");
  await click(button(container, "登录并保存"));
  expect(document.activeElement?.getAttribute("role")).toBe("alert");
  expect(document.activeElement?.textContent).toContain("登录失败");
  expect(field("密码").type).toBe("password");
  expect(rpc.mock.calls.some(([op]) => op === "remote_save")).toBe(false);
  await click(button(container, "高级设置"));
  await input(field("会话令牌（可选）"), "token");
  await choose("s3");
  expect(field("Secret Access Key").value).toBe("");
  expect(field("会话令牌（可选）").value).toBe("");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  await choose("oss");
  expect(field("Bucket").required).toBe(true);
  expect(field("Bucket").closest("[hidden]")).toBeNull();
  expect(field("Region").value).toBe("cn-hangzhou");
  await choose("sftp");
  expect(field("认证方式").value).toBe("agent");
  expect(container.querySelector(".connection-password")).toBeNull();
  await choose("ftp");
  await input(field("用户名"), "anonymous");
  expect(field("密码").required).toBe(false);
  await ui.unmount();
  memory.dispose();
});

it("does not send draft credentials to a different server, user or share", async () => {
  const memory = new ViewMemory();
  const { container } = await mount(providers(memory, <RemoteStoragePage />));
  await click(button(container, "添加连接"));
  const field = editorFields(container);
  await input(field("连接名称"), "demo");
  await input(field("密码"), "draft-secret");
  await input(field("服务器地址"), "https://one.example");
  await input(field("账号 / 用户名"), "user1");
  expect(field("密码").value).toBe("draft-secret");
  await click(button(container, "高级设置"));
  await input(field("会话令牌（可选）"), "draft-token");
  await click(button(container, "高级设置"));
  await click(button(container, "显示密码"));
  await input(field("服务器地址"), "https://two.example");
  expect(field("密码").value).toBe("");
  expect(field("密码").type).toBe("password");
  expect(field("会话令牌（可选）").value).toBe("");
  await input(field("密码"), "second-secret");
  await input(field("账号 / 用户名"), "user2");
  expect(field("密码").value).toBe("");
  await click(button(container, "测试连接"));
  expect(rpc.mock.calls.some(([op]) => op === "remote_test")).toBe(false);
  await click(container.querySelector('input[value="smb"]'));
  await input(field("共享名称"), "first");
  await input(field("密码"), "nas-secret");
  await input(field("共享名称"), "second");
  expect(field("密码").value).toBe("");
  memory.dispose();
});

it("tests, saves and reopens a read-only NAS share without persisting its password in view state", async () => {
  const memory = new ViewMemory();
  const config: Profile["config"] = {
    label: "NAS",
    endpoint: "smb://127.0.0.1:14445",
    root: "归档/2026",
    read_only: true,
    provider: { kind: "smb", user: "demo", share: "公共资料" },
  };
  rpc.mockImplementation(async (op) => {
    if (op === "remote_profiles") return [];
    if (op === "remote_test") return { ok: true };
    if (op === "remote_save") return { ...profiles[0], config };
    if (op === "remote_list") return list(["notes.md"]);
    if (op === "remote_usage")
      return { disk: { total: 1024, used: 256, free: 768 } };
    throw new Error(op);
  });
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  const { container } = ui;
  await click(button(container, "添加连接"));
  await click(container.querySelector('input[value="smb"]'));
  const field = editorFields(container);
  await input(field("连接名称"), config.label);
  await input(field("服务器地址"), config.endpoint);
  expect(field("共享名称").required).toBe(true);
  await input(field("共享名称"), "公共资料");
  await click(button(container, "高级设置"));
  await input(field("起始目录（可选）"), config.root);
  await input(field("用户名"), "demo");
  expect(field("密码").required).toBe(true);
  await input(field("密码"), "sample-secret");
  await click(field("只读连接"));
  const draft = {
    config,
    remember: false,
    secret: { value: "sample-secret", token: "" },
  };
  await click(button(container, "测试连接"));
  expect(rpc).toHaveBeenLastCalledWith("remote_test", draft);
  expect(container.textContent).toContain("连接成功，可以读取起始目录。");
  await click(button(container, "登录并保存"));
  expect(rpc).toHaveBeenCalledWith("remote_save", draft);
  expect(container.textContent).toContain("NAS（SMB）");
  expect(container.textContent).toContain("公共资料 / 归档/2026");
  expect(container.textContent).toContain("可用 768 B");
  expect(container.textContent).not.toContain("上传文件");
  expect(container.querySelector('[aria-label="删除 notes.md"]')).toBeNull();
  expect(JSON.stringify(memory.snapshot())).not.toContain("sample-secret");
  await click(button(container, "编辑远程连接"));
  expect(button(container, "高级设置").getAttribute("aria-expanded")).toBe(
    "true",
  );
  expect(field("共享名称").value).toBe("公共资料");
  expect(field("密码").value).toBe("");
  expect(field("密码").required).toBe(false);
  await input(field("共享名称"), "other");
  expect(field("密码").required).toBe(true);
  await ui.unmount();
  memory.dispose();
});

it("previews only requested files in a read-only bucket without following Markdown references", async () => {
  const memory = new ViewMemory();
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any) => {
    if (op === "remote_list" && args.path === "projects/deep/")
      return list(["notes.md"], args.path);
    if (op === "remote_preview")
      return {
        kind: "markdown",
        text: {
          text: "# Preview\n![local](/private.png) ![remote](https://example.test/a.png)",
        },
      };
    return original(op, args);
  });
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(ui.container);
  expect(rpc.mock.calls.some(([op]) => op === "remote_preview")).toBe(false);
  expect(ui.container.querySelector('[aria-label="删除 notes.md"]')).toBeNull();
  await click(button(ui.container, "预览 notes.md"));
  expect(rpc).toHaveBeenCalledWith("remote_preview", {
    id: "alpha",
    revision: 1,
    bucket: "assets",
    path: "projects/deep/notes.md",
    token: expect.any(String),
  });
  const modal = ui.container.querySelector(".remote-preview")!;
  expect(modal.querySelector("h1")?.textContent).toBe("Preview");
  expect(modal.querySelector("img")).toBeNull();
  expect(
    rpc.mock.calls.some(([op]) =>
      ["preview", "markdown_image", "job_start"].includes(op),
    ),
  ).toBe(false);
  const actions = modal.querySelectorAll("footer button");
  expect([...actions].map((b) => b.textContent)).toEqual([
    "下载文件",
    "复制预览文本",
    "关闭",
  ]);
  await click(button(modal, "复制预览文本"));
  await click(button(modal, "关闭"));
  expect(rpc.mock.calls.some(([op]) => op === "job_start")).toBe(false);
  expect(ui.container.querySelector(".remote-preview")).toBeNull();
  expect(JSON.stringify(memory.snapshot())).not.toContain("private.png");
  await ui.unmount();
  memory.dispose();
});

it("scrolls between remote pages by token and releases both active and late previews", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(590);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2274);
  const memory = new ViewMemory();
  const original = rpc.getMockImplementation()!;
  let finish!: (value: unknown) => void;
  const tokens: string[] = [];
  rpc.mockImplementation(async (op, args: any) => {
    if (op === "remote_list" && args.path === "projects/deep/")
      return list(["report.pdf"], args.path);
    if (op === "remote_preview") {
      tokens.push(args.token);
      if (tokens.length > 1)
        return new Promise((resolve) => {
          finish = resolve;
        });
      return {
        kind: "pdf",
        token: tokens[0],
        inline: "first",
        metadata: { Pages: 2 },
      };
    }
    if (op === "remote_preview_page") return { inline: "second" };
    if (op === "remote_preview_close") return {};
    return original(op, args);
  });
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(ui.container);
  await click(button(ui.container, "report.pdf"));
  const modal = ui.container.querySelector(".remote-preview")!;
  const box = modal.querySelector<HTMLElement>(".pdf-page-content")!;
  const page = modal.querySelector<HTMLInputElement>(
    'input[aria-label="跳转到页"]',
  )!;
  expect(page.value).toBe("1");
  expect(page.max).toBe("2");
  expect(modal.querySelector(".pdf-page-controls span")?.textContent).toBe(
    " / 2",
  );
  await act(async () => {
    box.scrollTop = 1160;
    box.dispatchEvent(new Event("scroll"));
  });
  await settle();
  expect(page.value).toBe("2");
  expect(rpc).toHaveBeenCalledWith("remote_preview_page", {
    token: tokens[0],
    page: 2,
  });
  expect(modal.querySelector('img[alt="第 2 页"]')?.getAttribute("src")).toBe(
    "second",
  );
  await click(button(modal, "上一页"));
  expect(page.value).toBe("1");
  expect(
    rpc.mock.calls.filter(([op]) => op === "remote_preview_page"),
  ).toHaveLength(1);
  expect(modal.textContent).not.toContain("在系统应用中打开");
  await click(button(modal, "关闭"));
  expect(rpc).toHaveBeenCalledWith("remote_preview_close", {
    token: tokens[0],
  });
  await click(button(ui.container, "预览 report.pdf"));
  await ui.unmount();
  expect(rpc).toHaveBeenCalledWith("remote_preview_close", {
    token: tokens[1],
  });
  rpc.mockClear();
  finish({ token: tokens[1] });
  await settle();
  expect(rpc).toHaveBeenCalledWith("remote_preview_close", {
    token: tokens[1],
  });
  memory.dispose();
});

it("filters and pins profiles locally, and starts the requested connection protocol without testing a host", async () => {
  const memory = new ViewMemory();
  const { container } = await mount(providers(memory, <RemoteStoragePage />));
  const drives = () =>
    [...container.querySelectorAll(".remote-drive strong")].map(
      (el) => el.textContent,
    );
  const search = container.querySelector<HTMLInputElement>(
    '[aria-label="搜索连接"]',
  )!;
  await input(search, "beTA");
  expect(drives()).toEqual(["beta"]);
  await click(button(container, "置顶连接"));
  await input(search, "");
  expect(drives()).toEqual(["beta", "alpha"]);
  await click(button(container, "添加 阿里云 OSS 连接"));
  expect(editorFields(container)("Region").value).toBe("cn-hangzhou");
  expect(editorFields(container)("Bucket").required).toBe(true);
  expect(rpc.mock.calls).toEqual([["remote_profiles"]]);
  expect(JSON.stringify(memory.snapshot())).not.toContain("localhost");
});

it("keeps pins in the same Bucket on rename and isolates other connections and buckets", async () => {
  const memory = new ViewMemory();
  const { container } = await mount(providers(memory, <RemoteStoragePage />));
  await openDeep(container);
  await click(button(container, "收藏此目录"));
  const places = () =>
    container.querySelector<HTMLSelectElement>('[aria-label="常用目录"]');
  expect(places()?.textContent).toContain("projects/deep/");
  await click(button(container, "所有 Bucket"));
  await click(button(container, "documents"));
  expect(places()).toBeNull();
  await click(container.querySelectorAll(".remote-connection")[1]);
  await click(button(container, "assets"));
  expect(places()).toBeNull();
  await click(container.querySelectorAll(".remote-connection")[0]);
  await click(button(container, "编辑远程连接"));
  await input(editorFields(container)("连接名称"), "renamed");
  rpc.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({
    ...profiles[0],
    revision: 2,
    config: { ...profiles[0].config, label: "renamed" },
  });
  await click(button(container, "登录并保存"));
  await click(button(container, "assets"));
  expect(places()?.textContent).toContain("projects/deep/");
  await act(async () => {
    places()!.value = "projects/deep/";
    places()!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(
    container.querySelector(".remote-breadcrumbs [aria-current]")?.textContent,
  ).toBe("deep");
  await click(button(container, "取消收藏此目录"));
  expect(places()).toBeNull();
});

it("connects cloud drives via a WebDAV endpoint and drops secrets on preset changes", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  const { container } = ui;
  await click(container.querySelector(".remote-cloud"));
  const field = editorFields(container);
  expect(container.textContent).toContain("阿里云盘、百度网盘（OpenList）");
  await input(field("连接名称"), "云盘");
  await input(field("服务器地址"), "https://cloud.example/dav");
  await input(field("用户名"), "test");
  await input(field("密码"), "gateway-secret");
  await act(async () => {
    const preset = field("云盘服务");
    preset.value = "nutstore";
    preset.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(field("密码").value).toBe("");
  expect(field("用户名").value).toBe("");
  expect(field("服务器地址").value).toBe("https://dav.jianguoyun.com/dav");
  await input(field("用户名"), "test@example.com");
  await input(field("密码"), "app-password");
  const config = {
    label: "云盘",
    endpoint: "https://dav.jianguoyun.com/dav",
    root: "",
    read_only: false,
    provider: { kind: "webdav", user: "test@example.com", service: "nutstore" },
  };
  rpc.mockImplementation(async (op) => {
    if (op === "remote_test") return { ok: true };
    if (op === "remote_save") return { ...profiles[0], config };
    if (op === "remote_list") return list(["file.txt"]);
    throw new Error(op);
  });
  await click(button(container, "登录并保存"));
  const draft = {
    config,
    remember: false,
    secret: { value: "app-password", token: "" },
  };
  expect(rpc).toHaveBeenCalledWith("remote_test", draft);
  expect(rpc).toHaveBeenCalledWith("remote_save", draft);
  expect(container.textContent).toContain("file.txt");
  expect(container.textContent).toContain("上传文件");
  expect(container.querySelector('[aria-label="删除 file.txt"]')).toBeNull();
  expect(JSON.stringify(memory.snapshot())).not.toContain("app-password");
  await click(button(container, "编辑远程连接"));
  expect(field("云盘服务").value).toBe("nutstore");
  expect(field("密码").required).toBe(false);
  await ui.unmount();
  memory.dispose();
});

it("defaults Aliyun Drive to local CloudDrive2, checks the DAV root and keeps the preset on edit", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  const root = ui.container;
  const field = editorFields(root);
  await click(button(root, "添加 阿里云盘 连接"));
  expect(field("连接方式").value).toBe("clouddrive2");
  expect(field("服务器地址").readOnly).toBe(true);
  expect(root.textContent).not.toContain("Client Secret");
  await click(button(root, "打开 CloudDrive2"));
  expect(desktop).toHaveBeenCalledWith("open_url", {
    url: "http://127.0.0.1:19798/",
  });
  await input(field("用户名"), "me@example.com");
  await input(field("密码"), "discard-this");
  await selectAliMethod(root, "alipan");
  expect(field("Client Secret").value).toBe("");
  await input(field("Client Secret"), "discard-app");
  await selectAliMethod(root, "clouddrive2");
  expect(field("用户名").value).toBe("");
  expect(field("密码").value).toBe("");
  await input(field("用户名"), "me@example.com");
  await input(field("密码"), "dav-secret");
  const config = {
    label: "阿里云盘",
    endpoint: "http://127.0.0.1:19798/dav",
    root: "",
    provider: {
      kind: "webdav",
      service: "clouddrive2",
      user: "me@example.com",
    },
    read_only: true,
  };
  rpc.mockRejectedValueOnce("WebDAV denied");
  await click(button(root, "登录并保存"));
  expect(root.textContent).toContain("WebDAV denied");
  expect(rpc.mock.calls.some(([op]) => op === "remote_save")).toBe(false);
  rpc
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ...profiles[0], id: "cd2", config })
    .mockResolvedValueOnce(list(["云端.txt"]));
  await click(button(root, "登录并保存"));
  const draft = {
    config,
    remember: false,
    secret: { value: "dav-secret", token: "" },
  };
  expect(rpc).toHaveBeenCalledWith("remote_test", draft);
  expect(rpc).toHaveBeenCalledWith("remote_save", draft);
  expect(root.textContent).toContain("云端.txt");
  expect(root.textContent).not.toContain("上传文件");
  await click(button(root, "编辑远程连接"));
  expect(root.querySelector('input[value="alipan"]:checked')).toBeTruthy();
  expect(field("服务器地址").value).toBe(config.endpoint);
  expect(field("密码").required).toBe(false);
  await click(button(root, "取消"));
  await click(root.querySelector(".remote-connections button"));
  const search = root.querySelector<HTMLInputElement>(
    '.remote-heading input[type="search"]',
  )!;
  for (const query of ["webdav", "CloudDrive2", "阿里云盘"]) {
    await input(search, query);
    expect(root.querySelector(".remote-connection")?.textContent).toContain(
      "阿里云盘",
    );
  }
  expect(JSON.stringify(memory.snapshot())).not.toMatch(
    /discard-this|discard-app|dav-secret/,
  );
  await ui.unmount();
  memory.dispose();
});

it("keeps device sign-in separate from WebDAV, confirms the ticket once and opens a read-only drive", async () => {
  const memory = new ViewMemory();
  const provider = { kind: "alipan", client_id: "drive-app" };
  const result = {
    ...profiles[0],
    id: "ali",
    config: {
      provider,
      label: "阿里云盘",
      endpoint: "https://openapi.alipan.com",
      root: "",
      read_only: true,
    },
  };
  const normal = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (op, args: any) => {
    if (op === "remote_cloud_start")
      return {
        ticket: "transient-ticket",
        image: "data:image/png;base64,AA==",
        interval: 0.01,
        expires_in: 180,
      };
    if (op === "remote_cloud_poll") return { status: "ready" };
    if (op === "remote_cloud_finish") return result;
    if (op === "remote_cloud_cancel") return null;
    if (op === "remote_list") return list(["native.txt"]);
    return normal(op, args);
  });
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  const root = ui.container;
  await click(button(root, "添加 阿里云盘 连接"));
  await selectAliMethod(root, "alipan");
  const fields = editorFields(root);
  expect(root.querySelector(".cloud-login-help")?.textContent).not.toContain(
    "OpenList",
  );
  expect((button(root, "生成二维码") as HTMLButtonElement).disabled).toBe(true);
  await input(fields("Client ID"), "drive-app");
  await input(fields("Client Secret"), "private-app-value");
  expect(fields("Client Secret").type).toBe("password");
  await input(fields("连接名称"), "长".repeat(34));
  await click(button(root, "生成二维码"));
  expect(rpc.mock.calls.some(([op]) => op === "remote_cloud_start")).toBe(
    false,
  );
  await input(fields("连接名称"), "阿里云盘");
  await click(button(root, "生成二维码"));
  expect(rpc).toHaveBeenCalledWith(
    "remote_cloud_start",
    expect.objectContaining({ provider, client_secret: "private-app-value" }),
  );
  expect(root.querySelector(".cloud-qr img")).toBeTruthy();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 45));
  });
  expect(rpc).toHaveBeenCalledWith("remote_cloud_poll", {
    ticket: "transient-ticket",
  });
  expect(rpc.mock.calls.some(([op]) => op === "remote_cloud_finish")).toBe(
    false,
  );
  await click(button(root, "登录并保存"));
  expect(rpc).toHaveBeenCalledWith("remote_cloud_finish", {
    ticket: "transient-ticket",
    remember: false,
    label: "阿里云盘",
  });
  expect(root.textContent).toContain("native.txt");
  expect(root.textContent).not.toContain("上传文件");
  expect(
    rpc.mock.calls.some(([op]) => op === "remote_save" || op === "remote_test"),
  ).toBe(false);
  expect(JSON.stringify(memory.snapshot())).not.toMatch(
    /private-app-value|transient-ticket/,
  );
  await ui.unmount();
  memory.dispose();
});

it("drops Baidu secrets and revokes the QR when switching providers", async () => {
  const memory = new ViewMemory();
  const ui = await mount(providers(memory, <RemoteStoragePage />));
  const root = ui.container;
  await click(button(root, "添加 百度网盘 连接"));
  const fields = editorFields(root);
  await input(fields("App Key"), "baidu-id");
  await input(fields("Secret Key"), "private-baidu");
  const docs = root.querySelector(".cloud-docs")!;
  for (const [title, path] of [
    ["创建应用", "创建应用"],
    ["扫码授权", "接入授权/设备码模式授权"],
    ["目录权限", "接入授权/目录授权"],
  ]) {
    await click(button(docs, title));
    expect(desktop).toHaveBeenLastCalledWith("open_url", {
      url: encodeURI("https://pan.baidu.com/union/doc/使用入门/" + path + "/"),
    });
  }
  expect(fields("Secret Key").value).toBe("private-baidu");
  expect(rpc.mock.calls.some(([op]) => op === "remote_cloud_start")).toBe(
    false,
  );
  rpc.mockResolvedValueOnce({
    ticket: "discard-ticket",
    image: "data:image/png;base64,AA==",
    interval: 10,
    expires_in: 60,
  });
  await click(button(root, "生成二维码"));
  expect(rpc).toHaveBeenCalledWith(
    "remote_cloud_start",
    expect.objectContaining({
      provider: { kind: "baidu", client_id: "baidu-id" },
    }),
  );
  await click(root.querySelector('input[value="alipan"]'));
  expect(rpc).toHaveBeenCalledWith("remote_cloud_cancel", {
    ticket: "discard-ticket",
  });
  expect(root.querySelector(".cloud-docs")).toBeNull();
  expect(fields("密码").value).toBe("");
  await selectAliMethod(root, "alipan");
  expect(fields("Client ID").value).toBe("");
  expect(fields("Client Secret").value).toBe("");
  expect(root.querySelector(".cloud-qr img")).toBeNull();
  expect(JSON.stringify(memory.snapshot())).not.toMatch(
    /discard-ticket|private-baidu/,
  );
  await ui.unmount();
  memory.dispose();
});
