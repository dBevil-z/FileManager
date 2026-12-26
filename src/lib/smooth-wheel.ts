// WebKitGTK delivers a mouse notch as one large pixel delta. Blend overlapping notches.
export function smoothWheel(box: HTMLElement) {
  const duration = 120;
  const steps: { start: number; delta: number }[] = [];
  let base = 0;
  let last = 0;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    steps.length = 0;
    frame = 0;
  };
  const move = () => {
    if (Math.abs(box.scrollTop - last) > 1) return stop();
    const now = performance.now();
    while (steps.length && now - steps[0].start >= duration)
      base += steps.shift()!.delta;
    let next = base;
    for (const step of steps) {
      const t = (now - step.start) / duration;
      next += step.delta * t * t * (3 - 2 * t);
    }
    box.scrollTop = last = Math.round(next);
    frame = steps.length ? requestAnimationFrame(move) : 0;
  };
  const wheel = (event: WheelEvent & { wheelDeltaY?: number }) => {
    const delta = event.deltaY;
    if (
      !event.cancelable ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.deltaX ||
      event.deltaMode !== 0 ||
      Math.abs(delta) < 40 ||
      Math.abs(event.wheelDeltaY ?? 0) !== 120
    )
      return stop();
    const top = box.scrollTop;
    if (delta < 0 ? top <= 0 : top >= box.scrollHeight - box.clientHeight)
      return stop();
    event.preventDefault();
    if (
      !steps.length ||
      steps[0].delta * delta < 0 ||
      Math.abs(top - last) > 1
    ) {
      steps.length = 0;
      base = last = top;
    }
    steps.push({ start: performance.now(), delta });
    if (!frame) frame = requestAnimationFrame(move);
  };
  box.addEventListener("wheel", wheel, { passive: false });
  box.addEventListener("pointerdown", stop);
  window.addEventListener("keydown", stop);
  return () => {
    stop();
    box.removeEventListener("wheel", wheel);
    box.removeEventListener("pointerdown", stop);
    window.removeEventListener("keydown", stop);
  };
}
