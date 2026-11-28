use filemanager_core::Core;
use serde_json::{Value, json};
use std::{fs, time::Duration};
fn setup() -> (tempfile::TempDir, Core, Value) {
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
    let s=c.request(json!({"op":"lan_start","args":{"plugin":"official.lan-transfer","bind":"127.0.0.1","destination":c.home_dir}})).unwrap();
    (t, c, s)
}
fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap()
}
fn list(s: &Value) -> Value {
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    client()
        .get(format!("{base}api/files"))
        .bearer_auth(token)
        .send()
        .unwrap()
        .json()
        .unwrap()
}
fn share(c: &Core, s: &Value, add: Value, remove: Value) -> Value {
    c.request(json!({"op":"lan_share","args":{"id":s["id"],"add":add,"remove":remove}}))
        .unwrap()
}
fn get(s: &Value, id: &str) -> reqwest::blocking::Response {
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    client()
        .get(format!("{base}api/download/{id}"))
        .bearer_auth(token)
        .send()
        .unwrap()
}
fn prepare(s: &Value, ids: Value) -> reqwest::blocking::Response {
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    client()
        .post(format!("{base}api/prepare-download"))
        .bearer_auth(token)
        .json(&json!({"ids":ids}))
        .send()
        .unwrap()
}
#[test]
fn qr_starts_empty_and_phone_cannot_browse_or_mutate_the_host() {
    let (_t, c, s) = setup();
    fs::write(c.home_dir.join("private.txt"), "private").unwrap();
    assert_eq!(list(&s)["files"], json!([]));
    let (base, token) = s["url"].as_str().unwrap().split_once('#').unwrap();
    for route in [
        "api/browse",
        "api/browse?directory=/",
        "api/download/private.txt",
        "api/share",
    ] {
        let response = client()
            .get(format!("{base}{route}"))
            .bearer_auth(token)
            .send()
            .unwrap();
        assert_eq!(
            response.status(),
            404,
            "phone route {route} must not expose filesystem"
        );
    }
    for route in ["api/request", "api/share"] {
        assert_eq!(client().post(format!("{base}{route}")).bearer_auth(token).json(&json!({"op":"lan_share","args":{"id":s["id"],"add":[c.home_dir.join("private.txt")]}})).send().unwrap().status(),404);
    }
    c.request(json!({"op":"lan_stop","args":{"id":s["id"]}}))
        .unwrap();
}
#[test]
fn desktop_can_add_remove_and_add_more_without_changing_the_qr() {
    let (_t, c, s) = setup();
    let a = c.home_dir.join("first.txt");
    let b = c.home_dir.join("second.txt");
    fs::write(&a, "first").unwrap();
    fs::write(&b, "second").unwrap();
    let added = share(&c, &s, json!([a]), json!([]));
    let first = added["files"][0]["id"].as_str().unwrap();
    assert_eq!(get(&s, first).text().unwrap(), "first");
    share(&c, &s, json!([b]), json!([]));
    let both = list(&s);
    assert_eq!(both["files"].as_array().unwrap().len(), 2);
    assert!(both["files"][0].get("path").is_none());
    assert!(both.get("places").is_none());
    share(&c, &s, json!([]), json!([first]));
    assert_eq!(get(&s, first).status(), 404);
    let rest = list(&s);
    assert_eq!(rest["files"].as_array().unwrap().len(), 1);
    assert_eq!(
        get(&s, rest["files"][0]["id"].as_str().unwrap())
            .text()
            .unwrap(),
        "second"
    );
    let status = c
        .request(json!({"op":"lan_status","args":{"id":s["id"]}}))
        .unwrap();
    assert_eq!(status["active"], true);
    assert_eq!(status["files"][0]["path"], json!(b));
    c.request(json!({"op":"lan_stop","args":{"id":s["id"]}}))
        .unwrap();
}
#[test]
fn shared_files_from_different_folders_download_as_one_zip_and_removal_revokes_it() {
    use std::io::Read;
    let (_t, c, s) = setup();
    fs::create_dir(c.home_dir.join("project")).unwrap();
    let a = c.home_dir.join("同名.txt");
    let b = c.home_dir.join("project/同名.txt");
    fs::write(&a, "first").unwrap();
    fs::write(&b, "second").unwrap();
    let added = share(&c, &s, json!([a, b]), json!([]));
    let ids = json!([added["files"][0]["id"], added["files"][1]["id"]]);
    let result = prepare(&s, ids.clone());
    assert_eq!(result.status(), 200);
    let prepared: Value = result.json().unwrap();
    let bytes = get(&s, prepared["id"].as_str().unwrap()).bytes().unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    assert_eq!(zip.len(), 2);
    for (name, want) in [("同名.txt", "first"), ("同名 2.txt", "second")] {
        let mut actual = String::new();
        zip.by_name(name)
            .unwrap()
            .read_to_string(&mut actual)
            .unwrap();
        assert_eq!(actual, want);
    }
    let prepared: Value = prepare(&s, ids.clone()).json().unwrap();
    share(&c, &s, json!([]), json!([ids[0]]));
    assert_eq!(get(&s, prepared["id"].as_str().unwrap()).status(), 404);
    assert!(!prepare(&s, ids).status().is_success());
    c.request(json!({"op":"lan_stop","args":{"id":s["id"]}}))
        .unwrap();
}
#[test]
fn changed_file_requires_explicit_desktop_resharing_and_old_handle_stays_revoked() {
    let (_t, c, s) = setup();
    let path = c.home_dir.join("report.txt");
    fs::write(&path, "old").unwrap();
    let added = share(&c, &s, json!([path]), json!([]));
    let old = added["files"][0]["id"].as_str().unwrap();
    fs::write(&path, "new content").unwrap();
    assert_eq!(get(&s, old).status(), 409);
    let current = share(&c, &s, json!([path]), json!([]));
    let new = current["files"][0]["id"].as_str().unwrap();
    assert_ne!(old, new);
    assert_eq!(get(&s, old).status(), 404);
    assert_eq!(get(&s, new).text().unwrap(), "new content");
    c.request(json!({"op":"lan_stop","args":{"id":s["id"]}}))
        .unwrap();
}
#[test]
fn invalid_desktop_changes_are_atomic_and_stopped_sessions_cannot_add_files() {
    let (_t, c, s) = setup();
    let path = c.home_dir.join("public.txt");
    fs::write(&path, "public").unwrap();
    let before = share(&c, &s, json!([path]), json!([]));
    let old = before["files"][0]["id"].clone();
    assert!(
        c.request(
            json!({"op":"lan_share","args":{"id":s["id"],"add":[c.home_dir],"remove":[old]}})
        )
        .is_err()
    );
    assert_eq!(list(&s)["files"][0]["id"], old);
    for bad in [json!({}), json!("/etc/passwd")] {
        assert!(
            c.request(json!({"op":"lan_share","args":{"id":s["id"],"add":bad,"remove":[]}}))
                .is_err()
        );
    }
    c.request(json!({"op":"lan_stop","args":{"id":s["id"]}}))
        .unwrap();
    assert!(
        c.request(json!({"op":"lan_share","args":{"id":s["id"],"add":[path],"remove":[]}}))
            .is_err()
    );
}
