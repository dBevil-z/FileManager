use crate::{Core, Result, err, files, jobs, organize, paths};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    time::{Instant, SystemTime},
};
use walkdir::WalkDir;

const CATEGORIES: [(&str, &str); 9] = [
    ("caches", "开发与应用缓存"),
    ("duplicates", "重复文件"),
    ("installers", "安装包"),
    ("mail", "邮件附件"),
    ("leftovers", "应用残留"),
    ("large", "大文件"),
    ("idle", "闲置应用"),
    ("recordings", "录屏"),
    ("old", "旧下载"),
];
const MAX_DUPLICATE_SIZE: u64 = 1024 * 1024 * 1024;

fn category_index(id: &Value) -> Result<usize> {
    CATEGORIES
        .iter()
        .position(|(name, _)| id == *name && !matches!(*name, "idle" | "leftovers"))
        .ok_or_else(|| "不支持的清理分类".into())
}

// Keep nanosecond timestamps and 64-bit inode numbers lossless across the WebView.
fn stamp(m: &fs::Metadata) -> String {
    format!(
        "{}:{}:{}:{}:{}",
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec()
    )
}

fn hash_file(
    path: &Path,
    buf: &mut [u8],
    mut progress: impl FnMut(u64),
) -> Result<(String, fs::Metadata)> {
    let mut file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(err)?;
    let before = file.metadata().map_err(err)?;
    if !before.is_file() || before.len() > MAX_DUPLICATE_SIZE {
        return Err("重复文件内容已经改变，请重新扫描".into());
    }
    let mut hash = Sha256::new();
    let mut remaining = before.len();
    while remaining > 0 {
        jobs::checkpoint()?;
        let limit = buf.len().min(remaining as usize);
        let n = file.read(&mut buf[..limit]).map_err(err)?;
        if n == 0 {
            return Err("重复文件内容已经改变，请重新扫描".into());
        }
        hash.update(&buf[..n]);
        remaining -= n as u64;
        progress(n as u64);
    }
    let after = fs::symlink_metadata(path).map_err(err)?;
    if stamp(&after) != stamp(&before) {
        return Err("重复文件内容已经改变，请重新扫描".into());
    }
    Ok((format!("{:x}", hash.finalize()), after))
}

// An external volume may contain either form of the freedesktop Trash.
// Its contents must never be counted as the only surviving copy.
fn excluded_roots(core: &Core) -> [PathBuf; 2] {
    [&core.data_dir, &core.trash_dir].map(|p| fs::canonicalize(p).unwrap_or_else(|_| p.clone()))
}

fn excluded(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|dir| path.starts_with(dir))
        || path.iter().any(|part| {
            part == ".Trash"
                || part
                    .to_str()
                    .and_then(|s| s.strip_prefix(".Trash-"))
                    .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        })
}

