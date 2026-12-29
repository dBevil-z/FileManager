use super::{read_preview, valid_path};
use crate::{Core, Result, archives, err, files, jobs, paths, preview as render, str_arg};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    fs::{self, File},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::{Arc, atomic::Ordering},
};
use tempfile::TempDir;

const UNSUPPORTED: &str = "暂不支持预览此格式，请下载后查看。";
const PDF_ERROR: &str = "无法生成文档预览，请检查文件和 Poppler 工具。";

struct Session {
    token: String,
    dir: Arc<TempDir>,
    job: Arc<jobs::Job>,
    pages: u64,
    media: Option<String>,
}
#[derive(Default)]
pub(super) struct Previews {
    sessions: VecDeque<Session>,
    closed: bool,
}

impl Session {
    fn retained(&self) -> bool {
        self.pages > 1 || self.media.is_some()
    }

    fn cancel(&self, core: &Core) {
        self.job.cancelled.store(true, Ordering::Relaxed);
        if let Some(id) = &self.media {
            core.media
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(id);
        }
    }
}

impl Core {
    // Tauri may exit without running destructors, including during a pending transfer.
    pub fn close_remote_previews(&self) {
        let sessions = {
            let mut previews = self
                .remote
                .previews
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            previews.closed = true;
            std::mem::take(&mut previews.sessions)
        };
        for session in &sessions {
            session.cancel(self);
        }
        // Let process::run reap the converter group without waiting for local previews or network I/O.
        let _converter = self.remote.preview_converter.lock();
        for session in sessions {
            let _ = fs::remove_dir_all(session.dir.path());
        }
    }
}

pub(crate) fn close(core: &Core, args: &Value) -> Result<Value> {
    let token = str_arg(args, "token")?;
    let mut previews = core.remote.previews.lock().map_err(err)?;
    if let Some(i) = previews.sessions.iter().position(|s| s.token == token) {
        let session = &previews.sessions[i];
        session.cancel(core);
        if session.retained() {
            previews.sessions.remove(i);
        }
    }
    Ok(json!({"ok":true}))
}

fn pdf_image(dir: &Path, page: u64) -> Result<String> {
    let output = dir.join("page.jpg");
    render::pdf_page(&dir.join("source.pdf"), &output, page, "1600").map_err(|_| PDF_ERROR)?;
    let image = render::inline_image(&output).map_err(|_| PDF_ERROR.to_owned());
    let _ = fs::remove_file(output);
    image
}

pub(crate) fn page(core: &Core, args: &Value) -> Result<Value> {
    let token = str_arg(args, "token")?;
    let page = args["page"].as_u64().unwrap_or(0);
    let _gate = core.preview_gate.lock().map_err(err)?;
    let _converter = core.remote.preview_converter.lock().map_err(err)?;
    let previews = core.remote.previews.lock().map_err(err)?;
    let session = previews
        .sessions
        .iter()
        .find(|s| s.token == token && (1..=s.pages).contains(&page))
        .ok_or("预览已过期，请重新打开")?;
    let dir = session.dir.clone();
    let job = session.job.clone();
    drop(previews);
    jobs::with_job(job, || Ok(json!({"inline": pdf_image(dir.path(), page)?})))
}

pub(crate) fn preview(core: &Core, args: &Value) -> Result<Value> {
    let path = str_arg(args, "path")?;
    valid_path(path, false)?;
    let token = match args.get("token") {
        Some(_) => uuid::Uuid::parse_str(str_arg(args, "token")?).map_err(err)?,
        None => uuid::Uuid::new_v4(),
    }
    .to_string();
    let job = Arc::new(jobs::Job::default());
    let dir = {
        let mut previews = core.remote.previews.lock().map_err(err)?;
        if previews.closed {
            return Err("预览已过期，请重新打开".into());
        }
        let sessions = &mut previews.sessions;
        if sessions.iter().any(|s| s.token == token) {
            return Err("预览请求重复".into());
        }
        if sessions.len() >= 4 {
            let i = sessions
                .iter()
                .position(Session::retained)
                .ok_or("正在处理其他预览，请稍后重试。")?;
            sessions.remove(i).unwrap().cancel(core);
        }
        let dir = Arc::new(
            tempfile::Builder::new()
                .permissions(fs::Permissions::from_mode(0o700))
                .tempdir()
                .map_err(err)?,
        );
        sessions.push_back(Session {
            token: token.clone(),
            dir: dir.clone(),
            job: job.clone(),
            pages: 0,
            media: None,
        });
        dir
    };
    let mut media = None;
    let result = jobs::with_job(job, || generate(core, args, path, dir.path(), &mut media));
    let mut previews = core.remote.previews.lock().map_err(err)?;
    let sessions = &mut previews.sessions;
    let i = sessions
        .iter()
        .position(|s| s.token == token)
        .ok_or("预览已过期，请重新打开")?;
    let mut session = sessions.remove(i).unwrap();
    if session.job.cancelled.load(Ordering::Relaxed) {
        return Err("远程传输已取消".into());
    }
    let mut data = result?;
    session.pages = data["metadata"]["Pages"].as_u64().unwrap_or(0);
    if let Some(source) = media {
        let id = render::register(core, source)?;
        data["media"] = json!(id);
        session.media = Some(id);
    }
    if session.retained() {
        data["token"] = json!(token);
        sessions.push_back(session);
    }
    Ok(data)
}

