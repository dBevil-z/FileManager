import type { DragEvent } from "react";
import { desktop, errorText, native } from "../api";
import type { AppContextValue } from "../context";

// Shared only inside this webview. External drags always default to copy.
export const dragState: { paths: string[]; kind: "copy" | "move" } = {
  paths: [],
  kind: "move",
};

export function startFileDrag(
  event: DragEvent,
  paths: string[],
  kind: "copy" | "move",
  notify: AppContextValue["notify"],
) {
  if (!native) {
    event.dataTransfer.setData(
      "application/x-filemanager-paths",
      JSON.stringify(paths),
    );
    event.dataTransfer.setData(
      "text/uri-list",
      paths
        .filter((path) => path.startsWith("/"))
        .map(
          (path) =>
            "file://" + path.split("/").map(encodeURIComponent).join("/"),
        )
        .join("\r\n"),
    );
    event.dataTransfer.effectAllowed = "copyMove";
    return;
  }
  event.preventDefault();
  dragState.paths = paths;
  dragState.kind = kind;
  void desktop("drag_files", { paths, kind }).catch((error) => {
    if (dragState.paths === paths) endNativeDrag(true);
    notify(errorText(error), true);
  });
}

export function webDropPaths(event: DragEvent): string[] {
  const raw = event.dataTransfer.getData("application/x-filemanager-paths");
  if (!raw) return [];
  try {
    const paths = JSON.parse(raw);
    if (
      Array.isArray(paths) &&
      paths.every(
        (path) =>
          typeof path === "string" &&
          (path.startsWith("/") || path.startsWith("fileos:bytes:")),
      )
    )
      return paths;
  } catch {
    // An unrelated web drag must never reuse a previous file selection.
  }
  return [];
}

export function endNativeDrag(cancelled: boolean) {
  highlightNativeDropTarget(null);
  const paths = dragState.paths;
  if (cancelled) dragState.paths = [];
  // A successful GTK drag can end before the queued drop reaches this webview.
  else if (paths.length)
    setTimeout(() => {
      if (dragState.paths === paths) dragState.paths = [];
    }, 500);
}

export function takeDropKind(paths: string[]) {
  const source = dragState.paths;
  dragState.paths = [];
  return paths.length &&
    paths.length === source.length &&
    paths.every((path, index) => path === source[index])
    ? dragState.kind
    : "copy";
}

export function dropPath(target: Element | null) {
  return target?.closest<HTMLElement>("[data-drop-path]")?.dataset.dropPath;
}

export function nativeDropTarget(
  position: { x: number; y: number },
  gtkScale: number,
) {
  // GTK logical pixels and WebKit CSS pixels differ with fractional font DPI.
  const ratio = gtkScale / window.devicePixelRatio;
  return document.elementFromPoint(position.x * ratio, position.y * ratio);
}

export function leaveDropTarget(event: DragEvent<HTMLElement>) {
  const target = event.currentTarget;
  if (target.contains(event.relatedTarget as Node | null)) return;
  if (target.contains(document.elementFromPoint(event.clientX, event.clientY)))
    return;
  target.classList.remove("drop-target");
}

let nativeTarget: HTMLElement | null = null;
export function highlightNativeDropTarget(target: HTMLElement | null) {
  if (nativeTarget === target) return;
  nativeTarget?.classList.remove("drop-target");
  nativeTarget = target;
  nativeTarget?.classList.add("drop-target");
}