pub fn apply(core: &Core, args: &Value) -> Result<Value> {
    category_index(&args["category"])?;
    let items = args["items"].as_array().ok_or("未选择清理项目")?;
    let excluded_dirs = excluded_roots(core);
    let mut selected = HashSet::new();
    let mut identities = HashSet::new();
    let mut verified = HashMap::new();
    let mut protected = HashMap::new();
    for item in items {
        jobs::checkpoint()?;
        let path = crate::str_arg(&item["entry"], "path")?;
        let p = paths::decode(core, path)?;
        let meta = fs::symlink_metadata(&p).map_err(err)?;
        if item["keeper"] == true {
            return Err("不能清理指定保留的副本".into());
        }
        let unchanged = if let Some(previous) = item["stamp"].as_str() {
            previous == stamp(&meta)
        } else {
            let previous: files::Entry =
                serde_json::from_value(item["entry"].clone()).map_err(err)?;
            meta.ino() == previous.inode
                && meta.dev() == previous.device
                && files::seconds(meta.modified()) == previous.modified
                && Some(meta.len()) == previous.size
        };
        if !meta.is_file() || !unchanged {
            return Err(format!("{} 已改变，请重新扫描", p.display()));
        }
        let physical = paths::canonical_entry(&p)?;
        if args["category"] == "caches" && !organize::allowed_cache(core, &physical) {
            return Err("此位置不属于缓存白名单".into());
        }
        selected.insert(path);
        if excluded(&physical, &excluded_dirs) {
            return Err("不能清理回收站或应用数据目录中的文件".into());
        }
        verified.insert(physical, (path, stamp(&meta)));
        identities.insert((meta.dev(), meta.ino()));
    }
    if args["category"] == "duplicates" {
        let groups = args["groups"].as_array().ok_or("缺少重复文件核对信息")?;
        let mut buf = vec![0; 256 * 1024];
        for group in groups {
            let rows = group["items"].as_array().ok_or("缺少重复文件核对信息")?;
            let mut remove = rows
                .iter()
                .filter_map(|i| i["entry"]["path"].as_str())
                .filter(|p| selected.contains(p))
                .peekable();
            if remove.peek().is_none() {
                continue;
            }
            let mut keepers = rows.iter().filter(|i| i["keeper"] == true);
            let keep = keepers
                .next()
                .and_then(|i| i["entry"]["path"].as_str())
                .ok_or("至少要保留一个仍然存在的副本")?;
            let keeper = paths::canonical_entry(&paths::decode(core, keep)?)?;
            if excluded(&keeper, &excluded_dirs) {
                return Err("至少要保留一个仍然存在的副本".into());
            }
            let meta = fs::symlink_metadata(&keeper).map_err(err)?;
            if keepers.next().is_some()
                || !meta.is_file()
                || identities.contains(&(meta.dev(), meta.ino()))
            {
                return Err("不能清理指定保留的副本".into());
            }
            let expected = group["hash"].as_str().ok_or("缺少内容校验值")?;
            for token in std::iter::once(keep).chain(remove) {
                if hash_file(&paths::decode(core, token)?, &mut buf, |_| {})?.0 != expected {
                    return Err("重复文件内容已经改变，请重新扫描".into());
                }
                if token != keep {
                    protected.insert(token, (keep, stamp(&meta)));
                }
            }
        }
        if selected.len() != protected.len() {
            return Err("文件不在去重组中".into());
        }
    }
    // Hashing and earlier moves can take minutes. Recheck each pair at its own journal step.
    crate::operations::operate_checked(core, &json!({"kind":"trash","paths":selected}), |source| {
        let (token, before) = verified
            .get(source)
            .ok_or("移入回收站前文件已经改变，已保留原文件")?;
        check_file(source, before)?;
        if let Some((keeper, before)) = protected.get(token) {
            let path = paths::canonical_entry(&paths::decode(core, keeper)?)?;
            if excluded(&path, &excluded_dirs) {
                return Err("至少要保留一个仍然存在的副本".into());
            }
            check_file(&path, before)?;
        }
        Ok(())
    })
}

fn check_file(path: &Path, before: &str) -> Result<()> {
    let current = fs::symlink_metadata(path).map_err(err)?;
    if !current.is_file() || stamp(&current) != before {
        return Err(format!("{} 已改变，请重新扫描", path.display()));
    }
    Ok(())
}

fn threshold(value: &Value, default: u64, unit: u64) -> Result<u64> {
    if value.is_null() {
        return Ok(default);
    }
    value
        .as_u64()
        .filter(|n| *n > 0 && *n <= u64::MAX / unit)
        .ok_or_else(|| "清理阈值必须是有效的正整数".into())
}

#[derive(Default)]
struct Overview {
    count: u64,
    size: u64,
    largest: Vec<(u64, PathBuf)>,
}

impl Overview {
    fn add(&mut self, path: &Path, size: u64) {
        self.count += 1;
        self.size = self.size.saturating_add(size);
        let rank = self.largest.partition_point(|(n, _)| *n >= size);
        if rank < 3 {
            self.largest.insert(rank, (size, path.to_owned()));
            self.largest.truncate(3);
        }
    }
}

