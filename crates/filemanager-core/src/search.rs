use crate::{Core, Result, err, files, jobs, paths, str_arg};
use rustix::fs::{self as rfs, Access, AtFlags, Dir, FileType, Mode, OFlags, ResolveFlags};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    ffi::OsStr,
    fs::{self, File},
    io::{self, Read},
    os::unix::ffi::OsStrExt,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const RESULT_BYTES: usize = 1024 * 1024;
const DIRECTORY_BYTES: usize = 1024 * 1024;
const INDEX_BYTES: usize = 1024 * 1024;
const INDEX_LIMIT: usize = 1024;
const MAX_VISITS: usize = 200_000;
const MAX_DEPTH: usize = 30;
const TEXT_FILE_BYTES: u64 = 256 * 1024;
const TEXT_TOTAL_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug)]
struct Mount {
    id: u64,
    path: PathBuf,
    volume_path: PathBuf,
    device: String,
    local: bool,
    automatic: bool,
    temporary: bool,
}

struct Mounts {
    rows: Vec<Mount>,
    by_path: HashMap<PathBuf, usize>,
}

impl Mounts {
    fn read() -> Result<Self> {
        let mut bytes = Vec::new();
        File::open("/proc/self/mountinfo")
            .and_then(|f| f.take(4 * 1024 * 1024 + 1).read_to_end(&mut bytes))
            .map_err(err)?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("挂载表超出搜索上限".into());
        }
        Ok(Self::parse(&bytes, removable))
    }

    fn parse(bytes: &[u8], removable: impl Fn(&str) -> bool) -> Self {
        let mut rows = Vec::new();
        let mut by_path = HashMap::new();
        let mut device_removable = HashMap::new();
        for line in bytes.split(|b| *b == b'\n') {
            let mut fields = line.split(|b| *b == b' ');
            let Some(id) = fields
                .next()
                .and_then(|s| std::str::from_utf8(s).ok())
                .and_then(|s| s.parse().ok())
            else {
                continue;
            };
            let Some(device) = fields.nth(1).and_then(|s| std::str::from_utf8(s).ok()) else {
                continue;
            };
            let Some(volume_path) = fields.next().map(paths::decode_mount_path) else {
                continue;
            };
            let Some(path) = fields.next().map(paths::decode_mount_path) else {
                continue;
            };
            let Some(filesystem) = fields.skip_while(|s| *s != b"-").nth(1) else {
                continue;
            };
            let fixed = matches!(
                filesystem,
                b"ext2"
                    | b"ext3"
                    | b"ext4"
                    | b"xfs"
                    | b"btrfs"
                    | b"zfs"
                    | b"f2fs"
                    | b"bcachefs"
                    | b"jfs"
                    | b"reiserfs"
                    | b"nilfs2"
                    | b"vfat"
                    | b"msdos"
                    | b"exfat"
                    | b"ntfs"
                    | b"ntfs3"
                    | b"fuseblk"
                    | b"fuse.exfat"
                    | b"fuse.ntfs-3g"
                    | b"hfs"
                    | b"hfsplus"
                    | b"ufs"
                    | b"udf"
                    | b"iso9660"
            ) || path == Path::new("/") && filesystem == b"overlay";
            let runtime = ["/proc", "/sys", "/dev"]
                .iter()
                .any(|base| path.starts_with(base))
                || (path.starts_with("/run") && !path.starts_with("/run/media"));
            let temporary = !runtime && filesystem == b"tmpfs";
            let local = (!runtime && fixed) || temporary;
            let automatic = local
                && fixed
                && !path.starts_with("/media")
                && !path.starts_with("/run/media")
                && !matches!(filesystem, b"udf" | b"iso9660")
                && (path == Path::new("/")
                    || !*device_removable
                        .entry(device.to_owned())
                        .or_insert_with(|| removable(device)));
            by_path.insert(path.clone(), rows.len());
            rows.push(Mount {
                id,
                path,
                volume_path,
                device: device.to_owned(),
                local,
                automatic,
                temporary,
            });
        }
        Self { rows, by_path }
    }

    fn at(&self, path: &Path) -> Option<usize> {
        path.ancestors()
            .find_map(|parent| self.by_path.get(parent).copied())
    }

    fn open(&self, mount: usize, path: &Path, flags: OFlags) -> io::Result<File> {
        let base = &self.rows[mount].path;
        let suffix = path.strip_prefix(base).map_err(io::Error::other)?;
        let root_flags = if suffix.as_os_str().is_empty() {
            flags
        } else {
            OFlags::PATH | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC
        };
        let safe = ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_MAGICLINKS;
        let root = rfs::openat2(rfs::CWD, base, root_flags, Mode::empty(), safe)?;
        let mounted = rfs::statx(&root, "", AtFlags::EMPTY_PATH, rfs::StatxFlags::MNT_ID)?;
        if mounted.stx_mask & rfs::StatxFlags::MNT_ID.bits() != 0
            && mounted.stx_mnt_id != self.rows[mount].id
        {
            return Err(io::Error::from_raw_os_error(libc::EXDEV));
        }
        if suffix.as_os_str().is_empty() {
            return Ok(File::from(root));
        }
        let item = rfs::openat2(
            &root,
            suffix,
            flags,
            Mode::empty(),
            safe | ResolveFlags::BENEATH | ResolveFlags::NO_XDEV,
        )?;
        Ok(File::from(item))
    }
}

