use filemanager_core::{Core, Result};
use serde_json::{Value, json};
use std::{
    fs,
    io::{Cursor, Read},
    path::Path,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use tiny_http::{Header, Method, Response, Server, StatusCode};

fn core(root: &Path) -> Core {
    Core::with_paths(root.join("state"), root.to_owned(), root.join("Trash")).unwrap()
}

fn request(core: &Core, op: &str, args: Value) -> Result<Value> {
    core.request(json!({ "op": op, "args": args }))
}

fn s3(endpoint: &str) -> Value {
    json!({
        "label": "Fixture",
        "endpoint": endpoint,
        "root": "/test/",
        "provider": {
            "kind": "s3",
            "bucket": "fixture-bucket",
            "region": "us-east-1",
            "access_key": "fixture-id"
        }
    })
}

fn minio(endpoint: &str) -> Value {
    json!({"label":"MinIO account", "endpoint":endpoint, "provider":{"kind":"minio", "user":"fixture-user"}})
}

fn assert_s3_login(request: &tiny_http::Request, region: &str) {
    let auth = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("authorization"))
        .unwrap()
        .value
        .as_str();
    assert!(auth.starts_with("AWS4-HMAC-SHA256 "));
    assert!(auth.contains("Credential=fixture-user/"));
    assert!(auth.contains(&format!("/{region}/s3/aws4_request")));
    assert!(!auth.contains("fixture-password"));
}

#[test]
fn minio_account_lists_buckets_detects_region_and_binds_cursors_to_each_bucket() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(&app, "remote_save", json!({"config":minio(&format!("http://{}",server.server_addr())), "secret":{"value":"fixture-password"}})).unwrap();
    assert_eq!(profile["config"]["provider"]["bucket"], "");
    assert_eq!(profile["config"]["provider"]["region"], "");
    let serve = thread::spawn(move || {
        let first = next_request(&server);
        assert_eq!(first.url(), "/?max-buckets=1000");
        assert_s3_login(&first, "us-east-1");
        first.respond(Response::from_string("<ListAllMyBucketsResult><Buckets><Bucket><Name>alpha-bucket</Name><CreationDate>2026-01-01T00:00:00Z</CreationDate></Bucket><Bucket><Name>beta-bucket</Name></Bucket></Buckets><ContinuationToken>next/+=</ContinuationToken></ListAllMyBucketsResult>")).unwrap();
        let second = next_request(&server);
        assert!(second.url().contains("continuation-token=next%2F%2B%3D"));
        second.respond(Response::from_string("<ListAllMyBucketsResult><Buckets><Bucket><Name>gamma-bucket</Name></Bucket></Buckets></ListAllMyBucketsResult>")).unwrap();
        let location = next_request(&server);
        assert_eq!(location.url(), "/alpha-bucket?location");
        assert_s3_login(&location, "us-east-1");
        location.respond(Response::from_string("<Error><Code>AuthorizationHeaderMalformed</Code><Region>custom-region-1</Region></Error>").with_status_code(400)).unwrap();
        let retry = next_request(&server);
        assert_eq!(retry.url(), "/alpha-bucket?location");
        assert_s3_login(&retry, "custom-region-1");
        retry.respond(Response::from_string("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<LocationConstraint xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">custom-region-1</LocationConstraint>")).unwrap();
        let objects = next_request(&server);
        assert!(objects.url().starts_with("/alpha-bucket?"));
        assert_s3_login(&objects, "custom-region-1");
        objects.respond(Response::from_string("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>first.txt</Key><Size>1</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents><Contents><Key>second.txt</Key><Size>2</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>")).unwrap();
    });
    let conn = json!({"id":profile["id"],"revision":1,"path":"","page_size":1});
    let page1 = request(&app, "remote_list", conn.clone()).unwrap();
    assert_eq!(page1["entries"][0]["name"], "alpha-bucket");
    assert_eq!(page1["entries"][0]["kind"], "bucket");
    let mut next = conn.clone();
    next["cursor"] = page1["next_cursor"].clone();
    let mut wrong = next.clone();
    wrong["bucket"] = json!("alpha-bucket");
    assert!(
        request(&app, "remote_list", wrong)
            .unwrap_err()
            .contains("不属于此连接或目录")
    );
    let page2 = request(&app, "remote_list", next.clone()).unwrap();
    assert_eq!(page2["entries"][0]["name"], "beta-bucket");
    next["cursor"] = page2["next_cursor"].clone();
    let page3 = request(&app, "remote_list", next).unwrap();
    assert_eq!(page3["entries"][0]["name"], "gamma-bucket");
    assert!(page3["next_cursor"].is_null());
    let mut objects = conn.clone();
    objects["bucket"] = json!("alpha-bucket");
    let page = request(&app, "remote_list", objects.clone()).unwrap();
    assert_eq!(page["entries"][0]["name"], "first.txt");
    assert_eq!(page["entries"][0]["kind"], "text");
    objects["cursor"] = page["next_cursor"].clone();
    objects["bucket"] = json!("beta-bucket");
    assert!(
        request(&app, "remote_list", objects.clone())
            .unwrap_err()
            .contains("不属于此连接或目录")
    );
    objects["bucket"] = json!("alpha-bucket");
    assert_eq!(
        request(&app, "remote_list", objects).unwrap()["entries"][0]["name"],
        "second.txt"
    );
    assert!(
        request(
            &app,
            "remote_mkdir",
            json!({"id":profile["id"],"revision":1,"path":"","name":"not-a-bucket"})
        )
        .unwrap_err()
        .contains("请先选择 Bucket")
    );
    serve.join().unwrap();
}

fn minio_usage_args(app: &Core, server: &Server, bucket: &str, root: &str) -> Value {
    let mut config = minio(&format!("http://{}", server.server_addr()));
    config["provider"]["region"] = json!("us-east-1");
    config["provider"]["bucket"] = json!(bucket);
    config["root"] = json!(root);
    config["read_only"] = json!(true);
    let profile = request(
        app,
        "remote_save",
        json!({"config":config,"secret":{"value":"fixture-password"}}),
    )
    .unwrap();
    json!({"id":profile["id"],"revision":profile["revision"]})
}

#[test]
fn minio_bucket_usage_returns_only_the_selected_buckets_size_and_quota() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let mut args = minio_usage_args(&app, &server, "", "");
    assert!(request(&app, "remote_bucket_usage", args.clone()).is_err());
    let serve = thread::spawn(move || {
        let body = json!({"AccountName":"private", "Buckets":[
            {"name":"alpha","size":123,"details":{"quota":{"size":2048,"quota":0}}},
            {"name":"beta","size":456,"details":{"quota":null}},
            {"name":"legacy","size":789,"details":{"quota":{"size":0,"quota":1024}}}
        ]});
        for _ in 0..3 {
            let req = next_request(&server);
            assert_eq!(*req.method(), Method::Get);
            assert_eq!(req.url(), "/minio/admin/v3/accountinfo");
            assert_s3_login(&req, "us-east-1");
            req.respond(Response::from_string(body.to_string()))
                .unwrap();
        }
    });
    for (bucket, used, total) in [
        ("alpha", 123, Some(2048)),
        ("beta", 456, None),
        ("legacy", 789, Some(1024)),
    ] {
        args["bucket"] = json!(bucket);
        assert_eq!(
            request(&app, "remote_bucket_usage", args.clone()).unwrap(),
            json!({"used":used,"total":total,"reported":true,"partial":false,"prefix":false})
        );
    }
    serve.join().unwrap();
}

