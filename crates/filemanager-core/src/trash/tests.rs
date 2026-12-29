use super::*;
use std::os::unix::fs::symlink;

fn setup() -> (tempfile::TempDir, Core) {
    let temp = tempfile::tempdir().unwrap();
    let parent = temp.path();
    let core =
        Core::with_paths(parent.join("data"), parent.to_owned(), parent.join("Trash")).unwrap();
    (temp, core)
}

fn trash(core: &Core, name: &str) -> TrashItem {
    let path = core.home_dir.join(name);
    fs::write(&path, name).unwrap();
    let item = plan(core, &path).unwrap();
    apply(core, &item).unwrap();
    item
}

fn snapshot(core: &Core) -> Vec<Value> {
    let listed = core.request(json!({"op":"list_trash"})).unwrap();
    listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| json!({"info":row["item"]["info"],"token":row["token"]}))
        .collect()
}

fn request(core: &Core, args: Value) -> Result<Value> {
    core.request(json!({"op":"trash_batch","args":args}))
}

#[test]
fn restore_reports_each_result_and_does_not_overwrite() {
    let (_temp, core) = setup();
    let first = trash(&core, "first.txt");
    let second = trash(&core, "second.png");
    let items = snapshot(&core);
    assert_eq!(items.len(), 2);
    assert_eq!(snapshot(&core), items);
    fs::write(&first.original, "new").unwrap();
    let result = request(&core, json!({"action":"restore","items":items})).unwrap();
    assert_eq!(result["results"].as_array().unwrap().len(), 2);
    for row in result["results"].as_array().unwrap() {
        if row["info"] == first.info {
            assert!(row["error"].is_string());
        } else {
            assert_eq!(row["path"], second.original);
        }
    }
    assert_eq!(fs::read_to_string(&second.original).unwrap(), "second.png");
    assert_eq!(fs::read_to_string(&first.original).unwrap(), "new");
    let result = request(
        &core,
        json!({"action":"restore","destination":core.home_dir,"items":snapshot(&core)}),
    )
    .unwrap();
    assert_eq!(
        result["results"][0]["path"],
        paths::encode(&core.home_dir.join("first 2.txt"))
    );
    assert!(snapshot(&core).is_empty());
}

#[test]
fn delete_requires_confirmation_and_only_removes_current_selected_items() {
    let (_temp, core) = setup();
    let selected = trash(&core, "selected");
    let replaced = trash(&core, "replaced");
    let altered = trash(&core, "altered");
    let mut items = snapshot(&core);
    let late = trash(&core, "arrived later");
    fs::rename(&replaced.trashed, core.home_dir.join("old")).unwrap();
    fs::write(&replaced.trashed, "replaced").unwrap();
    fs::write(
        &altered.info,
        "[Trash Info]\nPath=/different\nDeletionDate=2026-01-01T01:23:45\n",
    )
    .unwrap();
    let outside = core.home_dir.join("outside.trashinfo");
    fs::write(&outside, "untouched").unwrap();
    items.push(json!({"info":outside,"token":items[0]["token"]}));
    assert!(request(&core, json!({"action":"delete","items":items})).is_err());
    assert!(request(&core,json!({"action":"delete","items":items,"confirmation":"DELETE","destination":core.home_dir})).is_err());
    assert!(
        request(
            &core,
            json!({"action":"delete","items":[items[0],items[0]],"confirmation":"DELETE"})
        )
        .is_err()
    );
    assert!(Path::new(&selected.trashed).exists());
    let result = request(
        &core,
        json!({"action":"delete","items":items,"confirmation":"DELETE"}),
    )
    .unwrap();
    let rows = result["results"].as_array().unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows.iter().filter(|r| r["error"].is_string()).count(), 3);
    assert!(!Path::new(&selected.trashed).exists());
    assert!(!Path::new(&selected.info).exists());
    for other in [&replaced, &altered, &late] {
        assert!(Path::new(&other.trashed).exists());
        assert!(Path::new(&other.info).exists());
    }
    assert_eq!(fs::read_to_string(outside).unwrap(), "untouched");
}

#[test]
fn malformed_metadata_cannot_select_parent_or_follow_links() {
    let (_temp, core) = setup();
    let item = trash(&core, "real");
    let info = core.trash_dir.join("info");
    let files = core.trash_dir.join("files");
    for name in ["..trashinfo", "...trashinfo"] {
        fs::copy(&item.info, info.join(name)).unwrap();
    }
    symlink(&item.info, info.join("spoof.trashinfo")).unwrap();
    fs::write(files.join("spoof"), "spoof").unwrap();
    fs::write(info.join("bad.trashinfo"), "Path=/a%好").unwrap();
    fs::write(files.join("bad"), "bad").unwrap();
    let items = snapshot(&core);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["info"], item.info);
    let external = core.home_dir.join("external");
    fs::rename(&files, &external).unwrap();
    symlink(&external, &files).unwrap();
    assert!(
        request(
            &core,
            json!({"action":"delete","items":items,"confirmation":"DELETE"})
        )
        .is_err()
    );
    assert_eq!(fs::read_dir(external).unwrap().count(), 3);
}

