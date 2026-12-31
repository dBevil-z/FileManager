pub mod agents;
pub mod archives;
mod batch_tools;
pub mod catalog;
pub mod checksums;
pub mod clean;
mod devices;
mod directory_cache;
pub use directory_cache::STALE as STALE_DIRECTORY;
mod file_copy;
pub mod files;
pub mod jobs;
pub mod lan;
pub mod mcp;
pub mod media;
pub mod operations;
pub mod organize;
pub mod packages;
pub mod paths;
pub mod plugins;
pub mod preview;
pub mod process;
mod remote;
mod search;
pub mod store;
pub mod system;
pub mod trash;
pub mod usage;

use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Condvar, Mutex},
};

fn usable_trash(path: &std::path::Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let uid = unsafe { libc::geteuid() };
    let Some(parent) = path.parent() else {
        return false;
    };
    if !fs::metadata(parent)
        .is_ok_and(|meta| meta.is_dir() && meta.uid() == uid && meta.mode() & 0o022 == 0)
    {
        return false;
    }
    [path, &path.join("files"), &path.join("info")]
        .into_iter()
        .all(|entry| match fs::symlink_metadata(entry) {
            Ok(meta) => meta.is_dir() && meta.uid() == uid && meta.mode() & 0o022 == 0,
            Err(error) => error.kind() == std::io::ErrorKind::NotFound,
        })
}

fn default_trash(home: &std::path::Path) -> PathBuf {
    let standard = dirs::data_local_dir()
        .unwrap_or_else(|| home.join(".local/share"))
        .join("Trash");
    choose_trash(home, &standard)
}

fn choose_trash(home: &std::path::Path, standard: &std::path::Path) -> PathBuf {
    if usable_trash(&standard) {
        return standard.to_owned();
    }
    // A previous root-owned XDG Trash must not make the normal user's Trash unusable.
    home.join(format!(".Trash-{}", unsafe { libc::geteuid() }))
}

pub type Result<T> = std::result::Result<T, String>;
pub fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}
pub fn str_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("缺少参数：{key}"))
}

#[derive(Clone)]
pub struct Core {
    pub data_dir: PathBuf,
    pub home_dir: PathBuf,
    pub trash_dir: PathBuf,
    pub(crate) mutation: Arc<Mutex<()>>,
    pub(crate) jobs: jobs::Jobs,
    pub(crate) job_admission: Arc<Mutex<bool>>,
    pub(crate) job_slots: Arc<(Mutex<usize>, Condvar)>,
    pub(crate) media: Arc<Mutex<std::collections::HashMap<String, PathBuf>>>,
    pub(crate) preview_gate: Arc<Mutex<()>>,
    pub(crate) directory_cache: Arc<Mutex<directory_cache::DirectoryCache>>,
    remote: Arc<remote::State>,
    pub(crate) lan: Arc<lan::State>,
}

impl Core {
    /// Seal background-job admission once an update restart has been approved.
    pub fn prepare_restart(&self) -> Result<()> {
        // Take the same lock used by job insertion: checking idle and sealing
        // admission is one operation, including submissions from Shelf/native callers.
        let mut closed = self.job_admission.lock().map_err(err)?;
        let jobs = self.jobs.lock().map_err(err)?;
        if self.lan.has_active()? {
            return Err("请先停止局域网传输，再重启".into());
        }
        for job in jobs.values() {
            let state = job.state.lock().map_err(err)?;
            if matches!(
                state["status"].as_str(),
                Some("queued" | "running" | "paused")
            ) {
                return Err("请先等待后台任务完成，再重启".into());
            }
        }
        *closed = true;
        Ok(())
    }

    pub fn new(data_dir: PathBuf) -> Result<Self> {
        let home = dirs::home_dir().ok_or("找不到用户主目录")?;
        let trash = default_trash(&home);
        Self::with_paths(data_dir, home, trash)
    }

    /// Explicit paths also support portable installations without changing process-wide environment.
    pub fn with_paths(data_dir: PathBuf, home_dir: PathBuf, trash_dir: PathBuf) -> Result<Self> {
        use std::os::unix::fs::PermissionsExt;
        fs::create_dir_all(&data_dir).map_err(err)?;
        fs::set_permissions(&data_dir, fs::Permissions::from_mode(0o700)).map_err(err)?;
        let core = Self {
            data_dir,
            home_dir,
            trash_dir,
            mutation: Arc::new(Mutex::new(())),
            jobs: Arc::new(Mutex::new(std::collections::HashMap::new())),
            job_admission: Arc::new(Mutex::new(false)),
            job_slots: Arc::new((Mutex::new(0), Condvar::new())),
            media: Arc::new(Mutex::new(std::collections::HashMap::new())),
            preview_gate: Arc::new(Mutex::new(())),
            directory_cache: Arc::new(Mutex::new(directory_cache::DirectoryCache::default())),
            remote: Arc::new(remote::State::default()),
            lan: Arc::new(lan::State::default()),
        };
        core.connection()?;
        Ok(core)
    }