#[test]
fn minio_bucket_usage_falls_back_to_flat_scoped_pages_without_downloading_objects() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let mut args = minio_usage_args(&app, &server, "fixed", "work space");
    let mut wrong = args.clone();
    wrong["bucket"] = json!("wrong");
    assert!(request(&app, "remote_bucket_usage", wrong).is_err());
    let serve = thread::spawn(move || {
        let info = next_request(&server);
        assert_eq!(info.url(), "/minio/admin/v3/accountinfo");
        info.respond(Response::from_string("AccessDenied").with_status_code(403))
            .unwrap();
        let first = "<ListBucketResult><Name>fixed</Name><Prefix>work space/</Prefix><IsTruncated>true</IsTruncated><NextContinuationToken>next/+=</NextContinuationToken><Contents><Key>work space/sub/a.txt</Key><Size>11</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>";
        let last = "<ListBucketResult><Name>fixed</Name><Prefix>work space/</Prefix><IsTruncated>false</IsTruncated><Contents><Key>work space/b.txt</Key><Size>19</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>";
        for (token, body) in [(None, first), (None, first), (Some("next/+="), last)] {
            let req = next_request(&server);
            assert_eq!(*req.method(), Method::Get);
            assert_s3_login(&req, "us-east-1");
            let url = url::Url::parse(&format!("http://localhost{}", req.url())).unwrap();
            assert_eq!(url.path(), "/fixed");
            assert!(req.url().contains("work%20space"));
            let query = url
                .query_pairs()
                .collect::<std::collections::HashMap<_, _>>();
            assert_eq!(query["list-type"], "2");
            assert_eq!(query["prefix"], "work space/");
            assert!(!query.contains_key("delimiter"));
            assert_eq!(query.get("continuation-token").map(|s| s.as_ref()), token);
            req.respond(Response::from_string(body)).unwrap();
        }
    });
    for (full, used) in [(false, 11), (true, 30)] {
        args["full"] = json!(full);
        assert_eq!(
            request(&app, "remote_bucket_usage", args.clone()).unwrap(),
            json!({"used":used,"total":null,"reported":false,"partial":!full,"prefix":true})
        );
    }
    serve.join().unwrap();
}

#[test]
fn minio_bucket_rechecks_delayed_zero_and_keeps_quota() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let args = minio_usage_args(&app, &server, "fixed", "");
    let serve = thread::spawn(move || {
        next_request(&server)
            .respond(Response::from_string(
                json!({"Buckets":[{"name":"fixed","size":0,"details":{"quota":{"size":2048}}}]})
                    .to_string(),
            ))
            .unwrap();
        next_request(&server).respond(Response::from_string("<ListBucketResult><Name>fixed</Name><IsTruncated>false</IsTruncated><Contents><Key>a.txt</Key><Size>101</Size></Contents></ListBucketResult>")).unwrap();
    });
    let usage = request(&app, "remote_bucket_usage", args).unwrap();
    assert_eq!(usage["used"], 101);
    assert_eq!(usage["total"], 2048);
    serve.join().unwrap();
}

#[test]
fn minio_restricted_accounts_can_open_a_known_bucket_and_login_errors_hide_server_text() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", server.server_addr());
    let mut config = minio(&endpoint);
    config["read_only"] = json!(true);
    let draft = json!({"config":config,"secret":{"value":"fixture-password"}});
    let profile = request(&app, "remote_save", draft.clone()).unwrap();
    let serve = thread::spawn(move || {
        next_request(&server)
            .respond(
                Response::from_string(
                    "<Error><Code>AccessDenied</Code><Message>fixture-password</Message></Error>",
                )
                .with_status_code(403),
            )
            .unwrap();
        let location = next_request(&server);
        assert_eq!(location.url(), "/known-bucket?location");
        location
            .respond(
                Response::from_string("<Error><Code>AccessDenied</Code></Error>")
                    .with_status_code(403),
            )
            .unwrap();
        next_request(&server)
            .respond(Response::from_string(
                "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>",
            ))
            .unwrap();
        next_request(&server).respond(Response::from_string("<Error><Code>SignatureDoesNotMatch</Code><Message>fixture-password</Message></Error>").with_status_code(403)).unwrap();
        next_request(&server)
            .respond(Response::from_string(
                "<!doctype html><html><title>MinIO Console</title></html>",
            ))
            .unwrap();
        next_request(&server)
            .respond(Response::from_string(
                "<ListAllMyBucketsResult><Buckets/></ListAllMyBucketsResult>",
            ))
            .unwrap();
    });
    let error = request(&app, "remote_test", draft.clone()).unwrap_err();
    assert!(error.contains("没有列桶权限") && !error.contains("fixture-password"));
    let listing = request(
        &app,
        "remote_list",
        json!({"id":profile["id"],"revision":1,"bucket":"known-bucket","path":""}),
    )
    .unwrap();
    assert_eq!(listing["entries"], json!([]));
    assert!(request(&app,"remote_mkdir",json!({"id":profile["id"],"revision":1,"bucket":"known-bucket","path":"","name":"blocked"})).unwrap_err().contains("只读"));
    let bad = request(&app, "remote_test", draft.clone()).unwrap_err();
    assert!(bad.contains("登录失败") && !bad.contains("fixture-password"));
    assert!(
        request(&app, "remote_test", draft)
            .unwrap_err()
            .contains("API 端口而非控制台")
    );
    let mut config = s3(&endpoint);
    config["provider"]["bucket"] = json!("");
    config["provider"]["region"] = json!("");
    assert_eq!(
        request(
            &app,
            "remote_test",
            json!({"config":config,"secret":{"value":"fixture-password"}})
        )
        .unwrap()["scope"],
        "buckets"
    );
    let mut fixed = s3("http://127.0.0.1:1");
    fixed["provider"]["region"] = json!("");
    let fixed = request(
        &app,
        "remote_save",
        json!({"config":fixed,"secret":{"value":"fixture-password"}}),
    )
    .unwrap();
    assert!(
        request(
            &app,
            "remote_list",
            json!({"id":fixed["id"],"revision":1,"bucket":"another-bucket","path":""})
        )
        .unwrap_err()
        .contains("不属于此连接范围")
    );
    let db = rusqlite::Connection::open(app.data_dir.join("filemanager.sqlite")).unwrap();
    let stored: String = db
        .query_row("SELECT group_concat(value) FROM remote_profiles", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(!stored.contains("fixture-password"));
    serve.join().unwrap();
}

#[test]
fn connection_edits_and_restart_do_not_reveal_or_reuse_secrets() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let mut config = s3("http://127.0.0.1:1/");
    let secret = json!({ "value": "only-in-memory", "token": "only-in-memory-sts" });
    let saved = request(
        &app,
        "remote_save",
        json!({ "config": config, "secret": secret }),
    )
    .unwrap();
    assert_eq!(saved["needs_secret"], false);
    assert_eq!(saved["config"]["root"], "test");
    let id = &saved["id"];
    config["label"] = json!("Renamed");
    config["read_only"] = json!(true);
    let edited = request(
        &app,
        "remote_save",
        json!({ "id": id, "revision": 1, "config": config }),
    )
    .unwrap();
    assert_eq!(edited["revision"], 2);
    assert_eq!(edited["needs_secret"], false);
    let refs = |rev, path| json!({ "id": id, "revision": rev, "path": path });
    assert!(
        request(&app, "remote_delete", refs(1, "existing.txt"))
            .unwrap_err()
            .contains("已在其他窗口")
    );
    assert!(
        request(&app, "remote_delete", refs(2, "existing.txt"))
            .unwrap_err()
            .contains("只读")
    );
    for path in ["../escape/", "/absolute/", "a//b/", "a/./b/", "a\r\nb/"] {
        assert!(
            request(&app, "remote_list", refs(2, path))
                .unwrap_err()
                .contains("路径无效")
        );
    }

    config["endpoint"] = json!("http://127.0.0.1:2");
    for op in ["remote_test", "remote_save"] {
        assert!(
            request(
                &app,
                op,
                json!({ "id": id, "revision": 2, "config": config })
            )
            .unwrap_err()
            .contains("请输入")
        );
    }
    config["endpoint"] = json!("https://fixture-id:secret@example.test");
    assert!(
        request(
            &app,
            "remote_save",
            json!({ "config": config, "secret": secret })
        )
        .unwrap_err()
        .contains("只能包含协议")
    );

    let profiles = request(&app, "remote_profiles", json!({})).unwrap();
    assert_eq!(profiles, json!([edited]));
    let db = rusqlite::Connection::open(app.data_dir.join("filemanager.sqlite")).unwrap();
    let stored: String = db
        .query_row("SELECT value FROM remote_profiles", [], |r| r.get(0))
        .unwrap();
    assert!(!stored.contains("only-in-memory"));
    assert!(!profiles.to_string().contains("only-in-memory"));
    drop(app);

    let restarted = core(temp.path());
    let profiles = request(&restarted, "remote_profiles", json!({})).unwrap();
    assert_eq!(profiles[0]["needs_secret"], true);
    assert_eq!(profiles[0]["config"]["label"], "Renamed");
    assert!(
        request(&restarted, "remote_list", refs(2, ""))
            .unwrap_err()
            .contains("请输入")
    );
    request(
        &restarted,
        "remote_remove",
        json!({ "id": id, "revision": 2 }),
    )
    .unwrap();
    assert_eq!(
        request(&restarted, "remote_profiles", json!({})).unwrap(),
        json!([])
    );
}

