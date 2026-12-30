use filemanager_core::{Core, Result, err};
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
    sync::mpsc::{self, SyncSender},
    time::Instant,
};
use tauri::{Emitter, Manager};

const LIMIT: u64 = 512 * 1024;
const CURRENT: &str = "runtime.log";
const PREVIOUS: &str = "runtime.1.log";

pub fn is_data_dir(path: &Path, data: &Path) -> bool {
    path == data
        || matches!((path.metadata(), data.metadata()), (Ok(a), Ok(b))
        if a.dev() == b.dev() && a.ino() == b.ino())
}

pub fn is_runtime_file(path: &Path) -> bool {
    matches!(
        path.file_name().and_then(|s| s.to_str()),
        Some(
            CURRENT
                | PREVIOUS
                | "filemanager.sqlite"
                | "filemanager.sqlite-wal"
                | "filemanager.sqlite-shm"
                | "fileos.sqlite"
                | "fileos.sqlite-wal"
                | "fileos.sqlite-shm"
        )
    )
}

#[derive(Clone)]
pub struct Diagnostics(SyncSender<String>);

impl Diagnostics {
    pub fn start(data: &Path) -> Self {
        let (tx, rx) = mpsc::sync_channel::<String>(128);
        let data = data.to_owned();
        // Never block GTK or a file operation on diagnostic I/O.
        let _ = std::thread::Builder::new()
            .name("diagnostics".into())
            .spawn(move || {
                for message in rx {
                    let Ok(time) = glib::DateTime::now_local().and_then(|now| now.format("%F %T"))
                    else {
                        continue;
                    };
                    if let Err(error) = append(&data, &format!("{time}  {message}\n")) {
                        eprintln!("FileManager diagnostics: {error}");
                    }
                }
            });
        let log = Self(tx);
        log.record(format!(
            "INFO  FileManager {} started",
            env!("CARGO_PKG_VERSION")
        ));
        if std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE").as_deref() == Ok("1") {
            log.record("INFO  WebKit accelerated compositing disabled");
        }
        log
    }

    pub fn record(&self, message: impl Into<String>) {
        let _ = self.0.try_send(message.into());
    }

    pub fn request(&self, core: &Core, input: Value) -> Result<Value> {
        // Only fixed operation labels and numbers may reach disk, never paths or error payloads.
        let op = match input["op"].as_str() {
            Some("list_directory") => "list_directory",
            Some("preview") if input["args"]["thumbnail"] == true => "thumbnail",
            Some("preview") => "preview",
            Some("folder_size") => "folder_size",
            Some("git_status") => "git_status",
            Some("bootstrap") => "bootstrap",
            Some("file_info") => "file_info",
            Some("catalog_save") => "catalog_save",
            _ => "request",
        };
        let directory = if op == "list_directory" {
            match input["args"]["path"].as_str().map(Path::new) {
                Some(path) if path.ends_with("Downloads") => "  folder=Downloads",
                _ => "",
            }
        } else {
            ""
        };
        let started = Instant::now();
        let result = core.request(input);
        let ms = started.elapsed().as_millis();
        let total = result
            .as_ref()
            .ok()
            .and_then(|v| v["total"].as_u64())
            .unwrap_or(0);
        let changed = matches!(&result, Err(reason) if reason == filemanager_core::STALE_DIRECTORY);
        let level = if changed {
            "WARN"
        } else if result.is_err() {
            "ERROR"
        } else if ms >= 500 {
            "WARN"
        } else if op == "list_directory" && total > 80 {
            "INFO"
        } else {
            return result;
        };
        let count = if changed {
            "  snapshot=stale".to_string()
        } else if op == "list_directory" && result.is_ok() {
            format!("  items={total}")
        } else {
            String::new()
        };
        self.record(format!("{level}  {op}  {ms} ms{directory}{count}"));
        result
    }
}

