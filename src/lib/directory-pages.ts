import type { Directory } from "../types";

export const DIRECTORY_PAGE_SIZE = 1000;
export const directoryOffset = (value: Directory) =>
  value.next_offset ?? value.entries.length;

/** Accept a continuation only while its original view/snapshot is still active. */
export function appendDirectoryPage(
  current: Directory | null,
  requested: Directory,
  next: Directory,
): Directory | null {
  if (
    !current ||
    current.path !== requested.path ||
    current.snapshot !== requested.snapshot ||
    directoryOffset(current) !== directoryOffset(requested)
  )
    return current;
  if (
    next.path !== requested.path ||
    next.snapshot !== requested.snapshot ||
    directoryOffset(next) <= directoryOffset(requested)
  )
    return current;
  return {
    ...current,
    ...next,
    entries: [...current.entries, ...next.entries],
  };
}
