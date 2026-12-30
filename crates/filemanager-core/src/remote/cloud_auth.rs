//! Open-platform device login. The webview sees a raster QR and a short-lived
//! local ticket only. Exchange codes, tokens and provider responses stay here.
use super::{Backend, Config, Provider, Secret, block, deadline, object::http_base, profile};
use crate::{Core, Result, err, str_arg};
use base64::{Engine, engine::general_purpose::STANDARD};
use remote_http::RequestBuilder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{Duration, Instant};
use url::Url;
use uuid::Uuid;
use zeroize::{ZeroizeOnDrop, Zeroizing};

const ALI: &str = "https://openapi.alipan.com";
const BAIDU: &str = "https://openapi.baidu.com";
pub(super) const FAILED: &str = "云盘请求失败，请检查网络、授权和访问权限";
pub(super) const INVALID: &str = "请检查开放平台应用凭据和扫码授权权限";
const EXPIRED: &str = "授权已取消或过期，请重新扫码";
const RATE: u64 = 3;

impl Provider {
    pub(super) fn cloud_origin(&self) -> Option<&'static str> {
        match self {
            Self::Alipan { .. } => Some(ALI),
            Self::Baidu { .. } => Some("https://pan.baidu.com"),
            _ => None,
        }
    }
    fn app_id(&self) -> Result<&str> {
        match self {
            Self::Alipan { client_id } | Self::Baidu { client_id } if app_id_valid(client_id) => {
                Ok(client_id)
            }
            _ => Err(INVALID.into()),
        }
    }
    fn issuer(&self) -> &'static str {
        if matches!(self, Self::Alipan { .. }) {
            ALI
        } else {
            BAIDU
        }
    }
}

pub(super) fn app_id_valid(id: &str) -> bool {
    (1..=256).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

#[derive(Clone, Deserialize, Serialize, ZeroizeOnDrop)]
pub(super) struct Grant {
    app_secret: String,
    refresh: String,
    expires_at: i64,
}

#[derive(Clone)]
struct App {
    provider: Provider,
    secret: Zeroizing<String>,
}

pub(super) struct Login {
    ticket: String,
    id: Option<String>,
    revision: Option<u64>,
    app: App,
    code: Zeroizing<String>,
    until: i64,
    interval: u64,
    next: Instant,
    polling: bool,
    authorized: Option<Secret>,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn field<'a>(body: &'a Value, key: &str) -> Result<&'a str> {
    body[key]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 4096 && !s.chars().any(char::is_control))
        .ok_or_else(|| INVALID.into())
}

fn seconds(body: &Value, key: &str) -> Option<u64> {
    body[key]
        .as_u64()
        .or_else(|| body[key].as_str()?.parse().ok())
}

