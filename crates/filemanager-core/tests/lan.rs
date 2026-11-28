use filemanager_core::Core;
use serde_json::{Value, json};
use std::{fs, time::Duration};

fn setup() -> (tempfile::TempDir, Core) {
    let t = tempfile::tempdir().unwrap();
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().join("home"),
        t.path().join("Trash"),
    )
    .unwrap();
    fs::create_dir_all(&c.home_dir).unwrap();
    let info = c
        .request(json!({"op":"plugin_inspect","args":{"builtin":"official.lan-transfer"}}))
        .unwrap();
    c.request(json!({"op":"plugin_install","args":{"builtin":"official.lan-transfer","sha256":info["sha256"],"grants":info["manifest"]["permissions"]}})).unwrap();
    (t, c)
}
fn call(c: &Core, op: &str, args: Value) -> Value {
    c.request(json!({"op":op,"args":args})).unwrap()
}
fn start(c: &Core, files: Value) -> Value {
    call(
        c,
        "lan_start",
        json!({"plugin":"official.lan-transfer","bind":"127.0.0.1","paths":files,"destination":c.home_dir}),
    )
}
fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap()
}

#[test]
fn browser_clients_send_receive_keep_both_and_undo_received_files() {
    let (_t, c) = setup();
    let file = c.home_dir.join("电脑.txt");
    fs::write(&file, "computer file").unwrap();
    let s = start(&c, json!([file]));
    let url = s["url"].as_str().unwrap();
    let (base, token) = url.split_once('#').unwrap();
    assert!(s["qr_svg"].as_str().unwrap().contains("<svg"));
    let http = client();
    let page = http.get(base).send().unwrap();
    assert!(page.text().unwrap().contains("局域网传输"));
    assert_eq!(
        http.get(format!("{base}api/files"))
            .send()
            .unwrap()
            .status(),
        403
    );
    let listing: Value = http
        .get(format!("{base}api/files"))
        .bearer_auth(token)
        .send()
        .unwrap()
        .json()
        .unwrap();
    assert_eq!(listing["files"][0]["name"], "电脑.txt");
    assert!(listing["files"][0].get("path").is_none());
    let id = listing["files"][0]["id"].as_str().unwrap();
    let response = http
        .get(format!("{base}api/download/{id}?token={token}"))
        .send()
        .unwrap();
    assert_eq!(response.text().unwrap(), "computer file");
    for expected in ["手机.txt", "手机 2.txt"] {
        let r = http
            .post(format!(
                "{base}api/upload?name={}",
                filemanager_core::paths::percent_encode("手机.txt".as_bytes())
            ))
            .bearer_auth(token)
            .header("Content-Type", "application/octet-stream")
            .body("phone file")
            .send()
            .unwrap();
        assert_eq!(r.status(), 200, "{}", r.text().unwrap());
        assert_eq!(
            fs::read_to_string(c.home_dir.join(expected)).unwrap(),
            "phone file"
        );
    }
    assert_eq!(call(&c, "undo", json!({}))["count"], 1);
    assert!(!c.home_dir.join("手机 2.txt").exists());
    call(&c, "lan_stop", json!({"id":s["id"]}));
    assert_eq!(
        call(&c, "lan_status", json!({"id":s["id"]}))["active"],
        false
    );
}

#[test]
fn receiver_checks_names_origins_and_selected_file_identity() {
    let (_t, c) = setup();
    let path = c.home_dir.join("selected.txt");
    fs::write(&path, "first").unwrap();
    let s = start(&c, json!([path]));
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    let http = client();
    for name in [
        "../escape.txt",
        "/absolute.txt",
        "nested/file.txt",
        "..",
        "C:\\file.txt",
    ] {
        let r = http
            .post(format!("{base}api/upload"))
            .query(&[("name", name)])
            .bearer_auth(token)
            .body("bad")
            .send()
            .unwrap();
        assert!(!r.status().is_success());
    }
    let r = http
        .post(format!("{base}api/upload?name=blocked.txt"))
        .bearer_auth(token)
        .header("Origin", "https://unrelated.example")
        .body("bad")
        .send()
        .unwrap();
    assert_eq!(r.status(), 403);
    assert!(!c.home_dir.join("blocked.txt").exists());
    let listing: Value = http
        .get(format!("{base}api/files"))
        .bearer_auth(token)
        .send()
        .unwrap()
        .json()
        .unwrap();
    fs::rename(&path, c.home_dir.join("original.txt")).unwrap();
    fs::write(&path, "replaced").unwrap();
    let r = http
        .get(format!(
            "{base}api/download/{}",
            listing["files"][0]["id"].as_str().unwrap()
        ))
        .bearer_auth(token)
        .send()
        .unwrap();
    assert!(!r.status().is_success());
    call(&c, "lan_stop", json!({"id":s["id"]}));
}

#[test]
fn plugin_disablement_stops_sessions_and_blocks_new_ones() {
    let (_t, c) = setup();
    let s = start(&c, json!([]));
    assert!(c.prepare_restart().is_err());
    call(
        &c,
        "plugin_manage",
        json!({"id":"official.lan-transfer","action":"enable","enabled":false}),
    );
    assert_eq!(
        call(&c, "lan_status", json!({"id":s["id"]}))["active"],
        false
    );
    assert!(c.request(json!({"op":"lan_start","args":{"plugin":"official.lan-transfer","bind":"127.0.0.1","paths":[],"destination":c.home_dir}})).is_err());
}