// Send part of a GET, then hold the connection open until the test cancels the job.
struct SlowBody {
    first: Cursor<Vec<u8>>,
    reached: Option<mpsc::Sender<()>>,
    resume: mpsc::Receiver<()>,
    rest: Cursor<Vec<u8>>,
}

impl Read for SlowBody {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.first.read(buf)?;
        if n != 0 {
            return Ok(n);
        }
        if let Some(reached) = self.reached.take() {
            reached.send(()).unwrap();
            self.resume.recv_timeout(Duration::from_secs(5)).unwrap();
        }
        self.rest.read(buf)
    }
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).unwrap()
}

fn next_request(server: &Server) -> tiny_http::Request {
    server
        .recv_timeout(Duration::from_secs(5))
        .unwrap()
        .expect("expected another request from the storage client")
}

fn finish_job(app: &Core, id: &Value) -> Value {
    let start = Instant::now();
    loop {
        let jobs = request(app, "jobs", json!({})).unwrap();
        let job = jobs
            .as_array()
            .unwrap()
            .iter()
            .find(|j| j["id"] == *id)
            .unwrap();
        if !matches!(job["status"].as_str(), Some("queued" | "running")) {
            return job.clone();
        }
        assert!(start.elapsed() < Duration::from_secs(5), "{job}");
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn remote_usage_is_explicit_scoped_and_cancellable_on_read_only_storage() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let mut config = s3(&format!("http://{}", server.server_addr()));
    config["read_only"] = json!(true);
    let profile = request(
        &app,
        "remote_save",
        json!({"config":config,"secret":{"value":"fixture-secret"}}),
    )
    .unwrap();
    let mut args = json!({"id":profile["id"],"revision":1,"path":"team/"});
    assert_eq!(
        request(&app, "remote_usage", args.clone()).unwrap(),
        json!({"disk":null})
    );
    assert!(server.try_recv().unwrap().is_none());
    args["recursive"] = json!(true);
    let mut invalid = args.clone();
    invalid["path"] = json!("../");
    assert!(request(&app, "remote_usage", invalid).is_err());
    let run = || {
        request(&app, "job_start", json!({"op":"remote_usage","args":args})).unwrap()["id"].clone()
    };
    let id = run();
    let first = next_request(&server);
    assert_eq!(*first.method(), Method::Get);
    assert!(first.url().contains("list-type=2"));
    let top = "<ListBucketResult><IsTruncated>false</IsTruncated><CommonPrefixes><Prefix>test/team/sub/</Prefix></CommonPrefixes><Contents><Key>test/team/a.txt</Key><Size>3</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>";
    first.respond(Response::from_string(top)).unwrap();
    let child = next_request(&server);
    assert!(child.url().contains("sub"));
    child.respond(Response::from_string("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>test/team/sub/b.txt</Key><Size>5</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>")).unwrap();
    assert_eq!(finish_job(&app, &id)["status"], "done");
    let result = request(&app, "jobs", json!({"only_requested":true,"result_id":id})).unwrap();
    assert_eq!(
        result[0]["result"],
        json!({"disk":null,"size":8,"files":2,"folders":1,"errors":0,"truncated":false})
    );

    let denied = || {
        next_request(&server)
            .respond(
                Response::from_string("<Error><Code>AccessDenied</Code></Error>")
                    .with_status_code(403),
            )
            .unwrap();
    };
    let id = run();
    next_request(&server)
        .respond(Response::from_string(top))
        .unwrap();
    denied();
    assert_eq!(finish_job(&app, &id)["status"], "done");
    let result = request(&app, "jobs", json!({"only_requested":true,"result_id":id})).unwrap();
    assert_eq!(
        result[0]["result"],
        json!({"disk":null,"size":3,"files":1,"folders":1,"errors":1,"truncated":true})
    );
    let id = run();
    denied();
    assert_eq!(finish_job(&app, &id)["status"], "failed");

    let id = run();
    let first = next_request(&server);
    request(&app, "job_cancel", json!({"id":id})).unwrap();
    first.respond(Response::from_string(top)).unwrap();
    assert_eq!(finish_job(&app, &id)["status"], "cancelled");
    assert!(server.try_recv().unwrap().is_none());
}

#[test]
fn read_only_preview_checks_scope_and_reads_only_a_text_prefix_from_large_objects() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let mut config = s3(&format!("http://{}", server.server_addr()));
    config["read_only"] = json!(true);
    let profile = request(
        &app,
        "remote_save",
        json!({"config":config, "secret":{"value":"fixture-secret"}}),
    )
    .unwrap();
    let worker = thread::spawn(move || {
        for name in ["large.pdf", "notes.txt"] {
            let head = next_request(&server);
            assert_eq!(*head.method(), Method::Head);
            assert_eq!(head.url(), format!("/fixture-bucket/test/folder/{name}"));
            head.respond(
                Response::empty(200)
                    .with_header(header("Content-Length", "67108865"))
                    .with_header(header("ETag", "\"fixture\""))
                    .with_chunked_threshold(usize::MAX),
            )
            .unwrap();
        }
        let get = next_request(&server);
        assert_eq!(*get.method(), Method::Get);
        assert_eq!(get.url(), "/fixture-bucket/test/folder/notes.txt");
        for (key, value) in [("If-Match", "\"fixture\""), ("Range", "bytes=0-65536")] {
            assert!(
                get.headers()
                    .iter()
                    .any(|h| h.field.equiv(key) && h.value.as_str() == value)
            );
        }
        get.respond(
            Response::from_data(vec![b'x'; 65_537])
                .with_status_code(206)
                .with_header(header("Content-Range", "bytes 0-65536/67108865")),
        )
        .unwrap();
    });
    let preview = |args| request(&app, "remote_preview", args);
    let args = |path| json!({"id":profile["id"], "revision":1, "path":path});
    for path in ["folder/", "../notes.txt"] {
        assert!(preview(args(path)).is_err());
    }
    let mut wrong = args("folder/notes.txt");
    wrong["revision"] = json!(2);
    assert!(preview(wrong).unwrap_err().contains("已在其他窗口"));
    let mut wrong = args("folder/notes.txt");
    wrong["bucket"] = json!("other-bucket");
    assert!(preview(wrong).unwrap_err().contains("不属于此连接范围"));
    assert!(
        preview(args("folder/large.pdf"))
            .unwrap_err()
            .contains("64 MiB")
    );
    let data = preview(args("folder/notes.txt")).unwrap();
    assert_eq!(data["kind"], "text");
    assert_eq!(data["text"]["text"], "x".repeat(65_536));
    assert!(data["warning"].is_string());
    worker.join().unwrap();
}