pub(super) async fn fetch(
    request: RequestBuilder,
    limit: usize,
    oauth: bool,
) -> Result<Zeroizing<Vec<u8>>> {
    let mut response = request
        .header(
            "User-Agent",
            concat!("FileManager/", env!("CARGO_PKG_VERSION")),
        )
        .send()
        .await
        .map_err(|_| FAILED)?;
    let status = response.status();
    if !(status.is_success() || (oauth && status.is_client_error())) {
        return Err(FAILED.into());
    }
    let mut data = Zeroizing::new(Vec::new());
    while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
        // Finish receiving an OAuth exchange: the previous refresh token may already be invalid.
        if !oauth {
            super::check_cancel()?;
        }
        if data.len() + chunk.len() > limit {
            return Err(FAILED.into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

async fn request_json(request: RequestBuilder) -> Result<Value> {
    let bytes = fetch(request, 64 * 1024, true).await?;
    serde_json::from_slice(&bytes).map_err(|_| FAILED.into())
}

fn ali_post(url: String, data: Value) -> Result<RequestBuilder> {
    Ok(http_base()?
        .post(url)
        .header("Content-Type", "application/json")
        .body(data.to_string()))
}

fn image_url(ali: bool, raw: &str) -> Result<Url> {
    let mut url = Url::parse(raw).map_err(|_| INVALID)?;
    let target = if ali {
        matches!(
            url.host_str(),
            Some("openapi.alipan.com" | "openapi.aliyundrive.com")
        ) && url.path().starts_with("/oauth/qrcode/")
    } else {
        url.host_str() == Some("openapi.baidu.com") && url.path().starts_with("/device/qrcode/")
    };
    if !target
        || !matches!(url.scheme(), "https" | "http")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(INVALID.into());
    }
    // Older Baidu responses advertise the image over HTTP. Fetch it over TLS only.
    url.set_scheme("https").map_err(|_| INVALID)?;
    Ok(url)
}

fn raster(data: &[u8]) -> Result<String> {
    let format = image::guess_format(data).map_err(|_| FAILED)?;
    if !matches!(
        format,
        image::ImageFormat::Png
            | image::ImageFormat::Jpeg
            | image::ImageFormat::Gif
            | image::ImageFormat::WebP
    ) {
        return Err(FAILED.into());
    }
    let (w, h) = image::ImageReader::with_format(std::io::Cursor::new(data), format)
        .into_dimensions()
        .map_err(|_| FAILED)?;
    if !(64..=2048).contains(&w) || !(64..=2048).contains(&h) {
        return Err(FAILED.into());
    }
    Ok(format!(
        "data:{};base64,{}",
        format.to_mime_type(),
        STANDARD.encode(data)
    ))
}

impl App {
    async fn begin(&self, base: &str) -> Result<Value> {
        let id = self.provider.app_id()?;
        let request = if matches!(self.provider, Provider::Alipan { .. }) {
            ali_post(
                format!("{base}/oauth/authorize/qrcode"),
                json!({"client_id":id,"client_secret":self.secret.as_str(),"scopes":["user:base","file:all:read"],"width":240,"height":240}),
            )?
        } else {
            let mut url =
                Url::parse(&format!("{base}/oauth/2.0/device/code")).map_err(|_| INVALID)?;
            url.query_pairs_mut()
                .append_pair("response_type", "device_code")
                .append_pair("client_id", id)
                .append_pair("scope", "basic,netdisk");
            http_base()?.get(url)
        };
        request_json(request).await
    }

    async fn exchange(&self, base: &str, code: &str, refresh: bool) -> Result<Value> {
        let id = self.provider.app_id()?;
        let kind = if refresh { "refresh_token" } else { "code" };
        let request = if matches!(self.provider, Provider::Alipan { .. }) {
            ali_post(
                format!("{base}/oauth/access_token"),
                json!({"client_id":id,"client_secret":self.secret.as_str(),"grant_type":if refresh {"refresh_token"} else {"authorization_code"},(kind):code}),
            )?
        } else {
            let form = url::form_urlencoded::Serializer::new(String::new())
                .append_pair(
                    "grant_type",
                    if refresh {
                        "refresh_token"
                    } else {
                        "device_token"
                    },
                )
                .append_pair(kind, code)
                .append_pair("client_id", id)
                .append_pair("client_secret", &self.secret)
                .finish();
            http_base()?
                .post(format!("{base}/oauth/2.0/token"))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(form)
        };
        request_json(request).await
    }

    fn token(&self, body: &Value, previous: Option<&str>) -> Result<Secret> {
        let value = field(body, "access_token")?;
        let ttl = seconds(body, "expires_in")
            .filter(|v| *v > 0 && *v <= 31_536_000)
            .ok_or(INVALID)?;
        let refresh = if body.get("refresh_token").is_some() {
            field(body, "refresh_token")?
        } else {
            previous.ok_or(INVALID)?
        };
        Ok(Secret {
            value: value.into(),
            grant: Some(Grant {
                app_secret: self.secret.to_string(),
                refresh: refresh.into(),
                expires_at: now() + ttl as i64,
            }),
            token: String::new(),
        })
    }

    async fn poll(&self, base: &str, code: &str) -> Result<Scan> {
        let body = if matches!(self.provider, Provider::Alipan { .. }) {
            let status =
                request_json(http_base()?.get(format!("{base}/oauth/qrcode/{code}/status")))
                    .await?;
            match status["status"].as_str() {
                Some("WaitLogin" | "waiting") => return Ok(Scan::Waiting),
                Some("ScanSuccess") => return Ok(Scan::Scanned),
                Some("LoginSuccess" | "success") => {
                    self.exchange(base, field(&status, "authCode")?, false)
                        .await?
                }
                Some("QRCodeExpired" | "Canceled" | "Cancelled" | "LoginCanceled" | "failed") => {
                    return Err(EXPIRED.into());
                }
                _ => return Err(INVALID.into()),
            }
        } else {
            let token = self.exchange(base, code, false).await?;
            match token["error"].as_str() {
                Some("authorization_pending") => return Ok(Scan::Waiting),
                Some("slow_down") => return Ok(Scan::Slow),
                Some("expired_token" | "access_denied" | "authorization_declined") => {
                    return Err(EXPIRED.into());
                }
                Some(_) => return Err(INVALID.into()),
                None => token,
            }
        };
        self.token(&body, None).map(Scan::Ready)
    }
}

enum Scan {
    Waiting,
    Scanned,
    Slow,
    Ready(Secret),
}

pub(super) fn expires_soon(secret: &Secret) -> bool {
    secret
        .grant
        .as_ref()
        .is_some_and(|g| g.expires_at <= now() + 90)
}

pub(super) fn refresh(provider: &Provider, secret: &Secret) -> Result<Secret> {
    let g = secret.grant.as_ref().ok_or(EXPIRED)?;
    let app = App {
        provider: provider.clone(),
        secret: Zeroizing::new(g.app_secret.clone()),
    };
    let body = block(deadline(app.exchange(provider.issuer(), &g.refresh, true)))?;
    app.token(&body, Some(&g.refresh))
        .map_err(|_| EXPIRED.into())
}

impl Core {
    pub fn cancel_cloud_login(&self) {
        if let Ok(mut login) = self.remote.login.lock() {
            *login = None;
        }
    }
}

fn current<'a>(slot: &'a mut Option<Login>, ticket: &str) -> Result<&'a mut Login> {
    if slot.as_ref().is_some_and(|s| s.until <= now()) {
        *slot = None;
    }
    slot.as_mut()
        .filter(|s| s.ticket == ticket)
        .ok_or_else(|| EXPIRED.into())
}

