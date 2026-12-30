use super::{
    CHUNK, Listing, MAX_ENTRIES, MAX_LIST_BYTES, ReadMode, TIMEOUT, check_cancel, check_size,
    cleanup_message, deadline,
    pagination::{self, Step},
    parent,
    profile::{Config, Provider, Secret},
    progress, source_unchanged, tls_config, valid_name,
};
use crate::{Result, err};
use http::Method;
use percent_encoding::percent_decode_str;
use remote_http::{Body, RequestBuilder, Response};
use serde::Deserialize;
use std::{
    fs::{File, Metadata},
    io::{Read, Write},
    sync::OnceLock,
};
use url::Url;

pub(super) const ADDRESS: &str =
    "请填写完整的 HTTPS WebDAV 地址，勿含凭据或查询参数。本机可用 http://127.0.0.1。";
const FAILED: &str = "WebDAV 请求失败，请检查地址、证书和服务状态";
const INVALID: &str = "WebDAV 响应无效，请检查服务路径和文件信息";
const CONFLICT: &str = "远程已有同名项目，未覆盖";
const PROPERTIES: &str = r#"<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>"#;
const MAX_XML: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct Multistatus {
    response: Vec<Resource>,
}
#[derive(Deserialize)]
struct Resource {
    href: String,
    #[serde(default)]
    propstat: Vec<Propstat>,
}
#[derive(Deserialize)]
struct Propstat {
    status: String,
    prop: Properties,
}
#[derive(Deserialize)]
struct Properties {
    resourcetype: Option<ResourceType>,
    getcontentlength: Option<String>,
    getlastmodified: Option<String>,
    getetag: Option<String>,
}
#[derive(Deserialize)]
struct ResourceType {
    collection: Option<()>,
}

// If-Match must name one version, never a list, wildcard or weak validator.
fn strong_etag(tag: &str) -> bool {
    tag.strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .is_some_and(|s| s.bytes().all(|b| matches!(b, 0x21 | 0x23..=0x7e)))
}

impl Properties {
    fn is_dir(&self) -> bool {
        self.resourcetype
            .as_ref()
            .is_some_and(|t| t.collection.is_some())
    }
    fn size(&self) -> Option<u64> {
        self.getcontentlength.as_deref()?.parse().ok()
    }
    fn etag(&self) -> Option<&str> {
        self.getetag.as_deref().filter(|s| strong_etag(s))
    }
    fn modified(&self) -> Option<i64> {
        chrono::DateTime::parse_from_rfc2822(self.getlastmodified.as_deref()?)
            .ok()
            .map(|date| date.timestamp_millis())
    }
}

// Compare decoded components, never follow a server-supplied href as a request URL.
fn segments(url: &Url) -> Option<Vec<String>> {
    let body = url.path().strip_prefix('/')?;
    if body.is_empty() {
        return Some(Vec::new());
    }
    body.strip_suffix('/')
        .unwrap_or(body)
        .split('/')
        .map(|s| {
            let part = percent_decode_str(s).decode_utf8().ok()?;
            (valid_name(&part) && !part.contains('\\')).then(|| part.into_owned())
        })
        .collect()
}

pub(super) fn check_path(url: &Url, root: &str) -> Result<()> {
    if segments(url).is_none() || root.contains('\\') {
        return Err(ADDRESS.into());
    }
    Ok(())
}

fn status_error(response: &Response) -> String {
    match response.status().as_u16() {
        300..=399 => "WebDAV 不跟随重定向，请填写最终地址或在网关开启本机代理",
        401 | 403 => "WebDAV 拒绝访问，请检查账号、应用密码和读写权限",
        404 => "远程文件、目录或 Bucket 不存在",
        409 | 412 => "远程文件已存在或已更改，未覆盖",
        _ => FAILED,
    }
    .into()
}

pub(super) struct Client {
    client: remote_http::Client,
    base: Url,
    user: String,
    secret: Secret,
}

