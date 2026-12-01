//! Read-only, directory-scoped GNU SHA256SUMS/SHA512SUMS verification.
use crate::{Core, Result, err, jobs, paths, str_arg};
use rustix::fs::{Mode, OFlags, ResolveFlags, openat2};
use serde_json::{Value, json};
use sha2::{Digest, Sha256, Sha512};
use std::{
    collections::HashSet,
    fs::{self, File, Metadata, OpenOptions},
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Component, Path},
};

const MAX_BYTES: u64 = 1024 * 1024;
const MAX_ITEMS: usize = 5000;
struct Item {
    name: String,
    expected: String,
}

fn stamp(m: &Metadata) -> (u64, u64, u64, i64, i64, i64, i64) {
    (
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec(),
    )
}

fn unescape(name: &str) -> Result<String> {
    let mut chars = name.chars();
    let mut result = String::new();
    while let Some(c) = chars.next() {
        result.push(if c == '\\' {
            match chars.next() {
                Some('n') => '\n',
                Some('r') => '\r',
                Some('\\') => '\\',
                _ => return Err("校验清单转义无效".into()),
            }
        } else {
            c
        });
    }
    Ok(result)
}

fn parse(text: &str) -> Result<(usize, Vec<Item>)> {
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut algorithm = 0;
    for line in text.trim_start_matches('\u{feff}').lines() {
        if line.trim().is_empty() || line.starts_with('#') {
            continue;
        }
        if line.len() > 8192 {
            return Err("校验清单条目过长".into());
        }
        let escaped = line.starts_with('\\');
        let line = if escaped { &line[1..] } else { line };
        let hash_end = line.find(' ').ok_or("校验清单格式无效")?;
        let hash = &line[..hash_end];
        let tail = &line[hash_end..];
        if !matches!(hash.len(), 64 | 128)
            || !hash.bytes().all(|c| c.is_ascii_hexdigit())
            || !(tail.starts_with("  ") || tail.starts_with(" *"))
        {
            return Err("校验清单格式无效".into());
        }
        if algorithm != 0 && algorithm != hash.len() {
            return Err("校验清单不能混用算法".into());
        }
        algorithm = hash.len();
        let name = if escaped {
            unescape(&tail[2..])?
        } else {
            tail[2..].into()
        };
        if name.is_empty() || name.len() > 4096 || name.contains('\0') {
            return Err("校验清单文件名无效".into());
        }
        let key: std::path::PathBuf = Path::new(&name)
            .components()
            .filter(|part| !matches!(part, Component::CurDir))
            .collect();
        if !seen.insert(key) {
            return Err("校验清单包含重复路径".into());
        }
        items.push(Item {
            name,
            expected: hash.to_lowercase(),
        });
        if items.len() > MAX_ITEMS {
            return Err("校验清单最多包含 5000 项".into());
        }
    }
    if items.is_empty() {
        return Err("校验清单为空".into());
    }
    Ok((algorithm, items))
}

fn scoped_file(root: &File, name: &str) -> std::result::Result<File, (&'static str, &'static str)> {
    let path = Path::new(name);
    if path.is_absolute()
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return Err(("unsafe", "路径超出清单目录"));
    }
    if !path.components().any(|c| matches!(c, Component::Normal(_))) {
        return Err(("unsafe", "路径不是普通文件"));
    }
    // A single kernel lookup enforces confinement even during directory renames.
    // Preserve trailing / and /. so a file cannot satisfy directory spellings.
    let fd = openat2(
        root,
        name,
        OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK,
        Mode::empty(),
        ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_MAGICLINKS,
    )
    .map_err(|e| match e {
        rustix::io::Errno::NOENT => ("missing", "文件不存在"),
        rustix::io::Errno::LOOP | rustix::io::Errno::NOTDIR | rustix::io::Errno::XDEV => {
            ("unsafe", "路径包含符号链接或非目录")
        }
        rustix::io::Errno::NOSYS => ("error", "当前内核不支持安全校验路径"),
        _ => ("error", "无法读取文件"),
    })?;
    let parent = File::from(fd);
    if !parent
        .metadata()
        .map_err(|_| ("error", "无法读取文件"))?
        .is_file()
    {
        return Err(("unsafe", "路径不是普通文件"));
    }
    Ok(parent)
}

fn hash_file(
    root: &File,
    item: &Item,
    algorithm: usize,
) -> std::result::Result<String, (&'static str, &'static str)> {
    let mut file = scoped_file(root, &item.name)?;
    let before = file.metadata().map_err(|_| ("error", "无法读取文件"))?;
    let mut h256 = Sha256::new();
    let mut h512 = Sha512::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        jobs::checkpoint().map_err(|_| ("error", "任务已取消"))?;
        let n = file
            .read(&mut buffer)
            .map_err(|_| ("error", "无法读取文件"))?;
        if n == 0 {
            break;
        }
        if algorithm == 64 {
            h256.update(&buffer[..n]);
        } else {
            h512.update(&buffer[..n]);
        }
    }
    let after = file.metadata().map_err(|_| ("error", "无法读取文件"))?;
    let current = scoped_file(root, &item.name)?
        .metadata()
        .map_err(|_| ("error", "无法读取文件"))?;
    if stamp(&before) != stamp(&after) || stamp(&before) != stamp(&current) {
        return Err(("error", "校验期间文件发生改变"));
    }
    Ok(if algorithm == 64 {
        format!("{:x}", h256.finalize())
    } else {
        format!("{:x}", h512.finalize())
    })
}

pub fn verify(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    let parent = fs::canonicalize(path.parent().ok_or("清单路径无效")?).map_err(err)?;
    let root = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(&parent)
        .map_err(err)?;
    let filename = path
        .file_name()
        .ok_or("清单路径无效")?
        .to_str()
        .ok_or("清单文件名需要 UTF-8")?;
    let mut manifest = scoped_file(&root, filename).map_err(|(_, message)| message.to_string())?;
    let before = manifest.metadata().map_err(err)?;
    if before.len() > MAX_BYTES {
        return Err("校验清单最多 1 MiB".into());
    }
    let mut text = String::new();
    manifest
        .by_ref()
        .take(MAX_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(err)?;
    if text.len() as u64 > MAX_BYTES || stamp(&before) != stamp(&manifest.metadata().map_err(err)?)
    {
        return Err("校验清单过大或已改变".into());
    }
    let (algorithm, plan) = parse(&text)?;
    let total = plan.len();
    let mut items = Vec::new();
    let mut counts = json!({"match":0,"mismatch":0,"missing":0,"unsafe":0,"error":0});
    for (index, item) in plan.iter().enumerate() {
        jobs::checkpoint()?;
        jobs::progress(&item.name, 0, index as u64, total as u64);
        let mut row = json!({"name":item.name,"expected":item.expected});
        let status = match hash_file(&root, item, algorithm) {
            Ok(actual) => {
                let status = if actual == item.expected {
                    "match"
                } else {
                    "mismatch"
                };
                row["actual"] = json!(actual);
                status
            }
            Err((status, message)) => {
                row["message"] = json!(message);
                status
            }
        };
        jobs::checkpoint()?;
        row["status"] = json!(status);
        counts[status] = json!(counts[status].as_u64().unwrap_or(0) + 1);
        items.push(row);
    }
    jobs::progress("", 0, total as u64, total as u64);
    Ok(
        json!({"path":paths::encode(&path),"algorithm":if algorithm == 64 {"SHA-256"} else {"SHA-512"},"items":items,"counts":counts}),
    )
}