#[test]
fn closing_a_preview_cancels_an_inflight_read_and_revokes_media() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(&app, "remote_save", json!({
        "config":s3(&format!("http://{}",server.server_addr())), "secret":{"value":"fixture-secret"}
    })).unwrap();
    let args = json!({"id":profile["id"], "revision":1, "path":"song.wav", "token":uuid::Uuid::new_v4().to_string()});
    let close = || request(&app, "remote_preview_close", json!({"token":args["token"]})).unwrap();
    for action in ["cancel", "close", "exit"] {
        let client = app.clone();
        let input = args.clone();
        let worker = thread::spawn(move || request(&client, "remote_preview", input));
        let head = next_request(&server);
        assert_eq!(*head.method(), Method::Head);
        head.respond(Response::empty(200).with_header(header("Content-Length", "8")))
            .unwrap();
        let get = next_request(&server);
        if action == "cancel" {
            close();
        }
        let _ = get.respond(Response::from_data(b"abcdefgh"));
        let result = worker.join().unwrap();
        if action == "cancel" {
            assert!(result.unwrap_err().contains("取消"));
        } else {
            let preview = result.unwrap();
            assert_eq!(preview["token"], args["token"]);
            let id = preview["media"].as_str().unwrap();
            let source = filemanager_core::preview::resolve(&app, id).unwrap();
            let bytes = filemanager_core::media::response(&app, id, Some("bytes=1-3")).unwrap();
            assert_eq!(bytes.body, b"bcd");
            if action == "exit" {
                app.close_remote_previews();
                assert!(
                    request(&app, "remote_preview", json!({"path":"late.txt"}))
                        .unwrap_err()
                        .contains("过期")
                );
            } else {
                close();
            }
            assert!(!source.exists());
            assert!(filemanager_core::preview::resolve(&app, id).is_err());
        }
    }
    assert!(!app.data_dir.join("previews").exists());
}

#[test]
fn shutdown_reaps_a_remote_converter_before_removing_its_directory() {
    use std::os::unix::fs::PermissionsExt;
    let temp = tempfile::tempdir().unwrap();
    // Only the child test uses a fake LibreOffice. Never change PATH for parallel tests.
    let Some(marker) = std::env::var_os("FILEMANAGER_TEST_CONVERTER_PID") else {
        let program = temp.path().join("libreoffice");
        fs::write(
            &program,
            r#"#!/bin/sh
echo "$$ $6" > "$FILEMANAGER_TEST_CONVERTER_PID"
exec /bin/sleep 10
"#,
        )
        .unwrap();
        fs::set_permissions(program, fs::Permissions::from_mode(0o700)).unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", thread::current().name().unwrap()])
            .env("PATH", temp.path())
            .env("FILEMANAGER_TEST_CONVERTER_PID", temp.path().join("pid"))
            .status()
            .unwrap();
        assert!(status.success());
        return;
    };
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let mut args = minio_usage_args(&app, &server, "fixed", "");
    args["path"] = json!("example.docx");
    let client = app.clone();
    let worker = thread::spawn(move || request(&client, "remote_preview", args));
    next_request(&server)
        .respond(Response::empty(200).with_header(header("Content-Length", "8")))
        .unwrap();
    next_request(&server)
        .respond(Response::from_data(b"abcdefgh"))
        .unwrap();
    let start = Instant::now();
    let info = loop {
        if let Ok(line) = fs::read_to_string(&marker)
            && line.ends_with('\n')
        {
            break line;
        }
        assert!(start.elapsed() < Duration::from_secs(5));
        thread::sleep(Duration::from_millis(5));
    };
    let (pid, dir) = info.trim_end().split_once(' ').unwrap();
    assert!(Path::new(dir).join("source.docx").is_file());
    let closing = Instant::now();
    app.close_remote_previews();
    assert!(closing.elapsed() < Duration::from_secs(5));
    assert!(!Path::new(&format!("/proc/{pid}")).exists());
    assert!(!Path::new(dir).exists());
    assert!(worker.join().unwrap().is_err());
}

#[test]
fn failed_and_cancelled_downloads_do_not_publish_or_leave_staging_files() {
    for cancel in [false, true] {
        let temp = tempfile::tempdir().unwrap();
        let app = core(temp.path());
        let output = temp.path().join("output");
        fs::create_dir(&output).unwrap();
        let server = Server::http("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", server.server_addr());
        let profile = request(
            &app,
            "remote_save",
            json!({ "config": s3(&endpoint), "secret": { "value": "fixture-secret" } }),
        )
        .unwrap();
        let (notify, downloading) = mpsc::channel();
        let (resume, wait) = mpsc::channel();
        let worker = thread::spawn(move || {
            let head = next_request(&server);
            assert_eq!(*head.method(), Method::Head);
            assert_eq!(head.url(), "/fixture-bucket/test/file.bin");
            assert!(head.headers().iter().any(|h| h.field.equiv("Authorization")
                && h.value.as_str().starts_with("AWS4-HMAC-SHA256 ")));
            head.respond(
                Response::empty(200)
                    .with_header(header("Content-Length", "131072"))
                    .with_header(header("ETag", "\"fixture\""))
                    .with_chunked_threshold(usize::MAX),
            )
            .unwrap();
            let get = next_request(&server);
            assert_eq!(*get.method(), Method::Get);
            assert!(
                get.headers()
                    .iter()
                    .any(|h| h.field.equiv("If-Match") && h.value.as_str() == "\"fixture\"")
            );
            if cancel {
                let body = SlowBody {
                    first: Cursor::new(vec![1; 65_536]),
                    reached: Some(notify),
                    resume: wait,
                    rest: Cursor::new(vec![2; 65_536]),
                };
                // The client may close after observing the cancellation.
                let _ = get.respond(
                    Response::new(StatusCode(200), vec![], body, Some(131_072), None)
                        .with_chunked_threshold(usize::MAX),
                );
            } else {
                get.respond(Response::from_data(b"short")).unwrap();
            }
        });
        let job = request(&app, "job_start", json!({
            "op": "remote_download",
            "args": { "id": profile["id"], "revision": 1, "path": "file.bin", "local_dir": output }
        })).unwrap();
        let id = &job["id"];
        if cancel {
            downloading.recv_timeout(Duration::from_secs(5)).unwrap();
            request(&app, "job_cancel", json!({ "id": id })).unwrap();
            resume.send(()).unwrap();
        }
        let status = finish_job(&app, id);
        assert_eq!(
            status["status"],
            if cancel { "cancelled" } else { "failed" },
            "{status}"
        );
        worker.join().unwrap();
        assert_eq!(fs::read_dir(&output).unwrap().count(), 0);
    }
}

#[test]
fn cancelled_s3_upload_aborts_started_multipart_upload() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let source = temp.path().join("large.bin");
    fs::File::create(&source)
        .unwrap()
        .set_len(17 * 1024 * 1024)
        .unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(
        &app,
        "remote_save",
        json!({
            "config": s3(&format!("http://{}", server.server_addr())),
            "secret": { "value": "fixture-secret" }
        }),
    )
    .unwrap();
    let (notify, part_received) = mpsc::channel();
    let (resume, wait) = mpsc::channel();
    let worker = thread::spawn(move || {
        let path = "/fixture-bucket/test/large.bin";
        let head = next_request(&server);
        assert_eq!((head.method(), head.url()), (&Method::Head, path));
        head.respond(Response::empty(404)).unwrap();
        let start = next_request(&server);
        assert_eq!(*start.method(), Method::Post);
        assert!(start.url().starts_with(&format!("{path}?uploads")));
        start.respond(Response::from_string(
            "<InitiateMultipartUploadResult><UploadId>fixture-upload</UploadId></InitiateMultipartUploadResult>",
        )).unwrap();

        let mut part = next_request(&server);
        assert_eq!(*part.method(), Method::Put);
        assert!(part.url().contains("uploadId=fixture-upload"));
        assert_eq!(
            std::io::copy(part.as_reader(), &mut std::io::sink()).unwrap(),
            8 * 1024 * 1024
        );
        notify.send(()).unwrap();
        wait.recv_timeout(Duration::from_secs(5)).unwrap();
        part.respond(Response::empty(200).with_header(header("ETag", "\"part-1\"")))
            .unwrap();

        let abort = next_request(&server);
        assert_eq!(*abort.method(), Method::Delete);
        assert_eq!(abort.url(), format!("{path}?uploadId=fixture-upload"));
        abort.respond(Response::empty(204)).unwrap();
    });
    let job = request(
        &app,
        "job_start",
        json!({
            "op": "remote_upload",
            "args": { "id": profile["id"], "revision": 1, "path": "", "local_path": source }
        }),
    )
    .unwrap();
    part_received.recv_timeout(Duration::from_secs(5)).unwrap();
    let id = &job["id"];
    request(&app, "job_cancel", json!({ "id": id })).unwrap();
    resume.send(()).unwrap();
    worker.join().unwrap();
    let status = finish_job(&app, id);
    assert_eq!(status["status"], "cancelled", "{status}");
    assert_eq!(status["error"], "远程传输已取消");
    assert_eq!(fs::metadata(source).unwrap().len(), 17 * 1024 * 1024);
}