#[test]
fn truncated_and_cancelled_uploads_never_publish_partial_files() {
    use std::io::{Read, Write};
    let (_t, c) = setup();
    let s = start(&c, json!([]));
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    let address = base.strip_prefix("http://").unwrap().trim_end_matches('/');
    let mut stream = std::net::TcpStream::connect(address).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    write!(stream,"POST /api/upload?name=partial.txt HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\nContent-Length: 100000\r\nContent-Type: application/octet-stream\r\n\r\nshort").unwrap();
    stream.shutdown(std::net::Shutdown::Write).unwrap();
    let mut response = String::new();
    let _ = stream.read_to_string(&mut response);
    assert!(!c.home_dir.join("partial.txt").exists());
    let mut stream = std::net::TcpStream::connect(address).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    write!(stream,"POST /api/upload?name=cancelled.txt HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\nContent-Length: 100000\r\n\r\nshort").unwrap();
    call(&c, "lan_stop", json!({"id":s["id"]}));
    let mut response = String::new();
    let _ = stream.read_to_string(&mut response);
    assert!(!c.home_dir.join("cancelled.txt").exists());
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while fs::read_dir(&c.home_dir).unwrap().next().is_some() {
        assert!(
            std::time::Instant::now() < deadline,
            "temporary upload was not cleaned up"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn stopping_during_a_database_wait_prevents_late_publication() {
    let (_t, c) = setup();
    let s = start(&c, json!([]));
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    let db = rusqlite::Connection::open(c.data_dir.join("filemanager.sqlite")).unwrap();
    db.execute_batch("BEGIN IMMEDIATE").unwrap();
    let url = format!("{base}api/upload?name=after-stop.txt");
    let token = token.to_owned();
    let upload = std::thread::spawn(move || {
        client()
            .post(url)
            .bearer_auth(token)
            .body("complete")
            .send()
            .unwrap()
            .status()
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while fs::read_dir(&c.home_dir).unwrap().next().is_none() {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    std::thread::sleep(Duration::from_millis(200));
    call(&c, "lan_stop", json!({"id":s["id"]}));
    db.execute_batch("ROLLBACK").unwrap();
    // The connection may close outright when the service is stopped.
    let _ = upload.join();
    std::thread::sleep(Duration::from_millis(100));
    assert!(!c.home_dir.join("after-stop.txt").exists());
}

#[test]
fn moved_receive_folders_do_not_retain_partial_uploads() {
    use std::io::Write;
    let (_t, c) = setup();
    let receive = c.home_dir.join("receive");
    fs::create_dir(&receive).unwrap();
    let s = call(
        &c,
        "lan_start",
        json!({"plugin":"official.lan-transfer","bind":"127.0.0.1","paths":[],"destination":receive}),
    );
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    let address = base.strip_prefix("http://").unwrap().trim_end_matches('/');
    let mut stream = std::net::TcpStream::connect(address).unwrap();
    write!(stream,"POST /api/upload?name=partial.txt HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\nContent-Length: 100000\r\n\r\nshort").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while fs::read_dir(&receive).unwrap().next().is_none() {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
    let moved = c.home_dir.join("moved");
    fs::rename(&receive, &moved).unwrap();
    call(&c, "lan_stop", json!({"id":s["id"]}));
    drop(stream);
    while fs::read_dir(&moved).unwrap().next().is_some() {
        assert!(
            std::time::Instant::now() < deadline,
            "partial upload leaked in moved directory"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn long_ascii_and_unicode_names_still_keep_both_files() {
    let (_t, c) = setup();
    let s = start(&c, json!([]));
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    let http = client();
    for name in [
        format!("{}.txt", "a".repeat(251)),
        format!("{}ab.txt", "文".repeat(83)),
    ] {
        assert_eq!(name.len(), 255);
        let mut names = Vec::new();
        for _ in 0..2 {
            let r = http
                .post(format!("{base}api/upload"))
                .query(&[("name", &name)])
                .bearer_auth(token)
                .body("long name")
                .send()
                .unwrap();
            assert_eq!(r.status(), 200, "{}", r.text().unwrap());
            let result: Value = r.json().unwrap();
            let received = result["name"].as_str().unwrap();
            assert!(received.len() <= 255);
            assert_eq!(
                fs::read_to_string(c.home_dir.join(received)).unwrap(),
                "long name"
            );
            names.push(received.to_owned());
        }
        assert_ne!(names[0], names[1]);
    }
    call(&c, "lan_stop", json!({"id":s["id"]}));
}

#[test]
fn closing_the_main_window_stops_all_sessions() {
    let (_t, c) = setup();
    let a = start(&c, json!([]));
    let b = start(&c, json!([]));
    call(&c, "lan_stop_all", json!({}));
    for s in [a, b] {
        assert_eq!(
            call(&c, "lan_status", json!({"id":s["id"]}))["active"],
            false
        );
    }
}
