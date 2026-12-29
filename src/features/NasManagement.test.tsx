// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { desktop } from "../api";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
} from "../test/view-ui";
import { NasManagement } from "./NasManagement";
import type { Profile } from "./RemoteStorage";

vi.mock("../api", () => ({
  native: true,
  desktop: vi.fn(),
  errorText: String,
}));
const rpc = vi.mocked(desktop);

async function open(readOnly = false) {
  const profile: Profile = {
    id: "local",
    revision: 3,
    nas_admin: true,
    remember: false,
    needs_secret: false,
    config: {
      label: "Test",
      endpoint: "smb://127.0.0.1:14445",
      root: "",
      read_only: readOnly,
      provider: { kind: "smb", user: "fileos", share: "Fileos" },
    },
  };
  const app = appContext({ confirm: vi.fn(async () => true) });
  const { container } = await mount(
    providers(new ViewMemory(), <NasManagement profile={profile} />, app),
  );
  await click(button(container, "NAS 管理"));
  expect(rpc).toHaveBeenCalledWith("manage_nas", {
    id: "local",
    revision: 3,
    command: { action: "status" },
  });
  return container;
}

beforeEach(() => {
  installViewDOM();
  rpc.mockReset().mockImplementation(
    async (_, args: any) =>
      ({
        volumes: [{ name: "Fileos", role: "data", total: 100, available: 30 }],
        accounts: [
          { user: "fileos", admin: true, enabled: true, readOnly: false },
          {
            user: "reader",
            sid: "reader-id",
            admin: false,
            enabled: true,
            readOnly: true,
          },
        ],
        array: {
          name: "SnapRAID",
          needsSync: args.command.action === "status",
          scrubFailed: false,
          lastSync: 1,
          lastScrub: null,
          parityBytes: 2048,
        },
      }) as any,
  );
});

it("blocks scrubbing changed data until sync and never offers administrator removal", async () => {
  const c = await open();
  expect(c.querySelector('[aria-label="删除账号 fileos"]')).toBeNull();
  expect(button(c, "全量巡检").disabled).toBe(true);
  await click(button(c, "同步校验"));
  expect(button(c, "全量巡检").disabled).toBe(false);
  await click(button(c, "全量巡检"));
  expect(rpc.mock.calls.map(([, args]: any) => args.command.action)).toEqual([
    "status",
    "sync",
    "scrub",
  ]);
});

it("creates accounts read-only and omits an unchanged password on edit", async () => {
  const c = await open();
  await click(button(c, "添加账号"));
  await input(c.querySelector('input[name="user"]')!, "new_user");
  await input(c.querySelector('input[name="password"]')!, "new-secret");
  await click(button(c, "保存账号"));
  expect(rpc).toHaveBeenLastCalledWith("manage_nas", {
    id: "local",
    revision: 3,
    command: {
      action: "create",
      user: "new_user",
      password: "new-secret",
      enabled: true,
      readOnly: true,
    },
  });
  expect(c.querySelector('input[name="password"]')).toBeNull();
  await click(button(c, "编辑账号 reader"));
  await click(button(c, "启用账号"));
  await click(button(c, "保存账号"));
  expect(rpc).toHaveBeenLastCalledWith("manage_nas", {
    id: "local",
    revision: 3,
    command: {
      action: "update",
      user: "reader",
      expectedSid: "reader-id",
      enabled: false,
    },
  });
  await click(button(c, "编辑账号 reader"));
  await input(c.querySelector('input[name="password"]')!, "rotated-password");
  await click(button(c, "保存账号"));
  expect(rpc).toHaveBeenLastCalledWith("manage_nas", {
    id: "local",
    revision: 3,
    command: {
      action: "update",
      user: "reader",
      expectedSid: "reader-id",
      password: "rotated-password",
    },
  });
  await click(button(c, "删除账号 reader"));
  expect(rpc).toHaveBeenLastCalledWith("manage_nas", {
    id: "local",
    revision: 3,
    command: { action: "delete", user: "reader", expectedSid: "reader-id" },
  });
});

it("refreshes account state after a failed change without discarding the draft", async () => {
  const c = await open();
  await click(button(c, "编辑账号 reader"));
  await input(c.querySelector('input[name="password"]')!, "rotated-password");
  rpc.mockRejectedValueOnce("无法更新账号");
  await click(button(c, "保存账号"));
  expect(rpc.mock.calls.map(([, args]: any) => args.command.action)).toEqual([
    "status",
    "update",
    "status",
  ]);
  expect(
    c.querySelector<HTMLInputElement>('input[name="password"]')?.value,
  ).toBe("rotated-password");
  expect(c.textContent).toContain("无法更新账号");
});

it("keeps read-only profiles in inspection mode", async () => {
  const c = await open(true);
  expect(c.textContent).toContain("reader");
  expect(c.textContent).not.toMatch(/添加账号|全量巡检/);
  expect(c.querySelector('[aria-label="编辑账号 reader"]')).toBeNull();
});

it("keeps account controls available while array status is unavailable", async () => {
  rpc.mockResolvedValueOnce({
    volumes: [],
    accounts: [],
    array: { name: "SnapRAID", needsSync: null, lastSync: 1, parityBytes: 512 },
  });
  const c = await open();
  expect(c.textContent).toContain("阵列状态不可用");
  expect(button(c, "同步校验").disabled).toBe(true);
  expect(button(c, "全量巡检").disabled).toBe(true);
  expect(button(c, "添加账号").disabled).toBe(false);
});

it("filters accounts locally while keeping the volume usage visible", async () => {
  const c = await open();
  await input(c.querySelector('input[type="search"]')!, "REA");
  expect(c.querySelector(".nas-percent")?.textContent).toBe("70%");
  expect(c.querySelectorAll(".nas-account")).toHaveLength(1);
  expect(c.querySelector(".nas-account")?.textContent).toContain("reader");
  expect(rpc).toHaveBeenCalledTimes(1);
});
