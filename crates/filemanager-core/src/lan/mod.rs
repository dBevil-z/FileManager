//! Explicit, short-lived local-network file sharing. The plugin only selects this
//! fixed host tool; no HTTP endpoint exposes the application's general request API.
mod bundle;
mod folder;
mod server;
use crate::{Core, Result, err, paths, plugins, str_arg};
use qrcode::{QrCode, render::svg};
use ring::pbkdf2;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    ffi::CStr,
    fs,
    net::{Ipv4Addr, SocketAddrV4, TcpListener},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

const PASSWORD_ROUNDS: std::num::NonZeroU32 = std::num::NonZeroU32::new(600_000).unwrap();
const MAX_FILE: u64 = 20 * 1024 * 1024 * 1024;

#[derive(Default)]
pub struct State {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    generation: AtomicU64,
}
impl State {
    pub(crate) fn has_active(&self) -> Result<bool> {
        Ok(self
            .sessions
            .lock()
            .map_err(err)?
            .values()
            .any(|s| s.active()))
    }
}
#[derive(Clone)]
struct SharedFile {
    id: String,
    path: PathBuf,
    name: String,
    metadata: fs::Metadata,
    revoke: CancellationToken,
    folder: Option<Arc<folder::Folder>>,
}
impl SharedFile {
    fn size(&self) -> u64 {
        self.folder
            .as_ref()
            .map_or_else(|| self.metadata.len(), |f| f.bytes)
    }
}
struct Password {
    salt: uuid::Uuid,
    digest: [u8; 32],
    attempts: Mutex<(Instant, u8)>,
}
impl Password {
    fn new(value: &str) -> Result<Self> {
        if value.trim().chars().count() < 6 || value.chars().count() > 64 {
            return Err("访问密码需为 6 至 64 个字符".into());
        }
        let salt = uuid::Uuid::new_v4();
        let mut digest = [0u8; 32];
        pbkdf2::derive(
            pbkdf2::PBKDF2_HMAC_SHA256,
            PASSWORD_ROUNDS,
            salt.as_bytes(),
            value.as_bytes(),
            &mut digest,
        );
        Ok(Self {
            salt,
            digest,
            attempts: Mutex::new((Instant::now(), 0)),
        })
    }
}
struct Prepared {
    file: SharedFile,
    directory: Arc<tempfile::TempDir>,
    created: Instant,
    sources: HashSet<String>,
}
struct Session {
    id: String,
    plugin: String,
    token: String,
    password: Option<Arc<Password>>,
    lifetime: Duration,
    upload_enabled: bool,
    address: SocketAddrV4,
    destination: PathBuf,
    destination_meta: fs::Metadata,
    files: Mutex<Vec<SharedFile>>,
    expires_at: i64,
    created: Instant,
    cancel: CancellationToken,
    transfers: Mutex<Vec<Arc<Transfer>>>,
    slots: Arc<Semaphore>,
    publication: Mutex<()>,
    prepared: Mutex<HashMap<String, Prepared>>,
}
impl Session {
    fn prune_prepared(&self) -> Result<()> {
        self.prepared.lock().map_err(err)?.retain(|_, item| {
            item.created.elapsed() < Duration::from_secs(120)
                || Arc::strong_count(&item.directory) > 1
        });
        Ok(())
    }
    fn stop(&self) -> Result<()> {
        let _gate = self.publication.lock().map_err(err)?;
        self.cancel.cancel();
        self.files.lock().map_err(err)?.clear();
        self.prepared.lock().map_err(err)?.clear();
        Ok(())
    }
    fn active(&self) -> bool {
        !self.cancel.is_cancelled()
            && self.created.elapsed() < self.lifetime
            && chrono::Utc::now().timestamp_millis() < self.expires_at
    }
    fn view(&self) -> Result<Value> {
        let transfers = self
            .transfers
            .lock()
            .map_err(err)?
            .iter()
            .map(|t| t.view.lock().map(|v| v.clone()).map_err(err))
            .collect::<Result<Vec<_>>>()?;
        Ok(
            json!({"id":self.id,"active":self.active(),"expires_at":self.expires_at,"transfers":transfers,"files":self.shared_files(true)?}),
        )
    }
    fn shared_files(&self, include_paths: bool) -> Result<Value> {
        Ok(json!(
            self.files
                .lock()
                .map_err(err)?
                .iter()
                .map(|file| {
                    let mut value =
                        json!({"id":file.id,"name":file.name,"size":file.size(),"folder":file.folder.is_some()});
                    if include_paths {
                        value["path"] = json!(paths::encode(&file.path));
                    }
                    value
                })
                .collect::<Vec<_>>()
        ))
    }
    fn shared_file(&self, id: &str) -> Result<SharedFile> {
        self.files
            .lock()
            .map_err(err)?
            .iter()
            .find(|file| file.id == id)
            .cloned()
            .ok_or_else(|| "文件未共享或已移除".into())
    }
    fn begin(self: &Arc<Self>, name: &str, direction: &str, total: u64) -> Result<Lease> {
        let transfer = Arc::new(Transfer {
            view: Mutex::new(
                json!({"id":uuid::Uuid::new_v4().to_string(),"name":name,"direction":direction,"total":total,"bytes":0,"status":"running"}),
            ),
        });
        let mut all = self.transfers.lock().map_err(err)?;
        if all.len() >= 100 {
            if let Some(index) = all
                .iter()
                .position(|t| t.view.lock().is_ok_and(|v| v["status"] != "running"))
            {
                all.remove(index);
            }
        }
        all.push(transfer.clone());
        Ok(Lease {
            session: self.clone(),
            transfer,
        })
    }
}
struct Transfer {
    view: Mutex<Value>,
}
struct Lease {
    session: Arc<Session>,
    transfer: Arc<Transfer>,
}
impl Lease {
    fn progress(&self, bytes: u64) {
        if let Ok(mut v) = self.transfer.view.lock() {
            v["bytes"] = json!(bytes);
        }
    }
    fn finish(&self, path: Option<&Path>) {
        if let Ok(mut v) = self.transfer.view.lock() {
            v["status"] = json!("done");
            if let Some(path) = path {
                v["path"] = json!(paths::encode(path));
            }
        }
    }
    fn fail(&self, error: &str) {
        if let Ok(mut v) = self.transfer.view.lock() {
            v["status"] = json!(if self.session.active() {
                "failed"
            } else {
                "cancelled"
            });
            v["error"] = json!(error);
        }
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        if self
            .transfer
            .view
            .lock()
            .is_ok_and(|v| v["status"] == "running")
        {
            self.fail("传输中断，未完成的接收内容已丢弃");
        }
    }
}

