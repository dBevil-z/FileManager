mod batch;
pub(super) mod cloud_auth;
mod cloud_files;
mod ftp;
mod local_compare;
mod nas;
mod object;
mod object_service;
mod pagination;
mod preview;
mod profile;
mod sftp;
mod smb;
mod sync;
mod webdav;

use crate::{Core, Result, err, jobs, paths, str_arg};
use profile::{Config, Provider, Secret};
pub(super) use profile::{profiles, remove, save};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs::{File, Metadata, OpenOptions},
    future::Future,
    os::unix::fs::OpenOptionsExt,
    path::Path,
    sync::{Mutex, OnceLock, TryLockError},
    thread,
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_ENTRIES: usize = 100_000;
const MAX_LIST_BYTES: usize = 64 * 1024 * 1024;
const CHUNK: usize = 256 * 1024;

#[derive(Default)]
pub(super) struct State {
    profiles: Mutex<profile::Profiles>,
    login: Mutex<Option<cloud_auth::Login>>,
    renew: Mutex<()>,
    writes: Mutex<()>,
    pages: Mutex<pagination::Pages>,
    previews: Mutex<preview::Previews>,
    preview_converter: Mutex<()>,
    reports: Mutex<batch::Reports>,
    plans: Mutex<sync::Plans>,
}

#[derive(Clone, Debug, Serialize)]
struct Entry {
    name: String,
    path: String,
    kind: &'static str,
    is_dir: bool,
    size: Option<u64>,
    modified: Option<i64>,
}

// Browsing another connection must remain responsive during a transfer. Only
// remote mutations are serialized; cancellation still works while waiting.
fn write_slot(state: &State) -> Result<std::sync::MutexGuard<'_, ()>> {
    loop {
        check_cancel()?;
        match state.writes.try_lock() {
            Ok(guard) => return Ok(guard),
            Err(TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(75)),
            Err(TryLockError::Poisoned(e)) => return Err(err(e)),
        }
    }
}

#[derive(Default, Serialize)]
struct Listing {
    entries: Vec<Entry>,
    truncated: bool,
    skipped: usize,
    #[serde(skip)]
    name_bytes: usize,
}

impl Listing {
    fn retain_entry(&mut self, entry: Entry) {
        self.name_bytes += entry.name.capacity() + entry.path.capacity();
        if self.name_bytes > MAX_LIST_BYTES {
            self.truncated = true;
        } else {
            self.entries.push(entry);
        }
    }

    fn push(
        &mut self,
        dir: &str,
        name: &str,
        is_dir: bool,
        size: Option<u64>,
        modified: Option<i64>,
    ) {
        let mut path = format!("{dir}{name}");
        if is_dir {
            path.push('/');
        }
        if !valid_name(name) || valid_path(&path, is_dir).is_err() {
            self.skipped += 1;
        } else {
            self.retain_entry(Entry {
                name: name.into(),
                path,
                kind: crate::files::kind(Path::new(name), is_dir),
                is_dir,
                size: size.filter(|_| !is_dir),
                modified,
            });
        }
    }
}

fn block<T>(future: impl Future<Output = Result<T>>) -> Result<T> {
    static RUNTIME: OnceLock<std::result::Result<tokio::runtime::Runtime, std::io::Error>> =
        OnceLock::new();
    RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .thread_name("filemanager-remote")
                .enable_all()
                .build()
        })
        .as_ref()
        .map_err(err)?
        .block_on(future)
}

async fn deadline<T>(future: impl Future<Output = Result<T>>) -> Result<T> {
    tokio::time::timeout(TIMEOUT, future)
        .await
        .map_err(|_| "远程操作超时，请检查网络和服务器")?
}

fn tls_config() -> Result<rustls::ClientConfig> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
    Ok(
        rustls::ClientConfig::builder_with_provider(
            rustls::crypto::ring::default_provider().into(),
        )
        .with_safe_default_protocol_versions()
        .map_err(err)?
        .with_root_certificates(roots)
        .with_no_client_auth(),
    )
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.chars().any(char::is_control)
}

