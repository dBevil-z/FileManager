use filemanager_core::Core;
use serde_json::{Value, json};
use std::{fs, io::Write, path::Path};
use tempfile::TempDir;

fn setup() -> (TempDir, Core) {
    let temp = tempfile::tempdir().unwrap();
    let core = Core::with_paths(
        temp.path().join("state"),
        temp.path().to_path_buf(),
        temp.path().join("Trash"),
    )
    .unwrap();
    (temp, core)
}
fn call(core: &Core, op: &str, args: Value) -> Value {
    core.request(json!({"op":op,"args":args})).unwrap()
}
fn bad_zip(path: &Path, entries: &[(&str, &str, bool)]) {
    let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
    for (name, body, link) in entries {
        if *link {
            zip.add_symlink(*name, *body, zip::write::SimpleFileOptions::default())
                .unwrap();
        } else {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
    }
    zip.finish().unwrap();
}

#[test]
fn archives_round_trip_multiple_sources_and_undo_without_overwrite() {
    for format in ["zip", "tar", "tar.gz"] {
        let (temp, core) = setup();
        let source = temp.path().join("项目 $(touch NEVER)");
        fs::create_dir_all(source.join("空目录")).unwrap();
        fs::write(source.join("报告.txt"), "中文内容").unwrap();
        std::os::unix::fs::symlink("报告.txt", source.join("链接")).unwrap();
        std::os::unix::fs::symlink("链接", source.join("链接链")).unwrap();
        let other = temp.path().join("另一个.txt");
        fs::write(&other, "other").unwrap();
        let out = temp.path().join("output");
        fs::create_dir(&out).unwrap();
        let args = json!({"paths":[source,other],"destination":out,"name":format!("备份.{format}"),"format":format});
        let first = call(&core, "archive_compress", args.clone());
        let second = call(&core, "archive_compress", args);
        assert_ne!(first["path"], second["path"]);
        assert!(
            second["path"]
                .as_str()
                .unwrap()
                .ends_with(&format!(".{format}"))
        );
        let extracted = call(
            &core,
            "archive_extract",
            json!({"path":first["path"],"destination":out}),
        );
        let root = Path::new(extracted["path"].as_str().unwrap());
        assert_eq!(
            fs::read_to_string(root.join("项目 $(touch NEVER)/报告.txt")).unwrap(),
            "中文内容"
        );
        assert!(root.join("项目 $(touch NEVER)/空目录").is_dir());
        assert_eq!(
            fs::read_link(root.join("项目 $(touch NEVER)/链接")).unwrap(),
            Path::new("报告.txt")
        );
        assert_eq!(
            fs::read_to_string(root.join("项目 $(touch NEVER)/链接链")).unwrap(),
            "中文内容"
        );
        assert_eq!(
            fs::read_to_string(root.join("另一个.txt")).unwrap(),
            "other"
        );
        assert!(!temp.path().join("NEVER").exists());
        assert_eq!(call(&core, "undo", json!({}))["count"], 1);
        assert!(!root.exists());
        assert!(source.join("报告.txt").exists());
        assert!(Path::new(first["path"].as_str().unwrap()).exists());
    }
}

#[test]
fn rejects_unsafe_paths_and_links_without_publishing_partial_output() {
    let cases = [
        vec![("safe.txt", "safe", false), ("../escape.txt", "bad", false)],
        vec![("/absolute.txt", "bad", false)],
        vec![("C:\\escape.txt", "bad", false)],
        vec![
            ("link", "../outside", true),
            ("link/escape.txt", "bad", false),
        ],
        vec![("link", "safe", true), ("link/escape.txt", "bad", false)],
        vec![
            ("dir/root", ".", true),
            ("dir/link", "root/../../escape", true),
        ],
    ];
    for entries in cases {
        let (temp, core) = setup();
        let input = temp.path().join("bad.zip");
        bad_zip(&input, &entries);
        let out = temp.path().join("output");
        fs::create_dir(&out).unwrap();
        assert!(
            core.request(json!({"op":"archive_extract","args":{"path":input,"destination":out}}))
                .is_err()
        );
        assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
        assert!(!temp.path().join("escape.txt").exists());
    }
}

#[test]
fn rejects_recursive_output_and_ambiguous_roots_before_writing() {
    let (temp, core) = setup();
    let source = temp.path().join("source");
    fs::create_dir(&source).unwrap();
    let other = temp.path().join("other");
    fs::create_dir_all(other.join("source")).unwrap();
    for args in [
        json!({"paths":[source],"destination":source,"name":"bad.zip","format":"zip"}),
        json!({"paths":[source,other.join("source")],"destination":temp.path(),"name":"bad.zip","format":"zip"}),
    ] {
        assert!(
            core.request(json!({"op":"archive_compress","args":args}))
                .is_err()
        );
    }
    assert!(!temp.path().join("bad.zip").exists());
    assert_eq!(fs::read_dir(&source).unwrap().count(), 0);
}

#[test]
fn corrupt_archives_and_unsupported_formats_leave_no_output() {
    let (temp, core) = setup();
    let out = temp.path().join("output");
    fs::create_dir(&out).unwrap();
    for name in ["broken.zip", "broken.tar.gz", "unknown.rar"] {
        let input = temp.path().join(name);
        fs::write(&input, "not an archive").unwrap();
        assert!(
            core.request(json!({"op":"archive_extract","args":{"path":input,"destination":out}}))
                .is_err()
        );
        assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
    }
}

#[test]
fn compression_runs_in_existing_background_queue() {
    let (temp, core) = setup();
    let input = temp.path().join("hello.txt");
    fs::write(&input, "hello").unwrap();
    let job = call(
        &core,
        "job_start",
        json!({"op":"archive_compress","args":{"paths":[input],"destination":temp.path(),"name":"hello.zip","format":"zip"}}),
    );
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let jobs = call(&core, "jobs", json!({"include_results":true}));
        let state = jobs
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == job["id"])
            .unwrap();
        if state["status"] == "done" {
            assert!(temp.path().join("hello.zip").exists());
            break;
        }
        assert_ne!(state["status"], "failed", "{state}");
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

#[test]
fn cancelling_an_archive_job_keeps_sources_and_removes_staging() {
    let (temp, core) = setup();
    let input = temp.path().join("large.bin");
    fs::File::create(&input)
        .unwrap()
        .set_len(128 * 1024 * 1024)
        .unwrap();
    let out = temp.path().join("output");
    fs::create_dir(&out).unwrap();
    let job = call(
        &core,
        "job_start",
        json!({"op":"archive_compress","args":{"paths":[input],"destination":out,"name":"large.zip","format":"zip"}}),
    );
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let jobs = call(&core, "jobs", json!({}));
        let state = jobs
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == job["id"])
            .unwrap();
        if state["status"] == "running" {
            break;
        }
        assert!(std::time::Instant::now() < deadline, "{state}");
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    call(&core, "job_cancel", json!({"id":job["id"]}));
    loop {
        let jobs = call(&core, "jobs", json!({}));
        let state = jobs
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == job["id"])
            .unwrap();
        if state["status"] == "cancelled" {
            break;
        }
        assert!(std::time::Instant::now() < deadline, "{state}");
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    assert!(input.exists());
    assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
}

