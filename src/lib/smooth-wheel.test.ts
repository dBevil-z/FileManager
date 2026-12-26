// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { smoothWheel } from "./smooth-wheel";

it("blends mouse notches, stops on reversal and leaves precision input alone", () => {
  vi.useFakeTimers();
  const box = document.createElement("div");
  Object.defineProperty(box, "scrollHeight", { value: 1000 });
  const wheel = (deltaY: number, ctrlKey = false) => {
    const event = new WheelEvent("wheel", {
      deltaY,
      ctrlKey,
      cancelable: true,
    });
    Object.defineProperty(event, "wheelDeltaY", { value: -120 });
    box.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    const detach = smoothWheel(box);
    expect(wheel(-133)).toBe(false);
    expect(wheel(133)).toBe(true);
    vi.advanceTimersByTime(48);
    expect(box.scrollTop).toBeGreaterThan(0);
    expect(box.scrollTop).toBeLessThan(133);
    wheel(133);
    vi.advanceTimersByTime(160);
    expect(box.scrollTop).toBe(266);
    wheel(133);
    vi.advanceTimersByTime(48);
    const turn = box.scrollTop;
    wheel(-133);
    vi.advanceTimersByTime(160);
    expect(box.scrollTop).toBe(turn - 133);
    expect(wheel(4)).toBe(false);
    expect(wheel(133, true)).toBe(false);
    wheel(133);
    detach();
    vi.advanceTimersByTime(160);
    expect(box.scrollTop).toBe(turn - 133);
    expect(wheel(133)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
