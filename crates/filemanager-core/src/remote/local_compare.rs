use super::{
    batch::{LocalDir, Snapshot},
    sync::{differences, source_only},
};
use crate::{
    Core, Result, err, jobs,
    operations::{self, Journal, UndoStep},
    paths, str_arg,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rustix::fs::{Mode, mkdirat};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
};

fn roots(core: &Core, args: &Value) -> Result<(PathBuf, PathBuf)> {
    let left = paths::decode(core, str_arg(args, "left")?)?
        .canonicalize()
        .map_err(err)?;
    let right = paths::decode(core, str_arg(args, "right")?)?
        .canonicalize()
        .map_err(err)?;
    if left.starts_with(&right) || right.starts_with(&left) {
        return Err("请选择两个独立的目录进行比较".into());
    }
    Ok((left, right))
}

fn identity(path: &Path) -> Result<(u64, u64)> {
    let meta = fs::symlink_metadata(path).map_err(err)?;
    if !meta.is_dir() {
        return Err("目录已改变，请重新比较".into());
    }
    Ok((meta.dev(), meta.ino()))
}

fn scan(root: &Path) -> Result<BTreeMap<PathBuf, Snapshot>> {
    let mut snapshots = BTreeMap::new();
    for entry in walkdir::WalkDir::new(root)
        .min_depth(1)
        .max_open(16)
        .follow_links(false)
    {
        jobs::checkpoint()?;
        let entry = entry.map_err(err)?;
        if entry.depth() > super::batch::DEPTH || snapshots.len() >= super::MAX_ENTRIES {
            return Err("比较超过 100,000 项或 64 层，请选择较小的范围".into());
        }
        let relative = entry.path().strip_prefix(root).map_err(err)?;
        let metadata = fs::symlink_metadata(entry.path()).map_err(err)?;
        snapshots.insert(relative.to_owned(), Snapshot::local(&metadata));
    }
    Ok(snapshots)
}

fn key(path: &Path) -> String {
    URL_SAFE_NO_PAD.encode(path.as_os_str().as_bytes())
}

pub(crate) fn preview(core: &Core, args: &Value) -> Result<Value> {
    let (left, right) = roots(core, args)?;
    let root_identity = (identity(&left)?, identity(&right)?);
    let entries = differences(scan(&left)?, scan(&right)?);
    if root_identity != (identity(&left)?, identity(&right)?) {
        return Err("目录已改变，请重新比较".into());
    }
    let mut rows = Vec::new();
    let mut unchanged = 0;
    let mut truncated = false;
    for entry in entries {
        if matches!(entry.status, "directory" | "unverified") {
            unchanged += 1;
            continue;
        }
        if rows.len() == 2000 {
            truncated = true;
            continue;
        }
        rows.push(json!({
            "path":entry.path.to_string_lossy(), "key":key(&entry.path), "status":entry.status, "left":entry.local, "right":entry.remote,
            "left_stamp":source_only(&entry, true).and_then(|v| v.identity).map(file_stamp),
            "right_stamp":source_only(&entry, false).and_then(|v| v.identity).map(file_stamp),
        }));
    }
    Ok(json!({
        "items":rows, "unverified":unchanged, "truncated":truncated,
        "roots":[format!("{}:{}", root_identity.0.0, root_identity.0.1), format!("{}:{}", root_identity.1.0, root_identity.1.1)],
    }))
}

fn file_stamp(stamp: (u64, u64, u64, i64, i64)) -> String {
    format!(
        "{}:{}:{}:{}:{}",
        stamp.0, stamp.1, stamp.2, stamp.3, stamp.4
    )
}

