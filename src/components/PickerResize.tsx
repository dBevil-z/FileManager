import { useLayoutEffect, useRef } from "react";
import { readPickerLayout, savePickerLayout } from "./picker-layout";
import "../styles/picker-resize.css";

const edges = ["n", "e", "s", "w", "ne", "nw", "sw", "se"];

function dialog(handle: HTMLElement) {
  return handle.closest<HTMLElement>(".file-picker")!;
}

export function PickerResize() {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef({ x: 0, y: 0, width: 0, height: 0 });
  useLayoutEffect(() => {
    const { size } = readPickerLayout();
    if (!size) return;
    const { style } = dialog(root.current!);
    style.setProperty("--picker-width", `${size[0]}px`);
    style.setProperty("--picker-height", `${size[1]}px`);
  }, []);
  return (
    <div className="picker-resize" aria-hidden="true" ref={root}>
      {edges.map((edge) => (
        <span
          key={edge}
          data-edge={edge}
          className={edge.length === 2 ? "corner" : undefined}
          style={{ cursor: `${edge}-resize` }}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.preventDefault();
            const box = dialog(e.currentTarget);
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              width: box.offsetWidth,
              height: box.offsetHeight,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const { style } = dialog(e.currentTarget);
            const { x, y, width, height } = drag.current;
            // The backdrop keeps the dialog centered, so both sides move.
            if (edge.includes("e") || edge.includes("w")) {
              const dx = edge.includes("e") ? e.clientX - x : x - e.clientX;
              style.setProperty("--picker-width", `${width + 2 * dx}px`);
            }
            if (edge.includes("s") || edge.includes("n")) {
              const dy = edge.includes("s") ? e.clientY - y : y - e.clientY;
              style.setProperty("--picker-height", `${height + 2 * dy}px`);
            }
          }}
          onLostPointerCapture={(e) => {
            const box = dialog(e.currentTarget);
            const { offsetWidth: width, offsetHeight: height } = box;
            if (width !== drag.current.width || height !== drag.current.height)
              savePickerLayout({ size: [width, height] });
          }}
        />
      ))}
    </div>
  );
}
