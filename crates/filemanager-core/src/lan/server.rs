use super::*;
use crate::operations::{self, Journal, UndoStep};
use axum::{
    body::Body,
    extract::{ConnectInfo, Request, State as AxumState},
    http::{HeaderValue, Method, StatusCode, header},
    response::Response,
};
use futures_util::StreamExt;
use std::io::Read;
use std::os::fd::AsRawFd;
use std::{io, net::SocketAddr};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Clone)]
pub(super) struct HttpState {
    pub core: Core,
    pub session: Arc<Session>,
}
type HttpResult = std::result::Result<Response, (StatusCode, String)>;
fn failure(code: u16, error: impl std::fmt::Display) -> (StatusCode, String) {
    (StatusCode::from_u16(code).unwrap(), error.to_string())
}
fn response(code: StatusCode, body: impl Into<Body>, kind: &str) -> Response {
    let mut response = Response::new(body.into());
    *response.status_mut() = code;
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_str(kind).unwrap());
    response
}
fn json_response(value: Value) -> Response {
    response(
        StatusCode::OK,
        value.to_string(),
        "application/json; charset=utf-8",
    )
}

pub(super) async fn handle(
    AxumState(state): AxumState<HttpState>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    // Only download forms target a same-origin frame. The sharing page cannot be embedded.
    let policy = if request.method() == Method::POST
        && request.uri().path().starts_with("/api/download/")
    {
        "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
    } else {
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src blob:; frame-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    };
    let mut response = match dispatch(state, remote, request).await {
        Ok(value) => value,
        Err((code, error)) => response(
            code,
            json!({"error":error}).to_string(),
            "application/json; charset=utf-8",
        ),
    };
    for (name, value) in [
        ("cache-control", "no-store"),
        ("referrer-policy", "same-origin"),
        ("x-content-type-options", "nosniff"),
        ("content-security-policy", policy),
    ] {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    response
}

fn bearer_token(request: &Request) -> Option<&str> {
    request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
}

fn form_has_token(body: &[u8], expected: &str) -> bool {
    url::form_urlencoded::parse(body).any(|(key, value)| key == "token" && value == expected)
}

async fn dispatch(state: HttpState, remote: SocketAddr, request: Request) -> HttpResult {
    let s = &state.session;
    if !s.active() {
        return Err(failure(410, "传输已停止或过期，请重新扫码"));
    }
    let allowed = match remote.ip() {
        std::net::IpAddr::V4(ip) => {
            ip.is_private()
                || ip.is_link_local()
                || (ip.is_loopback() && s.address.ip().is_loopback())
        }
        _ => false,
    };
    if !allowed {
        return Err(failure(403, "仅允许局域网设备连接"));
    }
    if request.uri().to_string().len() > 8192 {
        return Err(failure(414, "请求地址过长"));
    }
    if request
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        != Some(s.address.to_string().as_str())
    {
        return Err(failure(403, "传输地址无效，请重新扫码"));
    }
    if let Some(origin) = request.headers().get(header::ORIGIN) {
        if origin.to_str().ok() != Some(format!("http://{}", s.address).as_str()) {
            return Err(failure(403, "请求来源不匹配"));
        }
    }
    let path = request.uri().path();
    if request.method() == Method::GET {
        match path {
            "/" => {
                return Ok(response(
                    StatusCode::OK,
                    include_str!("web/index.html"),
                    "text/html; charset=utf-8",
                ));
            }
            "/app.js" => {
                return Ok(response(
                    StatusCode::OK,
                    include_str!("web/app.js"),
                    "text/javascript; charset=utf-8",
                ));
            }
            "/style.css" => {
                return Ok(response(
                    StatusCode::OK,
                    include_str!("web/style.css"),
                    "text/css; charset=utf-8",
                ));
            }
            "/favicon.ico" => {
                return Ok(response(
                    StatusCode::NO_CONTENT,
                    Body::empty(),
                    "image/x-icon",
                ));
            }
            _ => {}
        }
    }
    if path == "/api/unlock" && request.method() == Method::POST {
        let password = s
            .password
            .clone()
            .ok_or_else(|| failure(403, "请使用电脑上的完整链接或二维码"))?;
        let body = tokio::time::timeout(
            Duration::from_secs(5),
            axum::body::to_bytes(request.into_body(), 256),
        )
        .await
        .map_err(|_| failure(408, "请求超时"))?
        .map_err(|_| failure(400, "密码过长"))?;
        {
            let mut attempts = password.attempts.lock().map_err(|e| failure(500, e))?;
            if attempts.0.elapsed() >= Duration::from_secs(60) {
                *attempts = (Instant::now(), 0);
            }
            if attempts.1 >= 5 {
                return Err(failure(429, "尝试过多，请一分钟后重试"));
            }
            attempts.1 += 1;
        }
        let valid = tokio::task::spawn_blocking(move || {
            pbkdf2::verify(
                pbkdf2::PBKDF2_HMAC_SHA256,
                PASSWORD_ROUNDS,
                password.salt.as_bytes(),
                &body,
                &password.digest,
            )
            .is_ok()
        })
        .await
        .map_err(|e| failure(500, e))?;
        if !valid || !s.active() {
            return Err(failure(403, "密码错误或链接已失效"));
        }
        return Ok(json_response(json!({"token":s.token})));
    }
    // Browser downloads use a form body, keeping the credential out of the URL.
    if request.method() == Method::POST && path.starts_with("/api/download/") {
        let id = path["/api/download/".len()..].to_owned();
        let bearer = bearer_token(&request) == Some(s.token.as_str());
        let body = tokio::time::timeout(
            Duration::from_secs(5),
            axum::body::to_bytes(request.into_body(), 128),
        )
        .await
        .map_err(|_| failure(408, "请求超时"))?
        .map_err(|_| failure(400, "请求无效"))?;
        if !bearer && !form_has_token(&body, &s.token) {
            return Err(failure(403, "下载凭据无效"));
        }
        return download(&state, &id).await;
    }
    if request.method() == Method::POST && path.starts_with("/api/preview/") {
        let id = path["/api/preview/".len()..].to_owned();
        let bearer = bearer_token(&request) == Some(s.token.as_str());
        let body = tokio::time::timeout(
            Duration::from_secs(5),
            axum::body::to_bytes(request.into_body(), 128),
        )
        .await
        .map_err(|_| failure(408, "请求超时"))?
        .map_err(|_| failure(400, "请求无效"))?;
        if !bearer && !form_has_token(&body, &s.token) {
            return Err(failure(403, "预览凭据无效"));
        }
        return office_preview(&state, &id).await;
    }
    let query: HashMap<_, _> =
        url::form_urlencoded::parse(request.uri().query().unwrap_or("").as_bytes())
            .into_owned()
            .collect();
    let bearer = bearer_token(&request);
    let token = if s.password.is_none() && path.starts_with("/api/download/") {
        bearer.or_else(|| query.get("token").map(String::as_str))
    } else {
        bearer
    };
    if token != Some(s.token.as_str()) {
        return Err(failure(403, "二维码无效或已过期，请重新扫码"));
    }
    if path == "/api/prepare-download" && request.method() == Method::POST {
        let permit = s
            .slots
            .clone()
            .try_acquire_owned()
            .map_err(|_| failure(503, "已有文件正在传输或打包，请稍后重试"))?;
        let body = tokio::select! {
            _=s.cancel.cancelled()=>return Err(failure(410,"传输已停止")),
            value=tokio::time::timeout(Duration::from_secs(30),axum::body::to_bytes(request.into_body(),32768))=>value.map_err(|_|failure(408,"请求超时，请重试"))?.map_err(|e|failure(400,e))?,
        };
        let value: Value = serde_json::from_slice(&body).map_err(|e| failure(400, e))?;
        let ids = value["ids"]
            .as_array()
            .ok_or_else(|| failure(400, "缺少所选文件列表"))?
            .iter()
            .map(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| failure(400, "文件标识无效"))
            })
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let session = s.clone();
        let result = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            bundle::prepare(&session, ids)
        })
        .await
        .map_err(|e| failure(500, e))?
        .map_err(|e| failure(409, e))?;
        return Ok(json_response(result));
    }
    if path == "/api/files" && request.method() == Method::GET {
        return Ok(json_response(
            json!({"files":s.shared_files(false).map_err(|e|failure(500,e))?,"expires_at":s.expires_at,"upload_enabled":s.upload_enabled,"max_file_bytes":MAX_FILE}),
        ));
    }
    if request.method() == Method::GET {
        if let Some(id) = path.strip_prefix("/api/download/") {
            return download(&state, id).await;
        }
    }
    if path == "/api/upload" && request.method() == Method::POST {
        if !s.upload_enabled {
            return Err(failure(403, "此链接仅允许下载"));
        }
        let name = query
            .get("name")
            .ok_or_else(|| failure(400, "缺少文件名"))?
            .clone();
        paths::check_name(&name).map_err(|e| failure(400, e))?;
        if name.contains('\\') || name.as_bytes().get(1) == Some(&b':') {
            return Err(failure(400, "文件名包含不允许的字符"));
        }
        return upload(&state, name, request).await;
    }
    Err(failure(404, "找不到传输项目"))
}