fn removable(device: &str) -> bool {
    let Ok(path) = fs::canonicalize(Path::new("/sys/dev/block").join(device)) else {
        return false;
    };
    path.ancestors()
        .take_while(|p| *p != Path::new("/sys"))
        .any(|node| {
            let is_usb = node
                .file_name()
                .and_then(OsStr::to_str)
                .is_some_and(|name| {
                    name.strip_prefix("usb")
                        .is_some_and(|n| n.parse::<u16>().is_ok())
                });
            is_usb || fs::read_to_string(node.join("removable")).is_ok_and(|s| s.trim() == "1")
        })
}

const METADATA_FLAGS: OFlags = OFlags::PATH.union(OFlags::NOFOLLOW).union(OFlags::CLOEXEC);
const DIR_FLAGS: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);
const TEXT_FLAGS: OFlags = OFlags::RDONLY
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC)
    .union(OFlags::NONBLOCK);

#[derive(Clone)]
struct Root {
    path: PathBuf,
    mount: usize,
    is_dir: bool,
}

struct Search<'a> {
    query: String,
    exact: Option<PathBuf>,
    path_mode: bool,
    text: bool,
    kind: &'a str,
    extension: String,
    tag_paths: Option<HashSet<String>>,
    min_size: Option<u64>,
    max_size: Option<u64>,
    since: Option<f64>,
    hidden: bool,
    limit: usize,
    entries: Vec<files::Entry>,
    seen: HashSet<String>,
    entry_bytes: usize,
    started: Instant,
    published: Instant,
    published_count: usize,
    current: Option<String>,
    visited: usize,
    warnings: Vec<String>,
    skipped: usize,
    reason: Option<&'static str>,
    index_status: Option<&'static str>,
    body: Vec<u8>,
    body_bytes: u64,
}