// The visible main window polls jobs every two seconds, even when there are no jobs.
pub fn watch(main: tauri::WebviewWindow) {
    let mut missed = 0;
    let mut handled = false;
    let mut trim_pending = true;
    glib::timeout_add_local(std::time::Duration::from_secs(2), move || {
        let state = main.state::<crate::NativeState>();
        let expired = main.state::<Core>().release_expired_directory_snapshots();
        let busy = state
            .memory_busy
            .swap(false, std::sync::atomic::Ordering::Relaxed);
        // Reclaim once after the last burst, off the GTK thread.
        if expired || (trim_pending && !busy) {
            #[cfg(all(target_os = "linux", target_env = "gnu"))]
            tauri::async_runtime::spawn_blocking(|| unsafe { libc::malloc_trim(0) });
        }
        trim_pending = busy;
        let polled = state
            .main_polled
            .swap(false, std::sync::atomic::Ordering::Relaxed);
        let log = main.state::<Diagnostics>();
        if polled {
            if missed >= 3 {
                log.record("INFO  UI polling resumed");
            }
            missed = 0;
        } else if !main.is_visible().unwrap_or(false) || main.is_minimized().unwrap_or(true) {
            missed = 0;
        } else {
            missed += 1;
            if missed == 3 {
                log.record("WARN  UI polling stalled for 6 s  window=main");
            }
        }
        if missed == 0 {
            handled = false;
        } else if missed >= 6
            && !handled
            && state
                .main_unresponsive
                .load(std::sync::atomic::Ordering::Relaxed)
        {
            handled = true;
            let app = main.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let log = app.state::<Diagnostics>();
                match app
                    .state::<crate::graphics::Graphics>()
                    .fallback_after_hang(&app.state::<Core>())
                {
                    Ok(true) => {
                        log.record("WARN  WebKit stalled, switching to software on next launch");
                        let _ = app.emit("filemanager-data-changed", ());
                    }
                    Ok(false) => {}
                    Err(_) => log.record("ERROR  Unable to save software rendering fallback"),
                }
            });
        }
        glib::ControlFlow::Continue
    });
}

fn open(path: &Path, write: bool) -> io::Result<File> {
    let file = OpenOptions::new()
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .append(write)
        .create(write)
        .read(!write)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("Invalid diagnostic file"));
    }
    Ok(file)
}

fn append(data: &Path, line: &str) -> io::Result<()> {
    let path = data.join(CURRENT);
    let mut file = open(&path, true)?;
    if file.metadata()?.len() + line.len() as u64 > LIMIT {
        fs::rename(&path, data.join(PREVIOUS))?;
        file = open(&path, true)?;
    }
    file.write_all(line.as_bytes())
}

pub fn recent(data: &Path) -> Result<Vec<String>> {
    let mut lines = Vec::new();
    for name in [CURRENT, PREVIOUS] {
        let file = match open(&data.join(name), false) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            result => result.map_err(err)?,
        };
        let mut text = String::new();
        file.take(LIMIT).read_to_string(&mut text).map_err(err)?;
        lines.extend(
            text.lines()
                .rev()
                .take(200 - lines.len())
                .map(str::to_owned),
        );
        if lines.len() == 200 {
            break;
        }
    }
    Ok(lines)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recognizes_aliased_data_directories_and_runtime_writes() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let alias = dir.path().join("alias");
        std::os::unix::fs::symlink(&data, &alias).unwrap();
        assert!(is_data_dir(&alias, &data));
        assert!(!is_data_dir(dir.path(), &data));
        assert!(is_runtime_file(&alias.join(CURRENT)));
        assert!(is_runtime_file(&alias.join(PREVIOUS)));
        assert!(is_runtime_file(&alias.join("filemanager.sqlite-wal")));
        assert!(is_runtime_file(&alias.join("fileos.sqlite-shm")));
        assert!(!is_runtime_file(&alias.join("other.sqlite")));
        assert!(!is_runtime_file(&alias.join("other.log")));
    }

    #[test]
    fn rotation_keeps_two_bounded_files_and_reads_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        assert!(recent(data).unwrap().is_empty());
        let full = format!("{}\n", "x".repeat(LIMIT as usize - 1));
        append(data, &full).unwrap();
        append(data, &full).unwrap();
        append(data, "latest\n").unwrap();
        let lines = recent(data).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0], "latest");
        assert_eq!(fs::read_dir(data).unwrap().count(), 2);
        for n in 0..220 {
            append(data, &format!("{n}\n")).unwrap();
        }
        let lines = recent(data).unwrap();
        assert_eq!(lines.len(), 200);
        assert_eq!(lines[0], "219");
        assert_eq!(lines[199], "20");
    }

    #[test]
    fn refuses_symlink_and_omits_private_input() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        std::os::unix::fs::symlink(data.join("target"), data.join(CURRENT)).unwrap();
        assert!(append(data, "no").is_err());
        assert!(recent(data).is_err());
        assert!(!data.join("target").exists());
        let (tx, rx) = mpsc::sync_channel(1);
        let core = Core::new(data.into()).unwrap();
        assert!(
            Diagnostics(tx)
                .request(
                    &core,
                    serde_json::json!({"op":"secret","args":{"path":"private"}})
                )
                .is_err()
        );
        let line = rx.try_recv().unwrap();
        assert!(line.starts_with("ERROR  request"));
        assert!(!line.contains("secret") && !line.contains("private"));
    }
}
