//! Snapshot names and identities at consent time. Never walk a live folder for a browser.
use super::*;
use rustix::fs::{CWD, Dir, Mode, OFlags, ResolveFlags, openat2};
use std::os::fd::AsFd;

#[derive(Debug)]
pub(super) struct Folder {
    pub entries: Vec<(String, fs::Metadata)>,
    pub bytes: u64,
}

pub(super) const LIMIT: usize = 10_000;

pub(super) fn check_limit(files: &[SharedFile]) -> Result<()> {
    let entries: usize = files
        .iter()
        .filter_map(|file| file.folder.as_ref())
        .map(|f| f.entries.len())
        .sum();
    if entries > LIMIT {
        return Err("共享文件夹合计不能超过 10000 项".into());
    }
    Ok(())
}

pub(super) fn root(path: &Path) -> Result<fs::File> {
    openat2(
        CWD,
        path,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::NO_SYMLINKS,
    )
    .map(fs::File::from)
    .map_err(err)
}

pub(super) fn child(root: impl AsFd, path: &str, flags: OFlags) -> rustix::io::Result<fs::File> {
    openat2(
        root,
        path,
        flags | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_XDEV,
    )
    .map(fs::File::from)
}

pub(super) fn snapshot(
    core: &Core,
    path: &Path,
    metadata: &fs::Metadata,
    budget: &mut usize,
) -> Result<Folder> {
    paths::protect(core, path)?;
    let root = root(path)?;
    check_storage(&root)?;
    let mut result = Folder {
        entries: Vec::new(),
        bytes: 0,
    };
    let mut pending = vec![String::new()];
    while let Some(prefix) = pending.pop() {
        let dir = if prefix.is_empty() {
            root.try_clone().map_err(err)?
        } else {
            child(&root, &prefix, OFlags::RDONLY | OFlags::DIRECTORY).map_err(err)?
        };
        for item in Dir::read_from(&dir).map_err(err)? {
            let item = item.map_err(err)?;
            let name = item.file_name();
            if name.to_bytes().starts_with(b".") {
                continue;
            }
            *budget = budget
                .checked_sub(1)
                .ok_or("共享文件夹合计不能超过 10000 项")?;
            let name = name
                .to_str()
                .map_err(|_| "局域网传输需要 UTF-8 文件名，请先压缩为 TAR")?;
            if name.contains(['\\', ':']) {
                return Err("文件夹内有不兼容 ZIP 的文件名，请先压缩为 TAR".into());
            }
            let member = if prefix.is_empty() {
                name.to_owned()
            } else {
                format!("{prefix}/{name}")
            };
            let meta = match child(&root, &member, OFlags::PATH) {
                Ok(file) => file.metadata().map_err(err)?,
                Err(rustix::io::Errno::XDEV) => continue,
                Err(e) => return Err(err(e)),
            };
            if meta.is_dir() {
                pending.push(member.clone());
            } else if meta.is_file() {
                result.bytes = result.bytes.checked_add(meta.len()).ok_or("所选文件过大")?;
                if result.bytes > MAX_FILE - 1024 * 1024 {
                    return Err("批量下载总大小不能超过 20 GiB，请分别下载".into());
                }
            } else {
                continue;
            }
            result.entries.push((member, meta));
        }
    }
    if !unchanged(metadata, &root.metadata().map_err(err)?) {
        return Err("文件已改变，请在电脑上重新添加此文件".into());
    }
    Ok(result)
}