pub fn interfaces() -> Result<Value> {
    let mut head = std::ptr::null_mut();
    if unsafe { libc::getifaddrs(&mut head) } != 0 {
        return Err(err(std::io::Error::last_os_error()));
    }
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut current = head;
    while !current.is_null() {
        let item = unsafe { &*current };
        if !item.ifa_addr.is_null()
            && unsafe { (*item.ifa_addr).sa_family as i32 } == libc::AF_INET
            && item.ifa_flags & libc::IFF_UP as u32 != 0
            && item.ifa_flags & libc::IFF_RUNNING as u32 != 0
        {
            let socket = unsafe { &*(item.ifa_addr as *const libc::sockaddr_in) };
            let ip = Ipv4Addr::from(socket.sin_addr.s_addr.to_ne_bytes());
            let name = unsafe { CStr::from_ptr(item.ifa_name) }
                .to_string_lossy()
                .into_owned();
            if (ip.is_private() || ip.is_link_local()) && seen.insert(ip) {
                entries.push(json!({"address":ip.to_string(),"name":name}));
            }
        }
        current = item.ifa_next;
    }
    unsafe { libc::freeifaddrs(head) };
    let preferred = fs::read_to_string("/proc/net/route")
        .unwrap_or_default()
        .lines()
        .skip(1)
        .find_map(|line| {
            let p: Vec<_> = line.split_whitespace().collect();
            (p.get(1) == Some(&"00000000")).then(|| p[0].to_owned())
        });
    entries.sort_by_key(|v| {
        (
            v["name"].as_str() != preferred.as_deref(),
            v["name"].as_str().unwrap_or("").to_owned(),
        )
    });
    Ok(json!({"interfaces":entries}))
}

