use crate::{
    Core, Result, err, files,
    operations::{self, Fingerprint},
    paths,
};
use rustix::fs::{CWD, Mode, OFlags, ResolveFlags, openat2};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    ffi::{OsStr, OsString},
    fs::{self, File},
    io::{Read, Write},
    os::fd::AsRawFd,
    os::unix::{
        ffi::{OsStrExt, OsStringExt},
        fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct TrashItem {
    pub original: String,
    pub trashed: String,
    pub info: String,
    pub deleted: String,
    pub fingerprint: Fingerprint,
}
fn private_directory(path: &Path) -> Result<()> {
    fs::create_dir_all(path).map_err(err)?;
    let meta = fs::symlink_metadata(path).map_err(err)?;
    if !meta.is_dir() || meta.uid() != unsafe { libc::geteuid() } {
        return Err("回收站目录不是当前用户拥有的真实目录".into());
    }
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(err)
}
fn mount_root(path: &Path) -> Result<PathBuf> {
    let mut root = path.parent().ok_or("路径没有上级目录")?.to_path_buf();
    let device = fs::metadata(&root).map_err(err)?.dev();
    while let Some(parent) = root.parent() {
        if fs::metadata(parent).map_err(err)?.dev() != device {
            break;
        }
        root = parent.to_path_buf();
    }
    Ok(root)
}
fn isolated_home(core: &Core) -> bool {
    std::env::var_os("FILEMANAGER_TEST_HOME").is_some_and(|home| core.home_dir == Path::new(&home))
}

fn trash_for(core: &Core, path: &Path) -> Result<PathBuf> {
    let device = fs::symlink_metadata(path).map_err(err)?.dev();
    private_directory(&core.trash_dir)?;
    if fs::metadata(&core.trash_dir).map_err(err)?.dev() == device {
        return Ok(core.trash_dir.clone());
    }
    if isolated_home(core) {
        return Err("测试模式下无法移入其他磁盘的回收站".into());
    }
    let root = mount_root(path)?;
    let shared = root.join(".Trash");
    let uid = unsafe { libc::geteuid() };
    let dir = if fs::symlink_metadata(&shared).is_ok_and(|m| m.is_dir() && m.mode() & 0o1000 != 0) {
        shared.join(uid.to_string())
    } else {
        root.join(format!(".Trash-{uid}"))
    };
    private_directory(&dir)
        .map_err(|e| format!("此磁盘无法创建安全的回收站，源文件已保留：{e}"))?;
    Ok(dir)
}
fn all_trash_dirs(core: &Core) -> Result<Vec<PathBuf>> {
    let mut dirs = vec![core.trash_dir.clone()];
    let uid = unsafe { libc::geteuid() };
    let mounts = paths::mount_points()?;
    if cfg!(test) || isolated_home(core) {
        dirs.retain(|dir| !mounts.contains(dir));
        return Ok(dirs);
    }
    for root in &mounts {
        for dir in [
            root.join(format!(".Trash-{uid}")),
            root.join(".Trash").join(uid.to_string()),
        ] {
            if dir.parent().is_some_and(|p| {
                p.ends_with(".Trash")
                    && !fs::symlink_metadata(p).is_ok_and(|m| m.is_dir() && m.mode() & 0o1000 != 0)
            }) {
                continue;
            }
            if !dirs.contains(&dir)
                && fs::symlink_metadata(&dir)
                    .is_ok_and(|m| m.is_dir() && m.uid() == uid && m.mode() & 0o077 == 0)
            {
                dirs.push(dir);
            }
        }
    }
    dirs.retain(|dir| !mounts.contains(dir));
    Ok(dirs)
}
// XDG_DATA_HOME (e.g. ~/.local/share) may itself be a symlink. Resolve
// only the configured parent, preserving the logical path in journal/RPC keys.
// A Trash, files or info symlink must still fail closed.
fn physical_root(core: &Core, root: &Path) -> Result<PathBuf> {
    if root == core.trash_dir {
        paths::canonical_entry(root)
    } else {
        Ok(root.to_path_buf())
    }
}

pub fn plan(core: &Core, path: &Path) -> Result<TrashItem> {
    paths::protect(core, path)?;
    paths::reject_mount_tree(path)?;
    let trash_dir = trash_for(core, path)?;
    if path.starts_with(&trash_dir)
        || paths::canonical_entry(path)?.starts_with(physical_root(core, &trash_dir)?)
    {
        return Err("不能将回收站本身移入回收站".into());
    }
    for path in [
        &trash_dir,
        &trash_dir.join("files"),
        &trash_dir.join("info"),
    ] {
        private_directory(path)?;
    }
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    let suffix = format!(".{}", Uuid::new_v4().simple());
    if name.len() + suffix.len() + ".trashinfo".len() > 255 {
        name = OsString::from("file");
    }
    name.push(suffix);
    let mut info_name = name.clone();
    info_name.push(".trashinfo");
    Ok(TrashItem {
        original: paths::encode(path),
        trashed: paths::encode(&trash_dir.join("files").join(name)),
        info: paths::encode(&trash_dir.join("info").join(info_name)),
        deleted: chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
        fingerprint: operations::fingerprint(path)?,
    })
}
pub fn apply(core: &Core, item: &TrashItem) -> Result<()> {
    let original = paths::decode(core, &item.original)?;
    let trashed = paths::decode(core, &item.trashed)?;
    let info = paths::decode(core, &item.info)?;
    if operations::fingerprint(&original)? != item.fingerprint {
        return Err("移入回收站前文件已经改变，已保留原文件".into());
    }
    let trash_dir = info
        .parent()
        .and_then(Path::parent)
        .ok_or("回收站路径无效")?;
    // Deposit through the same pinned directories used to list and restore.
    let bin = Bin::open(trash_dir.to_owned(), &physical_root(core, trash_dir)?)?;
    let info = pinned(&bin.info).join(info.file_name().ok_or(INVALID)?);
    let trashed = pinned(&bin.files).join(trashed.file_name().ok_or(INVALID)?);
    let stored_path = if trash_dir == core.trash_dir {
        original.clone()
    } else {
        original
            .strip_prefix(mount_root(&original)?)
            .map_err(err)?
            .to_path_buf()
    };
    let text = format!(
        "[Trash Info]\nPath={}\nDeletionDate={}\n",
        paths::percent_encode(stored_path.as_os_str().as_bytes()),
        item.deleted
    );
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&info)
        .map_err(err)?;
    file.write_all(text.as_bytes()).map_err(err)?;
    file.sync_all().map_err(err)?;
    match operations::move_path(&original, &trashed) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(info);
            Err(e)
        }
    }
}
pub fn restore(core: &Core, item: &TrashItem) -> Result<()> {
    let original = paths::decode(core, &item.original)?;
    let trashed = paths::decode(core, &item.trashed)?;
    let info = paths::decode(core, &item.info)?;
    let parent = original.parent().ok_or(INVALID)?;
    let dir = directory(parent).map_err(|_| "原文件夹已不存在，请选择其他恢复位置")?;
    let target = pinned(&dir).join(original.file_name().ok_or(INVALID)?);
    if !paths::existing(&trashed) && paths::existing(&target) {
        return if operations::fingerprint(&target)? == item.fingerprint {
            Ok(())
        } else {
            Err("原位置已有其他内容，已保留".into())
        };
    }
    if paths::existing(&target) {
        return Err(format!(
            "原位置 {} 已有文件，回收站中的文件已保留",
            original.display()
        ));
    }
    let root = info.parent().and_then(Path::parent).ok_or(INVALID)?;
    let bin = Bin::open(root.to_owned(), &physical_root(core, root)?)?;
    let trashed = pinned(&bin.files).join(trashed.file_name().ok_or(INVALID)?);
    let info = pinned(&bin.info).join(info.file_name().ok_or(INVALID)?);
    if operations::fingerprint(&trashed)? != item.fingerprint {
        return Err("回收站中的文件已被修改，予以保留".into());
    }
    if fs::read_link(pinned(&dir)).map_err(err)? != parent {
        return Err("恢复位置不可用，请选择其他文件夹".into());
    }
    operations::move_path(&trashed, &target)?;
    if info.exists() {
        fs::remove_file(info).map_err(err)?;
    }
    Ok(())
}

