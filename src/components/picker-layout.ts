import { isFileView, type FileView } from "./FileViewSwitch";

type PickerLayout = {
  view?: FileView;
  size?: [number, number];
  expanded?: boolean;
};

const key = "filemanager-picker-layout";

export function readPickerLayout(): PickerLayout {
  try {
    const { view, size, expanded } = JSON.parse(
      localStorage.getItem(key) ?? "{}",
    );
    return {
      view: isFileView(view) ? view : undefined,
      expanded: expanded === true,
      size:
        Array.isArray(size) &&
        size.length === 2 &&
        size.every((n) => Number.isSafeInteger(n) && n > 0)
          ? [size[0], size[1]]
          : undefined,
    };
  } catch {
    return {};
  }
}

export function savePickerLayout(change: PickerLayout) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ ...readPickerLayout(), ...change }),
    );
  } catch {
    // Storage may be disabled or full. The open picker remains usable.
  }
}