impl Search<'_> {
    fn result(&self) -> Value {
        let mut result = json!({
            "entries":self.entries,"total":self.entries.len(),"visited":self.visited,
            "truncated":self.reason.is_some(),"warnings":self.warnings,"skipped":self.skipped,
        });
        for (key, value) in [
            ("reason", self.reason),
            ("index_status", self.index_status),
            ("current", self.current.as_deref()),
        ] {
            if let Some(value) = value {
                result[key] = json!(value);
            }
        }
        result
    }

    fn publish(&mut self, force: bool) {
        if force
            || (self.published_count < 50 && self.entries.len() >= 50)
            || self.published.elapsed() >= Duration::from_millis(600)
        {
            self.published = Instant::now();
            self.published_count = self.entries.len();
            jobs::search_snapshot(|| self.result());
        }
    }

    fn skip(&mut self, path: &Path, error: impl std::fmt::Display) {
        self.skipped += 1;
        if self.warnings.len() < 10 {
            self.warnings.push(format!("{}: {error}", path_text(path)));
        }
    }

    fn eligible(&self, path: &Path) -> bool {
        if self
            .tag_paths
            .as_ref()
            .is_some_and(|paths| !paths.contains(&paths::encode(path)))
        {
            return false;
        }
        self.text || self.exact.as_deref() == Some(path) || {
            let target = if self.path_mode {
                path.as_os_str()
            } else {
                path.file_name().unwrap_or(path.as_os_str())
            };
            self.query.is_empty()
                || target
                    .to_string_lossy()
                    .to_lowercase()
                    .contains(&self.query)
        }
    }

    fn examine(&mut self, mounts: &Mounts, mount: usize, path: &Path) -> bool {
        if !self.eligible(path) || self.seen.contains(&paths::encode(path)) {
            return true;
        }
        let descriptor = match mounts.open(mount, path, METADATA_FLAGS) {
            Ok(file) => file,
            Err(error) => {
                if error.kind() != io::ErrorKind::NotFound {
                    self.skip(path, error);
                }
                return true;
            }
        };
        let metadata = match descriptor.metadata() {
            Ok(metadata) => metadata,
            Err(error) => {
                self.skip(path, error);
                return true;
            }
        };
        let kind = files::kind(path, metadata.is_dir());
        let extension = path.extension().map(|s| s.to_string_lossy().to_lowercase());
        if (!self.kind.is_empty() && kind != self.kind)
            || (!self.extension.is_empty() && extension.as_deref() != Some(&self.extension))
            || self
                .min_size
                .is_some_and(|min| metadata.is_dir() || metadata.len() < min)
            || self
                .max_size
                .is_some_and(|max| metadata.is_dir() || metadata.len() > max)
            || self
                .since
                .is_some_and(|since| files::seconds(metadata.modified()).is_none_or(|t| t < since))
        {
            return true;
        }
        let writable = !metadata.is_symlink()
            && rfs::accessat(&descriptor, "", Access::WRITE_OK, AtFlags::EMPTY_PATH).is_ok();
        let entry = files::entry_with_metadata(path, &metadata, writable, false);
        if self.text {
            if !metadata.is_file()
                || !(matches!(kind, "text" | "code" | "markdown") || entry.extension == "csv")
            {
                return true;
            }
            if self.body_bytes >= TEXT_TOTAL_BYTES {
                self.reason = Some("text_budget");
                return false;
            }
            let len = (TEXT_TOTAL_BYTES - self.body_bytes).min(TEXT_FILE_BYTES);
            let file = match mounts.open(mount, path, TEXT_FLAGS) {
                Ok(file) => file,
                Err(error) => {
                    self.skip(path, error);
                    return true;
                }
            };
            use std::os::unix::fs::MetadataExt;
            if !file
                .metadata()
                .is_ok_and(|m| m.is_file() && m.ino() == entry.inode && m.dev() == entry.device)
            {
                self.skip(path, "文件已变化");
                return true;
            }
            self.body.clear();
            let read = file.take(len).read_to_end(&mut self.body);
            self.body_bytes += self.body.len() as u64;
            if let Err(error) = read {
                self.skip(path, error);
                return true;
            }
            if self.body.len() as u64 == len && len < metadata.len() {
                self.reason.get_or_insert(if len < TEXT_FILE_BYTES {
                    "text_budget"
                } else {
                    "text_file_limit"
                });
            }
            let text = match std::str::from_utf8(&self.body) {
                Ok(text) => text,
                // The byte limit can cut a valid UTF-8 character.
                Err(e) if e.error_len().is_none() && self.body.len() as u64 == len => {
                    std::str::from_utf8(&self.body[..e.valid_up_to()]).unwrap_or_default()
                }
                Err(_) => return true,
            };
            if text.contains('\0') || !text.to_lowercase().contains(&self.query) {
                return true;
            }
        }
        if self.entries.len() >= self.limit {
            self.reason = Some("result_limit");
            return false;
        }
        let bytes = serde_json::to_vec(&entry).map_or(RESULT_BYTES, |json| json.len() + 1);
        if self.entry_bytes + bytes > RESULT_BYTES {
            self.reason = Some("result_bytes");
            return false;
        }
        self.entry_bytes += bytes;
        self.seen.insert(entry.path.clone());
        self.entries.push(entry);
        self.publish(false);
        true
    }
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().chars().take(320).collect()
}

fn visible(path: &Path, hidden: bool) -> bool {
    path.components().all(|component| match component {
        Component::Normal(name) => {
            (hidden || !name.as_bytes().starts_with(b"."))
                && !matches!(
                    name.as_bytes(),
                    b".git" | b".cache" | b"node_modules" | b"target"
                )
        }
        Component::RootDir => true,
        _ => false,
    })
}

fn scope_for<'a>(
    path: &Path,
    roots: &'a [Root],
    mounts: &Mounts,
    hidden: bool,
) -> Option<&'a Root> {
    let mount = mounts.at(path)?;
    roots.iter().find(|root| {
        root.mount == mount
            && path
                .strip_prefix(&root.path)
                .is_ok_and(|suffix| visible(suffix, hidden))
    })
}