fn valid_path(path: &str, directory: bool) -> Result<()> {
    if path.is_empty() && directory {
        return Ok(());
    }
    let body = if directory {
        path.strip_suffix('/').unwrap_or(path)
    } else {
        path
    };
    // OpenDAL normalizes whitespace at either end and empty segments; reject
    // aliases instead of silently operating on another object.
    if path.len() <= 4096 && path.trim() == path && body.split('/').all(valid_name) {
        Ok(())
    } else {
        Err("远程路径无效，不能包含空段、控制字符或 . / .. 路径段".into())
    }
}

fn directory(args: &Value) -> Result<&str> {
    let dir = str_arg(args, "path")?;
    if !dir.is_empty() && !dir.ends_with('/') {
        return Err("远程目录路径必须以 / 结尾".into());
    }
    valid_path(dir, true)?;
    Ok(dir)
}

fn name(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or("")
}

fn parent(path: &str) -> &str {
    let path = path.trim_end_matches('/');
    path.rfind('/').map_or("", |i| &path[..=i])
}

fn check_cancel() -> Result<()> {
    if jobs::cancelled() {
        Err("远程传输已取消".into())
    } else {
        Ok(())
    }
}

fn progress(path: &str, bytes: u64, total: u64) {
    if !batch::file_progress(path, bytes, total) {
        jobs::progress(name(path), bytes, bytes, total);
    }
}

fn check_size(bytes: u64, expected: u64) -> Result<()> {
    if bytes == expected {
        Ok(())
    } else {
        Err("传输大小与文件不符，未提交目标文件".into())
    }
}

fn source_unchanged(file: &File, before: &Metadata, bytes: u64) -> Result<()> {
    check_size(bytes, before.len())?;
    let after = file.metadata().map_err(err)?;
    if before.len() != after.len()
        || before.modified().map_err(err)? != after.modified().map_err(err)?
    {
        return Err("上传期间本地文件已更改，请重试".into());
    }
    check_cancel()
}

fn cleanup_message(error: String, cleanup: Result<()>) -> String {
    if cleanup.is_err() {
        format!("{error}；服务器可能保留了未完成的上传，请检查远程目录")
    } else {
        error
    }
}

enum ReadMode {
    Download,
    Preview,
    TextPreview,
}

impl ReadMode {
    fn prefix(self, size: u64) -> Result<Option<u64>> {
        // Include one extra byte so the text viewer can flag truncation.
        const SAMPLE: u64 = 64 * 1024 + 1;
        match self {
            Self::TextPreview if size > SAMPLE => Ok(Some(SAMPLE)),
            Self::Preview if size > 64 * 1024 * 1024 => {
                Err("文件超过 64 MiB，请下载后查看。".into())
            }
            _ => Ok(None),
        }
    }
}

enum Backend {
    Object(opendal::Operator),
    Sftp(sftp::Client),
    Smb(Box<smb::Client>),
    Ftp(Box<ftp::Client>),
    Webdav(Box<webdav::Client>),
    Cloud(Box<cloud_files::Client>),
}

impl Backend {
    async fn ensure_dir(&mut self, path: &str) -> Result<()> {
        match self {
            Self::Object(op) => object::ensure_dir(op, path).await,
            Self::Sftp(client) => client.ensure_dir(path),
            Self::Smb(client) => client.ensure_dir(path).await,
            Self::Ftp(client) => client.ensure_dir(path).await,
            Self::Cloud(_) => Err("此连接为只读".into()),
            Self::Webdav(client) => client.ensure_dir(path).await,
        }
    }
    async fn connect(core: &Core, config: &Config, secret: &Secret) -> Result<Self> {
        match config.provider {
            Provider::Minio { .. } | Provider::S3 { .. } | Provider::Oss { .. } => {
                if config.lists_buckets() {
                    return Err("请先选择 Bucket，再操作桶内文件".into());
                }
                object::connect(config, secret).await.map(Self::Object)
            }
            Provider::Sftp { .. } => sftp::Client::connect(core, config, secret)
                .await
                .map(Self::Sftp),
            Provider::Smb { .. } => smb::Client::connect(config, secret)
                .await
                .map(|client| Self::Smb(Box::new(client))),
            Provider::Alipan { .. } | Provider::Baidu { .. } => {
                cloud_files::Client::connect(config, secret)
                    .await
                    .map(|c| Self::Cloud(Box::new(c)))
            }
            Provider::Webdav { .. } => {
                webdav::Client::connect(config, secret).map(|client| Self::Webdav(Box::new(client)))
            }
            Provider::Ftp { .. } => ftp::Client::connect(config, secret)
                .await
                .map(|f| Self::Ftp(Box::new(f))),
        }
    }