// Keep both directories open through the operation. Directory replacement must
// never redirect a confirmed operation to another location.
struct Bin {
    root: PathBuf,
    files: File,
    info: File,
}

fn pinned(dir: &File) -> PathBuf {
    PathBuf::from(format!("/proc/self/fd/{}", dir.as_raw_fd()))
}

fn directory(path: &Path) -> Result<File> {
    openat2(
        CWD,
        path,
        OFlags::PATH | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::NO_SYMLINKS,
    )
    .map(File::from)
    .map_err(err)
}

fn child(dir: &File, name: &OsStr, flags: OFlags) -> Result<File> {
    openat2(
        dir,
        name,
        flags | OFlags::CLOEXEC | OFlags::NOFOLLOW,
        Mode::empty(),
        ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_XDEV,
    )
    .map(File::from)
    .map_err(err)
}

const INVALID: &str = "回收站记录无效";
const CHANGED: &str = "回收站项目已变化，请刷新后重试";

type ChangeTime = (i64, i64);

struct LinkChange {
    snapshot: ChangeTime,
    after: ChangeTime,
}

#[derive(Default)]
struct BatchState {
    roots: Vec<PathBuf>,
    links: HashMap<(u64, u64), LinkChange>,
}

struct HardLink {
    file: File,
    snapshot: ChangeTime,
    count: u64,
}