fn scan(search: &mut Search<'_>, mounts: &Mounts, roots: &[Root]) -> Result<()> {
    let root_paths: HashSet<_> = roots.iter().map(|root| root.path.as_path()).collect();
    let mut pending: VecDeque<_> = roots.iter().cloned().map(|root| (root, 0)).collect();
    let mut pending_bytes = pending
        .iter()
        .map(|(root, _)| queued_bytes(&root.path))
        .sum::<usize>();
    let mut readers = VecDeque::new();
    let mut accessible = 0;
    while !pending.is_empty() || !readers.is_empty() {
        while readers.len() < 16
            && let Some((root, depth)) = pending.pop_front()
        {
            jobs::checkpoint()?;
            if search.started.elapsed() >= Duration::from_secs(15) {
                search.reason = Some("time_limit");
                return Ok(());
            }
            pending_bytes -= queued_bytes(&root.path);
            search.current = Some(path_text(&root.path));
            search.publish(false);
            if depth == 0 {
                search.visited += 1;
                if !search.examine(mounts, root.mount, &root.path) {
                    return Ok(());
                }
            }
            if !root.is_dir {
                accessible += 1;
                continue;
            }
            match mounts
                .open(root.mount, &root.path, DIR_FLAGS)
                .and_then(|f| Dir::new(f).map_err(Into::into))
            {
                Ok(dir) => {
                    accessible += 1;
                    readers.push_back((root, depth, dir));
                }
                Err(e) => search.skip(&root.path, e),
            }
        }
        let Some((parent, depth, mut dir)) = readers.pop_front() else {
            break;
        };
        search.current = Some(path_text(&parent.path));
        let mut reschedule = true;
        for _ in 0..64 {
            jobs::checkpoint()?;
            if search.started.elapsed() >= Duration::from_secs(15) {
                search.reason = Some("time_limit");
                return Ok(());
            }
            if search.visited >= MAX_VISITS {
                search.reason = Some("visit_limit");
                return Ok(());
            }
            search.publish(false);
            let Some(item) = dir.next() else {
                reschedule = false;
                break;
            };
            let item = match item {
                Ok(item) => item,
                Err(error) => {
                    search.skip(&parent.path, error);
                    reschedule = false;
                    break;
                }
            };
            let name = OsStr::from_bytes(item.file_name().to_bytes());
            if name == "." || name == ".." {
                continue;
            }
            search.visited += 1;
            if !visible(Path::new(name), search.hidden) {
                continue;
            }
            let path = parent.path.join(name);
            // Handle mounted trees and separately seeded directories at their own roots.
            if mounts.by_path.contains_key(&path) || root_paths.contains(path.as_path()) {
                continue;
            }
            if !search.examine(mounts, parent.mount, &path) {
                return Ok(());
            }
            let directory = item.file_type() == FileType::Directory
                || (item.file_type() == FileType::Unknown
                    && mounts
                        .open(parent.mount, &path, METADATA_FLAGS)
                        .and_then(|f| f.metadata())
                        .is_ok_and(|m| m.is_dir()));
            if directory {
                let bytes = queued_bytes(&path);
                if depth + 1 >= MAX_DEPTH {
                    search.reason.get_or_insert("depth_limit");
                } else if pending_bytes + bytes > DIRECTORY_BYTES {
                    search.reason.get_or_insert("directory_limit");
                } else {
                    pending_bytes += bytes;
                    pending.push_back((
                        Root {
                            path,
                            mount: parent.mount,
                            is_dir: true,
                        },
                        depth + 1,
                    ));
                }
            }
        }
        if reschedule {
            readers.push_back((parent, depth, dir));
        }
    }
    if accessible == 0 {
        search.reason = Some("scope_unavailable");
    }
    Ok(())
}

fn queued_bytes(path: &Path) -> usize {
    path.as_os_str().len() + 64
}