pub(crate) fn start(core: &Core, args: &Value) -> Result<Value> {
    let provider: Provider =
        serde_json::from_value(args["provider"].clone()).map_err(|_| INVALID)?;
    provider.app_id()?;
    let id = args["id"].as_str().map(str::to_owned);
    let revision = args["revision"].as_u64();
    let supplied = args["client_secret"].as_str().filter(|s| !s.is_empty());
    let saved = id
        .as_deref()
        .map(|key| profile::saved_app(core, key, revision, &provider, supplied.is_none()))
        .transpose()?;
    let secret = match supplied {
        Some(value)
            if value.len() <= 1024
                && !value.chars().any(|c| c.is_control() || c.is_whitespace()) =>
        {
            value.to_owned()
        }
        None => saved
            .and_then(|s| s.grant.as_ref().map(|g| g.app_secret.clone()))
            .ok_or(INVALID)?,
        _ => return Err(INVALID.into()),
    };
    let app = App {
        provider,
        secret: Zeroizing::new(secret),
    };
    let ticket = Uuid::new_v4().to_string();
    *core.remote.login.lock().map_err(err)? = Some(Login {
        ticket: ticket.clone(),
        id,
        revision,
        app: app.clone(),
        code: Zeroizing::new(String::new()),
        until: now() + 60,
        interval: RATE,
        next: Instant::now(),
        polling: true,
        authorized: None,
    });
    let ali = matches!(app.provider, Provider::Alipan { .. });
    let result = block(deadline(async {
        let data = app.begin(app.provider.issuer()).await?;
        let code = field(&data, if ali { "sid" } else { "device_code" })?;
        if ali && (!app_id_valid(code) || code == "." || code == "..") {
            return Err(INVALID.into());
        }
        let url = image_url(
            ali,
            field(&data, if ali { "qrCodeUrl" } else { "qrcode_url" })?,
        )?;
        let image = raster(&fetch(http_base()?.get(url), 512 * 1024, false).await?)?;
        Ok((
            code.to_owned(),
            image,
            seconds(&data, "interval").unwrap_or(RATE).clamp(2, 60),
            seconds(&data, "expires_in").unwrap_or(300).clamp(1, 1800),
        ))
    }));
    let mut slot = core.remote.login.lock().map_err(err)?;
    let login = current(&mut slot, &ticket)?;
    let (code, image, interval, ttl) = match result {
        Ok(r) => r,
        Err(e) => {
            *slot = None;
            return Err(e);
        }
    };
    login.code = Zeroizing::new(code);
    login.interval = interval;
    login.next = Instant::now() + Duration::from_secs(interval);
    login.until = now() + ttl as i64;
    login.polling = false;
    Ok(json!({"ticket":ticket,"image":image,"interval":interval,"expires_in":ttl}))
}