impl Client {
    pub fn connect(config: &Config, secret: &Secret) -> Result<Self> {
        let Provider::Webdav { user, .. } = &config.provider else {
            return Err("远程连接参数无效".into());
        };
        static HTTP: OnceLock<remote_http::Client> = OnceLock::new();
        let client = if let Some(client) = HTTP.get() {
            client
        } else {
            // Bound individual reads and writes below so a large PUT can take longer than TIMEOUT.
            let client = remote_http::Client::builder()
                .tls_backend_preconfigured(tls_config()?)
                .redirect(remote_http::redirect::Policy::none())
                .connect_timeout(TIMEOUT)
                .no_proxy()
                .build()
                .map_err(|_| FAILED)?;
            HTTP.get_or_init(|| client)
        };
        let mut base = config.origin()?;
        if !config.root.is_empty() {
            base.path_segments_mut()
                .map_err(|_| ADDRESS)?
                .pop_if_empty()
                .extend(config.root.split('/'));
        }
        Ok(Self {
            client: client.clone(),
            base,
            user: user.clone(),
            secret: secret.clone(),
        })
    }

    fn url(&self, path: &str) -> Result<Url> {
        if path.contains('\\') {
            return Err("远程连接参数无效".into());
        }
        let mut url = self.base.clone();
        url.path_segments_mut()
            .map_err(|_| ADDRESS)?
            .pop_if_empty()
            .extend(path.split('/'));
        Ok(url)
    }

    fn request(&self, method: &str, path: &str) -> Result<RequestBuilder> {
        Ok(self
            .client
            .request(
                Method::from_bytes(method.as_bytes()).map_err(err)?,
                self.url(path)?,
            )
            .basic_auth(&self.user, Some(&self.secret.value)))
    }