fn configure_roots(
    core: &Core,
    args: &Value,
    mounts: &Mounts,
    search: &mut Search<'_>,
    machine: bool,
    index_only: bool,
) -> Result<Vec<Root>> {
    let requested = args["roots"].as_array();
    if requested.is_none() && !machine {
        return Err("缺少搜索范围".into());
    }
    let requested = requested.map_or(&[][..], Vec::as_slice);
    if requested.len() > 256 {
        return Err("搜索范围最多包含 256 个位置".into());
    }
    let mut candidates = requested
        .iter()
        .map(|root| {
            let root = root
                .as_str()
                .filter(|s| s.len() <= 8192)
                .ok_or("无效的搜索目录")?;
            paths::decode(core, root)
        })
        .collect::<Result<Vec<_>>>()?;
    if machine {
        candidates.push(core.home_dir.clone());
        // Let a priority subtree run independently before its ancestor scan.
        candidates.sort_by_key(|path| std::cmp::Reverse(path.components().count()));
        let automatic: Vec<_> = mounts
            .rows
            .iter()
            .enumerate()
            .filter(|(index, mount)| {
                mount.automatic && mounts.by_path.get(&mount.path) == Some(index)
            })
            .collect();
        candidates.extend(automatic.iter().filter_map(|&(index, mount)| {
            let alias = automatic.iter().any(|&(other_index, other)| {
                index != other_index
                    && mount.device == other.device
                    && mount.volume_path.starts_with(&other.volume_path)
                    && (mount.volume_path != other.volume_path || other_index < index)
            });
            (!alias).then(|| mount.path.clone())
        }));
    }
    let mut roots: Vec<Root> = Vec::new();
    for path in candidates {
        jobs::checkpoint()?;
        let Some(mount) = mounts.at(&path) else {
            search.skip(&path, "挂载位置不可用");
            continue;
        };
        if machine {
            let is_home = path.strip_prefix(&core.home_dir).ok();
            if !(mounts.rows[mount].automatic
                || (mounts.rows[mount].temporary && is_home.is_some()))
                || !visible(is_home.unwrap_or(&path), search.hidden)
            {
                continue;
            }
        } else if !mounts.rows[mount].local {
            search.skip(&path, "此挂载位置不支持本地搜索");
            continue;
        }
        if roots.iter().any(|root| root.path == path) {
            continue;
        }
        if machine && index_only {
            roots.push(Root {
                path,
                mount,
                is_dir: true,
            });
            continue;
        }
        match mounts
            .open(mount, &path, METADATA_FLAGS)
            .and_then(|f| f.metadata())
        {
            Ok(meta) if !meta.is_symlink() => roots.push(Root {
                path,
                mount,
                is_dir: meta.is_dir(),
            }),
            Ok(_) => search.skip(&path, "搜索范围不能是符号链接"),
            Err(error) => search.skip(&path, error),
        }
    }
    Ok(roots)
}