pub(crate) fn poll(core: &Core, args: &Value) -> Result<Value> {
    let ticket = str_arg(args, "ticket")?;
    let (app, code) = {
        let mut slot = core.remote.login.lock().map_err(err)?;
        let login = current(&mut slot, ticket)?;
        if login.authorized.is_some() {
            return Ok(json!({"status":"ready"}));
        }
        if login.polling || Instant::now() < login.next {
            return Ok(json!({"status":"waiting","interval":login.interval}));
        }
        login.polling = true;
        (login.app.clone(), login.code.clone())
    };
    let result = block(deadline(async {
        let scan = app.poll(app.provider.issuer(), &code).await?;
        if let Scan::Ready(secret) = &scan {
            let config = cloud_config(&app.provider, "".into())?;
            Backend::connect(core, &config, secret)
                .await?
                .listing("", 1)
                .await?;
        }
        Ok(scan)
    }));
    let mut slot = core.remote.login.lock().map_err(err)?;
    let login = current(&mut slot, ticket)?;
    login.polling = false;
    let status = match result {
        Ok(Scan::Ready(secret)) => {
            login.authorized = Some(secret);
            login.until = now() + 300;
            "ready"
        }
        Ok(Scan::Scanned) => "scanned",
        Ok(Scan::Waiting) => "waiting",
        Ok(Scan::Slow) => {
            login.interval = (login.interval + 5).min(60);
            "waiting"
        }
        Err(e) => {
            *slot = None;
            return Err(e);
        }
    };
    login.next = Instant::now() + Duration::from_secs(login.interval);
    Ok(json!({"status":status,"interval":login.interval}))
}

fn cloud_config(provider: &Provider, label: String) -> Result<Config> {
    Ok(Config {
        label,
        provider: provider.clone(),
        endpoint: provider.cloud_origin().ok_or(INVALID)?.into(),
        root: String::new(),
        read_only: true,
    })
}

pub(crate) fn finish(core: &Core, args: &Value) -> Result<Value> {
    let mut slot = core.remote.login.lock().map_err(err)?;
    let login = current(&mut slot, str_arg(args, "ticket")?)?;
    let secret = login.authorized.as_ref().ok_or(EXPIRED)?;
    let config = cloud_config(&login.app.provider, str_arg(args, "label")?.into())?;
    let secret = secret.clone();
    let id = login.id.clone();
    let revision = login.revision;
    if login.polling {
        return Err(EXPIRED.into());
    }
    login.polling = true;
    drop(slot);
    // The keyring may need to show an unlock prompt. Never block the GUI's close handler on it.
    let result = profile::save_cloud(core, config, id, revision, secret, args["remember"] == true);
    let mut slot = core.remote.login.lock().map_err(err)?;
    if let Ok(login) = current(&mut slot, str_arg(args, "ticket")?) {
        if result.is_ok() {
            *slot = None;
        } else {
            login.polling = false;
        }
    }
    result
}

pub(crate) fn cancel(core: &Core, args: &Value) -> Result<Value> {
    let ticket = str_arg(args, "ticket")?;
    let mut slot = core.remote.login.lock().map_err(err)?;
    if slot.as_ref().is_some_and(|s| s.ticket == ticket) {
        *slot = None;
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests;