    async fn properties(
        &self,
        path: &str,
        mut children: Option<&mut Vec<Step>>,
    ) -> Result<Option<Properties>> {
        let target = self.url(path)?;
        let base = segments(&target).ok_or(INVALID)?;
        let mut response = self
            .request("PROPFIND", path)?
            .header("Depth", if children.is_some() { "1" } else { "0" })
            .header("Content-Type", "application/xml; charset=utf-8")
            .body(PROPERTIES)
            .send()
            .await
            .map_err(|_| FAILED)?;
        match response.status().as_u16() {
            404 => return Ok(None),
            207 => (),
            _ => return Err(status_error(&response)),
        }
        let mut xml = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
            check_cancel()?;
            if xml.len() + chunk.len() > MAX_XML {
                return Err("远程目录超出扫描范围".into());
            }
            xml.extend_from_slice(&chunk);
        }
        let data: Multistatus = quick_xml::de::from_reader(xml.as_slice()).map_err(|_| INVALID)?;
        if data.response.len() > MAX_ENTRIES + 1 {
            return Err("远程目录超出扫描范围".into());
        }
        let mut this = None;
        let mut bytes = 0;
        for item in data.response {
            check_cancel()?;
            let href = target.join(&item.href).map_err(|_| INVALID)?;
            if href.origin() != target.origin()
                || href.query().is_some()
                || href.fragment().is_some()
                || !href.username().is_empty()
                || href.password().is_some()
            {
                return Err(INVALID.into());
            }
            let parts = segments(&href).ok_or(INVALID)?;
            let props = item
                .propstat
                .into_iter()
                .find(|p| {
                    p.status.split_whitespace().nth(1) == Some("200")
                        && p.prop.resourcetype.is_some()
                })
                .map(|p| p.prop);
            if parts == base {
                if this.is_some() {
                    return Err(INVALID.into());
                }
                this = Some(props.ok_or(INVALID)?);
                continue;
            }
            let Some([name]) = parts.strip_prefix(base.as_slice()) else {
                return Err(INVALID.into());
            };
            let output = children.as_deref_mut().ok_or(INVALID)?;
            bytes += path.len() + name.len() * 2;
            if bytes > MAX_LIST_BYTES {
                return Err("远程目录超出扫描范围".into());
            }
            output.push(match props {
                Some(p) => pagination::entry(path, name, p.is_dir(), p.size(), p.modified()),
                None => Step::Skipped,
            });
        }
        this.map(Some).ok_or_else(|| INVALID.into())
    }

    pub async fn reader(&self, dir: &str) -> Result<std::vec::IntoIter<Step>> {
        let mut items = Vec::new();
        let props = deadline(self.properties(dir, Some(&mut items))).await?;
        if !props.is_some_and(|p| p.is_dir()) {
            return Err("远程目录读取失败，请刷新重试".into());
        }
        Ok(items.into_iter())
    }

    pub async fn list(&self, dir: &str, limit: usize) -> Result<Listing> {
        let items = self.reader(dir).await?;
        let mut listing = Listing {
            truncated: items.len() > limit,
            ..Listing::default()
        };
        for item in items.take(limit) {
            match item {
                Step::Entry(e) => listing.retain_entry(e),
                Step::Skipped => listing.skipped += 1,
            }
        }
        Ok(listing)
    }

    pub async fn mkdir(&self, path: &str) -> Result<()> {
        let reply = self
            .request("MKCOL", path)?
            .timeout(TIMEOUT)
            .send()
            .await
            .map_err(|_| FAILED)?;
        match reply.status().as_u16() {
            201 => Ok(()),
            405 => Err(CONFLICT.into()),
            _ => Err(status_error(&reply)),
        }
    }

    pub async fn ensure_dir(&self, path: &str) -> Result<()> {
        match deadline(self.properties(path, None)).await? {
            Some(props) if props.is_dir() => Ok(()),
            Some(_) => Err("远程已有同名文件，不能创建文件夹".into()),
            None => self.mkdir(path).await,
        }
    }

    pub async fn upload(&self, path: &str, file: &mut File, meta: &Metadata) -> Result<u64> {
        let destination = self.url(path)?;
        if deadline(self.properties(path, None)).await?.is_some() {
            return Err(CONFLICT.into());
        }
        let temp = format!("{}.filemanager-{}", parent(path), uuid::Uuid::new_v4());
        let mut put_tag = None;
        let result = async {
            let (tx, rx) = tokio::sync::mpsc::channel::<Vec<u8>>(1);
            let stream = futures_util::stream::unfold(rx, |mut rx| async move {
                rx.recv()
                    .await
                    .map(|buf| (Ok::<_, std::io::Error>(buf), rx))
            });
            let send = self
                .request("PUT", &temp)?
                .header("If-None-Match", "*")
                .header("Content-Length", meta.len())
                .body(Body::wrap_stream(stream))
                .send();
            tokio::pin!(send);
            let mut sent = 0;
            while sent < meta.len() {
                check_cancel()?;
                let mut buf = vec![0; (meta.len() - sent).min(CHUNK as u64) as usize];
                file.read_exact(&mut buf).map_err(err)?;
                let size = buf.len() as u64;
                tokio::select! {
                    reply = &mut send => return Err(status_error(&reply.map_err(|_| FAILED)?)),
                    pushed = tx.send_timeout(buf, TIMEOUT) => pushed.map_err(|_| FAILED)?,
                }
                sent += size;
                progress(path, sent, meta.len());
            }
            drop(tx);
            let reply = deadline(async { send.await.map_err(|_| FAILED.into()) }).await?;
            if !matches!(reply.status().as_u16(), 200 | 201 | 204) {
                return Err(status_error(&reply));
            }
            put_tag = reply
                .headers()
                .get(http::header::ETAG)
                .and_then(|v| v.to_str().ok())
                .filter(|tag| strong_etag(tag))
                .map(str::to_owned);
            check_cancel()?;
            let staged = deadline(self.properties(&temp, None)).await?;
            let Some(uploaded) = staged.filter(|p| !p.is_dir()) else {
                put_tag = None;
                return Err(INVALID.into());
            };
            if let (Some(original), Some(current)) =
                (put_tag.as_deref(), uploaded.getetag.as_deref())
                && !current.is_empty()
                && current != original
            {
                put_tag = None;
                return Err("远程文件已存在或已更改，未覆盖".into());
            }
            check_size(uploaded.size().ok_or(INVALID)?, sent)?;
            source_unchanged(file, meta, sent)?;
            if deadline(self.properties(path, None)).await?.is_some() {
                return Err(CONFLICT.into());
            }
            check_cancel()?;
            let mut commit = self
                .request("MOVE", &temp)?
                .header("Destination", destination.as_str())
                .header("Overwrite", "F");
            if let Some(tag) = put_tag.as_deref().or_else(|| uploaded.etag()) {
                commit = commit.header("If-Match", tag);
            }
            let reply = commit.timeout(TIMEOUT).send().await.map_err(|_| FAILED)?;
            if !matches!(reply.status().as_u16(), 201 | 204) {
                return Err(status_error(&reply));
            }
            Ok(sent)
        }
        .await;
        match result {
            Ok(count) => Ok(count),
            Err(error) => Err(cleanup_message(
                error,
                self.cleanup(&temp, put_tag.as_deref()).await,
            )),
        }
    }

    async fn cleanup(&self, temp: &str, put_tag: Option<&str>) -> Result<()> {
        // A later PROPFIND can describe a replacement. Only PUT proves which version we wrote.
        let tag = put_tag.ok_or(INVALID)?;
        let response = self
            .request("DELETE", temp)?
            .header("If-Match", tag)
            .timeout(TIMEOUT)
            .send()
            .await
            .map_err(|_| FAILED)?;
        if matches!(response.status().as_u16(), 200 | 204 | 404) {
            Ok(())
        } else {
            Err(status_error(&response))
        }
    }

    pub async fn download(&self, path: &str, file: &mut File, mode: ReadMode) -> Result<u64> {
        let meta = deadline(self.properties(path, None))
            .await?
            .filter(|p| !p.is_dir())
            .ok_or("只能下载普通文件")?;
        let size = meta.size().ok_or(INVALID)?;
        let prefix = mode.prefix(size)?;
        progress(path, 0, size);
        let mut get = self.request("GET", path)?;
        if let Some(tag) = meta.etag() {
            get = get.header("If-Match", tag);
        }
        if let Some(n) = prefix {
            get = get.header("Range", format!("bytes=0-{}", n - 1));
        }
        let response = deadline(async { get.send().await.map_err(|_| FAILED.into()) }).await?;
        if !response.status().is_success() {
            return Err(status_error(&response));
        }
        receive(response, path, file, size, prefix, FAILED).await
    }
}