    async fn listing(&mut self, dir: &str, limit: usize) -> Result<Listing> {
        match self {
            Self::Object(op) => object::list(op, dir, limit).await,
            Self::Sftp(client) => client.list(dir, limit),
            Self::Smb(client) => client.list(dir, limit).await,
            Self::Ftp(client) => client.list(dir, limit).await,
            Self::Cloud(client) => client.list(dir, limit).await,
            Self::Webdav(client) => client.list(dir, limit).await,
        }
    }

    async fn mkdir(&mut self, path: &str) -> Result<()> {
        match self {
            Self::Object(op) => object::mkdir(op, path).await,
            Self::Sftp(client) => client.mkdir(path),
            Self::Smb(client) => client.mkdir(path).await,
            Self::Ftp(client) => client.mkdir(path).await,
            Self::Cloud(_) => Err("此连接为只读".into()),
            Self::Webdav(client) => client.mkdir(path).await,
        }
    }

    async fn delete(&mut self, path: &str, is_dir: bool) -> Result<()> {
        match self {
            Self::Object(op) => object::delete(op, path, is_dir).await,
            Self::Sftp(client) => client.delete(path, is_dir),
            Self::Smb(client) => client.delete(path, is_dir).await,
            Self::Ftp(client) => client.delete(path, is_dir).await,
            // WebDAV DELETE can recursively remove a collection, even if it just replaced a file.
            Self::Cloud(_) => Err("此连接为只读".into()),
            Self::Webdav(_) => Err("请在云盘服务中删除文件或目录".into()),
        }
    }

    async fn upload(&mut self, path: &str, file: &mut File, meta: &Metadata) -> Result<u64> {
        match self {
            Self::Object(op) => object::upload(op, path, file, meta).await,
            Self::Sftp(client) => client.upload(path, file, meta),
            Self::Smb(client) => client.upload(path, file, meta).await,
            Self::Ftp(client) => client.upload(path, file, meta).await,
            Self::Cloud(_) => Err("此连接为只读".into()),
            Self::Webdav(client) => client.upload(path, file, meta).await,
        }
    }

    async fn download(&mut self, path: &str, file: &mut File, mode: ReadMode) -> Result<u64> {
        match self {
            Self::Object(op) => object::download(op, path, file, mode).await,
            Self::Sftp(client) => client.download(path, file, mode),
            Self::Smb(client) => client.download(path, file, mode).await,
            Self::Ftp(client) => client.download(path, file, mode).await,
            Self::Cloud(client) => client.download(path, file, mode).await,
            Self::Webdav(client) => client.download(path, file, mode).await,
        }
    }
}

fn operate<T>(
    core: &Core,
    args: &Value,
    write: bool,
    action: impl AsyncFnOnce(&mut Backend) -> Result<T>,
) -> Result<T> {
    let _slot = write.then(|| write_slot(&core.remote)).transpose()?;
    let (config, secret) = profile::scoped(core, args, write)?;
    check_cancel()?;
    block(async {
        let mut backend = Backend::connect(core, &config, &secret).await?;
        action(&mut backend).await
    })
}

pub(super) fn test(core: &Core, args: &Value) -> Result<Value> {
    let (config, secret) = profile::config_for_test(core, args)?;
    block(async {
        if config.lists_buckets() {
            object_service::Buckets::open(config, secret).await?;
            return Ok(json!({"ok": true, "scope": "buckets"}));
        }
        Backend::connect(core, &config, &secret)
            .await?
            .listing("", 1)
            .await?;
        Ok(json!({ "ok": true }))
    })
}

