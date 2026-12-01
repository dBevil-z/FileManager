use crate::{Core, Result, err, paths, str_arg};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::os::unix::{ffi::OsStrExt, fs::MetadataExt};
use std::sync::Arc;
use std::{
    fs,
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use walkdir::WalkDir;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Entry {
    pub path: String,
    pub name: String,
    pub extension: String,
    pub kind: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub target_is_dir: bool,
    pub hidden: bool,
    pub size: Option<u64>,
    pub modified: Option<f64>,
    pub created: Option<f64>,
    pub accessed: Option<f64>,
    pub inode: u64,
    pub device: u64,
    pub writable: bool,
}
pub fn seconds(time: std::io::Result<SystemTime>) -> Option<f64> {
    time.ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|v| v.as_secs_f64())
}
pub fn kind(path: &Path, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "heic" | "heif" | "avif" | "bmp"
        | "tif" | "tiff" | "ico" | "raw" | "cr2" | "nef" => "image",
        "mp4" | "mkv" | "mov" | "webm" | "avi" | "m4v" | "mpeg" => "video",
        "mp3" | "wav" | "flac" | "ogg" | "opus" | "m4a" | "aac" => "audio",
        "pdf" => "pdf",
        "md" | "markdown" | "mdown" | "mkd" => "markdown",
        "doc" | "docx" | "odt" | "rtf" | "pages" => "document",
        "xls" | "xlsx" | "ods" | "csv" | "numbers" => "spreadsheet",
        "ppt" | "pptx" | "odp" | "key" => "presentation",
        "zip" | "7z" | "gz" | "tgz" | "tar" | "bz2" | "xz" | "rar" | "zst" => "archive",
        "deb" | "rpm" | "appimage" | "dmg" | "pkg" | "msi" | "exe" => "installer",
        "rs" | "js" | "ts" | "tsx" | "jsx" | "vue" | "py" | "java" | "go" | "c" | "cpp" | "h"
        | "sh" | "zsh" | "sql" | "html" | "css" | "json" | "yaml" | "yml" | "toml" | "xml" => {
            "code"
        }
        "txt" | "log" | "ini" | "conf" | "cfg" | "env" => "text",
        _ => "file",
    }
}
pub fn entry(path: &Path) -> Result<Entry> {
    let meta = fs::symlink_metadata(path).map_err(err)?;
    let name = path
        .file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned();
    let link = meta.file_type().is_symlink();
    let writable = std::ffi::CString::new(path.as_os_str().as_bytes())
        .ok()
        .is_some_and(|p| unsafe { libc::access(p.as_ptr(), libc::W_OK) == 0 });
    Ok(Entry {
        path: paths::encode(path),
        hidden: name.starts_with('.'),
        name,
        extension: path
            .extension()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
        kind: kind(path, meta.is_dir()).into(),
        is_dir: meta.is_dir(),
        is_symlink: link,
        target_is_dir: link && fs::metadata(path).is_ok_and(|m| m.is_dir()),
        size: if meta.is_dir() {
            None
        } else {
            Some(meta.len())
        },
        modified: seconds(meta.modified()),
        created: seconds(meta.created()),
        accessed: seconds(meta.accessed()),
        inode: meta.ino(),
        device: meta.dev(),
        writable,
    })
}
pub fn list(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    let hidden = args["show_hidden"].as_bool().unwrap_or(false);
    let offset_arg = args["offset"].as_u64().unwrap_or(0);
    let limit = args["limit"].as_u64().unwrap_or(10000).clamp(1, 20000) as usize;
    let mut retained = args["snapshot"].is_string();
    let snapshot = if let Some(token) = args["snapshot"].as_str() {
        core.directory_cache
            .lock()
            .map_err(err)?
            .get(token, &path, hidden)?
    } else {
        let snapshot = crate::directory_cache::Snapshot::scan(path.clone(), hidden)?;
        retained = args["paged"] == true
            && offset_arg.saturating_add(limit as u64) < snapshot.names.len() as u64;
        if retained {
            core.directory_cache.lock().map_err(err)?.insert(snapshot)
        } else {
            Arc::new(snapshot)
        }
    };
    let mut entries = Vec::new();
    let mut warnings = snapshot.warnings.clone();
    let total = snapshot.names.len();
    let offset = offset_arg.min(total as u64) as usize;
    let next_offset = offset.saturating_add(limit).min(total);
    for name in &snapshot.names[offset..next_offset] {
        match entry(&path.join(name)) {
            Ok(item) => entries.push(item),
            Err(e) if warnings.len() < 32 => warnings.push(e),
            Err(_) => (),
        }
    }
    snapshot.valid()?;
    Ok(
        json!({"path":paths::encode(&path),"display_path":path.to_string_lossy(),"parent":path.parent().map(paths::encode),"entries":entries,"total":total,"warnings":warnings,"writable":entry(&path)?.writable,"snapshot":retained.then_some(&snapshot.token),"next_offset":next_offset}),
    )
}
pub fn info(core: &Core, args: &Value) -> Result<Value> {
    Ok(json!(entry(&paths::decode(core, str_arg(args, "path")?)?)?))
}
pub fn places(core: &Core) -> Value {
    let candidates = [
        ("home", "主目录", core.home_dir.clone()),
        (
            "desktop",
            "桌面",
            user_directory(core, "DESKTOP", "Desktop"),
        ),
        (
            "documents",
            "文档",
            user_directory(core, "DOCUMENTS", "Documents"),
        ),
        (
            "downloads",
            "下载",
            user_directory(core, "DOWNLOAD", "Downloads"),
        ),
        (
            "pictures",
            "图片",
            user_directory(core, "PICTURES", "Pictures"),
        ),
        ("music", "音乐", user_directory(core, "MUSIC", "Music")),
        ("videos", "视频", user_directory(core, "VIDEOS", "Videos")),
        ("root", "文件系统", PathBuf::from("/")),
    ];
    json!(
        candidates
            .into_iter()
            .filter(|(_, _, p)| p.exists())
            .map(|(id, name, p)| json!({"id":id,"name":name,"path":paths::encode(&p)}))
            .collect::<Vec<_>>()
    )
}
pub fn user_directory(core: &Core, key: &str, fallback: &str) -> PathBuf {
    let config =
        fs::read_to_string(core.home_dir.join(".config/user-dirs.dirs")).unwrap_or_default();
    let prefix = format!("XDG_{key}_DIR=");
    config
        .lines()
        .find_map(|line| line.trim().strip_prefix(&prefix))
        .map(|value| {
            value
                .trim_matches('"')
                .replace("$HOME", &core.home_dir.to_string_lossy())
        })
        .map(PathBuf::from)
        .unwrap_or_else(|| core.home_dir.join(fallback))
}
pub fn read_text(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    let metadata = fs::metadata(&path).map_err(err)?;
    if !metadata.is_file() || metadata.len() > 5 * 1024 * 1024 {
        return Err("仅支持 5 MB 以内的文本文件，请使用其他应用打开".into());
    }
    let bytes = fs::read(&path).map_err(err)?;
    if bytes.contains(&0) {
        return Err("此文件不是纯文本".into());
    }
    let text =
        std::str::from_utf8(&bytes).map_err(|_| "此文件不是 UTF-8 文本，请使用其他应用打开")?;
    Ok(
        json!({"text":text,"revision":format!("{:x}",Sha256::digest(&bytes)),"entry":entry(&path)?,"line_ending":if text.contains("\r\n"){"crlf"}else{"lf"}}),
    )
}
pub fn folder_size(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    let mut size = 0u64;
    let mut files = 0u64;
    let mut folders = 0u64;
    let mut errors = 0u64;
    let mut seen = std::collections::HashSet::new();
    let mut truncated = false;
    for item in WalkDir::new(&path).follow_links(false).max_open(16) {
        let Ok(item) = item else {
            errors += 1;
            continue;
        };
        if files + folders >= 1_000_000 {
            truncated = true;
            break;
        }
        let Ok(meta) = fs::symlink_metadata(item.path()) else {
            errors += 1;
            continue;
        };
        if meta.is_dir() {
            folders += 1;
        } else if seen.insert((meta.dev(), meta.ino())) {
            size = size.saturating_add(meta.len());
            files += 1;
        }
    }
    Ok(
        json!({"path":paths::encode(&path),"size":size,"files":files,"folders":folders.saturating_sub(1),"errors":errors,"truncated":truncated}),
    )
}
pub fn folder_info(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    fn children(path: &Path, depth: u8) -> Vec<Value> {
        if depth == 0 {
            return vec![];
        }
        let mut result = Vec::new();
        if let Ok(read) = fs::read_dir(path) {
            for item in read.flatten().take(100) {
                if let Ok(e) = entry(&item.path()) {
                    if !e.hidden {
                        let kids = if e.is_dir {
                            children(&item.path(), depth - 1)
                        } else {
                            vec![]
                        };
                        result.push(json!({"entry":e,"children":kids}));
                    }
                }
            }
        }
        result.sort_by(|a, b| {
            b["entry"]["is_dir"]
                .as_bool()
                .cmp(&a["entry"]["is_dir"].as_bool())
                .then_with(|| {
                    a["entry"]["name"]
                        .as_str()
                        .cmp(&b["entry"]["name"].as_str())
                })
        });
        result
    }
    Ok(json!({"entry":entry(&path)?,"children":children(&path,2)}))
}
pub fn complete(core: &Core, args: &Value) -> Result<Value> {
    let input = str_arg(args, "text")?;
    let path = paths::decode(core, input)?;
    let (parent, prefix) = if input.ends_with('/') {
        (path.clone(), String::new())
    } else {
        (
            path.parent().unwrap_or(&core.home_dir).to_path_buf(),
            path.file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default(),
        )
    };
    let mut items = Vec::new();
    if let Ok(read) = fs::read_dir(&parent) {
        for item in read.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if name.to_lowercase().starts_with(&prefix.to_lowercase()) {
                if let Ok(e) = entry(&item.path()) {
                    items.push(
                        json!({"path":e.path,"name":e.name,"is_dir":e.is_dir||e.target_is_dir}),
                    );
                }
            }
            if items.len() >= 100 {
                break;
            }
        }
    }
    items.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(json!({"items":items,"exists":paths::existing(&path),"parent":paths::encode(&parent)}))
}
pub fn search(core: &Core, args: &Value) -> Result<Value> {
    let query = str_arg(args, "query")?.trim().to_lowercase();
    let content = args["text_mode"] == true && !query.is_empty();
    let kind = args["kind"].as_str().unwrap_or_default();
    let extension = args["extension"]
        .as_str()
        .unwrap_or_default()
        .trim_start_matches('.')
        .to_lowercase();
    let min_size = args["min_size"].as_u64();
    let max_size = args["max_size"].as_u64();
    let since = args["modified_days"]
        .as_u64()
        .filter(|n| *n != 0)
        .map(|days| chrono::Utc::now().timestamp() as f64 - days as f64 * 86_400.0);
    if query.len() > 4096 || min_size.zip(max_size).is_some_and(|(a, b)| a > b) {
        return Err("搜索条件无效".into());
    }
    if query.is_empty()
        && kind.is_empty()
        && extension.is_empty()
        && min_size.is_none()
        && max_size.is_none()
        && since.is_none()
    {
        return Ok(json!({"entries":[],"truncated":false}));
    }
    let roots = args["roots"].as_array().ok_or("缺少搜索范围")?;
    let limit = args["limit"].as_u64().unwrap_or(500).min(5000) as usize;
    let mut entries = Vec::new();
    let mut visited = 0usize;
    if roots.len() > 256 {
        return Err("搜索范围最多包含 256 个位置".into());
    }
    let mut truncated = false;
    let mut seen = std::collections::HashSet::new();
    let mut read_budget = 64 * 1024 * 1024;
    let start = std::time::Instant::now();
    let mut warnings = Vec::new();
    let mut valid_roots = 0;
    for root in roots {
        let path = paths::decode(core, root.as_str().ok_or("无效的搜索目录")?)?;
        let accessible = fs::metadata(&path).and_then(|metadata| {
            if metadata.is_dir() {
                fs::read_dir(&path)?;
            }
            Ok(())
        });
        if let Err(error) = accessible {
            if warnings.len() < 10 {
                warnings.push(format!("{}: {}", path.display(), error));
            }
            continue;
        }
        valid_roots += 1;
        let walk = WalkDir::new(path)
            .follow_links(false)
            .max_depth(30)
            .max_open(16)
            .into_iter()
            .filter_entry(|e| {
                e.depth() == 0
                    || !matches!(
                        e.file_name().to_str(),
                        Some("node_modules" | ".git" | "target" | ".cache")
                    )
            });
        for item in walk.flatten() {
            crate::jobs::checkpoint()?;
            visited += 1;
            if visited > 200_000 || entries.len() >= limit || start.elapsed().as_secs() >= 15 {
                truncated = true;
                break;
            }
            let name = item.file_name().to_string_lossy();
            if (name.starts_with('.') && args["show_hidden"] != true)
                || (!content && !name.to_lowercase().contains(&query))
            {
                continue;
            }
            let Ok(entry) = entry(item.path()) else {
                continue;
            };
            if (!kind.is_empty() && entry.kind != kind)
                || (!extension.is_empty() && entry.extension != extension)
                || min_size.is_some_and(|min| entry.size.is_none_or(|size| size < min))
                || max_size.is_some_and(|max| entry.size.is_none_or(|size| size > max))
                || since.is_some_and(|since| entry.modified.is_none_or(|time| time < since))
            {
                continue;
            }
            if content {
                if !item.file_type().is_file()
                    || !matches!(
                        entry.kind.as_str(),
                        "text" | "code" | "markdown" | "spreadsheet"
                    )
                {
                    continue;
                }
                if entry.kind == "spreadsheet" && entry.extension != "csv" {
                    continue;
                }
                if read_budget == 0 {
                    truncated = true;
                    break;
                }
                let mut body = Vec::new();
                let read_limit = (256 * 1024).min(read_budget);
                let Ok(file) = fs::OpenOptions::new()
                    .read(true)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                    .open(item.path())
                else {
                    continue;
                };
                if !file.metadata().is_ok_and(|meta| {
                    meta.is_file() && meta.dev() == entry.device && meta.ino() == entry.inode
                }) {
                    continue;
                }
                let Ok(bytes) = file.take(read_limit).read_to_end(&mut body) else {
                    continue;
                };
                read_budget -= bytes as u64;
                // A byte cap may cut one UTF-8 character at the end.
                let text = match std::str::from_utf8(&body) {
                    Ok(text) => text,
                    Err(e) if e.error_len().is_none() && bytes as u64 == read_limit => {
                        std::str::from_utf8(&body[..e.valid_up_to()]).unwrap_or_default()
                    }
                    Err(_) => continue,
                };
                if text.contains('\0') || !text.to_lowercase().contains(&query) {
                    continue;
                }
            }
            if seen.insert(entry.path.clone()) {
                entries.push(entry);
            }
        }
        if truncated {
            break;
        }
    }
    if valid_roots == 0 && !warnings.is_empty() {
        return Err(format!("搜索位置不可用：{}", warnings.join("；")));
    }
    Ok(
        json!({"entries":entries,"total":entries.len(),"visited":visited,"truncated":truncated,"warnings":warnings}),
    )
}