#[test]
fn tar_links_cannot_escape_and_forward_hardlinks_are_restored() {
    use std::os::unix::fs::MetadataExt;
    for unsafe_target in [Some("../outside"), None] {
        let (temp, core) = setup();
        let path = temp.path().join("links.tar");
        let mut tar = tar::Builder::new(fs::File::create(&path).unwrap());
        let mut header = tar::Header::new_gnu();
        header.set_entry_type(if unsafe_target.is_some() {
            tar::EntryType::Symlink
        } else {
            tar::EntryType::Link
        });
        header.set_mode(0o777);
        header.set_size(0);
        tar.append_link(&mut header, "link", unsafe_target.unwrap_or("next"))
            .unwrap();
        if unsafe_target.is_none() {
            tar.append_link(&mut header, "next", "target").unwrap();
        }
        let mut header = tar::Header::new_gnu();
        header.set_size(4);
        header.set_mode(0o6755);
        tar.append_data(&mut header, "target", b"safe".as_slice())
            .unwrap();
        tar.finish().unwrap();
        let out = temp.path().join("output");
        fs::create_dir(&out).unwrap();
        let result =
            core.request(json!({"op":"archive_extract","args":{"path":path,"destination":out}}));
        if unsafe_target.is_some() {
            assert!(result.is_err());
            assert_eq!(fs::read_dir(out).unwrap().count(), 0);
        } else {
            let result = result.unwrap();
            let root = Path::new(result["path"].as_str().unwrap());
            assert_eq!(fs::read_to_string(root.join("link")).unwrap(), "safe");
            assert_eq!(
                fs::metadata(root.join("link")).unwrap().ino(),
                fs::metadata(root.join("target")).unwrap().ino()
            );
            assert_eq!(
                fs::metadata(root.join("target")).unwrap().mode() & 0o7777,
                0o755
            );
        }
    }
}