#[derive(Serialize)]
struct Row {
    item: TrashItem,
    entry: files::Entry,
    token: String,
    #[serde(skip)]
    record: fs::Metadata,
    #[serde(skip)]
    link: Option<HardLink>,
}

impl Bin {
    fn open(root: PathBuf, physical: &Path) -> Result<Self> {
        let parent = directory(physical.parent().ok_or(INVALID)?)?;
        let base = child(
            &parent,
            physical.file_name().ok_or(INVALID)?,
            OFlags::PATH | OFlags::DIRECTORY,
        )?;
        let files = child(&base, OsStr::new("files"), OFlags::PATH | OFlags::DIRECTORY)?;
        let info = child(&base, OsStr::new("info"), OFlags::PATH | OFlags::DIRECTORY)?;
        for dir in [&base, &files, &info] {
            let meta = dir.metadata().map_err(err)?;
            if meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o022 != 0 {
                return Err("回收站目录不是当前用户拥有的真实目录".into());
            }
        }
        Ok(Self { root, files, info })
    }

    fn read(&self, core: &Core, file: &OsStr, batch: Option<&BatchState>) -> Result<Row> {
        let filename = Path::new(file);
        let name = filename.file_stem().ok_or(INVALID)?;
        // "..trashinfo" and "...trashinfo" must never resolve to "." or "..".
        if filename.extension() != Some(OsStr::new("trashinfo"))
            || filename.file_name() != Some(file)
            || Path::new(name).file_name().is_none()
        {
            return Err(INVALID.into());
        }
        let record = child(&self.info, file, OFlags::RDONLY | OFlags::NONBLOCK)?;
        let info = record.metadata().map_err(err)?;
        if !info.is_file() || info.len() > 65536 {
            return Err(INVALID.into());
        }
        let mut text = String::new();
        record.take(65537).read_to_string(&mut text).map_err(err)?;
        if text.len() > 65536 {
            return Err(INVALID.into());
        }
        let original = text
            .lines()
            .find_map(|l| l.strip_prefix("Path="))
            .ok_or(INVALID)?;
        // Validate escape boundaries before percent_decode slices UTF-8.
        if original.match_indices('%').any(|(i, _)| {
            !original
                .as_bytes()
                .get(i + 1..i + 3)
                .is_some_and(|digits| digits.iter().all(u8::is_ascii_hexdigit))
        }) {
            return Err(INVALID.into());
        }
        let bytes = paths::percent_decode(original)?;
        if bytes.contains(&0) {
            return Err(INVALID.into());
        }
        let mut original = PathBuf::from(OsString::from_vec(bytes));
        if original.file_name().is_none()
            || original
                .components()
                .any(|c| c == std::path::Component::ParentDir)
        {
            return Err(INVALID.into());
        }
        if !original.is_absolute() {
            if self.root == core.trash_dir {
                return Err(INVALID.into());
            }
            let mut root = self.root.parent().ok_or(INVALID)?;
            if root.ends_with(".Trash") {
                root = root.parent().ok_or(INVALID)?;
            }
            original = root.join(original);
        }
        let handle = child(&self.files, name, OFlags::PATH)?;
        let meta = handle.metadata().map_err(err)?;
        // Unlinking or renaming one hard link changes ctime for its siblings.
        // Account only for the exact timestamp observed on our pinned inode
        // immediately after success in this request. Any later change still
        // invalidates the token, as do changes to mtime, size or the record.
        let current = (meta.ctime(), meta.ctime_nsec());
        let snapshot = batch
            .and_then(|state| state.links.get(&(meta.dev(), meta.ino())))
            .filter(|change| change.after == current)
            .map_or(current, |change| change.snapshot);
        let link = (batch.is_some() && !meta.is_dir() && meta.nlink() > 1).then_some(HardLink {
            file: handle,
            snapshot,
            count: meta.nlink(),
        });
        // Snapshot only the top-level object. The full directory fingerprint
        // remains part of undo and cross-volume copy verification.
        let item = TrashItem {
            original: paths::encode(&original),
            trashed: paths::encode(&self.root.join("files").join(name)),
            info: paths::encode(&self.root.join("info").join(file)),
            deleted: text
                .lines()
                .find_map(|l| l.strip_prefix("DeletionDate="))
                .unwrap_or("")
                .into(),
            fingerprint: Fingerprint {
                device: meta.dev(),
                inode: meta.ino(),
                length: meta.len(),
                modified: meta.mtime(),
                nanos: meta.mtime_nsec(),
                tree: None,
            },
        };
        let identity = (
            &item,
            snapshot.0,
            snapshot.1,
            info.dev(),
            info.ino(),
            info.ctime(),
            info.ctime_nsec(),
            &text,
        );
        let token = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&identity).map_err(err)?)
        );
        let mut entry = files::entry_with_metadata(&original, &meta, false, false);
        entry.path.clone_from(&item.trashed);
        Ok(Row {
            item,
            entry,
            token,
            record: info,
            link,
        })
    }
}