#[test]
fn cursor_pages_continue_the_remote_listing_and_are_bound_to_the_connection() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let config = s3(&format!("http://{}", server.server_addr()));
    let a = request(
        &app,
        "remote_save",
        json!({"config": config, "secret": {"value":"fixture-secret"}}),
    )
    .unwrap();
    let b = request(
        &app,
        "remote_save",
        json!({"config": config, "secret": {"value":"fixture-secret"}}),
    )
    .unwrap();
    let worker = thread::spawn(move || {
        let first = next_request(&server);
        assert_eq!(*first.method(), Method::Get);
        assert!(!first.url().contains("continuation-token="));
        first.respond(Response::from_string("<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>page-two</NextContinuationToken><Contents><Key>test/a.txt</Key><Size>1</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents><Contents><Key>test/b.txt</Key><Size>2</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>")).unwrap();
        let second = next_request(&server);
        assert!(
            second.url().contains("continuation-token=page-two"),
            "{}",
            second.url()
        );
        second.respond(Response::from_string("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>test/c.txt</Key><Size>3</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>")).unwrap();
    });
    let first = request(
        &app,
        "remote_list",
        json!({"id":a["id"],"revision":1,"path":"","page_size":1}),
    )
    .unwrap();
    assert_eq!(first["entries"][0]["name"], "a.txt");
    let token = &first["next_cursor"];
    for (id, path) in [(&b["id"], ""), (&a["id"], "other/")] {
        assert!(
            request(
                &app,
                "remote_list",
                json!({"id":id,"revision":1,"path":path,"cursor":token})
            )
            .unwrap_err()
            .contains("不属于")
        );
    }
    let second = request(
        &app,
        "remote_list",
        json!({"id":a["id"],"revision":1,"path":"","page_size":1,"cursor":token}),
    )
    .unwrap();
    assert_eq!(second["entries"][0]["name"], "b.txt");
    assert!(
        request(
            &app,
            "remote_list",
            json!({"id":a["id"],"revision":1,"path":"","cursor":token})
        )
        .unwrap_err()
        .contains("过期")
    );
    request(
        &app,
        "remote_list_close",
        json!({"id":a["id"],"cursor":second["next_cursor"]}),
    )
    .unwrap();
    assert!(
        request(
            &app,
            "remote_list",
            json!({"id":a["id"],"revision":1,"path":"","cursor":second["next_cursor"]})
        )
        .unwrap_err()
        .contains("过期")
    );
    worker.join().unwrap();
}

#[test]
fn batch_upload_reports_conflicts_and_continues_with_later_files() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let old = temp.path().join("exists.txt");
    let fresh = temp.path().join("new.txt");
    fs::write(&old, b"must not overwrite").unwrap();
    fs::write(&fresh, b"new content").unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(&app,"remote_save",json!({"config":s3(&format!("http://{}",server.server_addr())),"secret":{"value":"fixture-secret"}})).unwrap();
    let worker = thread::spawn(move || {
        let old = next_request(&server);
        assert_eq!(
            (old.method(), old.url()),
            (&Method::Head, "/fixture-bucket/test/exists.txt")
        );
        old.respond(Response::empty(200).with_header(header("Content-Length", "1")))
            .unwrap();
        let fresh = next_request(&server);
        assert_eq!(
            (fresh.method(), fresh.url()),
            (&Method::Head, "/fixture-bucket/test/new.txt")
        );
        fresh.respond(Response::empty(404)).unwrap();
        let mut put = next_request(&server);
        assert_eq!(*put.method(), Method::Put);
        assert!(
            put.headers()
                .iter()
                .any(|h| h.field.equiv("If-None-Match") && h.value.as_str() == "*")
        );
        let mut bytes = vec![];
        put.as_reader().read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"new content");
        put.respond(Response::empty(200).with_header(header("ETag", "\"new\"")))
            .unwrap();
        let retry = next_request(&server);
        assert_eq!(
            (retry.method(), retry.url()),
            (&Method::Head, "/fixture-bucket/test/exists.txt")
        );
        retry.respond(Response::empty(404)).unwrap();
        let mut put = next_request(&server);
        assert_eq!(
            (put.method(), put.url()),
            (&Method::Put, "/fixture-bucket/test/exists.txt")
        );
        let mut bytes = vec![];
        put.as_reader().read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"must not overwrite");
        put.respond(Response::empty(200).with_header(header("ETag", "\"retried\"")))
            .unwrap();
    });
    let started=request(&app,"job_start",json!({"op":"remote_transfer","args":{"id":profile["id"],"revision":1,"direction":"upload","path":"","local_paths":[old,fresh]}})).unwrap();
    let job = finish_job(&app, &started["id"]);
    assert_eq!(job["status"], "failed");
    assert_eq!(job["remote_write"]["id"], profile["id"]);
    assert!(job["finished_at"].is_i64());
    let result = request(&app, "jobs", json!({"result_id":started["id"]})).unwrap();
    let summary = &result
        .as_array()
        .unwrap()
        .iter()
        .find(|j| j["id"] == started["id"])
        .unwrap()["result"];
    assert_eq!(summary["completed"], 1);
    assert_eq!(summary["failed"], 1);
    assert_eq!(summary["pending"], 0);
    let report = request(
        &app,
        "remote_transfer_report",
        json!({"id":profile["id"],"report_id":summary["report_id"],"failed_only":true}),
    )
    .unwrap();
    assert_eq!(report["count"], 1);
    assert_eq!(report["items"][0]["path"], "exists.txt");
    assert_eq!(summary["retryable"], 1);
    let retry = request(
        &app,
        "remote_transfer_retry",
        json!({"id":profile["id"],"report_id":summary["report_id"]}),
    )
    .unwrap();
    assert_eq!(retry["total"], 1);
    assert_eq!(retry["completed"], 1);
    worker.join().unwrap();
    assert_eq!(fs::read(old).unwrap(), b"must not overwrite");
}

#[test]
fn sync_preview_reads_metadata_only_and_pages_filtered_differences() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let local = temp.path().join("local");
    fs::create_dir(&local).unwrap();
    fs::write(local.join("same.txt"), b"a").unwrap();
    fs::File::open(local.join("same.txt"))
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH)
        .unwrap();
    fs::write(local.join("local.txt"), b"local").unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let mut config = s3(&format!("http://{}", server.server_addr()));
    config["read_only"] = json!(true);
    let profile = request(
        &app,
        "remote_save",
        json!({"config":config,"secret":{"value":"fixture-secret"}}),
    )
    .unwrap();
    let worker = thread::spawn(move || {
        let list = next_request(&server);
        assert_eq!(*list.method(), Method::Get);
        assert!(list.url().contains("list-type=2"));
        list.respond(Response::from_string("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>test/same.txt</Key><Size>1</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents><Contents><Key>test/remote.txt</Key><Size>2</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>")).unwrap();
    });
    let preview = request(
        &app,
        "remote_sync_preview",
        json!({"id":profile["id"],"revision":1,"path":"","direction":"upload","local_dir":local}),
    )
    .unwrap();
    assert_eq!(preview["counts"]["local_only"], 1);
    assert_eq!(preview["counts"]["remote_only"], 1);
    assert_eq!(preview["counts"]["unverified"], 1);
    let page=request(&app,"remote_sync_page",json!({"id":profile["id"],"revision":1,"plan_id":preview["plan_id"],"status":"local_only","query":"local"})).unwrap();
    assert_eq!(page["count"], 1);
    assert_eq!(page["entries"][0]["path"], "local.txt");
    assert!(request(&app,"remote_transfer",json!({"id":profile["id"],"revision":1,"direction":"upload","path":"","local_paths":[local.join("local.txt")]})).unwrap_err().contains("只读"));
    worker.join().unwrap();
    assert_eq!(fs::read(local.join("same.txt")).unwrap(), b"a");
}