fn open_file(path: &Path) -> Result<(fs::File, fs::Metadata)> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(err)?;
    let metadata = file.metadata().map_err(err)?;
    if !metadata.is_file() {
        return Err("仅支持普通文件和文件夹".into());
    }
    if metadata.len() > MAX_FILE {
        return Err("单个文件不能超过 20 GiB".into());
    }
    check_storage(&file)?;
    Ok((file, metadata))
}
fn check_storage(file: &fs::File) -> Result<()> {
    use std::os::fd::AsRawFd;
    let mut info = std::mem::MaybeUninit::<libc::statfs>::uninit();
    if unsafe { libc::fstatfs(file.as_raw_fd(), info.as_mut_ptr()) } != 0 {
        return Err(err(std::io::Error::last_os_error()));
    }
    let kind = unsafe { info.assume_init() }.f_type;
    if kind == libc::PROC_SUPER_MAGIC || kind == libc::SYSFS_MAGIC {
        return Err("此位置属于系统运行信息，不是普通文件存储".into());
    }
    Ok(())
}
fn unchanged(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    a.dev() == b.dev()
        && a.ino() == b.ino()
        && a.len() == b.len()
        && a.mtime() == b.mtime()
        && a.mtime_nsec() == b.mtime_nsec()
        && a.ctime() == b.ctime()
        && a.ctime_nsec() == b.ctime_nsec()
}

fn strings(value: &Value) -> Result<Vec<&str>> {
    if value.is_null() {
        return Ok(Vec::new());
    }
    let array = value.as_array().ok_or("文件清单必须为数组")?;
    if array.len() > 256 {
        return Err("每次最多共享 256 个文件".into());
    }
    array
        .iter()
        .map(|item| item.as_str().ok_or_else(|| "文件标识或路径无效".into()))
        .collect()
}
fn selected_files(core: &Core, value: &Value) -> Result<Vec<SharedFile>> {
    let mut files = Vec::new();
    let mut seen = HashSet::new();
    let mut budget = folder::LIMIT;
    for path in strings(value)? {
        let path = paths::canonical_entry(&paths::decode(core, path)?)?;
        if !seen.insert(path.clone()) {
            continue;
        }
        let metadata = fs::symlink_metadata(&path).map_err(err)?;
        let (metadata, folder) = if metadata.is_dir() {
            let folder = folder::snapshot(core, &path, &metadata, &mut budget)?;
            (metadata, Some(Arc::new(folder)))
        } else if metadata.is_file() {
            (open_file(&path)?.1, None)
        } else {
            return Err("仅支持普通文件和文件夹".into());
        };
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("局域网传输需要 UTF-8 文件名，请先压缩为 TAR")?
            .to_owned();
        files.push(SharedFile {
            id: uuid::Uuid::new_v4().simple().to_string(),
            path,
            name,
            folder,
            metadata,
            revoke: CancellationToken::new(),
        });
    }
    Ok(files)
}
/// Desktop-only mutation. No HTTP route reaches this API.
pub fn active_session(core: &Core) -> Result<Value> {
    let sessions = core.lan.sessions.lock().map_err(err)?;
    let mut active = sessions.values().filter(|session| session.active());
    let session = active.next().ok_or("请先在局域网传输中生成二维码")?;
    if active.next().is_some() {
        return Err("存在多个传输会话，请在指定会话中添加文件".into());
    }
    Ok(json!({"id":session.id, "address":session.address.to_string()}))
}

pub fn share(core: &Core, args: &Value) -> Result<Value> {
    let session = core
        .lan
        .sessions
        .lock()
        .map_err(err)?
        .get(str_arg(args, "id")?)
        .cloned()
        .ok_or("传输会话已释放")?;
    plugins::authorize_tool(core, &session.plugin, "lan-transfer")?;
    let additions = selected_files(core, &args["add"])?;
    let removals: HashSet<_> = strings(&args["remove"])?.into_iter().collect();
    let _gate = session.publication.lock().map_err(err)?;
    if !session.active() {
        return Err("传输已停止或到期，请重新生成二维码".into());
    }
    let mut files = session.files.lock().map_err(err)?;
    let mut next: Vec<_> = files
        .iter()
        .filter(|file| !removals.contains(file.id.as_str()))
        .cloned()
        .collect();
    for item in additions {
        if let Some(index) = next.iter().position(|file| file.path == item.path) {
            if item.folder.is_none() && unchanged(&next[index].metadata, &item.metadata) {
                continue;
            }
            next.remove(index);
        }
        next.push(item);
    }
    if next.len() > 256 {
        return Err("每次最多共享 256 个文件，请先移除部分文件".into());
    }
    folder::check_limit(&next)?;
    let revoked: HashSet<_> = files
        .iter()
        .filter(|old| !next.iter().any(|new| old.id == new.id))
        .map(|file| {
            file.revoke.cancel();
            file.id.clone()
        })
        .collect();
    session.prepared.lock().map_err(err)?.retain(|_, item| {
        let keep = item.sources.is_disjoint(&revoked);
        if !keep {
            item.file.revoke.cancel();
        }
        keep
    });
    *files = next;
    drop(files);
    session.view()
}