#[test]
fn remote_gzip_preview_keeps_entries_at_and_across_the_decompression_limit() {
    use std::io::Read;
    let (temp, core) = setup();
    let path = temp.path().join("large.tar.gz");
    let limit = 64 * 1024 * 1024;
    for size in [limit - 512, limit] {
        let writer = flate2::write::GzEncoder::new(
            fs::File::create(&path).unwrap(),
            flate2::Compression::fast(),
        );
        let mut tar = tar::Builder::new(writer);
        for (name, bytes) in [("large.txt", size), ("later.txt", 1)] {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes);
            tar.append_data(&mut header, name, std::io::repeat(0).take(bytes))
                .unwrap();
        }
        let file = tar.into_inner().unwrap().finish().unwrap();
        let preview = call(
            &core,
            "archive_inspect",
            json!({"path":path,"preview":true}),
        );
        assert_eq!(preview["items"].as_array().unwrap().len(), 1);
        assert_eq!(preview["items"][0]["name"], "large.txt");
        assert_eq!(preview["items"][0]["size"], size);
        assert_eq!(preview["preview_limited"], true);
        let local = call(&core, "archive_inspect", json!({"path":path}));
        assert_eq!(local["items"][1]["name"], "later.txt");
        assert_eq!(local["has_more"], false);

        file.set_len(file.metadata().unwrap().len() / 2).unwrap();
        assert!(
            core.request(json!({"op":"archive_inspect","args":{"path":path,"preview":true}}))
                .is_err()
        );
    }
}

#[test]
fn truncated_gzip_trailer_never_publishes_success() {
    let (temp, core) = setup();
    let source = temp.path().join("source.txt");
    fs::write(&source, "important").unwrap();
    let archive = call(
        &core,
        "archive_compress",
        json!({"paths":[source],"destination":temp.path(),"name":"backup.tar.gz","format":"tar.gz"}),
    );
    let file = fs::OpenOptions::new()
        .write(true)
        .open(archive["path"].as_str().unwrap())
        .unwrap();
    file.set_len(file.metadata().unwrap().len() - 4).unwrap();
    let out = temp.path().join("out");
    fs::create_dir(&out).unwrap();
    assert!(
        core.request(
            json!({"op":"archive_extract","args":{"path":archive["path"],"destination":out}})
        )
        .is_err()
    );
    assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
}

#[test]
fn changing_a_source_after_scanning_aborts_instead_of_publishing_stale_headers() {
    for format in ["zip", "tar", "tar.gz"] {
        let (temp, core) = setup();
        let first = temp.path().join("large.bin");
        fs::File::create(&first)
            .unwrap()
            .set_len(64 * 1024 * 1024)
            .unwrap();
        let later = temp.path().join("later.txt");
        fs::write(&later, "old").unwrap();
        let out = temp.path().join("out");
        fs::create_dir(&out).unwrap();
        let watched = out.clone();
        let changer = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            while fs::read_dir(&watched).unwrap().count() == 0 {
                assert!(std::time::Instant::now() < deadline);
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            fs::write(later, "this is changed content with a different size").unwrap();
        });
        let result = core.request(json!({"op":"archive_compress","args":{"paths":[first,temp.path().join("later.txt")],"destination":out,"name":format!("backup.{format}"),"format":format}}));
        changer.join().unwrap();
        assert!(
            result.is_err(),
            "changed {format} source was published: {result:?}"
        );
        assert_eq!(fs::read_dir(out).unwrap().count(), 0);
    }
}
