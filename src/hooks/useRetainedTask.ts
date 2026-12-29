import { useEffect, useRef, useState } from "react";
import { request, errorText } from "../api";
import { t } from "../i18n";
import { useApp } from "../context";
import { useViewState } from "./useViewState";
import type { Job } from "../types";

/** Navigation detaches the view; only an explicit cancel stops the host job. */
export function useRetainedTask<T>(op: string) {
  const app = useApp();
  const latest = app.jobs.filter((job) => job.op === op).at(-1)?.id;
  const [id, setId] = useViewState<string | null>(
    `transient:${op}:job`,
    latest || null,
  );
  const [busy, setBusy] = useState(Boolean(id));
  const [error, setError] = useState("");
  const [result, setResult] = useState<T | null>(null);
  const starting = useRef<Promise<{ id: string }> | null>(null);
  useEffect(() => {
    if (!id && latest && !busy && !error) setId(latest);
  }, [id, latest, busy, error, setId]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setBusy(true);
    const poll = async () => {
      try {
        const job = (
          await request<Job[]>("jobs", { result_id: id, only_requested: true })
        ).find((v) => v.id === id);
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
    setId(null);
    setError("");
    setResult(null);
    setBusy(true);
    try {
      starting.current = request<{ id: string }>("job_start", { op, args });
      setId((await starting.current).id);
    } catch (e) {
      setError(t(errorText(e)));
      setBusy(false);
    } finally {
      starting.current = null;
    }
  }
  async function cancel() {
    try {
      const target = starting.current ? (await starting.current).id : id;
      if (target) await request("job_cancel", { id: target });
    } catch (e) {
      setError(t(errorText(e)));
    }
  }
  const job = app.jobs.find((job) => job.id === id);
  return { run, cancel, busy, error, result, job };
}