fn bins(core: &Core) -> Result<(Vec<Bin>, BatchState)> {
    let mut bins = Vec::new();
    let mut batch = BatchState::default();
    'roots: for root in all_trash_dirs(core)? {
        if fs::symlink_metadata(&root).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            continue;
        }
        let physical = physical_root(core, &root)?;
        // Include incomplete bins in the restore exclusion as well.
        batch.roots.push(physical.clone());
        // Some desktop environments create files and info lazily. A missing
        // half cannot contain any recoverable pairs.
        for path in [&physical, &physical.join("info"), &physical.join("files")] {
            match fs::symlink_metadata(path) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue 'roots,
                Err(e) => return Err(err(e)),
                Ok(meta) if !meta.is_dir() => return Err(INVALID.into()),
                Ok(_) => {}
            }
        }
        bins.push(Bin::open(root, &physical)?);
    }
    Ok((bins, batch))
}

// Read the directory entries once per request. An RPC key is only a lookup
// into this map, never an input path to a filesystem operation.
fn index(bins: &[Bin]) -> Result<HashMap<String, (&Bin, OsString)>> {
    let mut records = HashMap::new();
    for bin in bins {
        for entry in fs::read_dir(pinned(&bin.info)).map_err(err)? {
            let file = entry.map_err(err)?.file_name();
            if Path::new(&file).extension() == Some(OsStr::new("trashinfo")) {
                records.insert(
                    paths::encode(&bin.root.join("info").join(&file)),
                    (bin, file),
                );
            }
        }
    }
    Ok(records)
}

