use super::{
    MAX_ENTRIES,
    batch::{ExactFile, LocalDir, Snapshot, scan_local, scan_remote, strings, transfer_exact},
    block, directory, profile,
};
use crate::{Core, Result, err, paths, str_arg};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::Path,
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(15 * 60);

#[derive(Serialize)]
pub(super) struct Difference<K = String> {
    pub(super) path: K,
    pub(super) status: &'static str,
    pub(super) local: Option<Snapshot>,
    pub(super) remote: Option<Snapshot>,
}

struct Plan {
    updated: Instant,
    id: String,
    revision: u64,
    bucket: Option<String>,
    local_dir: String,
    local_identity: (u64, u64),
    path: String,
    direction: String,
    entries: Vec<Difference>,
    counts: BTreeMap<&'static str, usize>,
}
impl Plan {
    fn summary(&self, token: &str) -> Value {
        json!({"plan_id": token, "total": self.entries.len(), "counts": self.counts, "local_dir": self.local_dir, "path": self.path, "direction": self.direction})
    }
}

#[derive(Default)]
pub(super) struct Plans(HashMap<String, Plan>);
impl Plans {
    fn prune(&mut self) {
        self.0.retain(|_, p| p.updated.elapsed() < TTL);
    }
    fn insert(&mut self, key: String, plan: Plan) {
        self.prune();
        while self.0.len() >= 4
            || self.0.values().map(|p| p.entries.len()).sum::<usize>() + plan.entries.len()
                > 200_000
        {
            let Some(key) = self
                .0
                .iter()
                .min_by_key(|(_, p)| p.updated)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            self.0.remove(&key);
        }
        self.0.insert(key, plan);
    }
}

pub(super) fn differences<K: Ord + Clone + AsRef<Path>>(
    local: BTreeMap<K, Snapshot>,
    remote: BTreeMap<K, Snapshot>,
) -> Vec<Difference<K>> {
    let keys: BTreeSet<_> = local.keys().chain(remote.keys()).cloned().collect();
    let blockers: BTreeSet<&Path> = keys
        .iter()
        .filter(|path| {
            let l = local.get(*path);
            let r = remote.get(*path);
            l.is_some_and(|s| s.kind == "unsupported")
                || r.is_some_and(|s| s.kind == "unsupported")
                || l.zip(r).is_some_and(|(l, r)| l.kind != r.kind)
        })
        .map(AsRef::as_ref)
        .collect();
    keys.iter()
        .map(|path| {
            let l = local.get(path);
            let r = remote.get(path);
            let parent_conflict = path
                .as_ref()
                .ancestors()
                .skip(1)
                .any(|parent| blockers.contains(parent));
            let status = match (l, r) {
                _ if parent_conflict => "parent_conflict",
                (Some(l), _) if l.kind == "unsupported" => "unsupported",
                (_, Some(r)) if r.kind == "unsupported" => "unsupported",
                (Some(_), None) => "local_only",
                (None, Some(_)) => "remote_only",
                (Some(l), Some(r)) if l.kind != r.kind => "type_conflict",
                (Some(l), Some(_)) if l.kind == "directory" => "directory",
                (Some(l), Some(r)) if l.size.zip(r.size).is_some_and(|(a, b)| a != b) => {
                    "size_differs"
                }
                (Some(l), Some(r))
                    if l.modified
                        .zip(r.modified)
                        .is_some_and(|(a, b)| a.abs_diff(b) > 2000) =>
                {
                    "metadata_differs"
                }
                _ => "unverified",
            };
            Difference {
                path: path.clone(),
                status,
                local: l.cloned(),
                remote: r.cloned(),
            }
        })
        .collect()
}