#[test]
fn deleting_links_and_directories_leaves_link_targets_untouched() {
    let (_temp, core) = setup();
    let outside = core.home_dir.join("outside");
    fs::write(&outside, "untouched").unwrap();
    let link = core.home_dir.join("link");
    let dir = core.home_dir.join("dir");
    fs::create_dir(&dir).unwrap();
    for path in [&link, &dir.join("nested")] {
        symlink(&outside, path).unwrap();
    }
    for path in [&link, &dir] {
        let item = plan(&core, path).unwrap();
        apply(&core, &item).unwrap();
    }
    let listed = list(&core).unwrap();
    assert!(
        listed["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["item"]["fingerprint"]["tree"].is_null())
    );
    let items = snapshot(&core);
    assert_eq!(items.len(), 2);
    let result = request(
        &core,
        json!({"action":"delete","items":items,"confirmation":"DELETE"}),
    )
    .unwrap();
    assert!(
        result["results"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["error"].is_null())
    );
    assert!(snapshot(&core).is_empty());
    assert_eq!(fs::read_to_string(outside).unwrap(), "untouched");
}

#[test]
fn legacy_restore_and_empty_still_work() {
    let (_temp, core) = setup();
    let first = trash(&core, "first.txt");
    trash(&core, "second");
    let row = list(&core).unwrap();
    assert!(
        row["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["entry"]["extension"] == "txt")
    );
    assert_eq!(
        restore_request(&core, &json!({"info":first.info})).unwrap()["restored"],
        true
    );
    assert!(empty(&core, &json!({})).is_err());
    assert_eq!(
        empty(&core, &json!({"confirmation":"EMPTY"})).unwrap()["count"],
        1
    );
    assert!(snapshot(&core).is_empty());
}

#[test]
fn restore_round_trips_encoded_paths_and_retains_cross_volume_sources() {
    let (_temp, core) = setup();
    let name = OsStr::from_bytes(b"invalid-\xff.txt");
    let path = core.home_dir.join(name);
    fs::write(&path, "contents").unwrap();
    let item = plan(&core, &path).unwrap();
    apply(&core, &item).unwrap();
    let dest = tempfile::tempdir_in(env!("CARGO_MANIFEST_DIR")).unwrap();
    let cross =
        fs::metadata(&core.home_dir).unwrap().dev() != fs::metadata(dest.path()).unwrap().dev();
    let result = request(
        &core,
        json!({"action":"restore","items":snapshot(&core),"destination":dest.path()}),
    )
    .unwrap();
    let row = &result["results"][0];
    assert_eq!(
        row["path"],
        paths::encode(&dest.path().join(name)),
        "{row:?}"
    );
    assert_eq!(
        fs::read_to_string(dest.path().join(name)).unwrap(),
        "contents"
    );
    assert_eq!(row["trash_copy_retained"] == true, cross);
    assert_eq!(snapshot(&core).len(), usize::from(cross));
    assert_eq!(paths::decode(&core, &item.trashed).unwrap().exists(), cross);
}

#[test]
fn restore_rejects_redirected_original_parent() {
    let (_temp, core) = setup();
    let parent = core.home_dir.join("before");
    let moved = core.home_dir.join("after");
    fs::create_dir(&parent).unwrap();
    let item = trash(&core, "before/item");
    fs::rename(&parent, &moved).unwrap();
    symlink(&moved, &parent).unwrap();
    let result = request(&core, json!({"action":"restore","items":snapshot(&core)})).unwrap();
    assert!(result["results"][0]["error"].is_string());
    assert!(restore(&core, &item).is_err());
    assert!(Path::new(&item.trashed).exists());
    assert!(!moved.join("item").exists());
}

#[test]
fn undo_rejects_redirected_trash_directories_and_recovers_after_repair() {
    let (_temp, core) = setup();
    let item = trash(&core, &"a".repeat(255));
    let files = core.trash_dir.join("files");
    let moved = core.home_dir.join("moved");
    fs::rename(&files, &moved).unwrap();
    symlink(&moved, &files).unwrap();
    assert!(restore(&core, &item).is_err());
    assert!(Path::new(&item.info).exists());
    assert!(!Path::new(&item.original).exists());
    fs::remove_file(&files).unwrap();
    fs::rename(&moved, &files).unwrap();
    restore(&core, &item).unwrap();
    assert_eq!(fs::read_to_string(item.original).unwrap(), "a".repeat(255));
}

#[test]
fn symlinked_xdg_parent_supports_deposit_listing_restore_and_delete() {
    let (_temp, mut core) = setup();
    let actual = core.home_dir.join("data-drive");
    fs::create_dir(&actual).unwrap();
    let alias = core.home_dir.join("share");
    symlink(&actual, &alias).unwrap();
    core.trash_dir = alias.join("Trash");
    let item = trash(&core, "document.txt");
    let items = snapshot(&core);
    assert_eq!(items[0]["info"], item.info);
    let result = request(&core, json!({"action":"restore","items":items})).unwrap();
    assert_eq!(result["results"][0]["path"], item.original);
    assert_eq!(fs::read_to_string(&item.original).unwrap(), "document.txt");
    let next = trash(&core, "another.txt");
    let actual_files = actual.join("Trash/files");
    let rejected = request(
        &core,
        json!({"action":"restore","items":snapshot(&core),"destination":actual_files}),
    )
    .unwrap();
    assert!(rejected["results"][0]["error"].is_string());
    assert!(Path::new(&next.info).exists());
    let deleted = request(
        &core,
        json!({"action":"delete","confirmation":"DELETE","items":snapshot(&core)}),
    )
    .unwrap();
    assert!(deleted["results"][0]["error"].is_null());
    assert!(snapshot(&core).is_empty());
}

#[test]
fn restore_does_not_orphan_files_in_trash_or_follow_destination_links() {
    let (_temp, core) = setup();
    let item = trash(&core, "document.txt");
    let files = core.trash_dir.join("files");
    let nested = files.join("nested");
    let alias = core.home_dir.join("alias");
    fs::create_dir(&nested).unwrap();
    symlink(&files, &alias).unwrap();
    let items = snapshot(&core);
    for path in [
        core.trash_dir.clone(),
        core.trash_dir.join("info"),
        files.clone(),
        nested,
        alias.clone(),
        alias.join("nested"),
    ] {
        let result = request(
            &core,
            json!({"action":"restore","items":items,"destination":path}),
        )
        .unwrap();
        assert!(result["results"][0]["error"].is_string(), "{path:?}");
        assert!(restore_request(&core, &json!({"info":item.info,"destination":path})).is_err());
        assert_eq!(snapshot(&core), items);
        assert!(Path::new(&item.trashed).exists());
    }
    fs::write(
        &item.info,
        format!("[Trash Info]\nPath={}/misdirected\n", files.display()),
    )
    .unwrap();
    let result = request(&core, json!({"action":"restore","items":snapshot(&core)})).unwrap();
    assert!(result["results"][0]["error"].is_string());
    assert!(Path::new(&item.info).exists());
    assert!(!files.join("misdirected").exists());
}

#[test]
fn redirected_bin_after_planning_never_receives_the_source() {
    let (_temp, core) = setup();
    let path = core.home_dir.join("original");
    fs::write(&path, "original").unwrap();
    let item = plan(&core, &path).unwrap();
    let other = core.home_dir.join("redirected");
    fs::rename(&core.trash_dir, &other).unwrap();
    symlink(&other, &core.trash_dir).unwrap();
    assert!(apply(&core, &item).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "original");
    assert_eq!(fs::read_dir(other.join("info")).unwrap().count(), 0);
}

fn trash_hard_links(core: &Core) -> Vec<TrashItem> {
    let first = core.home_dir.join("first");
    fs::write(&first, "sample").unwrap();
    fs::hard_link(&first, core.home_dir.join("second")).unwrap();
    fs::hard_link(&first, core.home_dir.join("third")).unwrap();
    ["first", "second", "third"]
        .iter()
        .map(|name| {
            let item = plan(core, &core.home_dir.join(name)).unwrap();
            apply(core, &item).unwrap();
            item
        })
        .collect()
}

#[test]
fn same_batch_handles_own_hard_link_ctime_changes_only() {
    for action in ["restore", "delete"] {
        let (_temp, core) = setup();
        let files = trash_hard_links(&core);
        let items = snapshot(&core);
        let results = request(
            &core,
            json!({"items":items,"action":action,"confirmation":"DELETE"}),
        )
        .unwrap();
        assert_eq!(results["results"].as_array().unwrap().len(), 3);
        assert!(
            results["results"]
                .as_array()
                .unwrap()
                .iter()
                .all(|r| r["error"].is_null()),
            "{results}"
        );
        assert!(snapshot(&core).is_empty());
        for file in files {
            assert!(!Path::new(&file.info).exists());
            assert!(!Path::new(&file.trashed).exists());
            if action == "restore" {
                assert_eq!(fs::metadata(file.original).unwrap().nlink(), 3);
            }
        }
    }
}

#[test]
fn hard_link_changes_never_exempt_record_or_stale_item_checks() {
    let (_temp, core) = setup();
    let files = trash_hard_links(&core);
    let mut items = snapshot(&core);
    items.sort_by_key(|entry| entry["info"].as_str().unwrap().to_string());
    fs::write(&files[1].info, "[Trash Info]\nPath=/different\n").unwrap();
    items[2]["token"] = Value::String("stale".into());
    let result = request(
        &core,
        json!({"items":items,"action":"delete","confirmation":"DELETE"}),
    )
    .unwrap();
    assert!(result["results"][0]["error"].is_null());
    for index in [1, 2] {
        assert!(result["results"][index]["error"].is_string());
        assert!(Path::new(&files[index].trashed).exists());
    }
}
