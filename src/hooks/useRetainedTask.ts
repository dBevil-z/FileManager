import { useEffect, useRef, useState } from "react";
import { request, errorText } from "../api";
import { t } from "../i18n";
import { useApp } from "../context";
import { useViewState } from "./useViewState";
import type { Job } from "../types";

/** Navigation detaches the view; only an explicit cancel stops the host job. */
export function useRetainedTask<T>(op: string) {
  const app = useApp();
  const latest = app.jobs.find((job) => job.op === op);
  const [id, setId] = useViewState<string | null>(
    `transient:${op}:job`,
    latest?.id || null,
  );
  const [busy, setBusy] = useState(Boolean(id));
  const [error, setError] = useState("");
  const [result, setResult] = useState<T | null>(null);
  const starting = useRef(false);
  useEffect(() => {
    if (!id) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setBusy(true);
    const poll = async () => {
      try {
        const job = (await request<Job[]>("jobs", { result_id: id })).find(
          (v) => v.id === id,
        );
        if (!active) return;
        if (!job || job.result_expired) throw new Error(t("任务结果已过期"));
        if (job.status === "done") {
          if (job.result === undefined) throw new Error(t("任务结果已过期"));
          setResult(job.result as T);
          setBusy(false);
        } else if (job.status === "failed" || job.status === "cancelled") {
          throw new Error(t(job.error || "任务未完成"));
        } else timer = setTimeout(() => void poll(), 300);
      } catch (e) {
        if (active) {
          setError(t(errorText(e)));
          setBusy(false);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id]);
  async function run(args: Record<string, unknown>) {
    if (starting.current) return;
    starting.current = true;
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const job = await request<{ id: string }>("job_start", { op, args });
      setId(job.id);
    } catch (e) {
      setError(t(errorText(e)));
      setBusy(false);
    } finally {
      starting.current = false;
    }
  }
  async function cancel() {
    if (!id) return;
    try {
      await request("job_cancel", { id });
    } catch (e) {
      setError(t(errorText(e)));
    }
  }
  return { run, cancel, busy, error, result };
}