async fn upload(state: &HttpState, name: String, request: Request) -> HttpResult {
    let s = state.session.clone();
    let _permit = s
        .slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| failure(503, "已有两个文件正在传输，请稍后重试"))?;
    let expected = request
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok())
        .ok_or_else(|| failure(411, "需要完整文件长度"))?;
    if expected > MAX_FILE {
        return Err(failure(413, "单个文件不能超过 20 GiB"));
    }
    check_destination(&s).map_err(|e| failure(409, e))?;
    let lease = s
        .begin(&name, "upload", expected)
        .map_err(|e| failure(500, e))?;
    let stage = UploadStage::new(&s).map_err(|e| failure(500, e))?;
    let mut output = tokio::fs::File::from_std(stage.file.reopen().map_err(|e| failure(500, e))?);
    let mut body = request.into_body().into_data_stream();
    let mut bytes = 0u64;
    loop {
        let next = tokio::select! {
            _=s.cancel.cancelled()=>return Err(failure(410,"传输已停止")),
            next=tokio::time::timeout(Duration::from_secs(30),body.next())=>next.map_err(|_|failure(408,"接收超时，请重试"))?,
        };
        let Some(chunk) = next else {
            break;
        };
        let chunk = chunk.map_err(|e| failure(400, e))?;
        bytes = bytes
            .checked_add(chunk.len() as u64)
            .ok_or_else(|| failure(413, "文件过大"))?;
        if bytes > expected {
            return Err(failure(400, "文件长度与声明不一致"));
        }
        output
            .write_all(&chunk)
            .await
            .map_err(|e| failure(500, e))?;
        lease.progress(bytes);
    }
    if bytes != expected {
        return Err(failure(400, "文件内容不完整，未保存"));
    }
    output.sync_all().await.map_err(|e| failure(500, e))?;
    drop(output);
    let path =
        publish_upload(&state.core, &s, stage.file.path(), &name).map_err(|e| failure(409, e))?;
    lease.finish(Some(&path));
    Ok(json_response(
        json!({"name":path.file_name().unwrap().to_string_lossy(),"size":bytes}),
    ))
}

