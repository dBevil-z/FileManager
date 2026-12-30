//! Bounded, scoped name snapshots. Detailed metadata is read only for a page.
use crate::{Result, err, jobs};
use std::{
    collections::VecDeque,
    ffi::OsStr,
    fs,
    ops::Range,
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(120);
const MAX_SNAPSHOTS: usize = 4;
const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_NAMES: usize = 200_000;
const OVER_BUDGET: &str = "目录列表超出缓存预算，请缩小范围";
pub const STALE: &str = "目录列表已过期或改变，请刷新后重试";
type Stamp = (u64, u64, i64, i64, i64, i64);

fn stamp(path: &Path) -> Result<Stamp> {
    let meta = fs::metadata(path).map_err(err)?;
    if !meta.is_dir() {
        return Err("此位置不是目录".into());
    }
    Ok((
        meta.dev(),
        meta.ino(),
        meta.mtime(),
        meta.mtime_nsec(),
        meta.ctime(),
        meta.ctime_nsec(),
    ))
}

pub(crate) struct Snapshot {
    pub token: String,
    pub path: PathBuf,
    pub hidden: bool,
    // Keep the original Unix bytes in a single allocation. Only the ranges
    // need sorting, and dropping an expired snapshot frees two large buffers.
    names: Box<[u8]>,
    order: Box<[Range<u32>]>,
    pub warnings: Vec<String>,
    stamp: Stamp,
    created: Instant,
    bytes: usize,
}
fn raw_name<'a>(names: &'a [u8], range: &Range<u32>) -> &'a OsStr {
    OsStr::from_bytes(&names[range.start as usize..range.end as usize])
}

impl Snapshot {
    pub fn len(&self) -> usize {
        self.order.len()
    }
    pub fn page(&self, range: Range<usize>) -> impl Iterator<Item = &OsStr> {
        self.order[range].iter().map(|r| raw_name(&self.names, r))
    }
    pub fn valid(&self) -> Result<()> {
        if self.created.elapsed() >= TTL || stamp(&self.path)? != self.stamp {
            return Err(STALE.into());
        }
        Ok(())
    }
    pub fn scan(path: PathBuf, hidden: bool) -> Result<Self> {
        let before = stamp(&path)?;
        let mut names = Vec::new();
        let mut order = Vec::new();
        let mut warnings = Vec::new();
        for item in fs::read_dir(&path).map_err(err)? {
            jobs::checkpoint()?;
            match item.and_then(|item| Ok((item.file_name(), item.file_type()?.is_dir()))) {
                Ok((name, dir)) => {
                    if !hidden && name.as_bytes().starts_with(b".") {
                        continue;
                    }
                    if order.len() >= MAX_NAMES {
                        return Err("单个目录最多支持 200000 项，请缩小范围".into());
                    }
                    if names.len() + name.len() > MAX_BYTES {
                        return Err(OVER_BUDGET.into());
                    }
                    let start = names.len() as u32;
                    names.extend_from_slice(name.as_bytes());
                    let key = (!dir, name.to_string_lossy().to_lowercase());
                    order.push((key, start..names.len() as u32));
                }
                Err(e) if warnings.len() < 32 => warnings.push(e.to_string()),
                Err(_) => (),
            }
        }
        // Compute lowercase keys once; use raw bytes to break case/UTF-8 ties.
        order.sort_unstable_by(|(a, left), (b, right)| {
            a.cmp(b)
                .then_with(|| raw_name(&names, left).cmp(raw_name(&names, right)))
        });
        let order: Box<[_]> = order.into_iter().map(|(_, range)| range).collect();
        if stamp(&path)? != before {
            return Err(STALE.into());
        }
        let bytes = names.len()
            + std::mem::size_of_val(&*order)
            + warnings.capacity() * std::mem::size_of::<String>()
            + warnings.iter().map(String::capacity).sum::<usize>()
            + path.capacity()
            + 512;
        if bytes > MAX_BYTES {
            return Err(OVER_BUDGET.into());
        }
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            path,
            hidden,
            names: names.into_boxed_slice(),
            order,
            warnings,
            stamp: before,
            created: Instant::now(),
            bytes,
        })
    }
}

