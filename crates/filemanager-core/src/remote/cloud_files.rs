//! Read-only Alipan and Baidu OpenAPI access. Signed URLs never cross the IPC boundary.
use super::{
    Listing, MAX_ENTRIES, MAX_LIST_BYTES, ReadMode, TIMEOUT, check_cancel,
    cloud_auth::{FAILED, fetch},
    deadline, name,
    object::http_base,
    pagination::{self, Step},
    parent,
    profile::{Config, Provider, Secret},
    progress, valid_path, webdav,
};
use crate::Result;
use remote_http::RequestBuilder;
use serde_json::{Value, json};
use std::{collections::HashMap, fs::File, sync::Arc};
use url::Url;
use zeroize::Zeroizing;

const INVALID: &str = "远程目录读取失败，请刷新重试";
const CHANGED: &str = "远程文件已更改，请重试";
const OVERFLOW: &str = "远程目录超出扫描范围";
const ALIPAN_LIMIT: usize = 100;
const BAIDU_LIMIT: usize = 1000;
const USER_AGENT: &str = concat!("FileManager/", env!("CARGO_PKG_VERSION"));

#[derive(Clone)]
struct Api {
    http: remote_http::Client,
    endpoint: Url,
    token: Zeroizing<String>,
    drive_id: Option<String>,
}

pub(super) struct Client {
    api: Arc<Api>,
    // Baidu filemetas needs an fs_id, not a path. Reuse pages across a batch.
    baidu_index: Option<Reader>,
}

pub(super) struct Reader {
    api: Arc<Api>,
    dir: String,
    parent_id: String,
    marker: String,
    count: usize,
    bytes: usize,
    names: HashMap<String, u64>,
    done: bool,
    pending: std::vec::IntoIter<Step>,
}

fn text(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 8192)
        .ok_or_else(|| INVALID.into())
}

async fn metadata(request: RequestBuilder) -> Result<Value> {
    check_cancel()?;
    let request = request.timeout(TIMEOUT);
    let bytes = fetch(request, 8 * 1024 * 1024, false).await?;
    serde_json::from_slice(&bytes).map_err(|_| INVALID.into())
}

impl Api {
    async fn alipan(&self, method: &str, body: Value) -> Result<Value> {
        let url = self
            .endpoint
            .join(&format!("/adrive/v1.0/{method}"))
            .map_err(|_| FAILED)?;
        metadata(
            self.http
                .post(url)
                .bearer_auth(self.token.as_str())
                .header("Content-Type", "application/json")
                .body(body.to_string()),
        )
        .await
    }

    async fn by_path(&self, path: &str, kind: &str) -> Result<Value> {
        let body = json!({
            "drive_id": self.drive_id, "file_path": format!("/{}", path.trim_end_matches('/'))
        });
        let item = self.alipan("openFile/get_by_path", body).await?;
        if item["type"] != kind
            || item["name"] != name(path)
            || item
                .get("drive_id")
                .is_some_and(|v| v.as_str() != self.drive_id.as_deref())
        {
            return Err(CHANGED.into());
        }
        Ok(item)
    }

    async fn baidu(&self, service: &str, params: &[(&str, &str)]) -> Result<Value> {
        let mut url = self
            .endpoint
            .join(&format!("/rest/2.0/xpan/{service}"))
            .map_err(|_| FAILED)?;
        url.query_pairs_mut()
            .extend_pairs(params)
            .append_pair("access_token", self.token.as_str());
        let data = metadata(self.http.get(url)).await?;
        if data["errno"] != 0 {
            return Err(FAILED.into());
        }
        Ok(data)
    }

    // Only the initial Baidu PCS URL gets the bearer credential. Subsequent CDN
    // requests use the provider's signature and a fresh request without a referrer.
    fn allowed(&self, url: &Url, initial: bool) -> bool {
        #[cfg(test)]
        if self.endpoint.scheme() == "http" && url.origin() == self.endpoint.origin() {
            return true;
        }
        if url.scheme() != "https"
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || url.query_pairs().any(|(key, value)| {
                key.eq_ignore_ascii_case("access_token") || value == self.token.as_str()
            })
        {
            return false;
        }
        let Some(host) = url.domain() else {
            return false;
        };
        let domains: &[&str] = if self.drive_id.is_some() {
            &[
                "alipan.com",
                "aliyundrive.com",
                "aliyundrive.net",
                "aliyunpds.com",
                "aliyuncs.com",
            ]
        } else if initial {
            return matches!(host, "d.pcs.baidu.com" | "pcs.baidu.com" | "pan.baidu.com");
        } else {
            &[
                "pcs.baidu.com",
                "baidupcs.com",
                "baidupcs.cn",
                "pan.baidu.com",
            ]
        };
        domains.iter().any(|domain| {
            host == *domain
                || host
                    .strip_suffix(*domain)
                    .is_some_and(|prefix| prefix.ends_with('.'))
        })
    }
}

