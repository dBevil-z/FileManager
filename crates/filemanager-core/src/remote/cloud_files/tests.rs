use super::*;
use crate::remote::block;
use std::{
    io::{Read, Seek},
    thread,
    time::Duration,
};
use tiny_http::{Header, Request, Response, Server};

fn next(server: &Server) -> Request {
    server
        .recv_timeout(Duration::from_secs(5))
        .unwrap()
        .unwrap()
}

fn header<'a>(req: &'a Request, key: &'static str) -> Option<&'a str> {
    req.headers()
        .iter()
        .find(|h| h.field.equiv(key))
        .map(|h| h.value.as_str())
}

fn reply(req: Request, value: Value) {
    req.respond(Response::from_string(value.to_string()))
        .unwrap()
}

#[test]
fn alipan_follows_markers_resolves_path_and_does_not_send_bearer_to_storage() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = Url::parse(&format!("http://{}", server.server_addr())).unwrap();
    let base = endpoint.clone();
    let worker = thread::spawn(move || {
        let call = |action: &str| {
            let mut req = next(&server);
            assert_eq!(req.url(), format!("/adrive/v1.0/{action}"));
            assert_eq!(req.method().as_str(), "POST");
            assert_eq!(header(&req, "Authorization"), Some("Bearer fixture"));
            let body: Value = serde_json::from_reader(req.as_reader()).unwrap();
            if action.starts_with("openFile/") {
                assert_eq!(body["drive_id"], "123");
            }
            (req, body)
        };
        let (req, _) = call("user/getDriveInfo");
        reply(req, json!({"default_drive_id":"123"}));
        let (req, body) = call("openFile/list");
        assert_eq!(body["parent_file_id"], "root");
        reply(
            req,
            json!({"items":[{"name":"资料","type":"folder"}],"next_marker":"next+="}),
        );
        let (req, body) = call("openFile/list");
        assert_eq!(body["marker"], "next+=");
        reply(
            req,
            json!({"items":[{"name":"empty.txt","type":"file","size":0}]}),
        );
        let (req, body) = call("openFile/get_by_path");
        assert_eq!(body["file_path"], "/资料");
        reply(req, json!({"name":"资料","type":"folder","file_id":"p"}));
        let (req, body) = call("openFile/list");
        assert_eq!(body["parent_file_id"], "p");
        let item = json!({"name":"a.txt","type":"file","file_id":"file","size":99999,"parent_file_id":"p"});
        reply(req, json!({"items":[item]}));
        let (req, body) = call("openFile/get_by_path");
        assert_eq!(body["file_path"], "/资料/a.txt");
        reply(req, item);
        let (req, body) = call("openFile/getDownloadUrl");
        assert_eq!(body["file_id"], "file");
        reply(req, json!({"url":format!("{base}file?signature=abcd")}));
        let req = next(&server);
        assert_eq!(req.url(), "/file?signature=abcd");
        assert!(header(&req, "Authorization").is_none());
        assert_eq!(header(&req, "Range"), Some("bytes=0-65536"));
        req.respond(
            Response::from_data(vec![b'A'; 65537])
                .with_status_code(206)
                .with_header(Header::from_bytes("Content-Range", "bytes 0-65536/99999").unwrap()),
        )
        .unwrap();
    });
    block(async {
        let mut client = Client::open(endpoint, "fixture", true).await?;
        let listing = client.list("", 10).await?;
        assert_eq!(listing.entries[0].path, "资料/");
        assert_eq!(listing.entries[1].size, Some(0));
        let mut reader = client.reader("资料/").await?;
        assert!(matches!(reader.next().await?, Some(Step::Entry(e)) if e.path=="资料/a.txt"));
        assert!(reader.next().await?.is_none());
        let mut file = tempfile::tempfile().unwrap();
        assert_eq!(
            client
                .download("资料/a.txt", &mut file, ReadMode::TextPreview)
                .await?,
            65537
        );
        assert_eq!(file.metadata().unwrap().len(), 65537);
        Ok(())
    })
    .unwrap();
    worker.join().unwrap();
}

#[test]
fn scan_resumes_the_same_marker_with_renewed_credentials() {
    let root = tempfile::tempdir().unwrap();
    let core = crate::Core::with_paths(
        root.path().join("data"),
        root.path().to_owned(),
        root.path().join("trash"),
    )
    .unwrap();
    let provider = Provider::Alipan {
        client_id: "app".into(),
    };
    let config = Config {
        endpoint: provider.cloud_origin().unwrap().into(),
        provider,
        label: "drive".into(),
        root: String::new(),
        read_only: true,
    };
    let token = |value: &str, expires_at: i64| -> Secret {
        serde_json::from_value(json!({
            "value": value,
            "grant": {"app_secret":"test", "refresh":"test", "expires_at":expires_at}
        }))
        .unwrap()
    };
    // A concurrent request has already renewed this session.
    let saved = crate::remote::profile::save_cloud(
        &core,
        config,
        None,
        None,
        token("new", i64::MAX),
        false,
    )
    .unwrap();
    let id = saved["id"].as_str().unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = Url::parse(&format!("http://{}", server.server_addr())).unwrap();
    let worker = thread::spawn(move || {
        reply(next(&server), json!({"default_drive_id":"123"}));
        let first = next(&server);
        assert_eq!(header(&first, "Authorization"), Some("Bearer old"));
        reply(
            first,
            json!({"items":[{"name":"one","type":"folder"}],"next_marker":"continue"}),
        );
        let mut second = next(&server);
        assert_eq!(header(&second, "Authorization"), Some("Bearer new"));
        let body: Value = serde_json::from_reader(second.as_reader()).unwrap();
        assert_eq!(body["marker"], "continue");
        reply(second, json!({"items":[{"name":"two","type":"folder"}]}));
    });
    block(async {
        let client = Client::open(endpoint, "old", true).await?;
        let mut reader = pagination::Reader::Cloud(Box::new(client.reader("").await?));
        let mut secret = token("old", i64::MAX);
        assert!(matches!(reader.next_in_scan(&core, id, 1, &mut secret).await?, Some(Step::Entry(e)) if e.name=="one"));
        secret = token("old", 0);
        assert!(matches!(reader.next_in_scan(&core, id, 1, &mut secret).await?, Some(Step::Entry(e)) if e.name=="two"));
        assert_eq!(secret.value, "new");
        Ok(())
    }).unwrap();
    worker.join().unwrap();
}

