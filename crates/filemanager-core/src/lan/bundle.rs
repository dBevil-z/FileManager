//! One attachment per multi-file selection, including on mobile Safari.
use super::*;
use std::{
    ffi::OsStr,
    io::{Read, Write},
};
pub(super) fn prepare(session: &Session, ids: Vec<String>) -> Result<Value> {
    if ids.is_empty() || ids.len() > 256 {
        return Err("每次请选择 1 至 256 个文件".into());
    }
    session.prune_prepared()?;
    let cache = session.prepared.lock().map_err(err)?;
    if cache.len() >= 4 {
        return Err("已有待下载的压缩包，请先完成下载或重新扫码".into());
    }
    drop(cache);
    let mut selected = Vec::new();
    let mut seen = HashSet::new();
    let mut total = 0u64;
    for id in ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        let item = session.shared_file(&id)?;
        total = total.checked_add(item.size()).ok_or("所选文件过大")?;
        if total > MAX_FILE - 1024 * 1024 {
            return Err("批量下载总大小不能超过 20 GiB，请分别下载".into());
        }
        selected.push(item);
    }
    let directory = Arc::new(tempfile::tempdir().map_err(err)?);
    let path = directory.path().join("selection.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&path).map_err(err)?);
    let mut names = HashSet::new();
    let mut buffer = vec![0; 256 * 1024];
    let stopped = || !session.active() || selected.iter().any(|item| item.revoke.is_cancelled());
    for item in &selected {
        if stopped() {
            return Err("传输已停止".into());
        }
        let safe = item.name.replace(['\\', '/', ':'], "_");
        let wanted = Path::new(&safe);
        let mut name = safe.clone();
        let mut number = 1;
        while name.len() > 255 || names.contains(&name) {
            number += 1;
            name = paths::numbered_name(
                wanted.file_stem().unwrap_or(OsStr::new("文件")),
                wanted.extension(),
                number,
            )
            .to_string_lossy()
            .into_owned();
        }
        names.insert(name.clone());
        let mut add_file =
            |name: String, mut input: fs::File, expected: &fs::Metadata| -> Result<()> {
                let current = input.metadata().map_err(err)?;
                if !current.is_file() || !unchanged(&current, expected) {
                    return Err("文件已改变，请在电脑上重新添加此文件".into());
                }
                let options = zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Stored)
                    .large_file(current.len() >= u32::MAX as u64)
                    .unix_permissions(0o644);
                zip.start_file(name, options).map_err(err)?;
                let mut remaining = current.len();
                while remaining > 0 {
                    if stopped() {
                        return Err("传输已停止".into());
                    }
                    let limit = remaining.min(buffer.len() as u64) as usize;
                    let count = input.read(&mut buffer[..limit]).map_err(err)?;
                    if count == 0 {
                        return Err("文件已变短，请在电脑上重新添加此文件".into());
                    }
                    zip.write_all(&buffer[..count]).map_err(err)?;
                    remaining -= count as u64;
                }
                if !unchanged(&current, &input.metadata().map_err(err)?) {
                    return Err("打包期间文件发生变化，请重试".into());
                }
                Ok(())
            };
        if let Some(folder) = &item.folder {
            use rustix::fs::OFlags;
            let root = folder::root(&item.path)?;
            let meta = root.metadata().map_err(err)?;
            if meta.dev() != item.metadata.dev() || meta.ino() != item.metadata.ino() {
                return Err("共享文件夹已被替换".into());
            }
            // Only explicitly captured entries can become ZIP members.
            for (relative, expected) in &folder.entries {
                if stopped() {
                    return Err("传输已停止".into());
                }
                if expected.is_file() {
                    let input = folder::child(&root, relative, OFlags::RDONLY | OFlags::NONBLOCK)
                        .map_err(err)?;
                    add_file(format!("{name}/{relative}"), input, expected)?;
                }
            }
            let options = zip::write::SimpleFileOptions::default().unix_permissions(0o755);
            zip.add_directory(format!("{name}/"), options)
                .map_err(err)?;
            for (relative, meta) in &folder.entries {
                if meta.is_dir() {
                    zip.add_directory(format!("{name}/{relative}/"), options)
                        .map_err(err)?;
                }
            }
        } else {
            add_file(name, open_file(&item.path)?.0, &item.metadata)?;
        }
    }
    zip.finish().map_err(err)?.sync_all().map_err(err)?;
    let metadata = fs::metadata(&path).map_err(err)?;
    if metadata.len() > MAX_FILE {
        return Err("批量下载总大小不能超过 20 GiB，请分别下载".into());
    }
    let file = SharedFile {
        id: uuid::Uuid::new_v4().simple().to_string(),
        path,
        name: if selected.len() == 1 && selected[0].folder.is_some() {
            format!("{}.zip", selected[0].name)
        } else {
            "所选文件.zip".into()
        },
        folder: None,
        metadata,
        revoke: CancellationToken::new(),
    };
    let result = json!({"id":file.id,"name":file.name,"size":file.metadata.len()});
    let _gate = session.publication.lock().map_err(err)?;
    if stopped() {
        return Err("传输已停止".into());
    }
    let mut cache = session.prepared.lock().map_err(err)?;
    if cache.len() >= 4 {
        return Err("待下载的压缩包过多，请先完成下载".into());
    }
    cache.insert(
        file.id.clone(),
        Prepared {
            file,
            directory,
            created: Instant::now(),
            sources: selected.iter().map(|item| item.id.clone()).collect(),
        },
    );
    Ok(result)
}