fn index_pattern(query: &str) -> String {
    if !query
        .chars()
        .any(|c| matches!(c, '*' | '?' | '[' | ']' | '\\'))
    {
        return query.to_owned();
    }
    let mut pattern = String::from("*");
    for c in query.chars() {
        if matches!(c, '*' | '?' | '[' | ']' | '\\') {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern.push('*');
    pattern
}

fn locate(
    program: &Path,
    query: &str,
    path_mode: bool,
    timeout: Duration,
) -> Option<(Vec<u8>, bool)> {
    let mut cmd = Command::new(program);
    cmd.args([
        "--ignore-case",
        "--null",
        "--limit",
        &INDEX_LIMIT.to_string(),
    ])
    .env_remove("LOCATE_PATH")
    .env("LC_ALL", "C.UTF-8")
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    if !path_mode {
        cmd.arg("--basename");
    }
    let mut child = cmd.arg("--").arg(index_pattern(query)).spawn().ok()?;
    let result = (|| {
        let mut out = child.stdout.take()?;
        let mut stderr = child.stderr.take()?;
        rfs::fcntl_setfl(&out, OFlags::NONBLOCK).ok()?;
        rfs::fcntl_setfl(&stderr, OFlags::NONBLOCK).ok()?;
        let started = Instant::now();
        let mut data = Vec::new();
        let mut error = [0; 1];
        let mut has_error = false;
        loop {
            if jobs::cancelled() {
                return None;
            }
            if started.elapsed() >= timeout {
                return (!has_error && data.contains(&0)).then_some((data, true));
            }
            let status = child.try_wait().ok()?;
            let previous = data.len();
            let read = (&mut out)
                .take((INDEX_BYTES + 1 - data.len()) as u64)
                .read_to_end(&mut data);
            if read.is_err_and(|e| e.kind() != io::ErrorKind::WouldBlock) {
                return None;
            }
            if data.len() > INDEX_BYTES {
                data.truncate(INDEX_BYTES);
                return Some((data, true));
            }
            has_error |= stderr.read(&mut error).is_ok_and(|n| n > 0);
            if let Some(status) = status {
                // plocate returns 1 for both an empty result and a database error.
                return (status.success() || (status.code() == Some(1) && !has_error))
                    .then_some((data, false));
            }
            if data.len() == previous {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
    })();
    let _ = child.kill();
    let _ = child.wait();
    result
}

pub fn search(core: &Core, args: &Value) -> Result<Value> {
    let input = str_arg(args, "query")?.trim();
    let machine = args["machine"] == true;
    let index_only = args["index_only"] == true;
    let advanced = ["machine", "index_only", "show_hidden", "tag"]
        .iter()
        .any(|key| args.get(key).is_some());
    let text = args["text_mode"] == true;
    let kind = args["kind"].as_str().unwrap_or_default();
    let extension = args["extension"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .trim_start_matches('.')
        .to_lowercase();
    let tag = args["tag"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    let min_size = args["min_size"].as_u64();
    let max_size = args["max_size"].as_u64();
    let days = args["modified_days"].as_u64();
    if input.len() > 4096
        || extension.len() > 255
        || tag.len() > 48
        || input.contains('\0')
        || min_size.zip(max_size).is_some_and(|(a, b)| a > b)
        || (text && (machine || input.is_empty() || index_only))
        || ["min_size", "max_size", "modified_days"]
            .iter()
            .any(|key| !args[key].is_null() && !args[key].is_u64())
        || days == Some(0)
    {
        return Err("搜索条件无效".into());
    }
    let exact = if !text
        && (input.starts_with('/') || input.starts_with("~/") || input.starts_with("fileos:bytes:"))
    {
        Some(paths::decode(core, input)?)
    } else {
        None
    };
    let path_mode = !text && (input.contains('/') || exact.is_some());
    let query = if let Some(path) = &exact {
        path.to_string_lossy().to_lowercase()
    } else if text {
        input.to_lowercase()
    } else {
        input.trim_end_matches('/').to_lowercase()
    };
    let tag_paths = if tag.is_empty() {
        None
    } else {
        let catalog = core.get_value("catalog")?;
        let mut paths = HashSet::new();
        if let Some(items) = catalog["data"]["fileTags"].as_object() {
            for (path, values) in items {
                if values.as_array().is_some_and(|tags| {
                    tags.iter().any(|value| {
                        value
                            .as_str()
                            .is_some_and(|value| value.trim().to_lowercase() == tag)
                    })
                }) {
                    if let Ok(path) = paths::decode(core, path) {
                        paths.insert(paths::encode(&path));
                    }
                }
            }
        }
        Some(paths)
    };
    let mut search = Search {
        query,
        exact,
        path_mode,
        text,
        kind,
        extension,
        tag_paths,
        min_size,
        max_size,
        since: days.map(|d| chrono::Utc::now().timestamp() as f64 - d as f64 * 86_400.0),
        hidden: args["show_hidden"] == true,
        limit: args["limit"]
            .as_u64()
            .unwrap_or(500)
            .clamp(1, if advanced { 500 } else { 5000 }) as usize,
        entries: Vec::new(),
        seen: HashSet::new(),
        entry_bytes: 0,
        started: Instant::now(),
        published: Instant::now(),
        published_count: 0,
        current: None,
        visited: 0,
        warnings: Vec::new(),
        skipped: 0,
        reason: None,
        index_status: None,
        body: Vec::new(),
        body_bytes: 0,
    };
    if input.is_empty()
        && (index_only
            || (tag.is_empty()
                && kind.is_empty()
                && search.extension.is_empty()
                && min_size.is_none()
                && max_size.is_none()
                && days.is_none()))
    {
        return Ok(search.result());
    }
    let mounts = Mounts::read()?;
    let roots = configure_roots(core, args, &mounts, &mut search, machine, index_only)?;
    if roots.is_empty() {
        if !advanced && !search.warnings.is_empty() {
            return Err(format!("搜索位置不可用：{}", search.warnings.join("；")));
        }
        search.reason = Some("scope_unavailable");
        return Ok(search.result());
    }
    // Exact paths may be useful even before the index subprocess has answered.
    if path_mode {
        let paths = if let Some(path) = &search.exact {
            vec![path.clone()]
        } else {
            roots
                .iter()
                .take(32)
                .map(|root| root.path.join(input))
                .collect()
        };
        for path in paths {
            jobs::checkpoint()?;
            if let Some(root) = scope_for(&path, &roots, &mounts, search.hidden) {
                search.visited += 1;
                if !search.examine(&mounts, root.mount, &path) {
                    return Ok(search.result());
                }
            }
        }
    }
    if let Some(tagged) = search.tag_paths.clone() {
        for encoded in tagged {
            jobs::checkpoint()?;
            let path = paths::decode(core, &encoded)?;
            if let Some(root) = scope_for(&path, &roots, &mounts, search.hidden) {
                search.visited += 1;
                if !search.examine(&mounts, root.mount, &path) {
                    return Ok(search.result());
                }
            }
        }
        return Ok(search.result());
    }
    if input.starts_with("fileos:bytes:") && !text {
        return Ok(search.result());
    }
    if (index_only || machine) && !text && !input.is_empty() {
        search.publish(true);
        let index = locate(
            Path::new("/usr/bin/plocate"),
            &search.query,
            search.path_mode,
            if index_only {
                Duration::from_millis(240)
            } else {
                Duration::from_millis(500)
            },
        );
        jobs::checkpoint()?;
        search.index_status = Some(if index.is_some() {
            "available"
        } else {
            "unavailable"
        });
        if let Some((bytes, capped)) = index {
            let mut candidates = 0;
            // split_terminator is unavailable on bytes; a final unterminated path
            // can be a byte-capped fragment rather than a candidate.
            for bytes in bytes.split_inclusive(|&byte| byte == 0) {
                jobs::checkpoint()?;
                let Some(bytes) = bytes.strip_suffix(&[0]) else {
                    break;
                };
                candidates += 1;
                let path = Path::new(OsStr::from_bytes(bytes));
                if path.is_absolute()
                    && let Some(root) = scope_for(path, &roots, &mounts, search.hidden)
                {
                    search.visited += 1;
                    if !search.examine(&mounts, root.mount, path) {
                        return Ok(search.result());
                    }
                }
            }
            if index_only && (capped || candidates >= INDEX_LIMIT) {
                search.reason = Some("index_limit");
            }
        }
    }
    if !index_only {
        scan(&mut search, &mounts, &roots)?;
    }
    if !advanced && search.reason == Some("scope_unavailable") {
        return Err(format!("搜索位置不可用：{}", search.warnings.join("；")));
    }
    Ok(search.result())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::{
        ffi::OsStringExt,
        fs::{PermissionsExt, symlink},
    };

    fn setup() -> (tempfile::TempDir, Core, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir(&home).unwrap();
        let core = Core::with_paths(
            root.path().join("state"),
            home.clone(),
            root.path().join("Trash"),
        )
        .unwrap();
        (root, core, home)
    }

    #[test]
    fn names_paths_hidden_explicit_cache_and_symlink_boundaries() {
        let (temp, core, home) = setup();
        let doc = home.join("计划");
        let outside = temp.path().join("outside");
        for dir in [&doc, &outside, &home.join(".secret"), &home.join("target")] {
            fs::create_dir(dir).unwrap();
            fs::write(dir.join("复盘.md"), "notes").unwrap();
        }
        symlink(&outside, home.join("alias")).unwrap();
        let encoded = doc.join(std::ffi::OsString::from_vec(b"note-\xff.md".to_vec()));
        fs::write(&encoded, "").unwrap();
        let run = |args: Value| search(&core, &args).unwrap();
        let basic = run(json!({"query":"复盘","roots":[home,doc]}));
        assert_eq!(basic["total"], 1);
        assert_eq!(
            basic["entries"][0]["path"],
            paths::encode(&doc.join("复盘.md"))
        );
        assert_eq!(run(json!({"query":"计划/复盘","roots":[home]}))["total"], 1);
        assert_eq!(
            run(json!({"query":"~/计划/复盘.md","roots":[home]}))["total"],
            1
        );
        assert_eq!(
            run(json!({"query":paths::encode(&encoded),"roots":[home]}))["entries"][0]["path"],
            paths::encode(&encoded)
        );
        assert_eq!(
            run(json!({"query":"复盘","roots":[home],"show_hidden":true}))["total"],
            2
        );
        assert_eq!(
            run(json!({"query":"复盘","roots":[home.join("target")]}))["total"],
            1
        );
        assert_eq!(
            run(json!({"query":"复盘","roots":[home.join("alias")],"machine":false}))["reason"],
            "scope_unavailable"
        );
        assert_eq!(
            run(json!({"query":"~/alias/复盘.md","roots":[home]}))["total"],
            0
        );
        assert_eq!(
            run(json!({"query":outside.join("复盘.md"),"roots":[home]}))["total"],
            0
        );
    }

    #[test]
    fn tag_search_reads_catalog_paths_without_scanning_unrelated_files() {
        let (_temp, core, home) = setup();
        let tagged = home.join("tagged.txt");
        let other = home.join("other.txt");
        fs::write(&tagged, "tagged").unwrap();
        fs::write(&other, "other").unwrap();
        core.catalog_save(&json!({
            "namespace": "catalog",
            "data": {"fileTags": {paths::encode(&tagged): ["重要"]}},
        }))
        .unwrap();
        let result = search(&core, &json!({"query":"","tag":"重要","roots":[home]})).unwrap();
        assert_eq!(result["total"], 1);
        assert_eq!(result["entries"][0]["path"], paths::encode(&tagged));
    }

    #[test]
    fn machine_seeds_priority_subtrees_even_when_home_is_on_tmpfs() {
        let (temp, core, home) = setup();
        let priority = home.join("workspace/project/backend");
        fs::create_dir_all(&priority).unwrap();
        let query = format!(
            "fmneedlezz{}",
            temp.path().file_name().unwrap().to_string_lossy()
        );
        for path in [
            priority.join(format!("{query}1")),
            priority.join(format!("{query}2")),
            home.join(format!("{query}3")),
        ] {
            fs::write(path, "").unwrap();
        }
        let result = search(
            &core,
            &json!({
                "query":query,"roots":[home,priority],"machine":true,"limit":1
            }),
        )
        .unwrap();
        assert_eq!(result["total"], 1);
        assert_eq!(result["reason"], "result_limit");
        assert!(
            result["entries"][0]["path"]
                .as_str()
                .unwrap()
                .starts_with(priority.to_str().unwrap())
        );
    }

    #[test]
    fn mount_rules_distinguish_local_removable_runtime_and_remote() {
        let mounts = Mounts::parse(
            b"1 0 0:1 / / rw - overlay overlay rw\n\
              2 1 0:2 / /tmp rw - tmpfs tmpfs rw\n\
              3 1 0:3 / /run rw - tmpfs tmpfs rw\n\
              4 3 8:1 / /run/media/user/blu\\040ray rw - ext4 /dev/sda1 rw\n\
              5 1 8:2 / /mnt/internal rw - ext4 /dev/sda2 rw\n\
              6 1 8:3 / /mnt/external rw - exfat /dev/sda3 rw\n\
              7 5 0:4 / /mnt/internal/team rw - nfs4 host:/team rw\n\
              8 1 0:5 / /mnt/cloud rw - fuse.sshfs host:/cloud rw",
            |dev| dev == "8:3",
        );
        let classify = |path: &str| {
            let mount = &mounts.rows[mounts.at(Path::new(path)).unwrap()];
            (mount.local, mount.automatic, mount.temporary)
        };
        assert_eq!(classify("/tmp/folder"), (true, false, true));
        assert_eq!(classify("/run/app"), (false, false, false));
        assert_eq!(
            classify("/run/media/user/blu ray/folder"),
            (true, false, false)
        );
        assert_eq!(classify("/mnt/internal/folder"), (true, true, false));
        assert_eq!(classify("/mnt/external"), (true, false, false));
        assert_eq!(classify("/mnt/internal/team/folder"), (false, false, false));
        assert_eq!(classify("/mnt/cloud/folder"), (false, false, false));
    }

    #[test]
    fn index_output_detects_no_matches_permission_errors_and_caps() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("plocate");
        let write = |script| {
            fs::write(&program, script).unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        };
        let run = || locate(&program, "one", false, Duration::from_millis(100));
        write("#!/bin/sh\nprintf '/a/one\\000/b/one\\000'\n");
        assert_eq!(run(), Some((b"/a/one\0/b/one\0".to_vec(), false)));
        write("#!/bin/sh\nexit 1\n");
        assert_eq!(run(), Some((vec![], false)));
        write("#!/bin/sh\nprintf 'Permission denied\\n' >&2\nexit 1\n");
        assert_eq!(run(), None);
        write("#!/bin/sh\nprintf '%1049000s' x\n");
        let large = locate(&program, "one", false, Duration::from_secs(1)).unwrap();
        assert_eq!((large.0.len(), large.1), (INDEX_BYTES, true));
        write("#!/bin/sh\nprintf '/a/one\\000'\nwhile :; do :; done\n");
        assert_eq!(run(), Some((b"/a/one\0".to_vec(), true)));
        write("#!/bin/sh\nwhile :; do :; done\n");
        assert_eq!(run(), None);
        assert_eq!(index_pattern("one[?]"), "*one\\[\\?\\]*");
    }

    #[test]
    fn text_reports_only_the_bounded_utf8_prefix() {
        let (_temp, core, home) = setup();
        let mut bytes = vec![b'a'; TEXT_FILE_BYTES as usize];
        bytes.extend("中文 keyword".as_bytes());
        fs::write(home.join("notes.txt"), bytes).unwrap();
        let result = search(
            &core,
            &json!({
                "query":"keyword","roots":[home],"text_mode":true,"machine":false
            }),
        )
        .unwrap();
        assert_eq!(result["total"], 0);
        assert_eq!(result["reason"], "text_file_limit");
        fs::write(home.join("notes.txt"), "directory").unwrap();
        let slash = json!({"query":"directory/","roots":[home],"text_mode":true});
        assert_eq!(search(&core, &slash).unwrap()["total"], 0);
        assert!(search(&core, &json!({"query":"","roots":[home],"text_mode":true})).is_err());
        assert!(search(&core, &json!({"query":"a","machine":true,"text_mode":true})).is_err());
    }
}
