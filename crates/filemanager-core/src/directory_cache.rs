//! Bounded, scoped name snapshots. Detailed metadata is read only for a page.
use crate::{Result, err, jobs};
use std::{
    collections::VecDeque,
    ffi::OsString,
    fs,
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(120);
const MAX_SNAPSHOTS: usize = 4;
const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_NAMES: usize = 200_000;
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
    pub names: Vec<OsString>,
    pub warnings: Vec<String>,
    stamp: Stamp,
    created: Instant,
    bytes: usize,
}
impl Snapshot {
    pub fn valid(&self) -> Result<()> {
        if self.created.elapsed() >= TTL || stamp(&self.path)? != self.stamp {
            return Err(STALE.into());
        }
        Ok(())
    }
    pub fn scan(path: PathBuf, hidden: bool) -> Result<Self> {
        let before = stamp(&path)?;
        let mut names = Vec::new();
        let mut warnings = Vec::new();
        for item in fs::read_dir(&path).map_err(err)? {
            jobs::checkpoint()?;
            match item.and_then(|item| Ok((item.file_name(), item.file_type()?.is_dir()))) {
                Ok((name, dir)) => {
                    if !hidden && name.as_bytes().starts_with(b".") {
                        continue;
                    }
                    if names.len() >= MAX_NAMES {
                        return Err("单个目录最多支持 200000 项，请缩小范围".into());
                    }
                    names.push((!dir, name.to_string_lossy().to_lowercase(), name));
                }
                Err(e) if warnings.len() < 32 => warnings.push(e.to_string()),
                Err(_) => (),
            }
        }
        // Compute lowercase keys once; use raw bytes to break case/UTF-8 ties.
        names.sort_unstable();
        let names: Vec<OsString> = names.into_iter().map(|(_, _, name)| name).collect();
        if stamp(&path)? != before {
            return Err(STALE.into());
        }
        let bytes = names.capacity() * std::mem::size_of::<OsString>()
            + names.iter().map(OsString::capacity).sum::<usize>()
            + warnings.iter().map(String::capacity).sum::<usize>()
            + path.as_os_str().len()
            + 512;
        if bytes > MAX_BYTES {
            return Err("目录列表超出缓存预算，请缩小范围".into());
        }
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            path,
            hidden,
            names,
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
    fn prune(&mut self) {
        self.values.retain(|v| v.created.elapsed() < TTL);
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

#[cfg(test)]
mod tests {
    use super::*;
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