#[test]
fn cancelled_batch_retains_completed_files_and_reports_every_unprocessed_item() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let output = temp.path().join("output");
    fs::create_dir(&output).unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(&app,"remote_save",json!({"config":s3(&format!("http://{}",server.server_addr())),"secret":{"value":"fixture-secret"}})).unwrap();
    let (notify, downloading) = mpsc::channel();
    let (resume, wait) = mpsc::channel();
    let (retry_start, retry_ready) = mpsc::channel();
    let worker = thread::spawn(move || {
        let first = next_request(&server);
        assert_eq!(
            (first.method(), first.url()),
            (&Method::Head, "/fixture-bucket/test/first.txt")
        );
        first
            .respond(
                Response::empty(200)
                    .with_header(header("Content-Length", "4"))
                    .with_chunked_threshold(usize::MAX),
            )
            .unwrap();
        next_request(&server)
            .respond(Response::from_data(b"keep"))
            .unwrap();
        let second = next_request(&server);
        assert_eq!(
            (second.method(), second.url()),
            (&Method::Head, "/fixture-bucket/test/second.bin")
        );
        second
            .respond(
                Response::empty(200)
                    .with_header(header("Content-Length", "131072"))
                    .with_chunked_threshold(usize::MAX),
            )
            .unwrap();
        let body = SlowBody {
            first: Cursor::new(vec![1; 65_536]),
            reached: Some(notify),
            resume: wait,
            rest: Cursor::new(vec![2; 65_536]),
        };
        let _ = next_request(&server).respond(
            Response::new(StatusCode(200), vec![], body, Some(131_072), None)
                .with_chunked_threshold(usize::MAX),
        );
        if retry_ready.recv_timeout(Duration::from_secs(5)).is_ok() {
            for (path, size, body) in [
                ("second.bin", 131_072, vec![3; 131_072]),
                ("third.txt", 5, b"third".to_vec()),
            ] {
                let head = next_request(&server);
                assert_eq!(
                    (head.method(), head.url()),
                    (
                        &Method::Head,
                        format!("/fixture-bucket/test/{path}").as_str()
                    )
                );
                head.respond(
                    Response::empty(200)
                        .with_header(header("Content-Length", &size.to_string()))
                        .with_chunked_threshold(usize::MAX),
                )
                .unwrap();
                let get = next_request(&server);
                assert_eq!(
                    (get.method(), get.url()),
                    (
                        &Method::Get,
                        format!("/fixture-bucket/test/{path}").as_str()
                    )
                );
                get.respond(
                    Response::new(StatusCode(200), vec![], Cursor::new(body), Some(size), None)
                        .with_chunked_threshold(usize::MAX),
                )
                .unwrap();
            }
        }
    });
    let job=request(&app,"job_start",json!({"op":"remote_transfer","args":{"id":profile["id"],"revision":1,"direction":"download","paths":["first.txt","second.bin","third.txt"],"local_dir":output}})).unwrap();
    downloading.recv_timeout(Duration::from_secs(5)).unwrap();
    request(&app, "job_cancel", job.clone()).unwrap();
    resume.send(()).unwrap();
    assert_eq!(finish_job(&app, &job["id"])["status"], "cancelled");
    let results = request(&app, "jobs", json!({"result_id":job["id"]})).unwrap();
    let result = &results
        .as_array()
        .unwrap()
        .iter()
        .find(|j| j["id"] == job["id"])
        .unwrap()["result"];
    assert_eq!(result["completed"], 1);
    assert_eq!(result["failed"], 0);
    assert_eq!(result["pending"], 2);
    let report = request(
        &app,
        "remote_transfer_report",
        json!({"id":profile["id"],"report_id":result["report_id"]}),
    )
    .unwrap();
    assert_eq!(report["count"], 3);
    assert_eq!(report["items"][1]["status"], "unprocessed");
    assert_eq!(report["items"][2]["status"], "unprocessed");
    assert_eq!(result["retryable"], 2);
    assert_eq!(fs::read(output.join("first.txt")).unwrap(), b"keep");
    assert_eq!(fs::read_dir(&output).unwrap().count(), 1);
    retry_start.send(()).unwrap();
    let retry_job = request(
        &app,
        "job_start",
        json!({"op":"remote_transfer_retry","args":{"id":profile["id"],"report_id":result["report_id"]}}),
    )
    .unwrap();
    assert_eq!(finish_job(&app, &retry_job["id"])["status"], "done");
    let retry_results = request(&app, "jobs", json!({"result_id":retry_job["id"]})).unwrap();
    let retry_result = &retry_results
        .as_array()
        .unwrap()
        .iter()
        .find(|j| j["id"] == retry_job["id"])
        .unwrap()["result"];
    assert_eq!(retry_result["total"], 2);
    assert_eq!(retry_result["completed"], 2);
    assert_eq!(retry_result["failed"], 0);
    assert_eq!(fs::read(output.join("second.bin")).unwrap().len(), 131_072);
    assert_eq!(fs::read(output.join("third.txt")).unwrap(), b"third");
    worker.join().unwrap();
}

#[test]
fn sync_apply_rechecks_the_plan_and_uploads_only_the_selected_missing_file() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let local = temp.path().join("local");
    fs::create_dir(&local).unwrap();
    fs::write(local.join("a.txt"), b"selected").unwrap();
    fs::write(local.join("b.txt"), b"unselected").unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(
        &app,
        "remote_save",
        json!({
            "config":s3(&format!("http://{}",server.server_addr())),
            "secret":{"value":"fixture-secret"},
        }),
    )
    .unwrap();
    let worker = thread::spawn(move || {
        for _ in 0..2 {
            let listing = next_request(&server);
            assert_eq!(*listing.method(), Method::Get);
            assert!(listing.url().contains("list-type=2"));
            listing
                .respond(Response::from_string(
                    "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>",
                ))
                .unwrap();
        }
        let exists = next_request(&server);
        assert_eq!(
            (exists.method(), exists.url()),
            (&Method::Head, "/fixture-bucket/test/a.txt")
        );
        exists.respond(Response::empty(404)).unwrap();
        let mut put = next_request(&server);
        assert_eq!(
            (put.method(), put.url()),
            (&Method::Put, "/fixture-bucket/test/a.txt")
        );
        let mut body = vec![];
        put.as_reader().read_to_end(&mut body).unwrap();
        assert_eq!(body, b"selected");
        put.respond(Response::empty(200).with_header(header("ETag", "\"selected\"")))
            .unwrap();
    });
    let preview = request(
        &app,
        "remote_sync_preview",
        json!({
            "id":profile["id"], "revision":1, "path":"", "direction":"upload", "local_dir":local,
        }),
    )
    .unwrap();
    let applied = request(
        &app,
        "remote_sync_apply",
        json!({
            "id":profile["id"], "revision":1, "plan_id":preview["plan_id"], "selected":["a.txt"],
        }),
    )
    .unwrap();
    assert_eq!(applied["completed"], 1);
    assert_eq!(applied["failed"], 0);
    worker.join().unwrap();
}