pub fn list(core: &Core) -> Result<Value> {
    let (bins, _) = bins(core)?;
    let mut items: Vec<_> = index(&bins)?
        .into_values()
        .filter_map(|(bin, file)| bin.read(core, &file, None).ok())
        .collect();
    items.sort_by(|a, b| {
        b.item
            .deleted
            .cmp(&a.item.deleted)
            .then_with(|| a.item.info.cmp(&b.item.info))
    });
    let size = items
        .iter()
        .filter_map(|r| r.entry.size)
        .fold(0u64, u64::saturating_add);
    Ok(json!({"items":items,"size":size,"path":paths::encode(&core.trash_dir)}))
}

fn process(
    core: &Core,
    batch: &mut BatchState,
    bin: &Bin,
    file: &OsStr,
    token: Option<&str>,
    action: Action,
    destination: Option<&str>,
) -> Result<Value> {
    let row = bin.read(core, file, Some(batch)).map_err(|_| CHANGED)?;
    if token.is_some_and(|token| token != row.token) {
        return Err(CHANGED.into());
    }
    let source = pinned(&bin.files).join(Path::new(file).file_stem().ok_or(INVALID)?);
    // Never remove a replacement record created while a large directory
    // was being deleted. Only the record paired with this selection is ours.
    let finish = |state: &mut BatchState| -> Result<()> {
        if let Some(link) = &row.link
            && let Ok(after) = link.file.metadata()
            && after.nlink() == link.count - u64::from(matches!(action, Action::Delete))
        {
            state.links.insert(
                (after.dev(), after.ino()),
                LinkChange {
                    snapshot: link.snapshot,
                    after: (after.ctime(), after.ctime_nsec()),
                },
            );
        }
        let info = pinned(&bin.info).join(file);
        if let Ok(meta) = fs::symlink_metadata(&info)
            && meta.dev() == row.record.dev()
            && meta.ino() == row.record.ino()
            && meta.ctime() == row.record.ctime()
            && meta.ctime_nsec() == row.record.ctime_nsec()
        {
            fs::remove_file(info).map_err(err)?;
        }
        Ok(())
    };
    let recheck = || -> Result<()> {
        if bin
            .read(core, file, Some(batch))
            .map_err(|_| CHANGED)?
            .token
            != row.token
        {
            return Err(CHANGED.into());
        }
        Ok(())
    };
    if matches!(action, Action::Delete) {
        // Non-directories are opened with NO_XDEV and unlinked without following
        // links. Only a recursive delete needs to inspect nested mount points.
        if row.entry.is_dir {
            paths::reject_mount_tree(&source)?;
            recheck()?;
            fs::remove_dir_all(&source).map_err(err)?;
        } else {
            fs::remove_file(&source).map_err(err)?;
        }
        finish(batch)?;
        return Ok(json!({"deleted_path":row.item.original}));
    }
    let original = paths::decode(core, &row.item.original)?;
    let parent = match destination {
        Some(dir) => paths::decode(core, dir)?,
        None => original.parent().ok_or(INVALID)?.to_path_buf(),
    };
    // Recovery may never turn a listed entry into an unlisted file in
    // another bin. All destination components must be real directories.
    if batch.roots.iter().any(|root| parent.starts_with(root)) {
        return Err("不能恢复到回收站内，请选择其他文件夹".into());
    }
    const UNAVAILABLE: &str = "恢复位置不可用，请选择其他文件夹";
    let dir = directory(&parent).map_err(|_| UNAVAILABLE)?;
    let check_restore = || -> Result<()> {
        recheck()?;
        if fs::read_link(pinned(&dir)).map_err(|_| UNAVAILABLE)? != parent {
            return Err(UNAVAILABLE.into());
        }
        Ok(())
    };
    let mut target = pinned(&dir).join(original.file_name().ok_or(INVALID)?);
    if destination.is_some() {
        target = paths::unique(&target);
    } else if paths::existing(&target) {
        return Err("原位置已有其他内容，已保留".into());
    }
    let path = paths::encode(&parent.join(target.file_name().ok_or(INVALID)?));
    if row.entry.is_dir {
        paths::reject_mount_tree(&source)?;
    }
    check_restore()?;
    match operations::rename_noreplace(&source, &target) {
        Ok(()) => finish(batch)?,
        Err(e) if e.raw_os_error() == Some(libc::EXDEV) && destination.is_some() => {
            // Publish from a private stage and retain the original across volumes.
            let before = operations::fingerprint(&source)?;
            let staging = target.with_file_name(format!(".filemanager-{}.restore", Uuid::new_v4()));
            let result = crate::file_copy::copy(&source, &staging, true).and_then(|_| {
                check_restore()?;
                if operations::fingerprint(&source)? != before {
                    return Err(CHANGED.into());
                }
                operations::rename_noreplace(&staging, &target).map_err(err)
            });
            if let Err(e) = result {
                let _ = operations::discard_stage(&staging);
                return Err(e);
            }
            return Ok(json!({"restored":true,"trash_copy_retained":true,"path":path}));
        }
        Err(e) => return Err(err(e)),
    }
    Ok(json!({"restored":true,"path":path}))
}

