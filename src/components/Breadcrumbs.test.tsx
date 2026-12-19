// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { Breadcrumbs } from "./Breadcrumbs";
import { mount, click, button, installViewDOM } from "../test/view-ui";

it("shows every ancestor including home and navigates by the complete path", async () => {
  installViewDOM();
  const go = vi.fn();
  const ui = await mount(
    <Breadcrumbs path="/home/demo/Desktop/中文 folder" onNavigate={go} />,
  );
  const nav = ui.container.querySelector("nav")!;
  expect([...nav.querySelectorAll("button")].map((b) => b.textContent)).toEqual(
    ["/", "home", "demo", "Desktop", "中文 folder"],
  );
  await click(button(nav, "demo"));
  expect(go).toHaveBeenLastCalledWith("/home/demo");
  await click(button(nav, "/"));
  expect(go).toHaveBeenLastCalledWith("/");
  expect(nav.querySelector('[aria-current="location"]')?.textContent).toBe(
    "中文 folder",
  );
});

it("keeps an encoded non-UTF8 path intact", async () => {
  installViewDOM();
  const go = vi.fn();
  const path = "fileos:bytes:L3RtcC9yYXct_w";
  const ui = await mount(
    <Breadcrumbs path={path} displayPath="/tmp/raw-�" onNavigate={go} />,
  );
  await click(button(ui.container, "/tmp/raw-�"));
  expect(go).toHaveBeenCalledWith(path);
});