fn is_office(path: &std::path::Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "odt" | "ods" | "odp"
    )
}

async fn office_preview(state: &HttpState, id: &str) -> HttpResult {
    const MAX_PREVIEW: u64 = 64 * 1024 * 1024;
    let s = state.session.clone();
    let shared = s.shared_file(id).map_err(|e| failure(404, e))?;
    if shared.folder.is_some() || !is_office(&shared.path) {
        return Err(failure(415, "暂不支持预览此格式，请下载后查看"));
    }
    let (source, current) = open_file(&shared.path).map_err(|e| failure(409, e))?;
    if !unchanged(&current, &shared.metadata) {
        return Err(failure(409, "文件已改变，请在电脑上重新添加此文件"));
    }
    if current.len() > MAX_PREVIEW {
        return Err(failure(413, "文件超过 64 MiB 预览限制，请下载后查看"));
    }
    if shared.revoke.is_cancelled() {
        return Err(failure(404, "文件已停止共享"));
    }
    let permit = s
        .slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| failure(503, "已有文件正在传输或预览，请稍后重试"))?;
    let core = state.core.clone();
    let extension = shared
        .path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("docx")
        .to_ascii_lowercase();
    let original_path = shared.path.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<Vec<u8>> {
        let _permit = permit;
        let _gate = core.preview_gate.lock().map_err(err)?;
        let directory = tempfile::Builder::new()
            .prefix("filemanager-lan-preview-")
            .tempdir()
            .map_err(err)?;
        let source_path = directory.path().join(format!("source.{extension}"));
        let mut copy = fs::File::create(&source_path).map_err(err)?;
        let copied = io::copy(&mut source.take(MAX_PREVIEW + 1), &mut copy).map_err(err)?;
        if copied > MAX_PREVIEW {
            return Err("文件超过 64 MiB 预览限制，请下载后查看".into());
        }
        copy.sync_all().map_err(err)?;
        let (_, after) = open_file(&original_path)?;
        if !unchanged(&current, &after) {
            return Err("文件在预览期间发生变化，请重试".into());
        }
        let pdf = crate::preview::office_pdf(&source_path, directory.path())?;
        if fs::metadata(&pdf).map_err(err)?.len() > MAX_PREVIEW {
            return Err("转换后的文档超过 64 MiB 预览限制，请下载后查看".into());
        }
        let output = directory.path().join("preview.jpg");
        crate::preview::pdf_page(&pdf, &output, 1, "1400")?;
        fs::read(output).map_err(err)
    })
    .await
    .map_err(|e| failure(500, e))?
    .map_err(|e| failure(422, e))?;
    if !s.active() || shared.revoke.is_cancelled() {
        return Err(failure(410, "传输已停止"));
    }
    Ok(response(StatusCode::OK, result, "image/jpeg"))
}

