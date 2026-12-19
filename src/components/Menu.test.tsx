// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { Menu } from "./ui";
import { mount, click, button, installViewDOM } from "../test/view-ui";

it("opens a submenu with the keyboard, returns with Escape, and closes the whole menu on an action", async () => {
  installViewDOM();
  const close = vi.fn(),
    action = vi.fn();
  const ui = await mount(
    <Menu
      x={100}
      y={100}
      close={close}
      items={[{ label: "New", children: [{ label: "Text", action }] }]}
    />,
  );
  const parent = button(ui.container, "New");
  await act(async () => {
    parent.focus();
    parent.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
  });
  expect(document.activeElement?.textContent).toBe("Text");
  expect(ui.container.querySelectorAll('[role="menu"]')).toHaveLength(2);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
  expect(ui.container.querySelectorAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(parent);
  expect(close).not.toHaveBeenCalled();
  await click(parent);
  await click(button(ui.container, "Text"));
  expect(action).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("places a submenu to the left when the right edge has no room", async () => {
  installViewDOM();
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({ width: 205, height: 200 } as DOMRect);
  const ui = await mount(
    <Menu
      x={1000}
      y={700}
      anchorLeft={780}
      close={vi.fn()}
      items={[{ label: "Text" }]}
    />,
  );
  expect(
    (ui.container.querySelector('[role="menu"]') as HTMLElement).style.left,
  ).toBe("575px");
  rect.mockRestore();
});