    pub fn request(&self, input: Value) -> Result<Value> {
        let op = str_arg(&input, "op")?;
        let args = input.get("args").cloned().unwrap_or_else(|| json!({}));
        let submitted = input["lan_generation"]
            .as_u64()
            .unwrap_or_else(|| lan::generation(self));
        let mutating = matches!(
            op,
            "operate"
                | "device_action"
                | "lan_start"
                | "batch_tools"
                | "compare_apply"
                | "archive_compress"
                | "archive_extract"
                | "undo"
                | "defer_undo"
                | "create_folder"
                | "rename_apply"
                | "write_text"
                | "restore_trash"
                | "trash_batch"
                | "empty_trash"
                | "catalog_save"
                | "tidy_apply"
                | "mcp_save"
                | "agent_copy"
                | "clean_apply"
                | "plugin_install"
                | "plugin_manage"
                | "create_text"
                | "create_document"
        );
        let _guard = if mutating {
            Some(self.mutation.lock().map_err(err)?)
        } else {
            None
        };
        jobs::checkpoint()?;
        jobs::mark_running();
        match op {
            "lan_interfaces" => lan::interfaces(),
            "lan_start" => lan::start(self, &args, submitted),
            "lan_active_session" => lan::active_session(self),
            "lan_status" => lan::status(self, &args),
            "lan_share" => lan::share(self, &args),
            "lan_stop" => lan::stop(self, &args),
            "lan_stop_all" => lan::stop_all(self),
            "remote_cloud_start" => remote::cloud_auth::start(self, &args),
            "remote_cloud_poll" => remote::cloud_auth::poll(self, &args),
            "remote_cloud_cancel" => remote::cloud_auth::cancel(self, &args),
            "remote_cloud_finish" => remote::cloud_auth::finish(self, &args),
            "remote_profiles" => remote::profiles(self),
            "remote_save" => remote::save(self, &args),
            "remote_remove" => remote::remove(self, &args),
            "remote_test" => remote::test(self, &args),
            "remote_list" => remote::list(self, &args),
            "remote_usage" => remote::usage(self, &args),
            "remote_bucket_usage" => remote::bucket_usage(self, &args),
            "remote_mkdir" => remote::mkdir(self, &args),
            "remote_delete" => remote::delete(self, &args),
            "remote_upload" => remote::upload(self, &args),
            "remote_download" => remote::download(self, &args),
            "remote_preview" => remote::preview(self, &args),
            "remote_preview_page" => remote::preview_page(self, &args),
            "remote_preview_close" => remote::preview_close(self, &args),
            "remote_list_close" => remote::list_close(self, &args),
            "remote_transfer" => remote::transfer(self, &args),
            "remote_transfer_report" => remote::transfer_report(self, &args),
            "remote_transfer_retry" => remote::transfer_retry(self, &args),
            "compare_preview" => remote::compare_preview(self, &args),
            "compare_apply" => remote::compare_apply(self, &args),
            "remote_sync_apply" => remote::sync_apply(self, &args),
            "remote_sync_preview" => remote::sync_preview(self, &args),
            "remote_sync_page" => remote::sync_page(self, &args),
            "remote_sync_close" => remote::sync_close(self, &args),
            "operate_check" => {
                let mut a = args.clone();
                a["dry_run"] = json!(true);
                operations::operate(self, &a)
            }
            "plugins_list" => plugins::list(self),
            "plugin_inspect" => plugins::inspect(self, &args),
            "plugin_install" => plugins::install(self, &args),
            "plugin_manage" => plugins::manage(self, &args),
            "plugin_run" => plugins::run(self, &args),
            "bookmark_metadata" => catalog::metadata(&args),
            "packages" => packages::list(self, &args),
            "package_details" => packages::details(&args),
            "agent_projects" => agents::projects(self, &args),
            "agent_copy" => agents::copy(self, &args),
            "agent_usage" => usage::scan(self, &args),
            "mcp_list" => mcp::list(self, &args),
            "mcp_save" => mcp::save(self, &args),
            "local_servers" => agents::servers(self),
            "stop_server" => agents::stop(&args),
            "job_start" => jobs::start(self, &args),
            "jobs" => jobs::list(self, &args),
            "job_cancel" => jobs::cancel(self, &args),
            "job_pause" => jobs::pause(self, &args),
            "job_resume" => jobs::resume(self, &args),
            "tidy_plan" => organize::plan(self, &args),
            "tidy_apply" => organize::apply(self, &args),
            "insights" => organize::insights(self, &args),
            "clean_scan" => clean::scan(self, &args),
            "clean_apply" => clean::apply(self, &args),
            "preview" => preview::get(self, &args),
            "markdown_image" => preview::markdown_image(self, &args),
            "resource_usage" => system::resources(),
            "system_info" => system::info(self, &args),
            "mounts" if args["devices"] == true => devices::volumes(true),
            "mounts" => system::mounts(),
            "device_action" => devices::action(&args),
            "git_status" => process::git(self, &args),
            "desktop_action" => process::desktop(self, &args),
            "clear_cache" => preview::clear_cache(self),
            "directory_stamp" => {
                use std::os::unix::fs::MetadataExt;
                let p = paths::decode(self, str_arg(&args, "path")?)?;
                let m = fs::metadata(p).map_err(err)?;
                Ok(json!({"stamp":format!("{}:{}:{}:{}",m.dev(),m.ino(),m.mtime(),m.mtime_nsec())}))
            }
            "list_directory" => files::list(self, &args),
            "directory_usage" => files::directory_usage(self, &args),
            "checksum_verify" => checksums::verify(self, &args),
            "reveal_info" => {
                let path = paths::decode(self, str_arg(&args, "path")?)?;
                let parent = path.parent().unwrap_or(path.as_path());
                Ok(json!({"parent":paths::encode(parent),"entry":files::entry(&path)?}))
            }
            "file_info" => files::info(self, &args),
            "folder_info" => files::folder_info(self, &args),
            "folder_size" => files::folder_size(self, &args),
            "path_complete" => files::complete(self, &args),
            "search" => files::search(self, &args),
            "read_text" => files::read_text(self, &args),
            "read_theme_image" => files::read_theme_image(self, &args),
            "write_text" => operations::write_text(self, &args),
            "create_text" => {
                let parent = paths::decode(self, str_arg(&args, "directory")?)?;
                let name = str_arg(&args, "name")?;
                paths::check_name(name)?;
                let path = parent.join(name);
                if paths::existing(&path) {
                    return Err("同名文件已存在，请选择其他名称".into());
                }
                operations::write_text(
                    self,
                    &json!({"path":paths::encode(&path),"text":str_arg(&args,"text")?}),
                )
            }
            "create_document" => operations::create_document(self, &args),
            "operate" => operations::operate(self, &args),
            "batch_tools" => batch_tools::run(self, &args),
            "archive_inspect" => archives::inspect(self, &args),
            "archive_compress" => archives::compress(self, &args),
            "archive_extract" => archives::extract(self, &args),
            "create_folder" => operations::create_folder(self, &args),
            "rename_plan" => operations::rename_plan(self, &args),
            "rename_apply" => operations::rename_apply(self, &args),
            "undo" => operations::undo(self, &args),
            "defer_undo" => operations::defer_undo(self, &args),
            "history" => self.history(),
            "list_trash" => trash::list(self),
            "restore_trash" => trash::restore_request(self, &args),
            "trash_batch" => trash::batch(self, &args),
            "empty_trash" => trash::empty(self, &args),
            "catalog_get" => self.catalog_get(&args),
            "catalog_save" => self.catalog_save(&args),
            "bootstrap" => Ok(
                json!({"home":paths::encode(&self.home_dir),"data_dir":paths::encode(&self.data_dir),"version":env!("CARGO_PKG_VERSION"),"platform":"linux","places":files::places(self),"catalog":self.get_value("catalog")?,"settings":self.get_value("settings")?,"session":self.get_value("session")?}),
            ),
            _ => Err(format!("未知操作：{op}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{choose_trash, usable_trash};
    use std::{fs, os::unix::fs::PermissionsExt};

    #[test]
    fn trash_is_unusable_when_an_existing_part_is_group_writable() {
        let root = tempfile::tempdir().unwrap();
        let trash = root.path().join("Trash");
        fs::create_dir_all(trash.join("files")).unwrap();
        fs::set_permissions(trash.join("files"), fs::Permissions::from_mode(0o770)).unwrap();
        assert!(!usable_trash(&trash));
    }

    #[test]
    fn default_trash_falls_back_to_a_user_owned_home_bin() {
        let root = tempfile::tempdir().unwrap();
        let standard = root.path().join("Trash");
        fs::create_dir_all(standard.join("info")).unwrap();
        fs::set_permissions(standard.join("info"), fs::Permissions::from_mode(0o770)).unwrap();
        assert_eq!(
            choose_trash(root.path(), &standard),
            root.path()
                .join(format!(".Trash-{}", unsafe { libc::geteuid() }))
        );
    }
}
