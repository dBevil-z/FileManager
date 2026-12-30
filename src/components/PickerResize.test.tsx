// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installViewDOM, mount } from "../test/view-ui";
import { PickerResize } from "./PickerResize";
import { Modal } from "./ui";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("resizes from edges and corners and restores the fitted size independently of navigation memory", async () => {
  installViewDOM();
  const close = vi.fn();
  const open = () =>
    mount(
      <Modal title="选择文件" className="file-picker" wide onClose={close}>
        <PickerResize />
      </Modal>,
    );
  const { container, unmount } = await open();
  const picker = container.querySelector<HTMLElement>(".file-picker")!;
  const width = () => picker.style.getPropertyValue("--picker-width");
  const height = () => picker.style.getPropertyValue("--picker-height");
  Object.defineProperties(picker, {
    offsetWidth: { get: () => Math.min(1000, parseInt(width()) || 940) },
    offsetHeight: { get: () => parseInt(height()) || 640 },
  });
  function drag(edge: string, x: number, y: number) {
    const target = picker.querySelector<HTMLElement>(`[data-edge="${edge}"]`)!;
    let captured = false;
    target.setPointerCapture = () => {
      captured = true;
    };
    target.hasPointerCapture = () => captured;
    const send = (event: string, clientX = 0, clientY = 0) =>
      target.dispatchEvent(
        new PointerEvent(event, {
          bubbles: true,
          isPrimary: true,
          clientX,
          clientY,
        }),
      );
    send("pointerdown");
    send("pointermove", x, y);
    send("lostpointercapture");
  }
  expect(picker.querySelectorAll(".picker-resize [data-edge]")).toHaveLength(8);
  drag("nw", 30, 50);
  expect([width(), height()]).toEqual(["880px", "540px"]);
  drag("s", -20, 10);
  expect([width(), height()]).toEqual(["880px", "560px"]);
  drag("e", 100, 20);
  expect([width(), height()]).toEqual(["1080px", "560px"]);
  expect(close).not.toHaveBeenCalled();
  await unmount();
  const reopened = (await open()).container.querySelector<HTMLElement>(
    ".file-picker",
  )!;
  expect(reopened.style.getPropertyValue("--picker-width")).toBe("1000px");
  expect(reopened.style.getPropertyValue("--picker-height")).toBe("560px");
});

it("drops malformed saved sizes", async () => {
  installViewDOM();
  localStorage.setItem(
    "filemanager-picker-layout",
    JSON.stringify({ size: [-2, "800px"] }),
  );
  const { container } = await mount(
    <Modal title="选择文件" className="file-picker" wide onClose={vi.fn()}>
      <PickerResize />
    </Modal>,
  );
  expect(
    container.querySelector(".file-picker")?.getAttribute("style"),
  ).toBeNull();
});