pub fn generation(core: &Core) -> u64 {
    core.lan.generation.load(Ordering::Acquire)
}

pub(crate) fn start(core: &Core, args: &Value, submitted: u64) -> Result<Value> {
    let admission = core.job_admission.lock().map_err(err)?;
    if *admission {
        return Err("应用正在重启，无法开始传输".into());
    }
    let plugin = str_arg(args, "plugin")?;
    plugins::authorize_tool(core, plugin, "lan-transfer")?;
    let bind: Ipv4Addr = str_arg(args, "bind")?.parse().map_err(err)?;
    let available = interfaces()?;
    if !bind.is_loopback()
        && !available["interfaces"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["address"] == bind.to_string())
    {
        return Err("请选择本机当前可用的局域网地址".into());
    }
    let minutes = match args.get("minutes") {
        None => 30,
        Some(value) => value
            .as_u64()
            .filter(|v| (1..=1440).contains(v))
            .ok_or("有效期需为 1 至 1440 分钟")?,
    };
    let lifetime = Duration::from_secs(minutes * 60);
    let password = args
        .get("password")
        .map(|_| Password::new(str_arg(args, "password")?).map(Arc::new))
        .transpose()?;
    let upload_enabled = match args.get("upload_enabled") {
        None => true,
        Some(v) => v.as_bool().ok_or("上传设置无效")?,
    };
    let destination = if upload_enabled {
        fs::canonicalize(paths::decode(core, str_arg(args, "destination")?)?).map_err(err)?
    } else {
        core.home_dir.clone()
    };
    let destination_meta = fs::symlink_metadata(&destination).map_err(err)?;
    if upload_enabled {
        if !destination_meta.is_dir() {
            return Err("接收位置不是文件夹".into());
        }
        tempfile::NamedTempFile::new_in(&destination).map_err(err)?;
    }
    let files = selected_files(core, &args["paths"])?;
    let listener = TcpListener::bind(SocketAddrV4::new(bind, 0)).map_err(err)?;
    listener.set_nonblocking(true).map_err(err)?;
    let address = match listener.local_addr().map_err(err)? {
        std::net::SocketAddr::V4(v) => v,
        _ => unreachable!(),
    };
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let url = if password.is_some() {
        format!("http://{address}/")
    } else {
        format!("http://{address}/#{token}")
    };
    let qr = QrCode::new(url.as_bytes())
        .map_err(err)?
        .render::<svg::Color>()
        .min_dimensions(240, 240)
        .build();
    let session = Arc::new(Session {
        id: uuid::Uuid::new_v4().to_string(),
        plugin: plugin.to_owned(),
        token,
        password,
        lifetime,
        upload_enabled,
        address,
        destination,
        destination_meta,
        files: Mutex::new(files),
        expires_at: chrono::Utc::now().timestamp_millis() + lifetime.as_millis() as i64,
        created: Instant::now(),
        cancel: CancellationToken::new(),
        transfers: Mutex::new(Vec::new()),
        slots: Arc::new(Semaphore::new(2)),
        publication: Mutex::new(()),
        prepared: Mutex::new(HashMap::new()),
    });
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(err)?;
    {
        let mut sessions = core.lan.sessions.lock().map_err(err)?;
        if generation(core) != submitted {
            return Err("传输已停止".into());
        }
        if sessions.values().filter(|s| s.active()).count() >= 4 {
            return Err("请先关闭已有局域网传输窗口".into());
        }
        if sessions.len() > 16 {
            sessions.retain(|_, s| s.active());
        }
        sessions.insert(session.id.clone(), session.clone());
    }
    let value = json!({"id":session.id,"url":url,"qr_svg":qr,"expires_at":session.expires_at});
    let core = core.clone();
    let spawn_failure = session.clone();
    std::thread::Builder::new().name("filemanager-lan".into()).spawn(move||{
        let cancelled=session.cancel.clone();
        let state=server::HttpState{core,session:session.clone()};
        runtime.block_on(async move {
            let Ok(listener)=tokio::net::TcpListener::from_std(listener) else {let _=session.stop();return;};
            let cleanup=session.clone();
            tokio::spawn(async move {
                let mut interval=tokio::time::interval(Duration::from_secs(15));
                loop {
                    tokio::select! {
                        _=cleanup.cancel.cancelled()=>break,
                        _=interval.tick()=>{
                            if !cleanup.active() { let _=cleanup.stop();break; }
                            let _=cleanup.prune_prepared();
                        },
                    }
                }
            });
            let router=axum::Router::new().fallback(server::handle).with_state(state);
            tokio::select! {
                _=axum::serve(listener,router.into_make_service_with_connect_info::<std::net::SocketAddr>())=>{},
                _=cancelled.cancelled()=>{},
                _=tokio::time::sleep(lifetime)=>{},
            }
            let _=session.stop();
        });
        runtime.shutdown_timeout(Duration::from_secs(2));
    }).map_err(|error|{let _=spawn_failure.stop();err(error)})?;
    drop(admission);
    Ok(value)
}
pub fn status(core: &Core, args: &Value) -> Result<Value> {
    let sessions = core.lan.sessions.lock().map_err(err)?;
    sessions
        .get(str_arg(args, "id")?)
        .ok_or("传输会话已释放")?
        .view()
}
pub fn stop(core: &Core, args: &Value) -> Result<Value> {
    let sessions = core.lan.sessions.lock().map_err(err)?;
    if let Some(session) = sessions.get(str_arg(args, "id")?) {
        session.stop()?;
    }
    Ok(json!({"ok":true}))
}
pub(crate) fn stop_plugin(core: &Core, plugin: &str) -> Result<()> {
    for session in core
        .lan
        .sessions
        .lock()
        .map_err(err)?
        .values()
        .filter(|s| s.plugin == plugin)
    {
        session.stop()?;
    }
    Ok(())
}
pub fn stop_all(core: &Core) -> Result<Value> {
    let sessions = core.lan.sessions.lock().map_err(err)?;
    core.lan.generation.fetch_add(1, Ordering::Release);
    for session in sessions.values() {
        session.stop()?;
    }
    Ok(json!({"ok":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    fn setup() -> (tempfile::TempDir, Core, Arc<Session>) {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().join("home"),
            temp.path().join("Trash"),
        )
        .unwrap();
        fs::create_dir_all(&core.home_dir).unwrap();
        let info = core
            .request(json!({"op":"plugin_inspect","args":{"builtin":"official.lan-transfer"}}))
            .unwrap();
        core.request(json!({"op":"plugin_install","args":{"builtin":"official.lan-transfer","sha256":info["sha256"],"grants":info["manifest"]["permissions"]}})).unwrap();
        let started=core.request(json!({"op":"lan_start","args":{"plugin":"official.lan-transfer","bind":"127.0.0.1","destination":core.home_dir}})).unwrap();
        let session = core.lan.sessions.lock().unwrap()[started["id"].as_str().unwrap()].clone();
        (temp, core, session)
    }
    #[test]
    fn closed_window_rejects_queued_share_before_publication() {
        let (_t, core, session) = setup();
        let queued = generation(&core);
        stop_all(&core).unwrap();
        let args = json!({"plugin":session.plugin, "bind":"127.0.0.1", "upload_enabled":false});
        assert!(start(&core, &args, queued).is_err());
        assert!(!core.lan.has_active().unwrap());
    }
    fn prepared(session: &Session, id: &str, bytes: u64) -> PathBuf {
        let directory = Arc::new(tempfile::tempdir().unwrap());
        let path = directory.path().join("download.zip");
        fs::File::create(&path).unwrap().set_len(bytes).unwrap();
        let file = SharedFile {
            id: id.into(),
            path: path.clone(),
            name: "download.zip".into(),
            folder: None,
            metadata: fs::metadata(&path).unwrap(),
            revoke: CancellationToken::new(),
        };
        session.prepared.lock().unwrap().insert(
            id.into(),
            Prepared {
                file,
                directory,
                created: Instant::now() - Duration::from_secs(121),
                sources: HashSet::new(),
            },
        );
        path
    }
    #[test]
    fn interrupted_zip_download_releases_its_temporary_archive() {
        let (_t, _core, session) = setup();
        let path = prepared(&session, "partial", 64 * 1024 * 1024);
        session
            .prepared
            .lock()
            .unwrap()
            .get_mut("partial")
            .unwrap()
            .created = Instant::now();
        let mut stream = std::net::TcpStream::connect(session.address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        write!(
            stream,
            "GET /api/download/partial HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\n\r\n",
            session.address, session.token
        )
        .unwrap();
        let mut data = [0; 1024];
        assert!(stream.read(&mut data).unwrap() > 0);
        let duplicate = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap()
            .get(format!("http://{}/api/download/partial", session.address))
            .bearer_auth(&session.token)
            .send()
            .unwrap();
        assert_eq!(duplicate.status(), 409);
        drop(stream);
        let deadline = Instant::now() + Duration::from_secs(3);
        while path.exists() {
            assert!(
                Instant::now() < deadline,
                "interrupted download retained its ZIP"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        session.stop().unwrap();
    }
    #[test]
    fn expired_zip_cache_is_pruned_while_active_downloads_are_retained() {
        let (_t, _core, session) = setup();
        let path = prepared(&session, "expired", 1);
        let active = session.prepared.lock().unwrap()["expired"]
            .directory
            .clone();
        session.prune_prepared().unwrap();
        assert!(path.exists());
        drop(active);
        session.prune_prepared().unwrap();
        assert!(!path.exists());
        assert!(session.prepared.lock().unwrap().is_empty());
        session.stop().unwrap();
    }
    #[test]
    fn removing_a_shared_file_interrupts_direct_and_zip_downloads() {
        for zipped in [false, true] {
            let (_temp, core, session) = setup();
            let path = core.home_dir.join("large.bin");
            fs::File::create(&path)
                .unwrap()
                .set_len(64 * 1024 * 1024)
                .unwrap();
            let added = share(&core, &json!({"id":session.id,"add":[path],"remove":[]})).unwrap();
            let source = added["files"][0]["id"].as_str().unwrap();
            let id = if zipped {
                bundle::prepare(&session, vec![source.to_owned()]).unwrap()["id"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            } else {
                source.to_owned()
            };
            let mut stream = std::net::TcpStream::connect(session.address).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            write!(
                stream,
                "GET /api/download/{id} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\n\r\n",
                session.address, session.token
            )
            .unwrap();
            let mut first = [0; 1024];
            assert!(stream.read(&mut first).unwrap() > 0);
            share(&core, &json!({"id":session.id,"add":[],"remove":[source]})).unwrap();
            let mut remaining = Vec::new();
            stream.read_to_end(&mut remaining).unwrap();
            assert!(
                remaining.len() < 32 * 1024 * 1024,
                "revoked transfer kept streaming its file (ZIP={zipped})"
            );
            assert!(session.prepared.lock().unwrap().is_empty());
            session.stop().unwrap();
        }
    }
    #[test]
    fn removing_shared_files_does_not_wait_for_a_long_file_operation() {
        let (_temp, core, session) = setup();
        let path = core.home_dir.join("shared.txt");
        fs::write(&path, "shared").unwrap();
        let added = share(&core, &json!({"id":session.id,"add":[path],"remove":[]})).unwrap();
        let request = json!({"op":"lan_share","args":{"id":session.id,"add":[],"remove":[added["files"][0]["id"]]}});
        let long_operation = core.mutation.lock().unwrap();
        let copy = core.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            tx.send(copy.request(request)).unwrap();
        });
        let result = rx.recv_timeout(Duration::from_millis(500));
        drop(long_operation);
        worker.join().unwrap();
        assert!(
            result.is_ok(),
            "revocation waited for the global mutation lock"
        );
        assert!(result.unwrap().is_ok());
        assert!(session.files.lock().unwrap().is_empty());
        session.stop().unwrap();
    }
}