pub fn restore_request(core: &Core, args: &Value) -> Result<Value> {
    let info = crate::str_arg(args, "info")?;
    let (bins, mut state) = bins(core)?;
    let records = index(&bins)?;
    let (bin, file) = records.get(info).ok_or("此回收站项目不存在")?;
    process(
        core,
        &mut state,
        bin,
        file,
        None,
        Action::Restore,
        args["destination"].as_str(),
    )
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Restore,
    Delete,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    info: String,
    token: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    action: Action,
    items: Vec<Selection>,
    destination: Option<String>,
    confirmation: Option<String>,
}

pub fn batch(core: &Core, args: &Value) -> Result<Value> {
    let request: Batch = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
    if matches!(request.action, Action::Delete)
        && (request.confirmation.as_deref() != Some("DELETE") || request.destination.is_some())
    {
        return Err("永久删除必须明确确认，此操作不可撤销".into());
    }
    let mut seen = HashSet::new();
    if request.items.is_empty()
        || request.destination.as_ref().is_some_and(String::is_empty)
        || request
            .items
            .iter()
            .any(|s| s.info.is_empty() || s.token.is_empty() || !seen.insert(&s.info))
    {
        return Err(INVALID.into());
    }
    let (bins, mut state) = bins(core)?;
    let records = index(&bins)?;
    let mut results = Vec::with_capacity(request.items.len());
    for selected in request.items {
        let mut result = records
            .get(&selected.info)
            .ok_or_else(|| "此回收站项目不存在".to_string())
            .and_then(|(bin, file)| {
                process(
                    core,
                    &mut state,
                    bin,
                    file,
                    Some(&selected.token),
                    request.action,
                    request.destination.as_deref(),
                )
            })
            .unwrap_or_else(|error| json!({"error":error}));
        result["info"] = Value::String(selected.info);
        results.push(result);
    }
    Ok(json!({"results":results}))
}

pub fn empty(core: &Core, args: &Value) -> Result<Value> {
    if args["confirmation"].as_str() != Some("EMPTY") {
        return Err("清空回收站必须明确确认，此操作不可撤销".into());
    }
    let (bins, mut state) = bins(core)?;
    let items: Vec<_> = index(&bins)?
        .into_values()
        .filter_map(|(bin, file)| {
            let token = bin.read(core, &file, None).ok()?.token;
            Some((bin, file, token))
        })
        .collect();
    let mut count = 0;
    let mut errors = Vec::new();
    let mut removed = Vec::new();
    for (bin, file, token) in items {
        match process(
            core,
            &mut state,
            bin,
            &file,
            Some(&token),
            Action::Delete,
            None,
        ) {
            Ok(result) => {
                count += 1;
                if let Some(path) = result.get("deleted_path").and_then(Value::as_str) {
                    removed.push(path.to_owned());
                }
            }
            Err(e) => errors.push(e),
        }
    }
    Ok(json!({"count":count,"errors":errors,"removed":removed}))
}

#[cfg(test)]
mod tests;