impl Client {
    pub(super) async fn connect(config: &Config, secret: &Secret) -> Result<Self> {
        if config.provider.cloud_origin() != Some(config.endpoint.as_str())
            || !config.root.is_empty()
            || !config.read_only
            || secret.value.is_empty()
        {
            return Err("远程连接参数无效".into());
        }
        Self::open(
            config.origin()?,
            &secret.value,
            matches!(config.provider, Provider::Alipan { .. }),
        )
        .await
    }

    async fn open(endpoint: Url, token: &str, alipan: bool) -> Result<Self> {
        // The shared HTTP client disables automatic redirects and bounds connect and read time.
        let mut api = Api {
            http: http_base()?,
            endpoint,
            token: Zeroizing::new(token.into()),
            drive_id: None,
        };
        if alipan {
            let info = api.alipan("user/getDriveInfo", json!({})).await?;
            api.drive_id = Some(text(&info["default_drive_id"])?.to_owned());
        }
        Ok(Self {
            api: Arc::new(api),
            baidu_index: None,
        })
    }

    pub(super) async fn reader(&self, dir: &str) -> Result<Reader> {
        valid_path(dir, true)?;
        let parent_id = if self.api.drive_id.is_some() && !dir.is_empty() {
            let folder = self.api.by_path(dir, "folder").await?;
            text(&folder["file_id"])?.to_owned()
        } else {
            "root".into()
        };
        Ok(Reader {
            api: self.api.clone(),
            dir: dir.into(),
            parent_id,
            marker: String::new(),
            count: 0,
            bytes: 0,
            names: HashMap::new(),
            done: false,
            pending: Default::default(),
        })
    }

    pub(super) async fn list(&mut self, dir: &str, limit: usize) -> Result<Listing> {
        let mut reader = self.reader(dir).await?;
        let mut listing = Listing::default();
        for _ in 0..limit {
            match reader.next().await? {
                Some(Step::Entry(e)) => listing.retain_entry(e),
                Some(Step::Skipped) => listing.skipped += 1,
                None => return Ok(listing),
            }
            if listing.truncated {
                return Ok(listing);
            }
        }
        listing.truncated = !reader.pending.as_slice().is_empty() || !reader.done;
        Ok(listing)
    }

    async fn baidu_meta(&mut self, path: &str) -> Result<Value> {
        let dir = parent(path);
        // A failed page or a stale fs_id must never seed the next download.
        let mut reader = match self.baidu_index.take() {
            Some(reader) if reader.dir == dir => reader,
            _ => self.reader(dir).await?,
        };
        let id = loop {
            if let Some(id) = reader.names.get(name(path)).copied().filter(|id| *id != 0) {
                break id;
            }
            if reader.done {
                return Err(CHANGED.into());
            }
            reader.page().await?;
        };
        let mut reply = self
            .api
            .baidu(
                "multimedia",
                &[
                    ("method", "filemetas"),
                    ("fsids", &format!("[{id}]")),
                    ("dlink", "1"),
                ],
            )
            .await?;
        let [meta] = reply["list"].as_array_mut().ok_or(INVALID)?.as_mut_slice() else {
            return Err(CHANGED.into());
        };
        if meta["isdir"] != 0 || meta["fs_id"] != id || meta["path"] != format!("/{path}") {
            return Err(CHANGED.into());
        }
        self.baidu_index = Some(reader);
        Ok(meta.take())
    }

    pub(super) async fn download(
        &mut self,
        path: &str,
        file: &mut File,
        mode: ReadMode,
    ) -> Result<u64> {
        valid_path(path, false)?;
        let alipan = self.api.drive_id.is_some();
        let meta = if alipan {
            self.api.by_path(path, "file").await?
        } else {
            self.baidu_meta(path).await?
        };
        let size = meta["size"].as_u64().ok_or(INVALID)?;
        let prefix = mode.prefix(size)?;
        progress(path, 0, size);
        let mut url = if alipan {
            let info = self
                .api
                .alipan(
                    "openFile/getDownloadUrl",
                    json!({
                        "drive_id": self.api.drive_id, "file_id": text(&meta["file_id"])?,
                    }),
                )
                .await?;
            Url::parse(text(&info["url"])?)
        } else {
            Url::parse(text(&meta["dlink"])?)
        }
        .map_err(|_| FAILED)?;

        for hop in 0..=4 {
            check_cancel()?;
            if !self.api.allowed(&url, hop == 0) {
                return Err(FAILED.into());
            }
            if hop == 0 && !alipan {
                url.query_pairs_mut()
                    .append_pair("access_token", self.api.token.as_str());
            }
            let mut get = self.api.http.get(url.clone()).header(
                "User-Agent",
                if alipan { USER_AGENT } else { "pan.baidu.com" },
            );
            if let Some(limit) = prefix {
                get = get.header("Range", format!("bytes=0-{}", limit - 1));
            }
            let reply = deadline(async { get.send().await.map_err(|_| FAILED.into()) }).await?;
            if matches!(reply.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
                let location = reply
                    .headers()
                    .get("Location")
                    .and_then(|v| v.to_str().ok())
                    .ok_or(FAILED)?;
                url = url.join(location).map_err(|_| FAILED)?;
                continue;
            }
            return webdav::receive(reply, path, file, size, prefix, FAILED).await;
        }
        Err(FAILED.into())
    }
}

