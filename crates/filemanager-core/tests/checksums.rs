use filemanager_core::Core;
use serde_json::{Value, json};
use sha2::{Digest, Sha256, Sha512};
use std::fs;

fn setup() -> (tempfile::TempDir, Core) {
    let t = tempfile::tempdir().unwrap();
    let c = Core::with_paths(
        t.path().join("state"),
        t.path().join("home"),
        t.path().join("Trash"),
    )
    .unwrap();
    fs::create_dir_all(&c.home_dir).unwrap();
    (t, c)
}
fn verify(c: &Core, text: &str) -> Result<Value, String> {
    let p = c.home_dir.join("SHA256SUMS");
    fs::write(&p, text).unwrap();
    c.request(json!({"op":"checksum_verify","args":{"path":p}}))
}

#[test]
fn verifies_manifests_without_writing_files_and_reports_missing_and_mismatched() {
    let (_t, c) = setup();
    fs::write(c.home_dir.join("good file.txt"), "abc").unwrap();
    fs::write(c.home_dir.join("changed.txt"), "xyz").unwrap();
    let hash = format!("{:x}", Sha256::digest(b"abc"));
    let result = verify(
        &c,
        &format!("{hash}  good file.txt\n{hash} *changed.txt\n{hash}  absent.txt\n"),
    )
    .unwrap();
    assert_eq!(result["algorithm"], "SHA-256");
    assert_eq!(result["items"][0]["status"], "match");
    assert_eq!(result["items"][1]["status"], "mismatch");
    assert_eq!(result["items"][2]["status"], "missing");
    assert_eq!(result["counts"]["match"], 1);
    assert_eq!(fs::read(c.home_dir.join("changed.txt")).unwrap(), b"xyz");
}

#[test]
fn directory_spelling_cannot_be_reported_as_a_matching_plain_file() {
    let (_t, c) = setup();
    fs::write(c.home_dir.join("file"), "abc").unwrap();
    let hash = format!("{:x}", Sha256::digest(b"abc"));
    for name in ["file/", "file/.", "file/./"] {
        let result = verify(&c, &format!("{hash}  {name}\n")).unwrap();
        assert_eq!(result["items"][0]["status"], "unsafe", "{name}");
    }
}

#[test]
fn supports_sha512_nested_files_and_gnu_escaped_names() {
    let (_t, c) = setup();
    fs::create_dir(c.home_dir.join("sub")).unwrap();
    fs::write(c.home_dir.join("sub/hello\n.txt"), "abc").unwrap();
    let hash = format!("{:x}", Sha512::digest(b"abc"));
    let result = verify(&c, &format!("\\{hash}  sub/hello\\n.txt\n")).unwrap();
    assert_eq!(result["algorithm"], "SHA-512");
    assert_eq!(result["items"][0]["status"], "match");
}

#[test]
fn refuses_parent_absolute_and_symlink_paths_without_reading_them() {
    let (t, c) = setup();
    fs::write(t.path().join("secret"), "abc").unwrap();
    std::os::unix::fs::symlink(t.path(), c.home_dir.join("escape")).unwrap();
    std::os::unix::fs::symlink(t.path().join("secret"), c.home_dir.join("link")).unwrap();
    let hash = format!("{:x}", Sha256::digest(b"abc"));
    let result = verify(
        &c,
        &format!(
            "{hash}  ../secret\n{hash}  {}\n{hash}  escape/secret\n{hash}  link\n",
            t.path().join("secret").display()
        ),
    )
    .unwrap();
    for row in result["items"].as_array().unwrap() {
        assert_eq!(row["status"], "unsafe", "{row}");
        assert!(row.get("actual").is_none());
    }
}

#[test]
fn rejects_malformed_duplicate_mixed_and_oversized_manifests() {
    let (_t, c) = setup();
    let h = format!("{:x}", Sha256::digest(b"abc"));
    let h512 = format!("{:x}", Sha512::digest(b"abc"));
    for text in [
        "bad".into(),
        "".into(),
        format!("{h}  file\n{h}  ./file\n"),
        format!("{h}  a\n{h512}  b\n"),
        " ".repeat(1024 * 1024 + 1),
    ] {
        assert!(
            verify(&c, &text).is_err(),
            "accepted {:?}",
            &text[..text.len().min(150)]
        );
    }
}

#[test]
fn refuses_symlink_manifests_and_special_files() {
    let (_t, c) = setup();
    let path = c.home_dir.join("linked-manifest");
    fs::write(c.home_dir.join("real"), "not a manifest").unwrap();
    std::os::unix::fs::symlink(c.home_dir.join("real"), &path).unwrap();
    assert!(
        c.request(json!({"op":"checksum_verify","args":{"path":path}}))
            .is_err()
    );
    let fifo = c.home_dir.join("pipe");
    rustix::fs::mknodat(
        rustix::fs::CWD,
        &fifo,
        rustix::fs::FileType::Fifo,
        rustix::fs::Mode::from_bits_truncate(0o600),
        0,
    )
    .unwrap();
    let result = verify(&c, &format!("{}  pipe\n", "0".repeat(64))).unwrap();
    assert_eq!(result["items"][0]["status"], "unsafe");
}

#[test]
fn large_checksum_jobs_can_be_cancelled_without_modifying_sources() {
    let (_t, c) = setup();
    let path = c.home_dir.join("large.bin");
    fs::File::create(&path)
        .unwrap()
        .set_len(64 * 1024 * 1024)
        .unwrap();
    let manifest = c.home_dir.join("SHA256SUMS");
    fs::write(&manifest, format!("{}  large.bin\n", "0".repeat(64))).unwrap();
    let job = c
        .request(json!({"op":"job_start","args":{"op":"checksum_verify","args":{"path":manifest}}}))
        .unwrap();
    for _ in 0..200 {
        let all = c.request(json!({"op":"jobs","args":{}})).unwrap();
        let current = all
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == job["id"])
            .unwrap();
        if current["current"] == "large.bin" {
            c.request(json!({"op":"job_cancel","args":{"id":job["id"]}}))
                .unwrap();
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    for _ in 0..200 {
        let all = c
            .request(json!({"op":"jobs","args":{"result_id":job["id"]}}))
            .unwrap();
        let current = all
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == job["id"])
            .unwrap();
        if current["status"] == "cancelled" {
            assert_eq!(fs::metadata(path).unwrap().len(), 64 * 1024 * 1024);
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    panic!("checksum job was not cancelled");
}

#[test]
fn checksum_verification_is_available_in_the_background_queue() {
    let (_t, c) = setup();
    let hash = format!("{:x}", Sha256::digest(b"abc"));
    fs::write(c.home_dir.join("file"), "abc").unwrap();
    let path = c.home_dir.join("SHA256SUMS");
    fs::write(&path, format!("{hash}  file\n")).unwrap();
    let job = c
        .request(json!({"op":"job_start","args":{"op":"checksum_verify","args":{"path":path}}}))
        .unwrap();
    for _ in 0..200 {
        let all = c
            .request(json!({"op":"jobs","args":{"result_id":job["id"]}}))
            .unwrap();
        let current = all
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == job["id"])
            .unwrap();
        if current["status"] == "done" {
            assert_eq!(current["result"]["counts"]["match"], 1);
            return;
        }
        assert_ne!(current["status"], "failed", "{current}");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("job did not finish");
}