struct UploadStage {
    // Fields drop in declaration order: remove the owned temporary name before
    // closing the directory descriptor used to anchor cleanup after a rename.
    file: tempfile::NamedTempFile,
    _directory: fs::File,
}
impl UploadStage {
    fn new(s: &Session) -> Result<Self> {
        let directory = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(&s.destination)
            .map_err(err)?;
        let meta = directory.metadata().map_err(err)?;
        if meta.dev() != s.destination_meta.dev() || meta.ino() != s.destination_meta.ino() {
            return Err("接收目录已被替换".into());
        }
        let pinned = PathBuf::from(format!("/proc/self/fd/{}", directory.as_raw_fd()));
        let file = tempfile::Builder::new()
            .prefix(".filemanager-lan-")
            .tempfile_in(pinned)
            .map_err(err)?;
        Ok(Self {
            file,
            _directory: directory,
        })
    }
}

fn check_destination(s: &Session) -> Result<()> {
    let current = fs::symlink_metadata(&s.destination).map_err(err)?;
    if !current.is_dir()
        || current.dev() != s.destination_meta.dev()
        || current.ino() != s.destination_meta.ino()
    {
        return Err("接收目录已被移动或替换，请重新开始传输".into());
    }
    Ok(())
}
fn publish_upload(core: &Core, s: &Session, stage: &Path, name: &str) -> Result<PathBuf> {
    let _mutation = core.mutation.lock().map_err(err)?;
    if !s.active() {
        return Err("传输已停止，未保存接收内容".into());
    }
    check_destination(s)?;
    let target = paths::unique(&s.destination.join(name));
    let journal = Journal::begin(core, "局域网接收文件")?;
    let steps = vec![UndoStep::Remove {
        path: paths::encode(&target),
        fallback: None,
        fingerprint: operations::fingerprint(stage)?,
    }];
    journal.record(&steps)?;
    let gate = s.publication.lock().map_err(err)?;
    let valid = if s.active() {
        check_destination(s)
    } else {
        Err("传输已停止，未保存接收内容".into())
    };
    if let Err(error) = valid {
        drop(gate);
        journal.finish(Vec::new())?;
        return Err(error);
    }
    operations::rename_noreplace(stage, &target).map_err(err)?;
    drop(gate);
    journal.finish(steps)?;
    Ok(target)
}