pub(super) fn list(core: &Core, args: &Value) -> Result<Value> {
    pagination::list(core, args)
}

pub(super) fn bucket_usage(core: &Core, args: &Value) -> Result<Value> {
    let (config, secret) = profile::scoped(core, args, false)?;
    if !matches!(&config.provider, Provider::Minio { bucket, .. } if !bucket.is_empty()) {
        return Err("请先选择 MinIO Bucket".into());
    }
    block(object_service::bucket_usage(
        &config,
        &secret,
        args["full"] == true,
    ))
}

pub(super) fn usage(core: &Core, args: &Value) -> Result<Value> {
    let root = directory(args)?;
    let (config, secret) = profile::scoped(core, args, false)?;
    if config.lists_buckets() {
        return Err("请先选择 Bucket，再操作桶内文件".into());
    }
    let recursive = args["recursive"] == true;
    if !recursive
        && !matches!(
            config.provider,
            Provider::Sftp { .. } | Provider::Smb { .. }
        )
    {
        return Ok(json!({"disk":null}));
    }
    block(async {
        let mut backend = Backend::connect(core, &config, &secret).await?;
        let disk = match &backend {
            Backend::Sftp(client) => client.disk(root)?,
            Backend::Smb(client) => client.disk(root).await?,
            _ => None,
        };
        if !recursive {
            return Ok(json!({"disk":disk}));
        }
        // Reuse one connection. Never consume a cursor belonging to a visible listing.
        let start = std::time::Instant::now();
        let mut pending = vec![(root.to_owned(), 0)];
        let mut folder_bytes = 0;
        let mut remaining = MAX_ENTRIES;
        let (mut size, mut files, mut folders, mut errors) = (0u64, 0, 0, 0);
        let mut truncated = false;
        while let Some((dir, depth)) = pending.pop() {
            check_cancel()?;
            if remaining == 0 || start.elapsed() >= Duration::from_secs(120) {
                truncated = true;
                break;
            }
            // Limit 1 is reserved for the login probe, which stops before checking EOF.
            let result = backend.listing(&dir, remaining.max(2)).await;
            check_cancel()?;
            let listing = match result {
                Ok(listing) => listing,
                Err(e) if depth == 0 => return Err(e),
                Err(_) => {
                    // A failed FTP listing can leave its control connection out of sync.
                    errors += 1;
                    truncated = true;
                    break;
                }
            };
            errors += listing.skipped;
            remaining = remaining.saturating_sub(listing.skipped);
            truncated |= listing.truncated || listing.entries.len() > remaining;
            for entry in listing.entries.into_iter().take(remaining) {
                remaining -= 1;
                if entry.is_dir {
                    folders += 1;
                    folder_bytes += entry.path.capacity();
                    if depth < batch::DEPTH && folder_bytes <= MAX_LIST_BYTES {
                        pending.push((entry.path, depth + 1));
                    } else {
                        truncated = true;
                    }
                } else {
                    files += 1;
                    if let Some(sum) = entry.size.and_then(|n| size.checked_add(n)) {
                        size = sum;
                    } else {
                        errors += 1;
                    }
                }
            }
            jobs::progress(&dir, size, files + folders, 0);
            if truncated {
                break;
            }
        }
        Ok(
            json!({"disk":disk,"size":size,"files":files,"folders":folders,
                  "errors":errors,"truncated":truncated}),
        )
    })
}

pub(super) use batch::{report as transfer_report, retry as transfer_retry, transfer};
pub(super) use local_compare::{apply as compare_apply, preview as compare_preview};
pub(super) use pagination::close as list_close;
pub(super) use preview::{close as preview_close, page as preview_page, preview};
pub(super) use sync::{
    apply as sync_apply, close as sync_close, page as sync_page, preview as sync_preview,
};