impl Reader {
    // The cursor can outlive an access token. Keep its page and marker on renewal.
    pub(super) fn use_token(&mut self, token: &str) {
        if self.api.token.as_str() != token {
            Arc::make_mut(&mut self.api).token = Zeroizing::new(token.into());
        }
    }

    async fn page(&mut self) -> Result<()> {
        let alipan = self.api.drive_id.is_some();
        let limit = if alipan { ALIPAN_LIMIT } else { BAIDU_LIMIT };
        let data = if alipan {
            self.api
                .alipan(
                    "openFile/list",
                    json!({
                        "drive_id": self.api.drive_id, "parent_file_id": self.parent_id,
                        "limit": limit, "marker": self.marker,
                    }),
                )
                .await?
        } else {
            self.api
                .baidu(
                    "file",
                    &[
                        ("method", "list"),
                        ("dir", &format!("/{}", self.dir.trim_end_matches('/'))),
                        ("start", &self.count.to_string()),
                        ("limit", &limit.to_string()),
                    ],
                )
                .await?
        };
        let rows = data[if alipan { "items" } else { "list" }]
            .as_array()
            .ok_or(INVALID)?;
        if rows.len() > limit || self.count + rows.len() > MAX_ENTRIES {
            return Err(OVERFLOW.into());
        }
        self.count += rows.len();
        self.done = if alipan {
            let marker = match &data["next_marker"] {
                Value::Null => "",
                Value::String(s) if s.len() <= 8192 => s.as_str(),
                _ => return Err(INVALID.into()),
            };
            if !marker.is_empty() && (rows.is_empty() || self.marker == marker) {
                return Err(INVALID.into());
            }
            self.marker = marker.to_owned();
            marker.is_empty()
        } else {
            rows.len() < limit
        };
        let mut pending = Vec::with_capacity(rows.len());
        for row in rows {
            check_cancel()?;
            let (filename, is_dir, modified, id) = if alipan {
                let is_dir = match row["type"].as_str() {
                    Some("folder") => true,
                    Some("file") => false,
                    _ => return Err(INVALID.into()),
                };
                if row
                    .get("parent_file_id")
                    .is_some_and(|p| p.as_str() != Some(self.parent_id.as_str()))
                {
                    return Err(INVALID.into());
                }
                let modified = row["updated_at"]
                    .as_str()
                    .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                    .map(|date| date.timestamp_millis());
                (text(&row["name"])?, is_dir, modified, 0)
            } else {
                let filename = text(&row["server_filename"])?;
                if row["path"] != format!("/{}{filename}", self.dir) {
                    return Err(INVALID.into());
                }
                let is_dir = match row["isdir"].as_u64() {
                    Some(0) => false,
                    Some(1) => true,
                    _ => return Err(INVALID.into()),
                };
                let modified = row["server_mtime"]
                    .as_i64()
                    .and_then(|t| t.checked_mul(1000));
                let id = if is_dir {
                    0
                } else {
                    row["fs_id"].as_u64().filter(|i| *i != 0).ok_or(INVALID)?
                };
                (filename, is_dir, modified, id)
            };
            self.bytes += self.dir.len() + filename.len() * 2;
            if self.bytes > MAX_LIST_BYTES {
                return Err(OVERFLOW.into());
            }
            if self.names.insert(filename.to_owned(), id).is_some() {
                return Err("远程目录含有无法映射到本地的同名项目".into());
            }
            pending.push(pagination::entry(
                &self.dir,
                filename,
                is_dir,
                row["size"].as_u64(),
                modified,
            ));
        }
        self.pending = pending.into_iter();
        Ok(())
    }

    pub(super) fn needs_page(&self) -> bool {
        self.pending.as_slice().is_empty() && !self.done
    }

    pub(super) async fn next(&mut self) -> Result<Option<Step>> {
        check_cancel()?;
        if self.needs_page() {
            self.page().await?;
        }
        Ok(self.pending.next())
    }
}

#[cfg(test)]
mod tests;
