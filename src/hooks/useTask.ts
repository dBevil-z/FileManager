import { useEffect, useRef, useState } from "react";
import { errorText, request } from "../api";
import { t } from "../i18n";
import type { Job } from "../types";

export function useTask<T>() {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<T | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function run(op: string, args: object) {
    controller.current?.abort();
    const task = new AbortController();
    controller.current = task;
    setError("");
    setResult(null);
    setBusy(true);
    let id: string | undefined;
    try {
      ({ id } = await request<{ id: string }>("job_start", { op, args }));
      while (!task.signal.aborted) {
        const job = (await request<Job[]>("jobs", { result_id: id })).find(
          (item) => item.id === id,
        );
        if (task.signal.aborted) break;
        if (!job) throw new Error(t("任务结果已过期"));
        if (job.status === "done") {
          if (job.result === undefined) throw new Error(t("任务结果已过期"));
          const value = job.result as T;
          setResult(value);
          return value;
        }
        if (job.status === "failed" || job.status === "cancelled")
          throw new Error(t(job.error || "任务未完成"));
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } catch (reason) {
      if (!task.signal.aborted) setError(errorText(reason));
    } finally {
      if (id && task.signal.aborted)
        void request("job_cancel", { id }).catch(() => {});
      if (controller.current === task && !task.signal.aborted) setBusy(false);
    }
  }

  function cancel() {
    controller.current?.abort();
    setBusy(false);
  }

  return { run, cancel, busy, error, result };
}
