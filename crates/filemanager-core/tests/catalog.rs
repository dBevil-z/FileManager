use filemanager_core::Core;
use serde_json::{Value, json};
#[test]
fn workspace_bookmark_links_persist_and_undo() {
    let t = tempfile::tempdir().unwrap();
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    let call = |op: &str, args: Value| c.request(json!({"op":op,"args":args})).unwrap();
    let data = json!({"workspaces":[{"id":"w","name":"Work","links":["b"]}],"bookmarks":[{"id":"b","url":"https://example.com","collections":["c"]}],"collections":[{"id":"c","name":"Links"}]});
    let r = call(
        "catalog_save",
        json!({"namespace":"catalog","data":data,"revision":0}),
    );
    assert_eq!(r["revision"], 1);
    assert!(
        c.request(
            json!({"op":"catalog_save","args":{"namespace":"catalog","data":{},"revision":0}})
        )
        .is_err()
    );
    call("undo", json!({}));
    assert!(call("catalog_get", json!({"namespace":"catalog"}))["data"].is_null());
}

#[test]
fn consecutive_catalog_undos_restore_each_prior_state() {
    let t = tempfile::tempdir().unwrap();
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    for data in [
        json!({"workspaces":[{"id":"a"}]}),
        json!({"workspaces":[{"id":"a"},{"id":"b"}]}),
    ] {
        c.request(json!({"op":"catalog_save","args":{"data":data}}))
            .unwrap();
    }
    assert_eq!(
        c.request(json!({"op":"undo"})).unwrap()["conflicts"],
        json!([])
    );
    assert_eq!(
        c.request(json!({"op":"catalog_get"})).unwrap()["data"]["workspaces"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        c.request(json!({"op":"undo"})).unwrap()["conflicts"],
        json!([])
    );
    assert!(c.request(json!({"op":"catalog_get"})).unwrap()["data"].is_null());
}

#[test]
fn legacy_database_is_opened_in_place_with_settings_and_history_intact() {
    let t = tempfile::tempdir().unwrap();
    let state = t.path().join("state");
    let c = filemanager_core::Core::with_paths(
        state.clone(),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    c.request(serde_json::json!({"op":"catalog_save","args":{"namespace":"settings","data":{"theme":"dark","skin":"forest"}}})).unwrap();
    drop(c);
    std::fs::rename(
        state.join("filemanager.sqlite"),
        state.join("fileos.sqlite"),
    )
    .unwrap();
    let c = filemanager_core::Core::with_paths(
        state.clone(),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    let v = c.request(serde_json::json!({"op":"bootstrap"})).unwrap();
    assert_eq!(v["settings"]["data"]["skin"], "forest");
    assert!(!state.join("filemanager.sqlite").exists());
}

#[test]
fn shelf_history_identifies_the_change_and_undo_restores_pin_order() {
    let t = tempfile::tempdir().unwrap();
    let core = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    for pins in [json!([]), json!(["/a", "/b"]), json!(["/b", "/a"])] {
        core.request(json!({"op":"catalog_save","args":{"data":{"shelf":pins}}}))
            .unwrap();
    }
    let history = core.history().unwrap();
    assert_eq!(history["items"][0]["label"], "更新 Drop Shelf 固定目录");
    assert_eq!(history["items"][2]["label"], "更新工作空间与书签");
    core.request(json!({"op":"undo","args":{"id":history["items"][0]["id"]}}))
        .unwrap();
    assert_eq!(
        core.request(json!({"op":"catalog_get"})).unwrap()["data"]["shelf"],
        json!(["/a", "/b"])
    );
}

#[test]
fn favourite_history_restores_names_and_order() {
    let t = tempfile::tempdir().unwrap();
    let core = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    let first = json!({"id":"a","name":"A","path":"/a"});
    let second = json!({"id":"b","name":"B","path":"/b"});
    let original = json!([first, second]);
    for folders in [
        original.clone(),
        json!([second,{"id":"a","name":"Project","path":"/a"}]),
    ] {
        core.request(json!({"op":"catalog_save","args":{"data":{"favourites":folders}}}))
            .unwrap();
    }
    let history = core.history().unwrap();
    assert_eq!(history["items"][0]["label"], "更新收藏目录");
    core.request(json!({"op":"undo","args":{"id":history["items"][0]["id"]}}))
        .unwrap();
    assert_eq!(
        core.request(json!({"op":"catalog_get"})).unwrap()["data"]["favourites"],
        original
    );
}

#[test]
fn desktop_rejects_bookmark_credentials() {
    let t = tempfile::tempdir().unwrap();
    let core = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    let err = core.request(json!({"op":"desktop_action","args":{"action":"open_url","url":"https://user:secret@example.org"}})).unwrap_err();
    assert!(err.contains("账号"));
}
