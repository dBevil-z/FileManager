use crate::{Core, Result, err, str_arg};
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    collections::HashMap,
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Instant,
};
#[derive(Default)]
pub struct Job {
    pub cancelled: AtomicBool,
    pub paused: AtomicBool,
    pause_wait: Mutex<()>,
    pause_wake: Condvar,
    pub state: Mutex<Value>,
}
pub type Jobs = Arc<Mutex<HashMap<String, Arc<Job>>>>;
thread_local! { static CURRENT:RefCell<Option<Arc<Job>>>=const{RefCell::new(None)}; static LAST:RefCell<Option<Instant>>=const{RefCell::new(None)}; }

// Reuse the transfer and converter cancellation checkpoints without publishing a task or its result.
pub(crate) fn with_job<T>(job: Arc<Job>, run: impl FnOnce() -> Result<T>) -> Result<T> {
    struct Restore(Option<Arc<Job>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            CURRENT.set(self.0.take());
        }
    }
    let _restore = Restore(CURRENT.replace(Some(job)));
    checkpoint()?;
    run()
}

pub fn mark_running() {
    CURRENT.with(|j| {
        if let Some(job) = j.borrow().as_ref() {
            if let Ok(mut state) = job.state.lock() {
                state["status"] = json!(if job.paused.load(Ordering::Relaxed) {
                    "paused"
                } else {
                    "running"
                });
            }
        }
    });
}
fn current_job() -> Option<Arc<Job>> {
    CURRENT.with(|j| j.borrow().as_ref().cloned())
}
pub(crate) fn cancelled() -> bool {
    CURRENT.with(|j| {
        j.borrow()
            .as_ref()
            .is_some_and(|j| j.cancelled.load(Ordering::Relaxed))
    })
}
pub(crate) fn partial_result(value: &Value) {
    CURRENT.with(|j| {
        if let Some(job) = j.borrow().as_ref() {
            if let Ok(mut state) = job.state.lock() {
                state["result_bytes"] =
                    json!(serde_json::to_vec(value).map(|v| v.len()).unwrap_or(0));
                state["result"] = value.clone();
            }
        }
    });
}
pub(crate) fn search_snapshot(make_result: impl FnOnce() -> Value) {
    CURRENT.with(|current| {
        if let Some(job) = current.borrow().as_ref()
            && let Ok(mut state) = job.state.lock()
            && !job.cancelled.load(Ordering::Relaxed)
        {
            state["result"] = make_result();
            state["result_revision"] = json!(state["result_revision"].as_u64().unwrap_or(0) + 1);
        }
    });
}
pub fn checkpoint() -> Result<()> {
    let Some(job) = current_job() else {
        return Ok(());
    };
    let mut wait = job.pause_wait.lock().map_err(err)?;
    loop {
        if job.cancelled.load(Ordering::Relaxed) {
            return Err("操作已取消；已完成部分可撤销，源文件已保留".into());
        }
        let mut state = job.state.lock().map_err(err)?;
        if job.paused.load(Ordering::Relaxed) {
            state["status"] = json!("paused");
            drop(state);
            wait = job.pause_wake.wait(wait).map_err(err)?;
            continue;
        }
        // Pause stores the flag before taking the state lock. Recheck while
        // holding the lock so mark_running cannot erase a concurrent pause.
        if job.paused.load(Ordering::Relaxed) {
            continue;
        }
        if state["status"] == "paused" {
            state["status"] = json!("running");
        }
        return Ok(());
    }
}
pub fn progress(current: &str, bytes: u64, completed: u64, total: u64) {
    CURRENT.with(|j| {
        if let Some(j) = j.borrow().as_ref() {
            LAST.with(|l| {
                let mut l = l.borrow_mut();
                if l.is_some_and(|v| v.elapsed().as_millis() < 80) {
                    return;
                }
                *l = Some(Instant::now());
                if let Ok(mut s) = j.state.lock() {
                    s["current"] = json!(current);
                    s["bytes"] = json!(bytes);
                    if total > 0 || s["op"] == "clean_scan" {
                        s["completed"] = json!(completed);
                        s["total"] = json!(total);
                    }
                }
            })
        }
    })
}
pub fn start(core: &Core, args: &Value) -> Result<Value> {
    let admission = core.job_admission.lock().map_err(err)?;
    if *admission {
        return Err("应用正在重启，无法加入新的后台任务".into());
    }
    let op = str_arg(args, "op")?;
    if !matches!(
        op,
        "operate"
            | "batch_tools"
            | "archive_inspect"
            | "archive_compress"
            | "archive_extract"
            | "tidy_apply"
            | "clean_scan"
            | "clean_apply"
            | "tidy_plan"
            | "folder_size"
            | "directory_usage"
            | "remote_usage"
            | "remote_bucket_usage"
            | "packages"
            | "agent_usage"
            | "agent_projects"
            | "search"
            | "checksum_verify"
            | "compare_preview"
            | "compare_apply"
            | "plugin_run"
            | "remote_upload"
            | "remote_download"
            | "remote_transfer"
            | "remote_sync_preview"
            | "remote_sync_apply"
            | "remote_transfer_retry"
    ) {
        return Err("此操作不支持后台队列".into());
    }
    let parameters = &args["args"];
    let mut details = serde_json::Map::new();
    for key in [
        "path",
        "destination",
        "local_dir",
        "left",
        "right",
        "direction",
        "name",
    ] {
        if op != "search"
            && let Some(value) = parameters[key].as_str().filter(|value| value.len() <= 4096)
        {
            details.insert(key.into(), json!(value));
        }
    }
    if op != "search"
        && let Some(paths) = parameters["local_paths"]
            .as_array()
            .or_else(|| parameters["paths"].as_array())
    {
        if let Some(first) = paths
            .first()
            .and_then(Value::as_str)
            .filter(|path| path.len() <= 4096)
        {
            details.insert("first_path".into(), json!(first));
        }
        details.insert("selection_count".into(), json!(paths.len()));
    }
    let ephemeral = (op == "search" && parameters["index_only"] == true)
        || (op == "clean_scan" && parameters["overview"] == true)
        || (matches!(op, "search" | "folder_size") && parameters["ephemeral"] == true);
    let id = uuid::Uuid::new_v4().to_string();
    let job = Arc::new(Job {
        cancelled: AtomicBool::new(false),
        paused: AtomicBool::new(false),
        pause_wait: Mutex::new(()),
        pause_wake: Condvar::new(),
        state: Mutex::new(
            json!({"id":id,"op":op,"created":chrono::Utc::now().timestamp_millis(),"status":"queued","completed":0,"total":0,"bytes":0,"current":"","details":details}),
        ),
    });
    if ephemeral {
        job.state.lock().map_err(err)?["ephemeral"] = json!(true);
    }
    {
        let mut jobs = core.jobs.lock().map_err(err)?;
        let pending = jobs
            .values()
            .filter(|job| {
                job.state.lock().is_ok_and(|s| {
                    matches!(s["status"].as_str(), Some("queued" | "running" | "paused"))
                })
            })
            .count();
        if pending >= 32 {
            return Err("后台队列已满，请等待部分任务完成".into());
        }
        let tracked = jobs.iter().filter_map(|(id, job)| {
            let state = job.state.lock().ok()?;
            ((state["ephemeral"] == true) == ephemeral).then(|| (id, state["finished_at"].as_i64()))
        });
        if tracked.clone().count() >= if ephemeral { 8 } else { 100 } {
            let oldest = tracked
                .filter_map(|(id, finished)| finished.map(|time| (id, time)))
                .min_by_key(|(_, time)| *time)
                .map(|(id, _)| id.clone());
            if let Some(oldest) = oldest {
                jobs.remove(&oldest);
            }
        }
        jobs.insert(id.clone(), job.clone());
    }
    drop(admission);
    let core = core.clone();
    let op = op.to_owned();
    let input = json!({"op":op,"args":args["args"]});
    std::thread::spawn(move || {
        CURRENT.with(|c| *c.borrow_mut() = Some(job.clone()));
        if checkpoint().is_err() {
            {
                let mut state = job.state.lock().unwrap();
                state["status"] = json!("cancelled");
                state["finished_at"] = json!(chrono::Utc::now().timestamp_millis());
            }
            if job
                .state
                .lock()
                .is_ok_and(|state| state["ephemeral"] == true)
                && let Ok(mut jobs) = core.jobs.lock()
            {
                jobs.retain(|_, candidate| !Arc::ptr_eq(candidate, &job));
            }
            let _ = prune_results(&core);
            return;
        }
        // At most three jobs perform work. The queue is also bounded, and a
        // cancelled queued job never reaches the filesystem operation.
        let (slots, available) = &*core.job_slots;
        let mut occupied = slots.lock().unwrap();
        while *occupied >= 3 && !job.cancelled.load(Ordering::Relaxed) {
            occupied = available
                .wait_timeout(occupied, std::time::Duration::from_millis(100))
                .unwrap()
                .0;
        }
        *occupied += 1;
        drop(occupied);
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            checkpoint().and_then(|_| core.request(input))
        }));
        *slots.lock().unwrap() -= 1;
        available.notify_one();
        let mut s = job.state.lock().unwrap();
        match result {
            _ if op == "search" && job.cancelled.load(Ordering::Relaxed) => {
                s["status"] = json!("cancelled");
            }
            Ok(Ok(v)) => {
                s["status"] = json!("done");
                if op == "clean_scan" {
                    s["total"] = v["visited"].clone();
                }
                s["completed"] = s["total"].clone();
                s["result_bytes"] = json!(serde_json::to_vec(&v).map(|v| v.len()).unwrap_or(0));
                s["result"] = v;
                if op == "search" {
                    s["result_revision"] = json!(s["result_revision"].as_u64().unwrap_or(0) + 1);
                }
            }
            Ok(Err(e)) => {
                s["status"] = json!(if job.cancelled.load(Ordering::Relaxed) {
                    "cancelled"
                } else {
                    "failed"
                });
                s["error"] = json!(e)
            }
            Err(_) => {
                s["status"] = json!("failed");
                s["error"] = json!("任务异常中止，请检查操作历史")
            }
        }
        if op == "search" && s["status"] != "done" {
            clear_search_result(&mut s);
        }
        if matches!(
            op.as_str(),
            "remote_transfer" | "remote_sync_apply" | "remote_transfer_retry"
        ) && s["result"]["total"].is_u64()
        {
            let summary = s["result"].clone();
            // A cancelled or partially failed batch can still have written files.
            if summary["upload"] == true {
                s["remote_write"] =
                    json!({"id": summary["connection_id"], "bucket": summary["bucket"]});
            }
            s["total"] = summary["total"].clone();
            s["completed"] = json!(
                summary["total"]
                    .as_u64()
                    .unwrap_or(0)
                    .saturating_sub(summary["pending"].as_u64().unwrap_or(0))
            );
            s["bytes"] = summary["bytes"].clone();
            if s["status"] == "done"
                && (summary["failed"].as_u64().unwrap_or(0) > 0
                    || summary["pending"].as_u64().unwrap_or(0) > 0)
            {
                s["status"] = json!("failed");
                s["error"] = json!("部分项目传输失败，请查看逐项结果");
            }
        }
        if op == "batch_tools" {
            let succeeded = s["result"]["count"].as_u64().unwrap_or(0);
            let failed = s["result"]["failures"].as_array().map_or(0, Vec::len) as u64;
            if failed > 0 {
                s["completed"] = json!(succeeded);
                s["total"] = json!(succeeded + failed);
                s["status"] = json!("failed");
                s["error"] = json!("部分文件处理失败，请查看任务详情");
            }
        }
        s["finished_at"] = json!(chrono::Utc::now().timestamp_millis());
        let remove = ephemeral && s["status"] == "cancelled";
        drop(s);
        if remove && let Ok(mut jobs) = core.jobs.lock() {
            jobs.retain(|_, candidate| !Arc::ptr_eq(candidate, &job));
        }
        let _ = prune_results(&core);
    });
    Ok(json!({"id":id}))
}
fn prune_results(core: &Core) -> Result<()> {
    let mut jobs = core.jobs.lock().map_err(err)?;
    let now = chrono::Utc::now().timestamp_millis();
    jobs.retain(|_, job| {
        job.state.lock().is_ok_and(|state| {
            state["ephemeral"] != true
                || state["finished_at"]
                    .as_i64()
                    .is_none_or(|t| now - t <= 15_000)
        })
    });
    let mut completed: Vec<_> = jobs
        .values()
        .filter_map(|j| {
            j.state
                .lock()
                .ok()
                .and_then(|s| s["finished_at"].as_i64().map(|t| (t, j.clone())))
        })
        .collect();
    completed.sort_by_key(|(t, _)| std::cmp::Reverse(*t));
    let mut bytes = [0u64; 3];
    let mut retained = [0; 3];
    for (finished, j) in completed {
        let mut state = j.state.lock().map_err(err)?;
        if state.get("result").is_none() {
            continue;
        }
        let search = state["op"] == "search";
        let group = if state["ephemeral"] == true {
            2
        } else {
            usize::from(search)
        };
        let ttl = if search { 15_000 } else { 15 * 60 * 1000 };
        let size = state["result_bytes"].as_u64().unwrap_or(0);
        if now - finished > ttl
            || retained[group] >= 8
            || bytes[group].saturating_add(size) > 16 * 1024 * 1024
        {
            if search {
                clear_search_result(&mut state);
            } else {
                // An unexecuted operation still needs confirmation after its conflict list expires.
                if state["result"]["requires_confirmation"] == true {
                    state["requires_confirmation"] = json!(true);
                }
                state.as_object_mut().unwrap().remove("result");
            }
            state["result_expired"] = json!(true);
        } else {
            retained[group] += 1;
            bytes[group] += size;
        }
    }
    Ok(())
}
fn clear_search_result(state: &mut Value) {
    let fields = state.as_object_mut().unwrap();
    fields.remove("result");
    fields.remove("result_bytes");
    fields.remove("current");
}
pub fn list(core: &Core, args: &Value) -> Result<Value> {
    prune_results(core)?;
    let mut jobs = core.jobs.lock().map_err(err)?;
    let result_id = args["result_id"].as_str();
    let only_requested = args["only_requested"] == true;
    let candidates: Box<dyn Iterator<Item = _>> = if only_requested {
        Box::new(result_id.and_then(|id| jobs.get_key_value(id)).into_iter())
    } else {
        Box::new(jobs.iter())
    };
    let mut remove = None;
    let mut states: Vec<_> = candidates
        .filter_map(|(id, j)| {
            j.state.lock().ok().and_then(|mut s| {
                // Status polling must never clone or transport every scan/report.
                let requested = result_id == Some(id.as_str());
                let search = s["op"] == "search";
                let ephemeral = s["ephemeral"] == true;
                if ephemeral && !requested {
                    return None;
                }
                let finished = s["finished_at"].is_i64();
                let consume =
                    (search || ephemeral) && requested && finished && args["consume"] == true;
                let include_result = requested
                    && (!search || consume || s["result_revision"] != args["result_revision"]);
                let mut summary: serde_json::Map<String, Value> = s
                    .as_object()
                    .unwrap()
                    .iter()
                    .filter(|(key, _)| key.as_str() != "result" || (include_result && !consume))
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect();
                if !requested
                    && (s["result"]["requires_confirmation"] == true
                        || s["requires_confirmation"] == true)
                {
                    summary.insert("result".into(), json!({"requires_confirmation":true}));
                }
                if consume {
                    if let Some(value) = s.as_object_mut().unwrap().remove("result") {
                        summary.insert("result".into(), value);
                    }
                    clear_search_result(&mut s);
                    if ephemeral {
                        remove = Some(id.clone());
                    }
                }
                Some(Value::Object(summary))
            })
        })
        .collect();
    if let Some(id) = remove {
        jobs.remove(&id);
    }
    states.sort_by_key(|state| state["created"].as_i64().unwrap_or(0));
    Ok(Value::Array(states))
}
pub fn cancel(core: &Core, args: &Value) -> Result<Value> {
    let mut jobs = core.jobs.lock().map_err(err)?;
    let id = str_arg(args, "id")?;
    let j = jobs.get(id).ok_or("任务不存在")?;
    let _wake = j.pause_wait.lock().map_err(err)?;
    j.cancelled.store(true, Ordering::Relaxed);
    j.pause_wake.notify_all();
    let mut state = j.state.lock().map_err(err)?;
    let remove = state["ephemeral"] == true && state["finished_at"].is_i64();
    if state["op"] == "search" {
        clear_search_result(&mut state);
    }
    drop(state);
    drop(_wake);
    if remove {
        jobs.remove(id);
    }
    Ok(json!({"ok":true}))
}
pub fn pause(core: &Core, args: &Value) -> Result<Value> {
    let jobs = core.jobs.lock().map_err(err)?;
    let id = str_arg(args, "id")?;
    let j = jobs.get(id).ok_or("任务不存在")?;
    if j.cancelled.load(Ordering::Relaxed) {
        return Err("任务已取消".into());
    }
    let _wake = j.pause_wait.lock().map_err(err)?;
    let mut state = j.state.lock().map_err(err)?;
    if !matches!(state["status"].as_str(), Some("queued" | "running")) {
        return Err("任务当前无法暂停".into());
    }
    j.paused.store(true, Ordering::Relaxed);
    state["status"] = json!("paused");
    Ok(json!({"ok":true}))
}
pub fn resume(core: &Core, args: &Value) -> Result<Value> {
    let jobs = core.jobs.lock().map_err(err)?;
    let id = str_arg(args, "id")?;
    let j = jobs.get(id).ok_or("任务不存在")?;
    if j.cancelled.load(Ordering::Relaxed) {
        return Err("任务已取消".into());
    }
    let _wake = j.pause_wait.lock().map_err(err)?;
    let mut state = j.state.lock().map_err(err)?;
    if state["status"] != "paused" {
        return Err("任务当前没有暂停".into());
    }
    j.paused.store(false, Ordering::Relaxed);
    state["status"] = json!("running");
    j.pause_wake.notify_all();
    Ok(json!({"ok":true}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_snapshots_only_resend_changes_and_completed_index_results_are_consumed() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        let index = Arc::new(Job {
            cancelled: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            pause_wait: Mutex::new(()),
            pause_wake: Condvar::new(),
            state: Mutex::new(
                json!({"id":"index","op":"search","status":"running","ephemeral":true}),
            ),
        });
        core.jobs
            .lock()
            .unwrap()
            .insert("index".into(), index.clone());
        let report = Arc::new(Job {
            cancelled: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            pause_wait: Mutex::new(()),
            pause_wake: Condvar::new(),
            state: Mutex::new(
                json!({"id":"report","op":"clean_scan","status":"done","result":{"total":1},"finished_at":chrono::Utc::now().timestamp_millis()}),
            ),
        });
        core.jobs.lock().unwrap().insert("report".into(), report);

        CURRENT.with(|current| *current.borrow_mut() = Some(index.clone()));
        search_snapshot(|| json!({"total":50}));
        CURRENT.with(|current| *current.borrow_mut() = None);
        assert_eq!(
            list(&core, &json!({})).unwrap().as_array().unwrap().len(),
            1
        );
        let poll = |revision| {
            list(&core, &json!({"result_id":"index","only_requested":true,"consume":true,"result_revision":revision})).unwrap()
        };
        assert_eq!(poll(0)[0]["result"]["total"], 50);
        assert!(poll(1)[0].get("result").is_none());
        {
            let mut state = index.state.lock().unwrap();
            state["status"] = json!("done");
            state["finished_at"] = json!(chrono::Utc::now().timestamp_millis());
        }
        assert_eq!(poll(1)[0]["result"]["total"], 50);
        assert_eq!(poll(1), json!([]));
        assert_eq!(
            list(&core, &json!({"result_id":"report","consume":true})).unwrap()[0]["result"]["total"],
            1
        );
        assert_eq!(
            list(&core, &json!({"result_id":"report"})).unwrap()[0]["result"]["total"],
            1
        );
    }

    #[test]
    fn transient_preview_and_quick_search_are_private_and_consumed_once() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        for (op, args) in [
            ("folder_size", json!({"ephemeral":true,"path":temp.path()})),
            (
                "search",
                json!({"ephemeral":true,"query":"absent","roots":[temp.path()]}),
            ),
        ] {
            let job = start(&core, &json!({"op":op,"args":args})).unwrap();
            let poll = json!({"result_id":job["id"], "only_requested":true,"consume":true});
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            loop {
                assert_eq!(list(&core, &json!({})).unwrap(), json!([]));
                let state = list(&core, &poll).unwrap();
                if state[0]["status"] == "done" {
                    assert!(state[0]["result"].is_object());
                    break;
                }
                assert!(
                    std::time::Instant::now() < deadline && state[0]["status"] != "failed",
                    "{state}"
                );
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            assert_eq!(list(&core, &poll).unwrap(), json!([]));
        }
    }

    #[test]
    fn search_cancel_releases_snapshot_and_keeps_late_updates_out() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        let job = Arc::new(Job {
            cancelled: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            pause_wait: Mutex::new(()),
            pause_wake: Condvar::new(),
            state: Mutex::new(
                json!({"id":"search","op":"search","status":"running","result":{"total":5}}),
            ),
        });
        core.jobs
            .lock()
            .unwrap()
            .insert("search".into(), job.clone());
        cancel(&core, &json!({"id":"search"})).unwrap();
        CURRENT.with(|current| *current.borrow_mut() = Some(job.clone()));
        search_snapshot(|| panic!("cancelled search cannot regenerate a snapshot"));
        CURRENT.with(|current| *current.borrow_mut() = None);
        assert!(job.state.lock().unwrap().get("result").is_none());
    }

    #[test]
    fn pause_blocks_checkpoint_until_resume() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        let job = Arc::new(Job {
            cancelled: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            pause_wait: Mutex::new(()),
            pause_wake: Condvar::new(),
            state: Mutex::new(json!({"id":"pause","status":"running"})),
        });
        core.jobs
            .lock()
            .unwrap()
            .insert("pause".into(), job.clone());
        pause(&core, &json!({"id":"pause"})).unwrap();
        let waiting = job.clone();
        let worker = std::thread::spawn(move || {
            CURRENT.with(|current| *current.borrow_mut() = Some(waiting));
            let result = checkpoint();
            CURRENT.with(|current| *current.borrow_mut() = None);
            result
        });
        std::thread::sleep(std::time::Duration::from_millis(20));
        assert_eq!(job.state.lock().unwrap()["status"], "paused");
        resume(&core, &json!({"id":"pause"})).unwrap();
        worker.join().unwrap().unwrap();
        assert_eq!(job.state.lock().unwrap()["status"], "running");
    }

    #[test]
    fn mark_running_preserves_a_pause_requested_before_dispatch() {
        let job = Arc::new(Job {
            cancelled: AtomicBool::new(false),
            paused: AtomicBool::new(true),
            pause_wait: Mutex::new(()),
            pause_wake: Condvar::new(),
            state: Mutex::new(json!({"status":"paused"})),
        });
        CURRENT.with(|current| *current.borrow_mut() = Some(job.clone()));
        mark_running();
        CURRENT.with(|current| *current.borrow_mut() = None);
        assert_eq!(job.state.lock().unwrap()["status"], "paused");
    }

    #[test]
    fn restart_admission_rejects_new_jobs_after_the_idle_check() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        core.prepare_restart().unwrap();
        assert!(
            start(
                &core,
                &json!({"op":"folder_size","args":{"path":temp.path()}})
            )
            .is_err()
        );
    }
    #[test]
    fn restart_is_refused_for_a_queued_job_and_can_be_retried_when_it_finishes() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        let job = Arc::new(Job {
            cancelled: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            pause_wait: Mutex::new(()),
            pause_wake: Condvar::new(),
            state: Mutex::new(json!({"status":"queued"})),
        });
        core.jobs
            .lock()
            .unwrap()
            .insert("pending".into(), job.clone());
        assert!(core.prepare_restart().is_err());
        job.state.lock().unwrap()["status"] = json!("done");
        assert!(core.prepare_restart().is_ok());
    }
    #[test]
    fn status_polling_excludes_heavy_results_and_retention_is_bounded() {
        let t = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            t.path().join("state"),
            t.path().to_owned(),
            t.path().join("Trash"),
        )
        .unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        for i in 0..12 {
            let id = format!("job-{i}");
            let result = json!({"report":"x".repeat(1024*1024)});
            core.jobs.lock().unwrap().insert(id.clone(),Arc::new(Job { cancelled:AtomicBool::new(false), paused:AtomicBool::new(false), pause_wait:Mutex::new(()), pause_wake:Condvar::new(), state:Mutex::new(json!({"id":id,"status":"done","created":i,"finished_at":now+i,"result_bytes":1024*1024+20,"result":result})) }));
        }
        let summary = list(&core, &json!({})).unwrap();
        assert!(serde_json::to_vec(&summary).unwrap().len() < 12000);
        let complete = list(&core, &json!({"result_id":"job-11"})).unwrap();
        assert_eq!(
            complete
                .as_array()
                .unwrap()
                .iter()
                .filter(|v| v.get("result").is_some())
                .count(),
            1
        );
        assert_eq!(
            summary
                .as_array()
                .unwrap()
                .iter()
                .filter(|v| v["result_expired"] == true)
                .count(),
            4
        );
    }
    #[test]
    fn expired_conflicts_are_not_reported_as_completed_operations() {
        let t = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            t.path().join("state"),
            t.path().to_owned(),
            t.path().join("Trash"),
        )
        .unwrap();
        core.jobs.lock().unwrap().insert(
            "copy".into(),
            Arc::new(Job {
                cancelled: AtomicBool::new(false),
                paused: AtomicBool::new(false),
                pause_wait: Mutex::new(()),
                pause_wake: Condvar::new(),
                state: Mutex::new(
                    json!({"id":"copy", "op":"operate","status":"done","finished_at":1,
                "result":{"requires_confirmation":true,"conflicts":["large report"]}}),
                ),
            }),
        );
        let expired = list(&core, &json!({"result_id":"copy"})).unwrap();
        assert!(expired[0].get("result").is_none());
        let polled = list(&core, &json!({})).unwrap();
        assert_eq!(polled[0]["result_expired"], true);
        assert_eq!(polled[0]["result"], json!({"requires_confirmation":true}));
    }
    #[test]
    fn cancelling_a_queued_operation_never_mutates_files() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().to_owned(),
            temp.path().join("Trash"),
        )
        .unwrap();
        let source = temp.path().join("source");
        let target = temp.path().join("target");
        std::fs::write(&source, "keep me").unwrap();
        std::fs::create_dir(&target).unwrap();
        *core.job_slots.0.lock().unwrap() = 3;
        let started = start(
            &core,
            &json!({"op":"operate","args":{"kind":"move","paths":[source],"destination":target}}),
        )
        .unwrap();
        cancel(&core, &started).unwrap();
        // Keep the simulated running jobs in place until cancellation finishes.
        // Resetting their count here races with the cancelled worker releasing
        // its own slot and can underflow the counter.
        core.job_slots.1.notify_all();
        let deadline = Instant::now() + std::time::Duration::from_secs(3);
        loop {
            let job = list(&core, &json!({})).unwrap();
            let state = job[0]["status"].as_str().unwrap();
            if state == "cancelled" {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "queued cancellation did not complete: {job}"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(*core.job_slots.0.lock().unwrap(), 3);
        assert_eq!(std::fs::read_to_string(source).unwrap(), "keep me");
        assert_eq!(std::fs::read_dir(target).unwrap().count(), 0);
    }
}
