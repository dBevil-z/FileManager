use super::*;
use std::{collections::HashMap, thread};
use tiny_http::{Request, Response, Server};

fn app(ali: bool) -> App {
    let client_id = "my-app".into();
    App {
        provider: if ali {
            Provider::Alipan { client_id }
        } else {
            Provider::Baidu { client_id }
        },
        secret: Zeroizing::new("app+key&secret".to_owned()),
    }
}

fn next(server: &Server) -> Request {
    let req = server
        .recv_timeout(Duration::from_secs(5))
        .unwrap()
        .unwrap();
    assert!(
        req.headers()
            .iter()
            .any(|h| h.field.equiv("User-Agent") && h.value.as_str().starts_with("FileManager/"))
    );
    assert!(!req.url().contains("secret"));
    req
}

fn reply(req: Request, data: Value) {
    req.respond(Response::from_string(data.to_string()))
        .unwrap();
}

#[test]
fn alipan_scan_requires_confirmation_and_rotates_the_refresh_token() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.server_addr());
    let handle = thread::spawn(move || {
        let post = |path: &str| {
            let mut req = next(&server);
            assert_eq!(req.method().as_str(), "POST");
            assert_eq!(req.url(), path);
            let body: Value = serde_json::from_reader(req.as_reader()).unwrap();
            assert_eq!(body["client_id"], "my-app");
            assert_eq!(body["client_secret"], "app+key&secret");
            (req, body)
        };
        let (req, data) = post("/oauth/authorize/qrcode");
        assert_eq!(data["scopes"], json!(["user:base", "file:all:read"]));
        reply(
            req,
            json!({"sid":"sid1","qrCodeUrl":"https://openapi.alipan.com/oauth/qrcode/sid1"}),
        );
        for status in ["WaitLogin", "ScanSuccess", "LoginSuccess"] {
            let req = next(&server);
            assert_eq!(req.url(), "/oauth/qrcode/sid1/status");
            reply(req, json!({"status":status,"authCode":"once"}));
        }
        let (req, body) = post("/oauth/access_token");
        assert_eq!(body["code"], "once");
        assert_eq!(body["grant_type"], "authorization_code");
        reply(
            req,
            json!({"access_token":"token1","refresh_token":"refresh1","expires_in":30}),
        );
        let (req, body) = post("/oauth/access_token");
        assert_eq!(body["grant_type"], "refresh_token");
        assert_eq!(body["refresh_token"], "refresh1");
        reply(
            req,
            json!({"access_token":"token2","refresh_token":"refresh2","expires_in":7200}),
        );
    });
    block(async {
        let app = app(true);
        let data = app.begin(&base).await?;
        let code = field(&data, "sid")?;
        assert!(matches!(app.poll(&base, code).await?, Scan::Waiting));
        assert!(matches!(app.poll(&base, code).await?, Scan::Scanned));
        let Scan::Ready(first) = app.poll(&base, code).await? else {
            panic!()
        };
        assert!(expires_soon(&first));
        let refresh = &first.grant.as_ref().unwrap().refresh;
        let second = app.token(&app.exchange(&base, refresh, true).await?, Some(refresh))?;
        assert!(!expires_soon(&second));
        assert_eq!(second.grant.as_ref().unwrap().refresh, "refresh2");
        Ok(())
    })
    .unwrap();
    handle.join().unwrap();
}

#[test]
fn cancellation_during_a_refresh_keeps_the_rotated_credentials() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.server_addr());
    let job = std::sync::Arc::new(crate::jobs::Job::default());
    let cancel = job.clone();
    let handle = thread::spawn(move || {
        let req = next(&server);
        cancel
            .cancelled
            .store(true, std::sync::atomic::Ordering::Relaxed);
        reply(
            req,
            json!({"access_token":"new","refresh_token":"rotated","expires_in":7200}),
        );
    });
    crate::jobs::with_job(job, || {
        let app = app(true);
        let data = block(app.exchange(&base, "old", true))?;
        assert!(crate::jobs::cancelled());
        assert_eq!(
            app.token(&data, Some("old"))?
                .grant
                .as_ref()
                .unwrap()
                .refresh,
            "rotated"
        );
        Ok(())
    })
    .unwrap();
    handle.join().unwrap();
}

