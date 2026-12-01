use filemanager_core::Core;
use serde_json::{Value, json};
use std::fs;

fn setup() -> (tempfile::TempDir, Core, std::path::PathBuf) {
    let t = tempfile::tempdir().unwrap();
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().join("home"),
        t.path().join("Trash"),
    )
    .unwrap();
    fs::create_dir_all(&c.home_dir).unwrap();
    let dir = c.home_dir.clone();
    (t, c, dir)
}
fn list(c: &Core, args: Value) -> Result<Value, String> {
    c.request(json!({"op":"list_directory","args":args}))
}

#[test]
fn snapshot_pages_are_stable_scoped_and_reject_membership_changes() {
    let (_t, c, dir) = setup();
    for name in ["z", "A", "a", ".hidden"] {
        fs::write(dir.join(name), name).unwrap();
    }
    fs::create_dir(dir.join("folder")).unwrap();
    let first = list(&c, json!({"path":dir,"limit":2,"paged":true})).unwrap();
    assert!(first["snapshot"].is_string());
    assert_eq!(first["entries"][0]["name"], "folder");
    let second = list(
        &c,
        json!({"path":dir,"limit":2,"offset":first["next_offset"],"snapshot":first["snapshot"]}),
    )
    .unwrap();
    assert_eq!(second["total"], 4);
    assert_eq!(second["next_offset"], 4);
    assert_eq!(second["snapshot"], first["snapshot"]);
    assert_ne!(first["entries"][1]["path"], second["entries"][0]["path"]);
    assert!(
        list(
            &c,
            json!({"path":dir,"show_hidden":true,"snapshot":first["snapshot"],"offset":2})
        )
        .is_err()
    );
    assert!(
        list(
            &c,
            json!({"path":dir.join("folder"),"snapshot":first["snapshot"],"offset":2})
        )
        .is_err()
    );
    fs::write(dir.join("new"), "new").unwrap();
    assert!(
        list(
            &c,
            json!({"path":dir,"snapshot":first["snapshot"],"offset":2})
        )
        .is_err()
    );
    let fresh = list(&c, json!({"path":dir,"limit":2,"paged":true})).unwrap();
    assert_eq!(fresh["total"], 5);
    assert_ne!(fresh["snapshot"], first["snapshot"]);
}

#[test]
fn cached_names_refresh_file_metadata_on_each_page_and_do_not_cross_core_instances() {
    let (_t, c, dir) = setup();
    fs::write(dir.join("a"), "a").unwrap();
    fs::write(dir.join("b"), "b").unwrap();
    let first = list(&c, json!({"path":dir,"limit":1,"paged":true})).unwrap();
    fs::write(dir.join("b"), "changed contents").unwrap();
    let second = list(
        &c,
        json!({"path":dir,"snapshot":first["snapshot"],"offset":1,"limit":1,"paged":true}),
    )
    .unwrap();
    assert_eq!(second["entries"][0]["size"], 16);
    let (_t2, other, _) = setup();
    assert!(
        list(
            &other,
            json!({"path":dir,"snapshot":first["snapshot"],"offset":1})
        )
        .is_err()
    );
}

#[test]
fn cache_eviction_has_a_recoverable_error_and_legacy_offset_still_works() {
    let (_t, c, home) = setup();
    let dir = home.join("paged");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("a"), "a").unwrap();
    fs::write(dir.join("b"), "b").unwrap();
    let first = list(&c, json!({"path":dir,"limit":1,"paged":true})).unwrap();
    for i in 0..5 {
        let other = home.join(format!("other-{i}"));
        fs::create_dir(&other).unwrap();
        fs::write(other.join("one"), "one").unwrap();
        fs::write(other.join("two"), "two").unwrap();
        list(&c, json!({"path":other,"limit":1,"paged":true})).unwrap();
    }
    assert!(
        list(
            &c,
            json!({"path":dir,"snapshot":first["snapshot"],"offset":1})
        )
        .is_err()
    );
    assert_eq!(
        list(&c, json!({"path":dir,"offset":1,"limit":1,"paged":true})).unwrap()["entries"][0]["name"],
        "b"
    );
}

#[test]
fn complete_and_legacy_listings_do_not_evict_an_active_paged_view() {
    let (_t, c, dir) = setup();
    let paged = dir.join("paged");
    fs::create_dir(&paged).unwrap();
    for name in ["a", "b"] {
        fs::write(paged.join(name), name).unwrap();
    }
    let first = list(&c, json!({"path":paged,"limit":1,"paged":true})).unwrap();
    for i in 0..8 {
        let small = dir.join(format!("small-{i}"));
        fs::create_dir(&small).unwrap();
        fs::write(small.join("file"), "file").unwrap();
        list(&c, json!({"path":small,"limit":1000,"paged":true})).unwrap();
        list(&c, json!({"path":small})).unwrap();
    }
    let second = list(
        &c,
        json!({"path":paged,"offset":1,"limit":1,"snapshot":first["snapshot"]}),
    )
    .unwrap();
    assert_eq!(second["entries"][0]["name"], "b");
}

#[test]
#[ignore = "repeatable 100000-file performance measurement"]
fn directory_pagination_budget_100k() {
    let (_t, c, dir) = setup();
    for i in 0..100_000 {
        fs::write(dir.join(format!("item-{i:06}.txt")), "x").unwrap();
    }
    let start = std::time::Instant::now();
    let first = list(&c, json!({"path":dir,"limit":1000,"paged":true})).unwrap();
    let first_time = start.elapsed();
    let start = std::time::Instant::now();
    let second = list(
        &c,
        json!({"path":dir,"snapshot":first["snapshot"],"offset":1000,"limit":1000,"paged":true}),
    )
    .unwrap();
    let next_time = start.elapsed();
    assert_eq!(first["total"], 100_000);
    assert_eq!(second["entries"][0]["name"], "item-001000.txt");
    println!("100000 files: first 1000 {first_time:?}, next 1000 {next_time:?}");
}