#[test]
fn sync_apply_refuses_a_download_folder_recreated_after_preview() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let local = temp.path().join("local");
    fs::create_dir(&local).unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(
        &app,
        "remote_save",
        json!({
            "config":s3(&format!("http://{}",server.server_addr())),
            "secret":{"value":"fixture-secret"},
        }),
    )
    .unwrap();
    let worker = thread::spawn(move || {
        let listing = next_request(&server);
        assert!(listing.url().contains("list-type=2"));
        listing.respond(Response::from_string("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>test/a.txt</Key><Size>1</Size><LastModified>1970-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>")).unwrap();
    });
    let preview = request(
        &app,
        "remote_sync_preview",
        json!({
            "id":profile["id"], "revision":1, "path":"", "direction":"download", "local_dir":local,
        }),
    )
    .unwrap();
    worker.join().unwrap();
    fs::rename(&local, temp.path().join("previous")).unwrap();
    fs::create_dir(&local).unwrap();
    let error = request(
        &app,
        "remote_sync_apply",
        json!({
            "id":profile["id"], "revision":1, "plan_id":preview["plan_id"], "selected":["a.txt"],
        }),
    )
    .unwrap_err();
    assert!(error.contains("目录已改变"));
    assert!(!local.join("a.txt").exists());
}

fn webdav_item(path: &str, collection: bool, size: usize) -> String {
    let kind = if collection { "<d:collection/>" } else { "" };
    format!(
        r#"<d:response><d:href>{path}</d:href><d:propstat><d:prop><d:resourcetype>{kind}</d:resourcetype><d:getcontentlength>{size}</d:getcontentlength><d:getetag>"file"</d:getetag><d:getlastmodified>Sun, 06 Nov 1994 08:49:37 GMT</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"#
    )
}

fn assert_webdav_auth(req: &tiny_http::Request) {
    assert!(
        req.headers()
            .iter()
            .any(|h| h.field.equiv("authorization") && h.value.as_str() == "Basic dXNlcjpwYXNz")
    );
}

fn webdav_props(req: tiny_http::Request, items: &str) {
    assert_eq!(req.method().as_str(), "PROPFIND");
    assert_webdav_auth(&req);
    let xml = format!(r#"<d:multistatus xmlns:d="DAV:">{items}</d:multistatus>"#);
    req.respond(Response::from_string(xml).with_status_code(207))
        .unwrap();
}

#[test]
fn webdav_clouddrive2_preset_is_local_only() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let draft = |url: &str| {
        json!({
            "config": {
                "provider":{"kind":"webdav","service":"clouddrive2","user":"user"},
                "endpoint":url,"label":"CloudDrive2","read_only":true
            },
            "secret":{"value":"test-password"}
        })
    };
    for invalid in ["https://example.com/dav", "http://127.0.0.1:19798/other"] {
        assert!(request(&app, "remote_save", draft(invalid)).is_err());
    }
    let endpoint = "http://127.0.0.1:19798/dav";
    let saved = request(&app, "remote_save", draft(endpoint)).unwrap();
    assert_eq!(saved["config"]["provider"]["service"], "clouddrive2");
    assert_eq!(saved["config"]["endpoint"], endpoint);
    assert!(!saved.to_string().contains("test-password"));
}

#[test]
fn webdav_browses_mock_mounts_and_downloads_from_dav_root() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}/dav", server.server_addr());
    let draft = json!({
        "config": {
            "provider":{"kind":"webdav","service":"other","user":"user"},
            "endpoint":format!("{endpoint}/"),"label":"CloudDrive2","read_only":true
        },
        "secret":{"value":"pass"}
    });
    let serve = thread::spawn(move || {
        let mount = "/dav/%E9%98%BF%E9%87%8C%E4%BA%91%E7%9B%98/";
        let folder = webdav_item(mount, true, 0);
        let root = webdav_item("/dav", true, 0);
        for _ in 0..2 {
            let req = next_request(&server);
            assert_eq!(req.url(), "/dav/");
            webdav_props(req, &format!("{root}{folder}"));
        }
        let req = next_request(&server);
        assert_eq!(req.url(), mount);
        let file = format!("{mount}%E8%B5%84%E6%96%99%201.txt");
        let item = webdav_item(&file, false, 3);
        webdav_props(req, &format!("{folder}{item}"));
        let stat = next_request(&server);
        assert_eq!(stat.url(), file);
        webdav_props(stat, &item);
        let get = next_request(&server);
        assert_eq!(get.method(), &Method::Get);
        assert_eq!(get.url(), file);
        assert_webdav_auth(&get);
        get.respond(Response::from_string("abc")).unwrap();
    });
    request(&app, "remote_test", draft.clone()).unwrap();
    let profile = request(&app, "remote_save", draft).unwrap();
    assert_eq!(profile["config"]["endpoint"], endpoint);
    let mut args = json!({"id":profile["id"],"revision":1,"path":""});
    for expected in ["阿里云盘/", "阿里云盘/资料 1.txt"] {
        let page = request(&app, "remote_list", args.clone()).unwrap();
        args["path"] = page["entries"][0]["path"].clone();
        assert_eq!(args["path"], expected);
    }
    args["local_dir"] = json!(temp.path());
    request(&app, "remote_download", args).unwrap();
    assert_eq!(fs::read(temp.path().join("资料 1.txt")).unwrap(), b"abc");
    serve.join().unwrap();
}

#[test]
fn webdav_text_preview_requires_the_requested_prefix_or_a_full_response() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(&app, "remote_save", json!({
        "config":{"label":"Cloud", "endpoint":format!("http://{}/dav",server.server_addr()),"provider":{"kind":"webdav","user":"user"}},
        "secret":{"value":"pass"}
    })).unwrap();
    let args = json!({"id":profile["id"], "revision":1, "path":"notes.txt"});
    let serve = thread::spawn(move || {
        for (status, range, size) in [
            (206, "bytes 1-65537/70000", 65537),
            (206, "bytes 0-65536/80000", 65537),
            (206, "", 65537),
            (200, "", 65537),
            (206, "bytes 0-65536/70000", 65537),
            (200, "", 70000),
        ] {
            webdav_props(
                next_request(&server),
                &webdav_item("/dav/notes.txt", false, 70000),
            );
            let req = next_request(&server);
            assert!(
                req.headers()
                    .iter()
                    .any(|h| h.field.equiv("Range") && h.value.as_str() == "bytes=0-65536")
            );
            let mut reply = Response::from_data(vec![b'x'; size])
                .with_status_code(status)
                .with_chunked_threshold(usize::MAX);
            if !range.is_empty() {
                reply.add_header(header("Content-Range", range));
            }
            req.respond(reply).unwrap();
        }
    });
    for _ in 0..4 {
        assert!(request(&app, "remote_preview", args.clone()).is_err());
    }
    for _ in 0..2 {
        let preview = request(&app, "remote_preview", args.clone()).unwrap();
        assert_eq!(preview["text"]["text"], "x".repeat(65536));
        assert!(preview["warning"].is_string());
    }
    serve.join().unwrap();
}

