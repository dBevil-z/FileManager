import { useRef, useState } from "react";
import { errorText, request } from "../api";
import { useApp } from "../context";
import { t } from "../i18n";
import {
  appendDirectoryPage,
  directoryOffset,
  DIRECTORY_PAGE_SIZE,
} from "../lib/directory-pages";
import type { Directory } from "../types";
import { useAsync } from "./useAsync";

export function useDirectoryListing(
  path: string,
  hidden: boolean,
  revision = 0,
) {
  const { notify } = useApp();
  const listing = useRef<AbortSignal | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState("");
  const options = {
    path,
    show_hidden: hidden,
    limit: DIRECTORY_PAGE_SIZE,
    paged: true,
  };
  const load = useAsync<Directory>(
    async (signal) => {
      listing.current = signal;
      setLoadingMore(false);
      setPageError("");
      const page = await request<Directory>("list_directory", options);
      return { ...page, show_hidden: hidden };
    },
    [path, hidden, revision],
  );
  const current = load.data;
  const more =
    !!current &&
    current.path === path &&
    current.show_hidden === hidden &&
    directoryOffset(current) < current.total;
  async function loadMore() {
    const signal = listing.current;
    if (
      !current ||
      !more ||
      load.loading ||
      loadingMore ||
      !signal ||
      signal.aborted
    )
      return;
    setLoadingMore(true);
    try {
      const next = await request<Directory>("list_directory", {
        ...options,
        snapshot: current.snapshot,
        offset: directoryOffset(current),
      });
      if (signal.aborted) return;
      const appended = appendDirectoryPage(current, current, next);
      if (!appended || appended === current)
        throw new Error(t("目录列表已过期或改变，请刷新后重试"));
      load.setData((old) => (old === current ? appended : old));
      setPageError("");
    } catch (e) {
      if (signal.aborted) return;
      const message = t(errorText(e));
      setPageError(message);
      notify(message, true);
    } finally {
      if (!signal.aborted) setLoadingMore(false);
    }
  }
  return { ...load, more, loadingMore, pageError, loadMore };
}