pub(crate) fn preview(core: &Core, args: &Value) -> Result<Value> {
    let path = directory(args)?;
    let id = str_arg(args, "id")?;
    let revision = args["revision"].as_u64().ok_or("同步预览需要连接版本号")?;
    let direction = str_arg(args, "direction")?;
    if !matches!(direction, "upload" | "download") {
        return Err("传输方向无效".into());
    }
    let (config, mut secret) = profile::scoped(core, args, false)?;
    if config.lists_buckets() {
        return Err("请先选择 Bucket，再操作桶内文件".into());
    }
    let local_dir = paths::decode(core, str_arg(args, "local_dir")?)?
        .canonicalize()
        .map_err(err)?;
    let local_identity = LocalDir::open(&local_dir)?.identity()?;
    let local = scan_local(&local_dir)?;
    let remote = block(scan_remote(core, args, &config, &mut secret, path))?;
    // Never classify missing entries from a partial/truncated scan. A connection
    // edit during scanning also invalidates this comparison.
    profile::load(core, id, Some(revision), false)?;
    if LocalDir::open(&local_dir)?.identity()? != local_identity {
        return Err("本地目录已改变，请重新扫描".into());
    }
    let entries = differences(local, remote);
    if entries.len() > MAX_ENTRIES {
        return Err("比较超过 100,000 项，请选择较小的范围".into());
    }
    let mut counts = BTreeMap::new();
    for e in &entries {
        *counts.entry(e.status).or_insert(0) += 1;
    }
    let plan = Plan {
        updated: Instant::now(),
        id: id.into(),
        revision,
        bucket: config.bucket().map(str::to_owned),
        local_dir: paths::encode(&local_dir),
        local_identity,
        path: path.into(),
        direction: direction.into(),
        entries,
        counts,
    };
    let token = uuid::Uuid::new_v4().to_string();
    let summary = plan.summary(&token);
    core.remote.plans.lock().map_err(err)?.insert(token, plan);
    Ok(summary)
}

pub(crate) fn page(core: &Core, args: &Value) -> Result<Value> {
    let id = str_arg(args, "id")?;
    let revision = args["revision"].as_u64().ok_or("同步预览需要连接版本号")?;
    let (config, _) = profile::scoped(core, args, false)?;
    let mut plans = core.remote.plans.lock().map_err(err)?;
    plans.prune();
    let token = str_arg(args, "plan_id")?;
    let plan = plans.0.get(token).ok_or("同步预览已过期，请重新扫描")?;
    if plan.id != id || plan.revision != revision || plan.bucket.as_deref() != config.bucket() {
        return Err("同步预览不属于此连接版本，请重新扫描".into());
    }
    let status = args["status"].as_str().unwrap_or("");
    let query = args["query"].as_str().unwrap_or("").to_lowercase();
    if query.len() > 4096 {
        return Err("筛选文字过长".into());
    }
    let offset = args["offset"].as_u64().unwrap_or(0).min(MAX_ENTRIES as u64) as usize;
    let matched: Vec<_> = plan
        .entries
        .iter()
        .filter(|e| {
            (status.is_empty() || e.status == status) && e.path.to_lowercase().contains(&query)
        })
        .collect();
    Ok(
        json!({"summary": plan.summary(token), "count": matched.len(), "entries": matched.into_iter().skip(offset).take(100).collect::<Vec<_>>()}),
    )
}

pub(crate) fn apply(core: &Core, args: &Value) -> Result<Value> {
    let id = str_arg(args, "id")?;
    let revision = args["revision"].as_u64().ok_or("同步需要连接版本号")?;
    let (config, mut secret) = profile::scoped(core, args, false)?;
    let selected: BTreeSet<_> = strings(args, "selected")?.into_iter().collect();
    let (local_dir, local_identity, path, direction, expected) = {
        let mut plans = core.remote.plans.lock().map_err(err)?;
        plans.prune();
        let plan = plans
            .0
            .get(str_arg(args, "plan_id")?)
            .ok_or("同步预览已过期，请重新扫描")?;
        if plan.id != id || plan.revision != revision || plan.bucket.as_deref() != config.bucket() {
            return Err("同步预览不属于此连接版本，请重新扫描".into());
        }
        let upload = plan.direction == "upload";
        let expected: BTreeMap<_, _> = plan
            .entries
            .iter()
            .filter_map(|entry| {
                source_only(entry, upload)
                    .filter(|_| selected.contains(&entry.path))
                    .map(|snapshot| (entry.path.clone(), snapshot.clone()))
            })
            .collect();
        if expected.len() != selected.len() {
            return Err("只能同步预览中仅源端存在的普通文件".into());
        }
        (
            plan.local_dir.clone(),
            plan.local_identity,
            plan.path.clone(),
            plan.direction.clone(),
            expected,
        )
    };
    let upload = direction == "upload";
    if upload {
        profile::load(core, id, Some(revision), true)?;
    }
    let root = paths::decode(core, &local_dir)?
        .canonicalize()
        .map_err(err)?;
    if paths::encode(&root) != local_dir || LocalDir::open(&root)?.identity()? != local_identity {
        return Err("本地目录已改变，请重新扫描".into());
    }
    let fresh = differences(
        scan_local(&root)?,
        block(scan_remote(core, args, &config, &mut secret, &path))?,
    );
    if upload && matches!(config.provider, profile::Provider::Smb { .. }) {
        // Sync selects files only. Check implicit parents before creating any of them.
        let mut targets = HashMap::new();
        for file in &selected {
            let mut name = file.as_str();
            while !name.is_empty() {
                if let Some(previous) = targets.insert(name.to_lowercase(), name) {
                    if previous != name {
                        return Err("所选项目存在同名目标，请分开传输".into());
                    }
                    break;
                }
                name = super::parent(name).trim_end_matches('/');
            }
        }
        if fresh.iter().any(|entry| {
            entry.remote.is_some()
                && targets
                    .get(&entry.path.to_lowercase())
                    .is_some_and(|name| *name != entry.path)
        }) {
            return Err("NAS 上已有仅大小写不同的同名项目，请检查后重新扫描".into());
        }
    }
    let mut files = Vec::with_capacity(selected.len());
    for entry in fresh.iter().filter(|entry| selected.contains(&entry.path)) {
        let snapshot = source_only(entry, upload)
            .filter(|value| Some(*value) == expected.get(&entry.path))
            .ok_or("选中的源文件或目标位置已改变，请重新扫描")?;
        files.push((
            ExactFile {
                relative: entry.path.clone(),
                remote: format!("{path}{}", entry.path),
                expected: Some(snapshot.clone()),
            },
            upload.then(|| root.clone()),
        ));
    }
    if files.len() != selected.len() {
        return Err("选中的源文件已改变，请重新扫描".into());
    }
    let mut options = json!({
        "id":id, "revision":revision, "local_dir":local_dir, "direction":direction,
    });
    if let Some(bucket) = args.get("bucket") {
        options["bucket"] = bucket.clone();
    }
    transfer_exact(core, &options, files, (!upload).then_some(local_identity))
}