#[test]
fn baidu_uses_device_grant_and_keeps_the_secret_out_of_urls() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.server_addr());
    let handle = thread::spawn(move || {
        let req = next(&server);
        let url = Url::parse(&format!("https://openapi.baidu.com{}", req.url())).unwrap();
        assert_eq!(url.path(), "/oauth/2.0/device/code");
        let params: HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(params["scope"], "basic,netdisk");
        assert_eq!(params["response_type"], "device_code");
        assert_eq!(params["client_id"], "my-app");
        reply(
            req,
            json!({"device_code":"dev+ice","interval":5,"qrcode_url":"https://openapi.baidu.com/device/qrcode/a/b"}),
        );
        for body in [
            json!({"error":"authorization_pending"}),
            json!({"error":"slow_down"}),
            json!({"access_token":"tokenB","refresh_token":"refreshB","expires_in":"2592000"}),
            json!({"error":"access_denied","error_description":"dont-echo"}),
        ] {
            let mut req = next(&server);
            assert_eq!(req.url(), "/oauth/2.0/token");
            assert_eq!(req.method().as_str(), "POST");
            let mut data = Vec::new();
            req.as_reader().read_to_end(&mut data).unwrap();
            let form: HashMap<_, _> = url::form_urlencoded::parse(&data).collect();
            assert_eq!(form["grant_type"], "device_token");
            assert_eq!(form["client_secret"], "app+key&secret");
            assert_eq!(form["code"], "dev+ice");
            reply(req, body);
        }
    });
    block(async {
        let app = app(false);
        let data = app.begin(&base).await?;
        let code = field(&data, "device_code")?;
        assert!(matches!(app.poll(&base, code).await?, Scan::Waiting));
        assert!(matches!(app.poll(&base, code).await?, Scan::Slow));
        assert!(matches!(app.poll(&base, code).await?, Scan::Ready(_)));
        assert!(matches!(app.poll(&base,code).await,Err(s) if s==EXPIRED));
        Ok(())
    })
    .unwrap();
    handle.join().unwrap();
}

#[test]
fn ticket_is_single_use_read_only_and_never_persists_secrets_in_sqlite() {
    let root = tempfile::tempdir().unwrap();
    let open = || {
        Core::with_paths(
            root.path().join("data"),
            root.path().to_owned(),
            root.path().join("trash"),
        )
        .unwrap()
    };
    let core = open();
    let new_login = || {
        let app = app(true);
        let secret=app.token(&json!({"access_token":"private-token","refresh_token":"private-refresh","expires_in":7200}),None).unwrap();
        Login {
            ticket: "local-ticket".into(),
            app,
            id: None,
            revision: None,
            code: Zeroizing::new("secret-code".into()),
            until: now() + 300,
            next: Instant::now(),
            interval: 5,
            polling: false,
            authorized: Some(secret),
        }
    };
    let args = json!({"ticket":"local-ticket","label":"drive","remember":false});
    let slot = &core.remote.login;
    *slot.lock().unwrap() = Some(new_login());
    cancel(&core, &args).unwrap();
    assert!(finish(&core, &args).is_err());
    *slot.lock().unwrap() = Some(new_login());
    core.cancel_cloud_login();
    assert!(finish(&core, &args).is_err());
    *slot.lock().unwrap() = Some(Login {
        until: now() - 1,
        ..new_login()
    });
    assert!(finish(&core, &args).is_err());
    *slot.lock().unwrap() = Some(new_login());
    cancel(&core, &json!({"ticket":"different"})).unwrap();
    let profile = finish(&core, &args).unwrap();
    assert!(finish(&core, &args).is_err());
    assert_eq!(profile["config"]["read_only"], true);
    assert_eq!(profile["needs_secret"], false);
    let id = profile["id"].as_str().unwrap();
    assert!(profile::load(&core, id, Some(1), true).is_err());
    assert_eq!(
        profile::load(&core, id, Some(1), false).unwrap().1.value,
        "private-token"
    );
    assert_eq!(profile::profiles(&open()).unwrap()[0]["needs_secret"], true);
    let stored: String = core
        .connection()
        .unwrap()
        .query_row("SELECT value FROM remote_profiles", [], |row| row.get(0))
        .unwrap();
    for s in [
        "private-token",
        "private-refresh",
        "app+key&secret",
        "secret-code",
        "local-ticket",
    ] {
        assert!(!stored.contains(s) && !profile.to_string().contains(s));
    }
    let draft = json!({"config":profile["config"],"secret":{"value":"not-authorized"}});
    assert!(profile::save(&core, &draft).is_err());
    assert!(profile::config_for_test(&core, &draft).is_err());
    let replace = json!({
        "id":id, "revision":1,
        "config":{"provider":{"kind":"webdav","service":"clouddrive2","user":"user"},
            "label":"CloudDrive2","endpoint":"http://127.0.0.1:19798/dav","read_only":true},
        "secret":{"value":"dav-password"}
    });
    assert!(profile::save(&core, &replace).is_err());
    assert_eq!(
        profile::load(&core, id, Some(1), false).unwrap().1.value,
        "private-token"
    );
}

#[test]
fn only_provider_qr_images_are_allowed() {
    assert!(image_url(true, "https://openapi.alipan.com/oauth/qrcode/1").is_ok());
    assert_eq!(
        image_url(false, "http://openapi.baidu.com/device/qrcode/key/user")
            .unwrap()
            .scheme(),
        "https"
    );
    for raw in [
        "https://openapi.baidu.com.example.org/device/qrcode/test",
        "https://openapi.baidu.com/other",
        "https://user@openapi.baidu.com/device/qrcode/test",
        "http://localhost/device/qrcode/test",
    ] {
        assert!(image_url(false, raw).is_err());
    }
    assert!(raster(b"<svg/>").is_err());
    let mut output = std::io::Cursor::new(Vec::new());
    image::GrayImage::new(128, 128)
        .write_to(&mut output, image::ImageFormat::Png)
        .unwrap();
    assert!(
        raster(&output.into_inner())
            .unwrap()
            .starts_with("data:image/png;base64,")
    );
}