fn generate(
    core: &Core,
    args: &Value,
    path: &str,
    dir: &Path,
    media: &mut Option<PathBuf>,
) -> Result<Value> {
    let extension = Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let kind = match extension.as_str() {
        "csv" | "tsv" => "text",
        _ => files::kind(Path::new(path), false),
    };
    let text = matches!(kind, "text" | "code" | "markdown" | "file");
    if kind == "installer"
        || (kind == "archive" && !matches!(extension.as_str(), "zip" | "7z" | "tar" | "tgz" | "gz"))
    {
        return Err(UNSUPPORTED.into());
    }
    // Neither remote filenames nor preview content enter the persistent local cache.
    let suffix = if text {
        "txt"
    } else if path.to_ascii_lowercase().ends_with(".tar.gz") {
        "tar.gz"
    } else {
        &extension
    };
    let source = dir.join(format!("source.{suffix}"));
    let size = read_preview(
        core,
        args,
        path,
        &mut File::create_new(&source).map_err(err)?,
        text,
    )?;
    if text {
        let mut bytes = fs::read(&source).map_err(err)?;
        let truncated = bytes.len() > 64 * 1024;
        bytes.truncate(64 * 1024);
        let content = match std::str::from_utf8(&bytes) {
            Ok(s) => s,
            Err(e) if truncated && e.error_len().is_none() => {
                std::str::from_utf8(&bytes[..e.valid_up_to()]).map_err(err)?
            }
            Err(_) => return Err(UNSUPPORTED.into()),
        };
        if content.contains('\0') {
            return Err(UNSUPPORTED.into());
        }
        return Ok(
            json!({"kind":kind, "text":{"text":content}, "warning":truncated.then_some("仅预览前 64 KiB，完整内容请下载查看。")}),
        );
    }
    if size == 0 {
        return Err("文件为空".into());
    }
    if matches!(kind, "video" | "audio") {
        *media = Some(source);
        return Ok(json!({"kind":kind, "bytes":size}));
    }
    let _gate = core.preview_gate.lock().map_err(err)?;
    let _converter = (!matches!(kind, "image" | "archive"))
        .then(|| core.remote.preview_converter.lock())
        .transpose()
        .map_err(err)?;
    jobs::checkpoint()?;
    let _reclaim = render::Reclaim;
    if kind == "archive" {
        let archive = archives::inspect(
            core,
            &json!({"path": paths::encode(&source), "preview":true}),
        )
        .map_err(|_| "无法读取压缩包目录，请下载后查看。")?;
        let warning = if archive["preview_limited"] == true {
            Some("已达到 64 MiB 解压预览上限，仅显示已读取的目录项。")
        } else {
            (archive["has_more"] == true).then_some("仅显示压缩包的前 200 项。")
        };
        return Ok(json!({"kind":kind, "items":archive["items"], "warning":warning}));
    }
    let output = dir.join("image.jpg");
    if matches!(extension.as_str(), "pages" | "numbers" | "key") {
        render::iwork_preview(&source, &output).map_err(|_| UNSUPPORTED)?;
    } else if kind == "image" {
        if extension == "svg" {
            render::svg_preview(&source, &output)
        } else {
            render::image_preview(&source, &output, false)
        }
        .map_err(|_| "无法解码图片，请下载后查看。")?;
    } else {
        let pdf = if kind == "pdf" {
            source
        } else {
            let pdf = render::office_pdf(&source, dir)
                .map_err(|_| "无法转换文档，请检查文件和 LibreOffice。")?;
            fs::remove_file(&source).map_err(err)?;
            pdf
        };
        jobs::checkpoint()?;
        let pages = render::pdf_metadata(&pdf)["Pages"]
            .as_str()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(1)
            .clamp(1, 100000);
        jobs::checkpoint()?;
        let image = pdf_image(dir, 1)?;
        return Ok(json!({"kind":"pdf", "inline":image, "metadata":{"Pages":pages}}));
    }
    Ok(json!({"kind":"image", "inline":render::inline_image(&output)?}))
}