pub fn scan(core: &Core, args: &Value) -> Result<Value> {
    let single = (!args["category"].is_null())
        .then(|| category_index(&args["category"]))
        .transpose()?;
    let quick = args["overview"] == true;
    let enabled = |index| !(quick && index == 1) && single.is_none_or(|i| i == index);
    let large_mb = threshold(&args["large_mb"], 500, 1024 * 1024)?;
    let old_days = threshold(&args["old_days"], 90, 86400)?;
    let large_reason = format!("文件大于 {large_mb} MB");
    let old_reason = format!("下载目录中超过 {old_days} 天未修改；并非使用记录");
    let downloads = files::user_directory(core, "DOWNLOAD", "Downloads");
    // An XDG folder set to $HOME is disabled. Never expand it to the entire home.
    let enabled_dir = |p: &Path| p.is_absolute() && !core.home_dir.starts_with(p);
    let custom = !args["roots"].is_null();
    let roots = if custom {
        args["roots"]
            .as_array()
            .ok_or("无效的扫描目录")?
            .iter()
            .map(|p| {
                paths::decode(
                    core,
                    p.as_str()
                        .filter(|s| !s.is_empty())
                        .ok_or("无效的扫描目录")?,
                )
            })
            .collect::<Result<Vec<_>>>()?
    } else {
        match args["category"].as_str() {
            Some("old") if !enabled_dir(&downloads) => Vec::new(),
            Some("old") => vec![downloads.clone()],
            Some("mail") => vec![core.home_dir.join(".local/share/akonadi/file_db_data")],
            _ => {
                let mut dirs = Vec::new();
                if args["category"] != "caches" {
                    for path in [
                        downloads.clone(),
                        files::user_directory(core, "DESKTOP", "Desktop"),
                        files::user_directory(core, "VIDEOS", "Videos"),
                        files::user_directory(core, "DOCUMENTS", "Documents"),
                    ] {
                        if enabled_dir(&path) && !dirs.contains(&path) {
                            dirs.push(path);
                        }
                    }
                }
                // Manual scans can also find duplicates outside the cache allowlist.
                let all_caches = !quick && args["category"] != "caches";
                if all_caches {
                    dirs.push(core.home_dir.join(".cache"));
                }
                for dir in organize::CACHE_DIRS {
                    if !all_caches || !dir.starts_with(".cache/") {
                        dirs.push(core.home_dir.join(dir));
                    }
                }
                dirs
            }
        }
    };
    let mut summary: [Overview; CATEGORIES.len()] = Default::default();
    let mut cats: Vec<Value> = CATEGORIES.iter().map(|(id, name)| {
        json!({"id":id,"name":name,"items":[],"groups":[],"size":0,"reclaimable":0})
    }).collect();
    cats[4]["note"] = json!("应用配置可能属于便携软件，不自动判定为残留。");
    cats[6]["note"] = json!("Linux 没有统一的应用使用历史，无法可靠判定闲置应用。");
    let started = Instant::now();
    let time_limit = if quick { 4 } else { 26 };
    let mut truncated = false;
    let mut overview_partial = false;
    let mut errors = Vec::new();
    let mut sizes = HashMap::<u64, Vec<_>>::new();
    let mut seen = HashSet::new();
    let mut visited = 0u64;
    // Jobs evicts reports over 16 MiB immediately. Reserve space for duplicate groups and diagnostics.
    const REPORT_BYTES: usize = 14 * 1024 * 1024;
    let budget = if single.is_none() {
        REPORT_BYTES / 2
    } else {
        REPORT_BYTES
    };
    let mut used = 0;
    let excluded_dirs = excluded_roots(core);
    'walk: for root in roots {
        if !custom && !root.exists() {
            continue;
        }
        let physical = fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
        if excluded(&physical, &excluded_dirs) {
            continue;
        }
        if physical != root
            && ((!custom && (quick || !enabled_dir(&physical)))
                || organize::allowed_cache(core, &root))
        {
            overview_partial = true;
            if !quick && errors.len() < 40 {
                errors.push(paths::encode(&root));
            }
            continue;
        }
        let user_folder = quick && !custom && !organize::allowed_cache(core, &root);
        let before = visited;
        for item in WalkDir::new(&root)
            .follow_links(false)
            .follow_root_links(!quick)
            .same_file_system(quick)
            .max_depth(24)
            .max_open(16)
            .into_iter()
            .filter_entry(|e| {
                if matches!(e.file_name().to_str(), Some(".git" | "node_modules")) {
                    return false;
                }
                if !e.file_type().is_dir() {
                    return true;
                }
                if root == physical {
                    !excluded(e.path(), &excluded_dirs)
                } else {
                    !excluded(
                        &physical.join(e.path().strip_prefix(&root).unwrap()),
                        &excluded_dirs,
                    )
                }
            })
        {
            jobs::checkpoint()?;
            if visited >= 100000 || started.elapsed().as_secs() >= time_limit {
                truncated = true;
                break 'walk;
            }
            // Leave room for caches even if a single Documents tree is enormous.
            if user_folder
                && (visited >= 80000
                    || visited - before >= 40000
                    || started.elapsed().as_secs() >= 3)
            {
                overview_partial = true;
                break;
            }
            visited += 1;
            if !quick && (visited == 1 || visited.is_multiple_of(100)) {
                jobs::progress("检查文件内容与可释放空间", 0, visited, 0);
            }
            let item = match item {
                Ok(v) => v,
                Err(e) => {
                    if errors.len() < 40 {
                        errors.push(e.to_string());
                    }
                    continue;
                }
            };
            let path = item.path();
            if !item.file_type().is_file() {
                continue;
            }
            let m = match fs::symlink_metadata(path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            if !m.is_file() || !seen.insert((m.dev(), m.ino())) {
                continue;
            }
            if enabled(1) && (1..=MAX_DUPLICATE_SIZE).contains(&m.len()) {
                sizes
                    .entry(m.len())
                    .or_default()
                    .push((path.to_owned(), m.modified().ok()));
            }
            if single == Some(1) || truncated {
                continue;
            }
            let kind = files::kind(path, false);
            let resolved;
            let cache_path = if root == physical {
                path
            } else {
                resolved = physical.join(path.strip_prefix(&root).map_err(err)?);
                &resolved
            };
            let reason = if enabled(0) && organize::allowed_cache(core, cache_path) {
                Some((0, "已知可重新生成的缓存"))
            } else if enabled(2) && kind == "installer" {
                Some((2, "安装完成后通常不再需要；请自行确认"))
            } else if enabled(5) && m.len() > large_mb * 1024 * 1024 {
                Some((5, large_reason.as_str()))
            } else if enabled(7)
                && kind == "video"
                && (item
                    .file_name()
                    .to_string_lossy()
                    .to_lowercase()
                    .contains("screencast")
                    || item.file_name().to_string_lossy().contains("录屏"))
            {
                Some((7, "文件名符合录屏特征"))
            } else if enabled(8)
                && enabled_dir(&downloads)
                && path.starts_with(&downloads)
                && m.modified()
                    .ok()
                    .and_then(|t| SystemTime::now().duration_since(t).ok())
                    .is_some_and(|a| a.as_secs() > old_days * 86400)
            {
                Some((8, old_reason.as_str()))
            } else if enabled(3) && path.to_string_lossy().contains("/akonadi/file_db_data/") {
                Some((3, "邮件本地附件，请核对邮件仍可重新下载"))
            } else {
                None
            };
            if let Some((index, reason)) = reason {
                if quick {
                    summary[index].add(path, m.len());
                    continue;
                }
                let Ok(entry) = files::entry(path) else {
                    continue;
                };
                let row = json!({"entry":entry,"stamp":stamp(&m),"reason":reason,"selected":false});
                let cost = serde_json::to_vec(&row).map_err(err)?.len() + 1;
                if used + cost > budget {
                    truncated = true;
                    if !enabled(1) {
                        break 'walk;
                    }
                    continue;
                }
                used += cost;
                cats[index]["items"].as_array_mut().unwrap().push(row);
                let n = cats[index]["size"].as_u64().unwrap() + m.len();
                cats[index]["size"] = json!(n);
                cats[index]["reclaimable"] = json!(n);
            }
        }
    }
    if quick {
        let categories: Vec<_> = summary.into_iter().enumerate()
            .filter(|(_, group)| group.count > 0)
            .map(|(index, group)| {
                let files: Vec<_> = group.largest.into_iter()
                    .map(|(size, path)| json!({"size":size,"path":paths::encode(&path)}))
                    .collect();
                json!({"id":CATEGORIES[index].0, "count":group.count, "size":group.size, "files":files})
            })
            .collect();
        return Ok(
            json!({"visited":visited,"truncated":truncated || overview_partial,"errors":errors,"categories":categories}),
        );
    }
    let mut hashed_bytes = 0u64;
    let mut hashes = HashMap::<(u64, String), Vec<_>>::new();
    let mut buf = if sizes.is_empty() {
        vec![]
    } else {
        vec![0; 256 * 1024]
    };
    for (size, rows) in sizes {
        if rows.len() < 2 {
            continue;
        }
        for (p, mtime) in rows {
            jobs::checkpoint()?;
            if hashed_bytes + size > 3 * 1024 * 1024 * 1024 || started.elapsed().as_secs() > 45 {
                truncated = true;
                break;
            }
            let hash = hash_file(&p, &mut buf, |n| {
                hashed_bytes += n;
                jobs::progress("核对重复文件内容", hashed_bytes, visited, 0);
            });
            let (hash, after) = match hash {
                Ok(hash) => hash,
                Err(e) => {
                    jobs::checkpoint()?;
                    if errors.len() < 40 {
                        errors.push(format!("{}: {e}", p.display()));
                    }
                    continue;
                }
            };
            if after.len() != size || after.modified().ok() != mtime {
                continue;
            }
            hashes
                .entry((size, hash))
                .or_default()
                .push((p, stamp(&after)));
        }
    }
    let mut groups = Vec::new();
    let mut dupitems = Vec::new();
    let mut reclaim = 0;
    let mut duplicates: Vec<_> = hashes
        .into_iter()
        .filter(|(_, entries)| entries.len() >= 2)
        .collect();
    duplicates.sort_by_key(|((size, _), _)| std::cmp::Reverse(*size));
    for ((size, hash), mut entries) in duplicates {
        jobs::checkpoint()?;
        // Prefer a user file over a disposable cache when suggesting the copy to keep.
        entries.sort_by_cached_key(|(path, _)| {
            (
                path.starts_with(core.home_dir.join(".cache"))
                    || organize::allowed_cache(core, path),
                path.clone(),
            )
        });
        let mut items = Vec::new();
        for (path, stamp) in entries {
            let Ok(entry) = files::entry(&path) else {
                continue;
            };
            let keep = items.is_empty();
            let item = json!({"entry":entry,"stamp":stamp,"selected":!keep,"keeper":keep,"hash":hash,"reason":if keep{"保留此副本"}else{"内容 SHA-256 相同的额外副本"}});
            // Duplicate items are included in both the flat list and their group.
            let cost = 2 * serde_json::to_vec(&item).map_err(err)?.len() + 128;
            if used + cost > REPORT_BYTES {
                truncated = true;
                break;
            }
            used += cost;
            items.push(item);
        }
        if items.len() < 2 {
            continue;
        }
        reclaim += size * (items.len() as u64 - 1);
        dupitems.extend(items.iter().cloned());
        let mut group = json!({"hash":hash,"size":size});
        group["items"] = Value::Array(items);
        groups.push(group);
    }
    cats[1]["groups"] = Value::Array(groups);
    cats[1]["items"] = Value::Array(dupitems);
    cats[1]["size"] = json!(reclaim);
    cats[1]["reclaimable"] = json!(reclaim);
    if let Some(index) = single {
        cats = vec![cats.swap_remove(index)];
    }
    let mut report = json!({"visited":visited,"truncated":truncated,"errors":errors,"seconds":started.elapsed().as_secs_f64()});
    report["categories"] = Value::Array(cats);
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn late_changes_stop_the_batch_and_leave_prior_moves_recoverable() {
        let root = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            root.path().join("data"),
            root.path().to_owned(),
            root.path().join("Trash"),
        )
        .unwrap();
        let first = root.path().join("first");
        let later = root.path().join("later");
        fs::write(&first, "first").unwrap();
        fs::write(&later, "later").unwrap();
        let before = stamp(&fs::metadata(&later).unwrap());
        let args = json!({"kind":"trash","paths":[first,later]});
        let result = crate::operations::operate_checked(&core, &args, |path| {
            if path.file_name() == first.file_name() {
                fs::write(&later, "new content").unwrap();
                Ok(())
            } else {
                check_file(path, &before)
            }
        });
        assert!(result.is_err());
        assert!(!first.exists());
        assert_eq!(fs::read_to_string(&later).unwrap(), "new content");
        let undo = core.request(json!({"op":"undo","args":{}})).unwrap();
        assert_eq!(undo["conflicts"], json!([]));
        assert_eq!(fs::read_to_string(first).unwrap(), "first");
        assert_eq!(fs::read_to_string(later).unwrap(), "new content");
    }
}