pub(crate) fn apply(core: &Core, args: &Value) -> Result<Value> {
    let (left, right) = roots(core, args)?;
    let (left_identity, right_identity) = (identity(&left)?, identity(&right)?);
    if args["roots"]
        != json!([
            format!("{}:{}", left_identity.0, left_identity.1),
            format!("{}:{}", right_identity.0, right_identity.1)
        ])
    {
        return Err("目录已改变，请重新比较".into());
    }
    let left_to_right = match str_arg(args, "direction")? {
        "left" => true,
        "right" => false,
        _ => return Err("复制方向无效".into()),
    };
    let selected = args["selected"].as_object().ok_or("请选择需要复制的文件")?;
    if selected.is_empty() || selected.len() > 1000 {
        return Err("请选择 1 到 1000 个文件".into());
    }
    let entries = differences(scan(&left)?, scan(&right)?);
    let checked = entries
        .iter()
        .filter_map(|entry| {
            selected.get(&key(&entry.path)).map(|stamp| {
                let source =
                    source_only(entry, left_to_right).ok_or("目标或源文件已改变，请重新比较")?;
                if stamp.as_str() != source.identity.map(file_stamp).as_deref() {
                    return Err("源文件已改变，请重新比较");
                }
                Ok((&entry.path, source))
            })
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if checked.len() != selected.len() {
        return Err("源文件已改变，请重新比较".into());
    }
    let (from, to) = if left_to_right {
        (left, right)
    } else {
        (right, left)
    };
    let state = core.data_dir.canonicalize().map_err(err)?;
    if to.starts_with(&state) {
        return Err("不能将文件同步到应用数据目录".into());
    }
    let (source, destination) = (LocalDir::open(&from)?, LocalDir::open(&to)?);
    let expected = if left_to_right {
        right_identity
    } else {
        left_identity
    };
    let meta = destination.0.metadata().map_err(err)?;
    if expected != (meta.dev(), meta.ino()) {
        return Err("目标目录已改变，请重新比较".into());
    }
    let journal = Journal::begin(core, "同步目录")?;
    let mut steps = Vec::new();
    let mut outputs = Vec::new();
    let total = checked.len();
    for (index, (relative, snapshot)) in checked.into_iter().enumerate() {
        jobs::checkpoint()?;
        jobs::progress(&relative.to_string_lossy(), 0, index as u64, total as u64);
        let output = copy_one(
            core,
            &source,
            &destination,
            &to,
            relative,
            snapshot,
            &journal,
            &mut steps,
        )?;
        if outputs.len() < 100 {
            outputs.push(paths::encode(&output));
        }
        jobs::progress(
            &relative.to_string_lossy(),
            0,
            (index + 1) as u64,
            total as u64,
        );
        jobs::partial_result(
            &json!({"id":journal.id,"count":index + 1,"path":paths::encode(&to),"outputs":outputs}),
        );
    }
    journal.finish(steps)?;
    Ok(json!({"id":journal.id, "count":total, "path":paths::encode(&to), "outputs":outputs}))
}

#[allow(clippy::too_many_arguments)]
fn copy_one(
    core: &Core,
    source: &LocalDir,
    root: &LocalDir,
    destination: &Path,
    relative: &Path,
    snapshot: &Snapshot,
    journal: &Journal<'_>,
    steps: &mut Vec<UndoStep>,
) -> Result<PathBuf> {
    let (mut input, metadata) = source.source_path(relative, snapshot)?;
    let mut logical = destination.to_path_buf();
    let mut dir = LocalDir(root.0.try_clone().map_err(err)?);
    let parent = relative.parent().ok_or("缺少上级目录")?;
    for component in parent.components() {
        let std::path::Component::Normal(segment) = component else {
            return Err("本地目录路径无效".into());
        };
        logical.push(segment);
        if logical.starts_with(&core.data_dir) {
            return Err("不能将文件同步到应用数据目录".into());
        }
        let created = match mkdirat(&dir.0, segment, Mode::from_bits_truncate(0o755)) {
            Ok(()) => true,
            Err(rustix::io::Errno::EXIST) => false,
            Err(error) => return Err(err(error)),
        };
        dir = dir.child_path(Path::new(segment), false)?;
        if created {
            let meta = dir.0.metadata().map_err(err)?;
            steps.push(UndoStep::EmptyDir {
                path: paths::encode(&logical),
                inode: meta.ino(),
                device: meta.dev(),
            });
            journal.record(steps)?;
        }
    }
    let name = relative.file_name().ok_or("缺少文件名")?;
    let target = logical.join(name);
    paths::protect(core, &target)?;
    let target_dir = dir.proc_path();
    let mut staged = tempfile::Builder::new()
        .prefix(".filemanager-sync-")
        .tempfile_in(&target_dir)
        .map_err(err)?;
    let mut buffer = vec![0; 256 * 1024];
    let mut bytes = 0;
    loop {
        jobs::checkpoint()?;
        let n = input.read(&mut buffer).map_err(err)?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        if bytes > metadata.len() {
            return Err("源文件已改变，请重新比较".into());
        }
        staged.write_all(&buffer[..n]).map_err(err)?;
    }
    let after = input.metadata().map_err(err)?;
    if bytes != metadata.len()
        || after.mtime() != metadata.mtime()
        || after.mtime_nsec() != metadata.mtime_nsec()
    {
        return Err("源文件已改变，请重新比较".into());
    }
    use std::{fs::FileTimes, os::unix::fs::PermissionsExt};
    staged
        .as_file()
        .set_permissions(fs::Permissions::from_mode(metadata.mode() & 0o777))
        .map_err(err)?;
    if let Ok(modified) = metadata.modified() {
        staged
            .as_file()
            .set_times(FileTimes::new().set_modified(modified))
            .map_err(err)?;
    }
    staged.as_file().sync_all().map_err(err)?;
    let observed = dir.0.metadata().map_err(err)?;
    if identity(&logical)? != (observed.dev(), observed.ino()) {
        return Err("目标目录已改变，请重新比较".into());
    }
    jobs::checkpoint()?;
    steps.push(UndoStep::Remove {
        path: paths::encode(&target),
        fallback: None,
        fingerprint: operations::fingerprint(staged.path())?,
    });
    journal.record(steps)?;
    operations::rename_noreplace(staged.path(), &target_dir.join(name)).map_err(err)?;
    Ok(target)
}