pub(super) async fn receive(
    mut response: Response,
    path: &str,
    file: &mut File,
    size: u64,
    prefix: Option<u64>,
    failed: &str,
) -> Result<u64> {
    match response.status().as_u16() {
        200 if response.content_length().is_none_or(|n| n == size) => (),
        206 if prefix.is_some_and(|n| {
            response.content_length().is_none_or(|len| len == n)
                && response
                    .headers()
                    .get("Content-Range")
                    .is_some_and(|v| v == format!("bytes 0-{}/{size}", n - 1).as_str())
        }) =>
        {
            ()
        }
        _ => return Err(failed.into()),
    }
    let mut received = 0;
    loop {
        check_cancel()?;
        let Some(chunk) =
            deadline(async { response.chunk().await.map_err(|_| failed.to_owned()) }).await?
        else {
            break;
        };
        if let Some(limit) = prefix
            && chunk.len() as u64 >= limit - received
        {
            file.write_all(&chunk[..(limit - received) as usize])
                .map_err(err)?;
            return Ok(limit);
        }
        received += chunk.len() as u64;
        if received > size {
            return Err("远程文件已更改，请重试".into());
        }
        file.write_all(&chunk).map_err(err)?;
        progress(path, received, size);
    }
    check_size(received, prefix.unwrap_or(size))?;
    Ok(received)
}