#[test]
fn baidu_preserves_fsids_checks_returned_paths_and_drops_token_on_redirect() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = Url::parse(&format!("http://{}", server.server_addr())).unwrap();
    let base = endpoint.clone();
    let worker = thread::spawn(move || {
        let call = |service: &str| {
            let req = next(&server);
            let url = base.join(req.url()).unwrap();
            assert_eq!(url.path(), format!("/rest/2.0/xpan/{service}"));
            let args: HashMap<String, String> = url.query_pairs().into_owned().collect();
            assert_eq!(args["access_token"], "token+&");
            (req, args)
        };
        let (req, args) = call("file");
        assert_eq!(args["dir"], "/A + B");
        assert_eq!(args["start"], "0");
        assert_eq!(args["limit"], BAIDU_LIMIT.to_string());
        let dirs: Vec<_> = (0..BAIDU_LIMIT).map(|i| json!({"server_filename":format!("dir{i}"),"path":format!("/A + B/dir{i}"),"isdir":1})).collect();
        reply(req, json!({"errno":0,"list":dirs}));
        let (req, args) = call("file");
        assert_eq!(args["start"], BAIDU_LIMIT.to_string());
        reply(
            req,
            json!({"errno":0,"list":[{"fs_id":9007199254740993u64,"path":"/A + B/文档.txt","server_filename":"文档.txt","isdir":0,"size":4}]}),
        );
        let (req, args) = call("multimedia");
        assert_eq!(args["fsids"], "[9007199254740993]");
        assert_eq!(args["dlink"], "1");
        let mut item = json!({"fs_id":9007199254740993u64,"path":"/A + B/文档.txt","isdir":0,"size":4,"dlink":format!("{base}file?sign=x")});
        reply(req, json!({"errno":0,"list":[item]}));
        let req = next(&server);
        assert_eq!(req.url(), "/file?sign=x&access_token=token%2B%26");
        assert_eq!(header(&req, "User-Agent"), Some("pan.baidu.com"));
        req.respond(
            Response::empty(302)
                .with_header(Header::from_bytes("Location", "/download?sign=new").unwrap()),
        )
        .unwrap();
        let req = next(&server);
        assert_eq!(req.url(), "/download?sign=new");
        assert!(header(&req, "Referer").is_none());
        assert!(header(&req, "Authorization").is_none());
        req.respond(Response::from_string("data")).unwrap();
        let (req, _) = call("multimedia");
        item["path"] = json!("/elsewhere/文档.txt");
        reply(req, json!({"errno":0,"list":[item]}));
    });
    block(async {
        let mut client = Client::open(endpoint, "token+&", false).await?;
        let mut file = tempfile::tempfile().unwrap();
        let path = "A + B/文档.txt";
        assert_eq!(
            client.download(path, &mut file, ReadMode::Download).await?,
            4
        );
        let mut content = String::new();
        file.rewind().unwrap();
        file.read_to_string(&mut content).unwrap();
        assert_eq!(content, "data");
        assert_eq!(
            client
                .download(path, &mut file, ReadMode::Preview)
                .await
                .unwrap_err(),
            CHANGED
        );
        assert!(client.baidu_index.is_none());
        Ok(())
    })
    .unwrap();
    worker.join().unwrap();
}

#[test]
fn rejects_duplicate_names_and_untrusted_download_urls() {
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = Url::parse(&format!("http://{}", server.server_addr())).unwrap();
    let worker = thread::spawn(move || {
        let item = json!({"server_filename":"same","path":"/same","isdir":1});
        reply(next(&server), json!({"errno":0,"list":[item,item]}));
        let file = json!({"server_filename":"same","path":"/same","isdir":0,"fs_id":100});
        reply(next(&server), json!({"errno":0,"list":[file,file]}));
        reply(next(&server), json!({"errno":-6,"message":"secret"}));
    });
    block(async {
        let mut client = Client::open(endpoint, "secret", false).await?;
        assert!(client.list("", 10).await.err().unwrap().contains("同名"));
        assert!(
            client
                .baidu_meta("same")
                .await
                .unwrap_err()
                .contains("同名")
        );
        assert!(client.baidu_index.is_none());
        assert_eq!(client.list("", 1).await.err().unwrap(), FAILED);
        let allowed = |s: &str, initial| client.api.allowed(&Url::parse(s).unwrap(), initial);
        assert!(allowed("https://d.pcs.baidu.com/file/a", true));
        assert!(allowed("https://cdn.baidupcs.com/a", false));
        assert!(!allowed("https://cdn.baidupcs.com/a", true));
        for suspect in [
            "https://d.pcs.baidu.com.example.org/",
            "https://notbaidupcs.com/",
            "http://d.pcs.baidu.com/",
            "https://d.pcs.baidu.com/?access_token=secret",
            "https://user@d.pcs.baidu.com/",
            "https://127.0.0.1/",
        ] {
            assert!(!allowed(suspect, true));
            assert!(!allowed(suspect, false));
        }
        Ok(())
    })
    .unwrap();
    worker.join().unwrap();
}