pub(super) fn mkdir(core: &Core, args: &Value) -> Result<Value> {
    let dir = directory(args)?;
    let name = str_arg(args, "name")?;
    if !valid_name(name) || name.trim() != name {
        return Err("远程文件夹名称无效".into());
    }
    let path = format!("{dir}{name}/");
    valid_path(&path, true)?;
    operate(core, args, true, async |backend| backend.mkdir(&path).await)?;
    Ok(json!({ "path": path }))
}

pub(super) fn delete(core: &Core, args: &Value) -> Result<Value> {
    let path = str_arg(args, "path")?;
    let is_dir = path.ends_with('/');
    valid_path(path, is_dir)?;
    operate(core, args, true, async |backend| {
        backend.delete(path, is_dir).await
    })?;
    Ok(json!({ "ok": true }))
}

pub(super) fn upload(core: &Core, args: &Value) -> Result<Value> {
    let dir = directory(args)?;
    let source = paths::decode(core, str_arg(args, "local_path")?)?;
    let name = source
        .file_name()
        .and_then(|p| p.to_str())
        .ok_or("远程上传需要 UTF-8 文件名")?;
    let path = format!("{dir}{name}");
    valid_path(&path, false)?;
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&source)
        .map_err(err)?;
    let meta = file.metadata().map_err(err)?;
    if !meta.is_file() {
        return Err("只能上传普通文件".into());
    }
    let bytes = operate(core, args, true, async |backend| {
        progress(&path, 0, meta.len());
        backend.upload(&path, &mut file, &meta).await
    })?;
    Ok(json!({ "path": path, "bytes": bytes }))
}

fn read_preview(core: &Core, args: &Value, path: &str, file: &mut File, text: bool) -> Result<u64> {
    let mode = if text {
        ReadMode::TextPreview
    } else {
        ReadMode::Preview
    };
    operate(core, args, false, async |backend| {
        backend.download(path, file, mode).await
    })
}

pub(super) fn download(core: &Core, args: &Value) -> Result<Value> {
    let path = str_arg(args, "path")?;
    valid_path(path, false)?;
    paths::check_name(name(path))?;
    let directory = paths::decode(core, str_arg(args, "local_dir")?)?
        .canonicalize()
        .map_err(err)?;
    let target = directory.join(name(path));
    if paths::existing(&target) {
        return Err("本地已有同名项目，请选择其他目录".into());
    }
    let mut file = tempfile::Builder::new()
        .prefix(".filemanager-download-")
        .tempfile_in(&directory)
        .map_err(err)?;
    let bytes = operate(core, args, false, async |backend| {
        backend
            .download(path, file.as_file_mut(), ReadMode::Download)
            .await
    })?;
    check_cancel()?;
    file.as_file().sync_all().map_err(err)?;
    check_cancel()?;
    file.persist_noclobber(&target).map_err(|e| {
        if e.error.kind() == std::io::ErrorKind::AlreadyExists {
            "本地已有同名项目，请选择其他目录".into()
        } else {
            err(e.error)
        }
    })?;
    Ok(json!({ "path": paths::encode(&target), "bytes": bytes }))
}

fn remote_file(directory: &Path, path: &str) -> std::path::PathBuf {
    if path.is_empty() {
        directory.to_owned()
    } else {
        directory.join(path.trim_end_matches('/'))
    }
}

#[test]
fn listing_name_budget_rejects_additional_paths() {
    let mut listing = Listing {
        name_bytes: MAX_LIST_BYTES,
        ..Listing::default()
    };
    listing.push("", "child", true, None, None);
    assert!(listing.truncated);
    assert!(listing.entries.is_empty());
}

#[test]
fn only_large_text_previews_stop_before_eof() {
    let limit = 64 * 1024 * 1024;
    assert_eq!(ReadMode::Download.prefix(limit + 1).unwrap(), None);
    assert_eq!(ReadMode::Preview.prefix(limit).unwrap(), None);
    assert!(ReadMode::Preview.prefix(limit + 1).is_err());
    assert_eq!(ReadMode::TextPreview.prefix(65_537).unwrap(), None);
    assert_eq!(
        ReadMode::TextPreview.prefix(limit + 1).unwrap(),
        Some(65_537)
    );
}
