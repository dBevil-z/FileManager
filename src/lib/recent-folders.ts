export function recentFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (path): path is string =>
          typeof path === "string" &&
          path.length <= 8192 &&
          (path.startsWith("/") ||
            /^fileos:bytes:[A-Za-z0-9_-]+$/.test(path)) &&
          !path.includes("\0"),
      ),
    ),
  ].slice(0, 20);
}

export function visitFolder(current: string[], path: string): string[] {
  if (current[0] === path) return current;
  return recentFolders([path, ...current]);
}
