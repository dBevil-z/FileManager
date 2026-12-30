use filemanager_core::Core;
#[test]
fn cleanup_moves_only_a_verified_extra_copy_and_undoes() {
    let (t, c) = setup();
    let d = t.path().join("copies");
    fs::create_dir(&d).unwrap();
    old(&d.join("a.txt"), "same");
    old(&d.join("b.txt"), "same");
    let scan = call(&c, "clean_scan", json!({"roots":[d]}));
    let category = scan["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == "duplicates")
        .unwrap();
    let extra = category["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["selected"] == true)
        .cloned()
        .collect::<Vec<_>>();
    call(
        &c,
        "clean_apply",
        json!({"category":"duplicates","items":extra,"groups":category["groups"]}),
    );
    assert!(d.join("a.txt").exists());
    assert!(!d.join("b.txt").exists());
    call(&c, "undo", json!({}));
    assert!(d.join("b.txt").exists());
}
use serde_json::{Value, json};
use std::{
    fs,
    os::unix::fs::symlink,
    time::{Duration, SystemTime},
};
fn setup() -> (tempfile::TempDir, Core) {
    let t = tempfile::tempdir().unwrap();
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    (t, c)
}
fn call(c: &Core, op: &str, args: Value) -> Value {
    c.request(json!({"op":op,"args":args})).unwrap()
}
#[test]
fn duplicate_cleanup_never_relies_on_a_trashed_copy() {
    let (t, core) = setup();
    let root = t.path().join("drive");
    fs::create_dir(&root).unwrap();
    let original = root.join("original");
    let keeper = root.join("a");
    fs::write(&original, "same").unwrap();
    fs::write(&keeper, "same").unwrap();
    let scan = |roots: Value| {
        call(
            &core,
            "clean_scan",
            json!({"category":"duplicates","roots":roots}),
        )["categories"][0]
            .clone()
    };
    let plan = scan(json!([root]));
    let candidate = &plan["items"][1];
    assert_eq!(candidate["entry"]["path"], json!(original));
    fs::remove_file(keeper).unwrap();
    for bin in [
        root.join(".Trash-1000/files"),
        root.join(".Trash/1000/files"),
        t.path().join("Trash/files"),
        t.path().join("state/backup"),
    ] {
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("copy"), "same").unwrap();
        let alias = t.path().join("alias");
        symlink(&bin, &alias).unwrap();
        assert_eq!(scan(json!([root, alias]))["groups"], json!([]));
        let mut groups = plan["groups"].clone();
        groups[0]["items"][0]["entry"]["path"] = json!(alias.join("copy"));
        let args = json!({"category":"duplicates","groups":groups,"items":[candidate]});
        assert!(
            core.request(json!({"op":"clean_apply","args":args}))
                .is_err()
        );
        assert!(original.exists());
        fs::remove_file(alias).unwrap();
    }
}
fn old(p: &std::path::Path, text: &str) {
    fs::write(p, text).unwrap();
    fs::File::options()
        .write(true)
        .open(p)
        .unwrap()
        .set_times(
            fs::FileTimes::new().set_modified(SystemTime::now() - Duration::from_secs(86400 * 180)),
        )
        .unwrap();
}
#[test]
fn tidy_skips_active_downloads_and_new_files_and_undoes() {
    let (t, c) = setup();
    let d = t.path().join("Downloads");
    fs::create_dir(&d).unwrap();
    old(&d.join("old.pdf"), "PDF");
    old(&d.join("active.pdf.part"), "PART");
    fs::write(d.join("new.jpg"), "NEW").unwrap();
    let p = call(&c, "tidy_plan", json!({"path":d}));
    assert_eq!(p["items"].as_array().unwrap().len(), 1);
    assert_eq!(p["skipped"].as_array().unwrap().len(), 2);
    call(&c, "tidy_apply", json!({"plan":p}));
    assert!(d.join("文档/old.pdf").is_file());
    call(&c, "undo", json!({}));
    assert!(d.join("old.pdf").is_file());
}
#[test]
fn duplicate_scan_hashes_content_and_keeps_one_real_copy() {
    let (t, c) = setup();
    let d = t.path().join("files");
    fs::create_dir(&d).unwrap();
    old(&d.join("a.txt"), "same content");
    old(&d.join("b.txt"), "same content");
    old(&d.join("c.txt"), "different !!");
    fs::hard_link(d.join("a.txt"), d.join("hard.txt")).unwrap();
    symlink(&d, d.join("loop")).unwrap();
    let v = call(&c, "clean_scan", json!({"roots":[d]}));
    let g = v["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == "duplicates")
        .unwrap();
    assert_eq!(g["groups"].as_array().unwrap().len(), 1);
    assert_eq!(g["groups"][0]["items"].as_array().unwrap().len(), 2);
    assert_eq!(g["reclaimable"], 12);
    assert_eq!(
        g["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| v["selected"] == true)
            .count(),
        1
    );
    assert!(d.join("b.txt").exists());
}
#[test]
fn stale_tidy_plan_does_not_move_changed_files() {
    let (t, c) = setup();
    let d = t.path().join("files");
    fs::create_dir(&d).unwrap();
    old(&d.join("file.pdf"), "old");
    let p = call(&c, "tidy_plan", json!({"path":d}));
    fs::write(d.join("file.pdf"), "new contents").unwrap();
    assert!(
        c.request(json!({"op":"tidy_apply","args":{"plan":p}}))
            .is_err()
    );
    assert!(d.join("file.pdf").exists());
}
#[test]
fn markdown_save_rejects_external_changes() {
    let (t, c) = setup();
    let p = t.path().join("note.md");
    fs::write(&p, "# Original").unwrap();
    let r = call(&c, "read_text", json!({"path":p}));
    let poll = call(&c, "read_text", json!({"path":p,"revision_only":true}));
    assert_eq!(poll, json!({"revision":r["revision"]}));
    fs::write(&p, "# External").unwrap();
    assert_ne!(
        call(&c, "read_text", json!({"path":p,"revision_only":true})),
        poll
    );
    assert!(
        c.request(
            json!({"op":"write_text","args":{"path":p,"text":"# Mine","revision":r["revision"]}})
        )
        .is_err()
    );
    assert_eq!(fs::read_to_string(p).unwrap(), "# External");
}

#[test]
fn a_save_cannot_recreate_a_file_moved_after_opening() {
    let (t, c) = setup();
    let path = t.path().join("document.md");
    let moved = t.path().join("renamed.md");
    fs::write(&path, "original text").unwrap();
    let r = call(&c, "read_text", json!({"path":path}));
    fs::rename(&path, &moved).unwrap();
    assert!(c.request(json!({"op":"write_text","args":{"path":path,"text":"edited text","revision":r["revision"]}})).is_err());
    assert!(!path.exists());
    assert_eq!(fs::read_to_string(moved).unwrap(), "original text");
}

#[test]
fn consecutive_text_saves_can_be_undone_after_restarting() {
    let (t, c) = setup();
    let path = t.path().join("notes.md");
    fs::write(&path, "original").unwrap();
    for text in ["first revision", "second revision"] {
        let previous = call(&c, "read_text", json!({"path":path}));
        call(
            &c,
            "write_text",
            json!({"path":path,"text":text,"revision":previous["revision"]}),
        );
    }
    drop(c);
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    for text in ["first revision", "original"] {
        let result = call(&c, "undo", json!({}));
        assert_eq!(result["conflicts"], json!([]));
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
    }
}

#[test]
fn exported_reports_do_not_overwrite_and_remain_undoable() {
    let t = tempfile::tempdir().unwrap();
    let c = filemanager_core::Core::with_paths(
        t.path().join("state"),
        t.path().to_owned(),
        t.path().join("Trash"),
    )
    .unwrap();
    let v=c.request(serde_json::json!({"op":"create_text","args":{"directory":t.path(),"name":"report.csv","text":"file,size\na.txt,12"}})).unwrap();
    assert!(v.is_object());
    assert!(c.request(serde_json::json!({"op":"create_text","args":{"directory":t.path(),"name":"report.csv","text":"must not replace"}})).is_err());
    assert_eq!(
        std::fs::read_to_string(t.path().join("report.csv")).unwrap(),
        "file,size\na.txt,12"
    );
    c.request(serde_json::json!({"op":"undo"})).unwrap();
    assert!(!t.path().join("report.csv").exists());
}

#[test]
fn cleanup_overview_samples_common_folders_without_reading_duplicates_or_traversing_links() {
    let (t, core) = setup();
    for dir in [
        "Downloads",
        "Desktop",
        "Documents",
        "Videos",
        ".cache/pip",
        ".cache/other",
    ] {
        fs::create_dir_all(t.path().join(dir)).unwrap();
    }
    let mb = 1024 * 1024;
    for (dir, size) in [
        ("Downloads", 2),
        ("Desktop", 3),
        ("Videos", 4),
        ("Documents", 5),
    ] {
        fs::File::create(t.path().join(dir).join("large.bin"))
            .unwrap()
            .set_len(size * mb)
            .unwrap();
    }
    old(&t.path().join("Downloads/old"), "same");
    old(&t.path().join("Downloads/package.deb"), "same");
    fs::write(t.path().join(".cache/pip/cache"), "cache").unwrap();
    fs::write(t.path().join(".cache/other/private.deb"), "unknown").unwrap();
    fs::hard_link(
        t.path().join("Downloads/large.bin"),
        t.path().join("Documents/copy"),
    )
    .unwrap();
    symlink(
        t.path().join(".cache/other"),
        t.path().join("Downloads/alias"),
    )
    .unwrap();
    symlink(t.path().join(".cache/other"), t.path().join(".cache/uv")).unwrap();
    let report = call(&core, "clean_scan", json!({"overview":true,"large_mb":1}));
    let categories = report["categories"].as_array().unwrap();
    assert_eq!(categories.len(), 4);
    let cat = |id: &str| categories.iter().find(|c| c["id"] == id).unwrap();
    assert_eq!(cat("large")["count"], 4);
    assert_eq!(cat("large")["size"], 14 * mb);
    assert_eq!(cat("large")["files"].as_array().unwrap().len(), 3);
    assert_eq!(
        cat("large")["files"][0]["path"],
        json!(t.path().join("Documents/large.bin"))
    );
    assert_eq!(cat("large")["files"][2]["size"], 3 * mb);
    assert_eq!(cat("installers")["count"], 1);
    assert_eq!(cat("caches")["count"], 1);
    assert_eq!(cat("old")["count"], 1);
    let focused = call(
        &core,
        "clean_scan",
        json!({"category":"large","large_mb":1}),
    );
    assert_eq!(
        focused["categories"][0]["items"].as_array().unwrap().len(),
        4
    );
    fs::create_dir(t.path().join(".config")).unwrap();
    fs::write(
        t.path().join(".config/user-dirs.dirs"),
        "XDG_DOWNLOAD_DIR=\"$HOME\"",
    )
    .unwrap();
    let home_disabled = call(&core, "clean_scan", json!({"overview":true,"large_mb":99}));
    let categories = home_disabled["categories"].as_array().unwrap();
    assert_eq!(categories.len(), 1);
    assert_eq!(categories[0]["id"], "caches");
}

#[test]
fn cleanup_overview_jobs_are_hidden_and_consumed_once() {
    let (_t, core) = setup();
    let job = call(
        &core,
        "job_start",
        json!({"op":"clean_scan","args":{"overview":true}}),
    );
    assert_eq!(call(&core, "jobs", json!({})), json!([]));
    let args = json!({"result_id":job["id"],"only_requested":true,"consume":true});
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        let state = &call(&core, "jobs", args.clone())[0];
        if state["status"] == "done" {
            assert_eq!(state["result"]["categories"], json!([]));
            assert_eq!(call(&core, "jobs", args), json!([]));
            break;
        }
        assert_ne!(state["status"], "failed", "{state}");
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn focused_cleanup_checks_overlapping_rules_and_thresholds() {
    let (t, core) = setup();
    let downloads = t.path().join("Downloads");
    fs::create_dir(&downloads).unwrap();
    old(&downloads.join("tool.deb"), "installer");
    let video = downloads.join("Screencast-1.webm");
    fs::File::create(&video)
        .unwrap()
        .set_len(2 * 1024 * 1024)
        .unwrap();
    let cache = t.path().join(".cache/pip");
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("tool.deb"), b"installer").unwrap();
    let mail = t.path().join(".local/share/akonadi/file_db_data");
    fs::create_dir_all(&mail).unwrap();
    fs::write(mail.join("message"), b"mail").unwrap();

    let all = call(&core, "clean_scan", json!({"large_mb":1}));
    assert_eq!(all["categories"].as_array().unwrap().len(), 9);
    assert_eq!(all["categories"][1]["groups"].as_array().unwrap().len(), 1);
    assert_eq!(
        all["categories"][1]["items"][0]["entry"]["path"],
        json!(downloads.join("tool.deb"))
    );
    assert_eq!(all["categories"][1]["items"][0]["keeper"], true);
    for (id, count) in [
        ("old", 1),
        ("mail", 1),
        ("installers", 2),
        ("large", 1),
        ("caches", 1),
        ("recordings", 1),
        ("duplicates", 2),
    ] {
        let scan = call(
            &core,
            "clean_scan",
            json!({"category":id,"large_mb":1,"old_days":30}),
        );
        assert_eq!(scan["categories"].as_array().unwrap().len(), 1);
        let cat = &scan["categories"][0];
        assert_eq!(cat["id"], id);
        assert_eq!(cat["items"].as_array().unwrap().len(), count, "{scan}");
        if id == "old" {
            assert!(cat["items"][0]["reason"].as_str().unwrap().contains("30"));
        }
        if id == "large" {
            assert_eq!(cat["items"][0]["reason"], "文件大于 1 MB");
        }
    }
    for args in [
        json!({"category":"large","large_mb":2}),
        json!({"category":"old","old_days":365}),
    ] {
        assert_eq!(
            call(&core, "clean_scan", args)["categories"][0]["items"],
            json!([])
        );
    }
    for args in [
        json!({"category":"unknown"}),
        json!({"large_mb":0}),
        json!({"old_days":u64::MAX}),
    ] {
        assert!(
            core.request(json!({"op":"clean_scan","args":args}))
                .is_err()
        );
    }
    let scan = call(
        &core,
        "clean_scan",
        json!({"roots":[downloads,t.path().join("missing")],"category":"installers"}),
    );
    assert_eq!(scan["errors"].as_array().unwrap().len(), 1);
    assert_eq!(scan["categories"][0]["items"].as_array().unwrap().len(), 1);
}

#[test]
fn cleanup_rechecks_the_designated_copy_after_switching() {
    let (t, core) = setup();
    let d = t.path().join("Downloads");
    fs::create_dir(&d).unwrap();
    for name in ["a", "b", "c"] {
        old(&d.join(name), "same");
    }
    let mut scan = call(&core, "clean_scan", json!({"category":"duplicates"}));
    let groups = &mut scan["categories"][0]["groups"];
    groups[0]["items"][0]["keeper"] = json!(false);
    groups[0]["items"][2]["keeper"] = json!(true);
    let args = json!({"category":"duplicates","items":[groups[0]["items"][0]],"groups":groups});
    fs::rename(d.join("c"), d.join("kept")).unwrap();
    assert!(
        core.request(json!({"op":"clean_apply","args":args}))
            .is_err()
    );
    symlink(d.join("a"), d.join("c")).unwrap();
    assert!(
        core.request(json!({"op":"clean_apply","args":args}))
            .is_err()
    );
    assert!(d.join("a").is_file());
    fs::rename(d.join("kept"), d.join("c")).unwrap();
    call(&core, "clean_apply", args);
    assert!(!d.join("a").exists());
    assert!(d.join("c").is_file());
    call(&core, "undo", json!({}));
    assert!(d.join("a").is_file());
}

#[test]
fn cleanup_job_keeps_checked_count_when_total_was_unknown() {
    let (t, core) = setup();
    let d = t.path().join("Downloads");
    fs::create_dir(&d).unwrap();
    old(&d.join("a.deb"), "installer");
    let job = call(
        &core,
        "job_start",
        json!({"op":"clean_scan","args":{"category":"installers"}}),
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        let jobs = call(
            &core,
            "jobs",
            json!({"result_id":job["id"],"only_requested":true}),
        );
        let state = &jobs[0];
        if state["status"] == "done" {
            assert_eq!(state["completed"], 2);
            assert_eq!(state["completed"], state["result"]["visited"]);
            break;
        }
        assert_ne!(state["status"], "failed", "{state}");
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn cleanup_checks_exact_metadata_after_a_json_round_trip() {
    let (t, core) = setup();
    let d = t.path().join("Downloads");
    fs::create_dir(&d).unwrap();
    let file = d.join("tool.deb");
    let handle = fs::File::create(&file).unwrap();
    let modified = SystemTime::UNIX_EPOCH + Duration::new(1_800_000_000, 2146);
    let set_time = |time| {
        handle
            .set_times(fs::FileTimes::new().set_modified(time))
            .unwrap()
    };
    set_time(modified);
    let scan = call(&core, "clean_scan", json!({"category":"installers"}));
    let args = json!({"category":"installers","items":scan["categories"][0]["items"]});
    let args: Value = serde_json::from_str(&args.to_string()).unwrap();
    set_time(modified + Duration::from_secs(1));
    assert!(
        core.request(json!({"op":"clean_apply","args":args}))
            .is_err()
    );
    assert!(file.exists());
    set_time(modified);
    call(&core, "clean_apply", args);
    assert!(!file.exists());
}

#[test]
fn cleanup_never_offers_a_cache_alias_outside_the_allowlist() {
    let (t, core) = setup();
    let cache = t.path().join(".cache/pip");
    let docs = t.path().join("Documents");
    fs::create_dir_all(cache.parent().unwrap()).unwrap();
    fs::create_dir(&docs).unwrap();
    fs::write(docs.join("report.txt"), "work").unwrap();
    symlink(&docs, &cache).unwrap();
    for args in [
        json!({"category":"caches"}),
        json!({"category":"caches","roots":[cache]}),
    ] {
        let report = call(&core, "clean_scan", args);
        assert_eq!(report["categories"][0]["items"], json!([]));
        assert_eq!(report["errors"], json!([cache]));
    }
}