async fn download(state: &HttpState, id: &str) -> HttpResult {
    let s = state.session.clone();
    let permit = s
        .slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| failure(503, "已有两个文件正在传输，请稍后重试"))?;
    let packaged;
    let (id, permit) = if s.shared_file(id).is_ok_and(|file| file.folder.is_some()) {
        let session = s.clone();
        let source = id.to_owned();
        let (result, permit) =
            tokio::task::spawn_blocking(move || (bundle::prepare(&session, vec![source]), permit))
                .await
                .map_err(|e| failure(500, e))?;
        packaged = result.map_err(|e| failure(409, e))?;
        (
            packaged["id"]
                .as_str()
                .ok_or_else(|| failure(500, "打包失败"))?,
            permit,
        )
    } else {
        (id, permit)
    };
    let prepared = s
        .prepared
        .lock()
        .map_err(|e| failure(500, e))?
        .get(id)
        .map(|item| {
            if Arc::strong_count(&item.directory) > 1 {
                return Err(failure(409, "压缩包正在下载"));
            }
            Ok((item.file.clone(), item.directory.clone()))
        })
        .transpose()?;
    let (shared, temporary) = if let Some((file, directory)) = prepared {
        (
            file,
            Some(PreparedDownload {
                session: s.clone(),
                id: id.to_owned(),
                _directory: directory,
            }),
        )
    } else {
        (s.shared_file(id).map_err(|e| failure(404, e))?, None)
    };
    let (file, current) = open_file(&shared.path).map_err(|e| failure(409, e))?;
    if !unchanged(&current, &shared.metadata) {
        return Err(failure(409, "文件已改变，请在电脑上重新添加此文件"));
    }
    let revoke = shared.revoke.clone();
    if revoke.is_cancelled() {
        return Err(failure(404, "文件已停止共享"));
    }
    let size = current.len();
    let name = shared.name.clone();
    let lease = s
        .begin(&name, "download", size)
        .map_err(|e| failure(500, e))?;
    if size == 0 {
        lease.finish(None);
    }
    let stream = futures_util::stream::unfold(
        (
            tokio::fs::File::from_std(file),
            lease,
            0u64,
            permit,
            temporary,
        ),
        move |(mut file, lease, mut bytes, permit, temporary)| {
            let current = current.clone();
            let revoke = revoke.clone();
            async move {
                if bytes >= size {
                    return None;
                }
                if !lease.session.active() {
                    return Some((
                        Err(io::Error::other("传输已停止")),
                        (file, lease, size, permit, temporary),
                    ));
                }
                let mut buffer = vec![0; ((size - bytes).min(256 * 1024)) as usize];
                let read = tokio::select! {
                    biased;
                    _=revoke.cancelled()=>Err(io::Error::other("文件已停止共享")),
                    _=lease.session.cancel.cancelled()=>Err(io::Error::other("传输已停止")),
                    value=file.read(&mut buffer)=>value,
                };
                match read {
                    Ok(0) => Some((
                        Err(io::Error::new(
                            io::ErrorKind::UnexpectedEof,
                            "待发送文件已变短",
                        )),
                        (file, lease, size, permit, temporary),
                    )),
                    Ok(count) => {
                        bytes += count as u64;
                        buffer.truncate(count);
                        lease.progress(bytes);
                        if bytes == size {
                            match file.metadata().await {
                                Ok(after) if unchanged(&current, &after) => {
                                    lease.finish(None);
                                }
                                _ => {
                                    lease.fail("发送期间文件发生变化");
                                    return Some((
                                        Err(io::Error::other("发送期间文件发生变化")),
                                        (file, lease, size, permit, temporary),
                                    ));
                                }
                            }
                        }
                        Some((Ok(buffer), (file, lease, bytes, permit, temporary)))
                    }
                    Err(error) => {
                        lease.fail(&error.to_string());
                        Some((Err(error), (file, lease, size, permit, temporary)))
                    }
                }
            }
        },
    );
    let mut result = response(
        StatusCode::OK,
        Body::from_stream(stream),
        "application/octet-stream",
    );
    result.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&size.to_string()).unwrap(),
    );
    result.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"download\"; filename*=UTF-8''{}",
            paths::percent_encode(name.as_bytes())
        ))
        .map_err(|e| failure(500, e))?,
    );
    Ok(result)
}

struct PreparedDownload {
    session: Arc<Session>,
    id: String,
    _directory: Arc<tempfile::TempDir>,
}
impl Drop for PreparedDownload {
    fn drop(&mut self) {
        if let Ok(mut cache) = self.session.prepared.lock() {
            cache.remove(&self.id);
        }
    }
}
