use crate::{Core, Result, err, paths, str_arg};
use base64::{Engine, engine::general_purpose::STANDARD};
use image::ImageDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::os::unix::{ffi::OsStrExt, fs::MetadataExt};
use std::sync::Arc;
use std::{
    fs,
    io::Cursor,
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
    #[serde(default)]
    pub mode: u32,
    #[serde(default)]
    pub allocated: u64,
    #[serde(default)]
    pub links: u64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub inode_text: Option<String>,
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
    let writable = std::ffi::CString::new(path.as_os_str().as_bytes())
        .ok()
        .is_some_and(|p| unsafe { libc::access(p.as_ptr(), libc::W_OK) == 0 });
    let target_is_dir = meta.is_symlink() && fs::metadata(path).is_ok_and(|m| m.is_dir());
    Ok(entry_with_metadata(path, &meta, writable, target_is_dir))
}

pub(crate) fn entry_with_metadata(
    path: &Path,
    meta: &fs::Metadata,
    writable: bool,
    target_is_dir: bool,
) -> Entry {
    let name = path
        .file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned();
    Entry {
        path: paths::encode(path),
        hidden: name.starts_with('.'),
        name,
        extension: path
            .extension()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
        kind: kind(path, meta.is_dir()).into(),
        is_dir: meta.is_dir(),
        is_symlink: meta.is_symlink(),
        target_is_dir,
        size: if meta.is_dir() {
            None
        } else {
            Some(meta.len())
        },
        modified: seconds(meta.modified()),
        created: seconds(meta.created()),
        accessed: seconds(meta.accessed()),
        mode: meta.mode() & 0o7777,
        allocated: meta.blocks().saturating_mul(512),
        links: meta.nlink(),
        inode_text: (meta.ino() > (1 << 53) - 1).then(|| meta.ino().to_string()),
        inode: meta.ino(),
        device: meta.dev(),
        writable,
    }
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
            && offset_arg.saturating_add(limit as u64) < snapshot.len() as u64;
        if retained {
            core.directory_cache.lock().map_err(err)?.insert(snapshot)
        } else {
            Arc::new(snapshot)
        }
    };
    let mut entries = Vec::new();
    let mut warnings = snapshot.warnings.clone();
    let total = snapshot.len();
    let offset = offset_arg.min(total as u64) as usize;
    let next_offset = offset.saturating_add(limit).min(total);
    for name in snapshot.page(offset..next_offset) {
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
    let revision = format!("{:x}", Sha256::digest(&bytes));
    if args["revision_only"] == true {
        return Ok(json!({"revision": revision}));
    }
    Ok(
        json!({"text":text,"revision":revision,"entry":entry(&path)?,"line_ending":if text.contains("\r\n"){"crlf"}else{"lf"}}),
    )
}
pub fn read_theme_image(core: &Core, args: &Value) -> Result<Value> {
    const MAX_BYTES: u64 = 2 * 1024 * 1024;
    const MAX_PIXELS: u64 = 16_000_000;
    let path = paths::decode(core, str_arg(args, "path")?)?;
    let mime = match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return Err("背景图片仅支持 PNG、JPEG 或 WebP".into()),
    };
    let metadata = fs::metadata(&path).map_err(err)?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return Err("背景图片仅支持 2 MiB 以内的 PNG、JPEG 或 WebP".into());
    }
    let bytes = fs::read(&path).map_err(err)?;
    let mut reader = image::ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|_| "背景图片格式无效")?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(96 * 1024 * 1024);
    limits.max_image_width = Some(12000);
    limits.max_image_height = Some(12000);
    reader.limits(limits);
    let decoder = reader.into_decoder().map_err(|_| "背景图片格式无效")?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("背景图片像素数量过大".into());
    }
    Ok(json!({
        "data_url": format!("data:{mime};base64,{}", STANDARD.encode(&bytes))
    }))
}
pub(crate) fn directory_usage(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    if !fs::metadata(&path).map_err(err)?.is_dir() {
        return Err("此位置不是目录".into());
    }
    let mut result = if args["recursive"] == true {
        measure_folder(&fs::canonicalize(&path).map_err(err)?)?
    } else {
        json!({})
    };
    result["disk"] = json!(crate::system::disk(&path));
    Ok(result)
}

pub fn folder_size(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    measure_folder(&path)
}

fn measure_folder(path: &Path) -> Result<Value> {
    let mut size = 0u64;
    let mut files = 0u64;
    let mut folders = 0u64;
    let mut errors = 0u64;
    let mut seen = std::collections::HashSet::new();
    let mut truncated = false;
    for (index, item) in WalkDir::new(path)
        .follow_links(false)
        .max_open(16)
        .into_iter()
        .enumerate()
    {
        crate::jobs::checkpoint()?;
        if index >= 1_000_000 {
            truncated = true;
            break;
        }
        let Ok(item) = item else {
            errors += 1;
            continue;
        };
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
        json!({"path":paths::encode(path),"size":size,"files":files,"folders":folders.saturating_sub(1),"errors":errors,"truncated":truncated}),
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
pub use crate::search::search;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_theme_image_returns_original_bounded_data() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        let path = home.join("pixel.png");
        let bytes = STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
            .unwrap();
        fs::write(&path, bytes).unwrap();
        let core =
            Core::with_paths(root.path().join("data"), home, root.path().join("Trash")).unwrap();
        let result = read_theme_image(&core, &json!({"path": paths::encode(&path)})).unwrap();
        assert!(
            result["data_url"]
                .as_str()
                .unwrap()
                .starts_with("data:image/png;base64,")
        );
    }

    #[test]
    fn read_theme_image_rejects_unsupported_extensions() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        let path = home.join("pixel.gif");
        fs::write(&path, b"GIF89a").unwrap();
        let core =
            Core::with_paths(root.path().join("data"), home, root.path().join("Trash")).unwrap();
        assert!(read_theme_image(&core, &json!({"path": paths::encode(&path)})).is_err());
    }
}