#[test]
fn webdav_scopes_pages_and_transfers_without_forwarding_credentials_or_overwriting() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}/dav", server.server_addr());
    let draft = |url: &str| json!({"config": {"provider":{"kind":"webdav","user":"user"},"endpoint":url,"root":"云盘","label":"WebDAV"}, "secret":{"value":"pass"}});
    for invalid in [
        "http://example.com/dav",
        "https://user:pass@example.com/dav",
        "https://example.com/dav?token=private",
        "https://example.com/dav/%2f",
    ] {
        assert!(request(&app, "remote_save", draft(invalid)).is_err());
    }
    let profile = request(&app, "remote_save", draft(&endpoint)).unwrap();
    assert!(!profile.to_string().contains("pass"));
    let base = "/dav/%E4%BA%91%E7%9B%98/";
    let file = "a+b #.txt";
    let dest = format!("{base}a+b%20%23.txt");
    let data = vec![0x32u8; 600_000];
    fs::write(temp.path().join(file), &data).unwrap();
    let serve = thread::spawn(move || {
        let listing = next_request(&server);
        assert_eq!(listing.url(), base);
        let root = webdav_item(base, true, 0);
        let item = webdav_item(&dest, false, data.len());
        webdav_props(
            listing,
            &format!(
                "{root}{}{item}",
                webdav_item(&format!("{base}folder/"), true, 0)
            ),
        );
        let missing = next_request(&server);
        assert_eq!(missing.url(), dest);
        missing.respond(Response::empty(404)).unwrap();
        let mut put = next_request(&server);
        assert_eq!(put.method(), &Method::Put);
        let staged = put.url().to_owned();
        assert!(staged.starts_with(&format!("{base}.filemanager-")));
        assert!(
            put.headers()
                .iter()
                .any(|h| h.field.equiv("if-none-match") && h.value.as_str() == "*")
        );
        let mut uploaded = Vec::new();
        put.as_reader().read_to_end(&mut uploaded).unwrap();
        assert_eq!(uploaded, data);
        put.respond(Response::empty(201)).unwrap();
        let stat = next_request(&server);
        assert_eq!(stat.url(), staged);
        webdav_props(stat, &webdav_item(&staged, false, data.len()));
        let missing = next_request(&server);
        assert_eq!(missing.url(), dest);
        missing.respond(Response::empty(404)).unwrap();
        let commit = next_request(&server);
        assert_eq!(commit.method().as_str(), "MOVE");
        assert_eq!(commit.url(), staged);
        assert!(
            commit
                .headers()
                .iter()
                .any(|h| h.field.equiv("overwrite") && h.value.as_str() == "F")
        );
        assert!(commit.headers().iter().any(|h| h.field.equiv("destination")
            && h.value.as_str() == format!("http://{}{dest}", server.server_addr())));
        commit.respond(Response::empty(201)).unwrap();
        webdav_props(next_request(&server), &item);
        webdav_props(next_request(&server), &item);
        let download = next_request(&server);
        assert_eq!(download.method(), &Method::Get);
        assert_eq!(download.url(), dest);
        download.respond(Response::from_data(data)).unwrap();
        webdav_props(
            next_request(&server),
            &format!("{root}{}", webdav_item("/outside/file", false, 0)),
        );
        next_request(&server)
            .respond(
                Response::from_string("hidden detail")
                    .with_status_code(302)
                    .with_header(header("Location", "http://127.0.0.1:1/private")),
            )
            .unwrap();
    });
    let mut args = json!({"id":profile["id"], "revision":1,"path":"","page_size":1});
    let page = request(&app, "remote_list", args.clone()).unwrap();
    assert_eq!(page["entries"][0]["path"], "folder/");
    assert_eq!(page["entries"][0]["kind"], "folder");
    args["cursor"] = page["next_cursor"].clone();
    let next = request(&app, "remote_list", args.clone()).unwrap();
    assert_eq!(next["entries"][0]["name"], file);
    assert_eq!(next["entries"][0]["kind"], "text");
    assert_eq!(next["entries"][0]["modified"], 784111777000i64);
    let upload =
        json!({"id":profile["id"],"revision":1,"path":"","local_path":temp.path().join(file)});
    assert_eq!(
        request(&app, "remote_upload", upload.clone()).unwrap()["bytes"],
        600000
    );
    assert!(
        request(&app, "remote_upload", upload)
            .unwrap_err()
            .contains("未覆盖")
    );
    let dir = temp.path().join("downloads");
    fs::create_dir(&dir).unwrap();
    request(
        &app,
        "remote_download",
        json!({"id":profile["id"],"revision":1,"path":file,"local_dir":dir}),
    )
    .unwrap();
    assert_eq!(
        fs::read(dir.join(file)).unwrap(),
        fs::read(temp.path().join(file)).unwrap()
    );
    assert!(
        request(
            &app,
            "remote_delete",
            json!({"id":profile["id"],"revision":1,"path":"folder/"})
        )
        .is_err()
    );
    for message in ["响应无效", "重定向"] {
        let error = request(&app, "remote_test", draft(&endpoint)).unwrap_err();
        assert!(
            error.contains(message) && !error.contains("hidden detail"),
            "{error}"
        );
    }
    serve.join().unwrap();
}

#[test]
fn webdav_upload_pins_put_version_for_move_and_cancelled_cleanup() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let server = Server::http("127.0.0.1:0").unwrap();
    let profile = request(&app, "remote_save", json!({
        "config":{"label":"Cloud", "endpoint":format!("http://{}/dav",server.server_addr()),"provider":{"kind":"webdav","user":"user"}},
        "secret":{"value":"pass"}
    })).unwrap();
    let source = temp.path().join("new.txt");
    fs::write(&source, "abc").unwrap();
    let begin = || {
        let job = request(&app, "job_start", json!({
            "op":"remote_upload","args":{"id":profile["id"],"revision":1,"path":"","local_path":source}
        })).unwrap();
        let missing = next_request(&server);
        assert_eq!(missing.url(), "/dav/new.txt");
        missing.respond(Response::empty(404)).unwrap();
        let mut put = next_request(&server);
        assert_eq!(put.method(), &Method::Put);
        assert_eq!(
            std::io::copy(put.as_reader(), &mut std::io::sink()).unwrap(),
            3
        );
        let path = put.url().to_owned();
        (job["id"].clone(), path, put)
    };
    let tagged = || Response::empty(201).with_header(header("ETag", "\"original\""));
    let assert_original = |req: &tiny_http::Request, path: &str, method: &str| {
        assert_eq!(req.url(), path);
        assert_eq!(req.method().as_str(), method);
        assert!(
            req.headers()
                .iter()
                .any(|h| h.field.equiv("If-Match") && h.value.as_str() == "\"original\"")
        );
    };

    // A same-size replacement is neither moved nor removed.
    let (id, path, put) = begin();
    put.respond(tagged()).unwrap();
    webdav_props(next_request(&server), &webdav_item(&path, false, 3));
    let status = finish_job(&app, &id);
    assert!(
        status["error"].as_str().unwrap().contains("已更改"),
        "{status}"
    );

    // A cancellation before PROPFIND can already clean up using the PUT validator.
    let (id, path, put) = begin();
    request(&app, "job_cancel", json!({"id":id})).unwrap();
    put.respond(tagged()).unwrap();
    let cleanup = next_request(&server);
    assert_original(&cleanup, &path, "DELETE");
    cleanup.respond(Response::empty(204)).unwrap();
    assert_eq!(finish_job(&app, &id)["error"], "远程传输已取消");

    // No strong PUT validator grants permission to delete a version found by PROPFIND.
    let (id, path, put) = begin();
    put.respond(Response::empty(201).with_header(header("ETag", "W/\"weak\"")))
        .unwrap();
    webdav_props(next_request(&server), &webdav_item(&path, false, 1));
    let status = finish_job(&app, &id);
    assert!(
        status["error"].as_str().unwrap().contains("未完成的上传"),
        "{status}"
    );

    // Some gateways omit getetag on a successful PROPFIND.
    for with_validator in [true, false] {
        let (id, path, put) = begin();
        put.respond(if with_validator {
            tagged()
        } else {
            Response::empty(201)
        })
        .unwrap();
        let info = webdav_item(&path, false, 3).replace("<d:getetag>\"file\"</d:getetag>", "");
        webdav_props(next_request(&server), &info);
        next_request(&server).respond(Response::empty(404)).unwrap();
        let commit = next_request(&server);
        if with_validator {
            assert_original(&commit, &path, "MOVE");
        } else {
            assert_eq!(commit.method().as_str(), "MOVE");
            assert!(!commit.headers().iter().any(|h| h.field.equiv("If-Match")));
        }
        commit.respond(Response::empty(201)).unwrap();
        assert_eq!(finish_job(&app, &id)["status"], "done");
    }
}