#[derive(Default)]
pub(crate) struct DirectoryCache {
    values: VecDeque<Arc<Snapshot>>,
}
impl DirectoryCache {
    fn prune(&mut self) -> bool {
        let previous = self.values.len();
        self.values.retain(|v| v.created.elapsed() < TTL);
        self.values.len() < previous
    }
    pub fn insert(&mut self, value: Snapshot) -> Arc<Snapshot> {
        self.prune();
        while self.values.len() >= MAX_SNAPSHOTS
            || self.values.iter().map(|v| v.bytes).sum::<usize>() + value.bytes > MAX_BYTES
        {
            self.values.pop_front();
        }
        let value = Arc::new(value);
        self.values.push_back(value.clone());
        value
    }
    pub fn get(&mut self, token: &str, path: &Path, hidden: bool) -> Result<Arc<Snapshot>> {
        self.prune();
        let index = self
            .values
            .iter()
            .position(|v| v.token == token && v.path == path && v.hidden == hidden)
            .ok_or(STALE)?;
        let value = self.values.remove(index).ok_or(STALE)?;
        value.valid()?;
        self.values.push_back(value.clone());
        Ok(value)
    }
}

impl crate::Core {
    /// Called by desktop maintenance even while the window is hidden. Never
    /// wait for page validation, which may be accessing a slow filesystem.
    pub fn release_expired_directory_snapshots(&self) -> bool {
        self.directory_cache
            .try_lock()
            .is_ok_and(|mut cache| cache.prune())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maintenance_skips_busy_cache_then_releases_only_expired_pages() {
        let t = tempfile::tempdir().unwrap();
        let core = crate::Core::with_paths(
            t.path().join("data"),
            t.path().into(),
            t.path().join("trash"),
        )
        .unwrap();
        let mut cache = core.directory_cache.lock().unwrap();
        let current = cache.insert(Snapshot::scan(t.path().into(), false).unwrap());
        let mut expired = Snapshot::scan(t.path().into(), true).unwrap();
        expired.created = Instant::now() - TTL;
        let expired = Arc::downgrade(&cache.insert(expired));
        assert!(!core.release_expired_directory_snapshots());
        drop(cache);
        assert!(expired.upgrade().is_some());
        assert!(core.release_expired_directory_snapshots());
        assert!(expired.upgrade().is_none());
        assert!(!core.release_expired_directory_snapshots());
        assert!(
            core.directory_cache
                .lock()
                .unwrap()
                .get(&current.token, t.path(), false)
                .is_ok()
        );
    }

    #[test]
    fn packed_names_keep_raw_bytes_and_break_case_and_lossy_utf8_ties() {
        let t = tempfile::tempdir().unwrap();
        let names: &[&[u8]] = &[b"A", b"a", b"file\xfe", b"file\xff"];
        for name in names.iter().rev() {
            fs::write(t.path().join(OsStr::from_bytes(name)), b"").unwrap();
        }
        let snap = Snapshot::scan(t.path().into(), false).unwrap();
        assert_eq!(snap.len(), names.len());
        assert!(
            snap.page(0..2)
                .map(OsStr::as_bytes)
                .eq(names[..2].iter().copied())
        );
        assert!(
            snap.page(2..4)
                .map(OsStr::as_bytes)
                .eq(names[2..].iter().copied())
        );
        assert!(snap.page(4..4).next().is_none());
    }

    #[test]
    fn expired_snapshots_are_released_and_byte_budget_evicts_old_values() {
        let t = tempfile::tempdir().unwrap();
        let mut cache = DirectoryCache::default();
        let mut first = Snapshot::scan(t.path().into(), false).unwrap();
        first.created = Instant::now() - TTL;
        cache.insert(first);
        assert_eq!(cache.values.len(), 1);
        let mut next = Snapshot::scan(t.path().into(), false).unwrap();
        next.bytes = MAX_BYTES;
        cache.insert(next);
        assert_eq!(cache.values.len(), 1);
        cache.insert(Snapshot::scan(t.path().into(), false).unwrap());
        assert_eq!(cache.values.len(), 1);
        assert!(cache.values.iter().map(|v| v.bytes).sum::<usize>() <= MAX_BYTES);
    }
}
