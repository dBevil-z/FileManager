import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, request } from "../api";
import { t } from "../i18n";
import type { Entry, Job } from "../types";

export type SearchArgs = {
  roots: string[];
  query: string;
  kind?: string;
  extension?: string;
  tag?: string;
  min_size?: number;
  max_size?: number;
  modified_days?: number;
  text_mode?: boolean;
  show_hidden?: boolean;
  machine?: boolean;
  index_only?: boolean;
  ephemeral?: boolean;
  limit?: number;
};
export type SearchResult = {
  entries: Entry[];
  visited: number;
  truncated: boolean;
  warnings?: string[];
  reason?: string;
  index_status?: "available" | "unavailable";
  skipped?: number;
  current?: string;
  cancelled?: boolean;
  index_only?: boolean;
};

export function useSearch() {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const cancel = useCallback(() => {
    if (!pending.current) return;
    pending.current.abort();
    pending.current = null;
    setBusy(false);
    setResult((prev) => prev && { ...prev, cancelled: true });
  }, []);

  const reset = useCallback(() => {
    cancel();
    setError("");
    setResult(null);
  }, [cancel]);

  const run = useCallback(async (args: SearchArgs) => {
    pending.current?.abort();
    const task = new AbortController();
    const { signal } = task;
    pending.current = task;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const { id } = await request<{ id: string }>("job_start", {
        op: "search",
        args,
      });
      const stop = () => void request("job_cancel", { id }).catch(() => {});
      // The host may assign an id after the user has already changed the query.
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      let revision: number | undefined;
      while (!signal.aborted) {
        const [job] = await request<(Job & { result_revision?: number })[]>(
          "jobs",
          {
            result_id: id,
            only_requested: true,
            result_revision: revision,
            consume: true,
          },
        );
        if (signal.aborted) return;
        if (!job || job.id !== id || job.result_expired)
          throw new Error(t("任务结果已过期"));
        if (job.status === "cancelled") {
          setResult((prev) => prev && { ...prev, cancelled: true });
          return;
        }
        if (job.status === "failed")
          throw new Error(t(job.error || "任务未完成"));
        if (job.result) {
          revision = job.result_revision;
          setResult({
            ...(job.result as SearchResult),
            index_only: args.index_only,
          });
        }
        if (job.status === "done") {
          if (!job.result) throw new Error(t("任务结果已过期"));
          return;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, args.index_only ? 60 : 150),
        );
      }
    } catch (reason) {
      if (!signal.aborted) {
        task.abort();
        setError(errorText(reason));
      }
    } finally {
      if (pending.current === task) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, []);

  return { run, cancel, reset, busy, error, result };
}