pub(super) fn source_only<K>(entry: &Difference<K>, upload: bool) -> Option<&Snapshot> {
    let (expected, source) = if upload {
        ("local_only", &entry.local)
    } else {
        ("remote_only", &entry.remote)
    };
    source
        .as_ref()
        .filter(|snapshot| entry.status == expected && snapshot.kind == "file")
}

pub(crate) fn close(core: &Core, args: &Value) -> Result<Value> {
    let mut plans = core.remote.plans.lock().map_err(err)?;
    let token = str_arg(args, "plan_id")?;
    let id = str_arg(args, "id")?;
    if plans.0.get(token).is_some_and(|p| p.id == id) {
        plans.0.remove(token);
    }
    Ok(json!({"ok": true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn snapshot(kind: &'static str, size: u64, modified: i64) -> Snapshot {
        // Use a real local snapshot through the scanner for identity-free tests.
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("file"), b"x").unwrap();
        let mut result = scan_local(t.path()).unwrap().remove("file").unwrap();
        result.kind = kind;
        result.size = Some(size);
        result.modified = Some(modified);
        result
    }
    #[test]
    fn comparison_never_calls_equal_sizes_verified_content() {
        let mut local = BTreeMap::<String, Snapshot>::new();
        let mut remote = BTreeMap::<String, Snapshot>::new();
        for (name, l, r) in [
            ("same", snapshot("file", 1, 1000), snapshot("file", 1, 1000)),
            (
                "changed",
                snapshot("file", 1, 1000),
                snapshot("file", 2, 1000),
            ),
            ("time", snapshot("file", 1, 1000), snapshot("file", 1, 5000)),
            (
                "conflict",
                snapshot("file", 0, 1000),
                snapshot("directory", 0, 1000),
            ),
        ] {
            local.insert(name.into(), l);
            remote.insert(name.into(), r);
        }
        local.insert("only-here".into(), snapshot("file", 1, 0));
        local.insert("unknown".into(), snapshot("file", 1, 0));
        let mut unknown = snapshot("file", 0, 0);
        unknown.size = None;
        remote.insert("unknown".into(), unknown.clone());
        local.insert("time-only".into(), snapshot("file", 1, 5000));
        remote.insert("time-only".into(), unknown);
        local.insert("conflict/child".into(), snapshot("file", 1, 0));
        remote.insert("only-there".into(), snapshot("file", 1, 0));
        let statuses: BTreeMap<_, _> = differences(local, remote)
            .into_iter()
            .map(|e| (e.path, e.status))
            .collect();
        assert_eq!(statuses["same"], "unverified");
        assert_eq!(statuses["unknown"], "unverified");
        assert_eq!(statuses["time-only"], "metadata_differs");
        assert_eq!(statuses["changed"], "size_differs");
        assert_eq!(statuses["time"], "metadata_differs");
        assert_eq!(statuses["conflict"], "type_conflict");
        assert_eq!(statuses["conflict/child"], "parent_conflict");
        assert_eq!(statuses["only-here"], "local_only");
        assert_eq!(statuses["only-there"], "remote_only");
    }
}
