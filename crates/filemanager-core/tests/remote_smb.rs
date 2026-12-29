use filemanager_core::{Core, Result};
use serde_json::{Value, json};
use std::{fs, path::Path};

fn core(root: &Path) -> Core {
    Core::with_paths(root.join("state"), root.to_owned(), root.join("Trash")).unwrap()
}

fn request(core: &Core, op: &str, args: Value) -> Result<Value> {
    core.request(json!({"op":op, "args":args}))
}

fn draft(password: &str) -> Value {
    json!({
        "config": {
            "label":"NAS", "endpoint":"smb://127.0.0.1:14445",
            "provider":{"kind":"smb", "share":"Fileos", "user":"fileos"}
        },
        "secret":{"value":password}
    })
}

#[test]
fn smb_checks_share_boundaries_and_keeps_credentials_private() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let mut input = draft("session-password");
    for (field, value) in [
        ("/config/provider/share", ""),
        ("/config/provider/share", "."),
        ("/config/provider/share", "IPC$"),
        ("/config/provider/share", ".."),
        ("/config/provider/share", "home/share"),
        ("/config/provider/share", r"home\share"),
        ("/config/provider/user", ""),
        ("/config/endpoint", "ftp://localhost"),
        ("/config/endpoint", "smb://user:pass@localhost"),
        ("/config/endpoint", "smb://localhost/share"),
        ("/secret/value", ""),
    ] {
        let mut invalid = input.clone();
        *invalid.pointer_mut(field).unwrap() = json!(value);
        assert!(
            request(&app, "remote_save", invalid).is_err(),
            "{field}: {value}"
        );
    }
    for root in [
        "../escape",
        r"team\..\escape",
        "team/.. /escape",
        "docs:stream",
    ] {
        input["config"]["root"] = json!(root);
        assert!(request(&app, "remote_save", input.clone()).is_err());
    }
    input["config"]["root"] = json!("team/docs");
    input["config"]["read_only"] = json!(true);
    let saved = request(&app, "remote_save", input).unwrap();
    assert_eq!(saved["needs_secret"], false);
    assert!(!saved.to_string().contains("session-password"));
    let mut edit = json!({"id":saved["id"], "revision":1, "config":saved["config"]});
    edit["config"]["provider"]["share"] = json!("other");
    assert!(
        request(&app, "remote_save", edit)
            .unwrap_err()
            .contains("请输入")
    );
    let args = json!({"id":saved["id"], "revision":1, "path":"denied.txt"});
    assert!(
        request(&app, "remote_delete", args)
            .unwrap_err()
            .contains("只读")
    );
    drop(app);
    let profiles = request(&core(temp.path()), "remote_profiles", json!({})).unwrap();
    assert_eq!(profiles[0]["needs_secret"], true);
    assert!(!profiles.to_string().contains("session-password"));
}

#[test]
#[ignore = "requires local Samba and FILEOS_SMB_PASSWORD_FILE"]
fn smb_local_nas_round_trip() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let password =
        fs::read_to_string(std::env::var_os("FILEOS_SMB_PASSWORD_FILE").unwrap()).unwrap();
    let mut input = draft(password.trim_end_matches(['\r', '\n']));
    let denied = request(&app, "remote_test", draft("wrong-password")).unwrap_err();
    assert!(
        denied.contains("密码") && !denied.contains("wrong-password"),
        "{denied}"
    );
    let mut missing = input.clone();
    missing["config"]["provider"]["share"] = json!("nonexistent-fileos-test-share");
    assert!(
        request(&app, "remote_test", missing)
            .unwrap_err()
            .contains("共享")
    );
    request(&app, "remote_test", input.clone()).unwrap();
    let saved = request(&app, "remote_save", input.clone()).unwrap();
    let scoped = |profile: &Value, op: &str, mut args: Value| {
        args["id"] = profile["id"].clone();
        args["revision"] = profile["revision"].clone();
        request(&app, op, args)
    };
    let write = |op: &str, args: Value| scoped(&saved, op, args);
    let folder = format!("NAS 测试 {}", uuid::Uuid::new_v4());
    let dir = format!("{folder}/");
    write("remote_mkdir", json!({"path":"", "name":folder})).unwrap();
    eprintln!("SMB test directory: {dir}");
    input["config"]["root"] = json!(folder);
    input["config"]["read_only"] = json!(true);
    let readonly = request(&app, "remote_save", input).unwrap();
    let read = |op: &str, args: Value| scoped(&readonly, op, args);

    let name = "中文 100% %2F.txt";
    let source = temp.path().join(name);
    let text = "从 Fileos 上传至 NAS";
    fs::write(&source, text).unwrap();
    let upload = json!({"path":dir, "local_path":source});
    write("remote_upload", upload.clone()).unwrap();
    fs::write(&source, "do not replace").unwrap();
    assert!(write("remote_upload", upload).is_err());
    assert!(write("remote_delete", json!({"path":dir})).is_err());
    assert!(read("remote_delete", json!({"path":name})).is_err());
    let preview = read("remote_preview", json!({"path":name})).unwrap();
    assert_eq!(preview["text"]["text"], text);

    let conflict = temp.path().join("case");
    fs::create_dir(&conflict).unwrap();
    for child in ["a.txt", "A.txt"] {
        fs::write(conflict.join(child), child).unwrap();
    }
    let clash = write(
        "remote_transfer",
        json!({
            "direction":"upload", "path":dir, "local_paths":[conflict]
        }),
    );
    assert!(clash.unwrap_err().contains("同名"));
    let tree = temp.path().join("batch");
    fs::create_dir_all(tree.join("empty")).unwrap();
    let bytes = (0..9 * 1024 * 1024 + 7)
        .map(|n| (n % 251) as u8)
        .collect::<Vec<_>>();
    fs::write(tree.join("data.bin"), &bytes).unwrap();
    fs::write(tree.join("empty.txt"), "").unwrap();
    let batch = write(
        "remote_transfer",
        json!({
            "direction":"upload", "path":dir, "local_paths":[tree]
        }),
    )
    .unwrap();
    assert_eq!(batch["completed"], 4);
    let capacity = read("remote_usage", json!({"path":""})).unwrap();
    assert!(capacity["disk"]["total"].as_u64().unwrap() > 0);
    assert!(
        capacity["disk"]["free"].as_u64().unwrap() <= capacity["disk"]["total"].as_u64().unwrap()
    );
    let first = read("remote_list", json!({"path":"", "page_size":1})).unwrap();
    assert!(first["next_cursor"].is_string());
    let second = read(
        "remote_list",
        json!({"path":"", "cursor":first["next_cursor"]}),
    )
    .unwrap();
    assert_eq!(second["truncated"], false);
    let mut paths = [&first, &second].map(|page| page["entries"][0]["path"].as_str().unwrap());
    paths.sort_unstable();
    assert_eq!(paths, ["batch/", name]);
    let usage = read("remote_usage", json!({"path":"", "recursive":true})).unwrap();
    assert_eq!(usage["files"], 3);
    assert_eq!(usage["folders"], 2);
    assert_eq!(usage["size"], text.len() + bytes.len());
    assert_eq!(usage["truncated"], false);

    let dest = temp.path().join("download");
    fs::create_dir(&dest).unwrap();
    let plan = read(
        "remote_sync_preview",
        json!({
            "direction":"download", "path":"", "local_dir":dest
        }),
    )
    .unwrap();
    assert_eq!(plan["counts"]["remote_only"], 5);
    let sync = read(
        "remote_sync_apply",
        json!({
            "plan_id":plan["plan_id"], "selected":["batch/data.bin", "batch/empty.txt"]
        }),
    )
    .unwrap();
    assert_eq!(sync["completed"], 2);
    assert_eq!(fs::metadata(dest.join("batch/empty.txt")).unwrap().len(), 0);
    assert!(fs::read(dest.join("batch/data.bin")).unwrap() == bytes);
    let download = json!({"path":name, "local_dir":dest});
    read("remote_download", download.clone()).unwrap();
    assert!(read("remote_download", download).is_err());
    assert_eq!(fs::read_to_string(dest.join(name)).unwrap(), text);

    let unsafe_dir = temp.path().join("unsafe");
    fs::create_dir_all(unsafe_dir.join("nested")).unwrap();
    fs::write(unsafe_dir.join("nested/bad:name"), "invalid").unwrap();
    for child in ["Team/a", "team/b", "file", "File/a", "BATCH/new"] {
        let local = unsafe_dir.join(child);
        fs::create_dir_all(local.parent().unwrap()).unwrap();
        fs::write(local, child).unwrap();
    }
    let plan = write(
        "remote_sync_preview",
        json!({
            "direction":"upload", "path":dir, "local_dir":unsafe_dir
        }),
    )
    .unwrap();
    assert!(
        write(
            "remote_sync_apply",
            json!({
                "plan_id":plan["plan_id"], "selected":["nested/bad:name"]
            })
        )
        .unwrap_err()
        .contains("NAS 路径")
    );
    for selected in [
        vec!["Team/a", "team/b"],
        vec!["file", "File/a"],
        vec!["BATCH/new"],
    ] {
        assert!(
            write(
                "remote_sync_apply",
                json!({"plan_id":plan["plan_id"], "selected":selected})
            )
            .unwrap_err()
            .contains("同名")
        );
    }
    for path in [
        name,
        "batch/data.bin",
        "batch/empty.txt",
        "batch/empty/",
        "batch/",
        "",
    ] {
        write("remote_delete", json!({"path":format!("{dir}{path}")})).unwrap();
    }
    assert!(write("remote_list", json!({"path":dir})).is_err());
}

#[test]
fn nas_management_is_bound_to_a_local_admin_profile_and_desktop() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let args = |saved: &Value, action: &str| json!({"id": saved["id"], "revision": saved["revision"], "command":{"action": action, "expectedSid":"test-id"}});
    for (field, other) in [
        ("/config/provider/user", "guest"),
        ("/config/provider/share", "other"),
        ("/config/endpoint", "smb://192.0.2.1:14445"),
        ("/config/endpoint", "smb://127.0.0.1:445"),
    ] {
        let mut input = draft("fake-password");
        *input.pointer_mut(field).unwrap() = json!(other);
        let saved = request(&app, "remote_save", input).unwrap();
        assert_eq!(saved["nas_admin"], false);
        assert!(
            app.manage_nas(&args(&saved, "status"))
                .unwrap_err()
                .contains("管理员")
        );
    }
    let mut input = draft("fake-password");
    input["config"]["root"] = json!("restricted");
    assert_eq!(
        request(&app, "remote_save", input).unwrap()["nas_admin"],
        false
    );
    let mut input = draft("fake-password");
    input["config"]["read_only"] = json!(true);
    let saved = request(&app, "remote_save", input).unwrap();
    assert_eq!(saved["nas_admin"], true);
    for action in ["sync", "scrub", "create", "update", "delete"] {
        assert!(
            app.manage_nas(&args(&saved, action))
                .unwrap_err()
                .contains("只读")
        );
    }
    assert!(
        app.manage_nas(&args(&saved, "format"))
            .unwrap_err()
            .contains("参数")
    );
    let mut stale = args(&saved, "status");
    stale["revision"] = json!(0);
    assert!(app.manage_nas(&stale).unwrap_err().contains("刷新"));
    assert!(request(&app, "manage_nas", args(&saved, "status")).is_err());
}

#[test]
#[ignore = "requires the local Fileos NAS container, Docker and FILEOS_SMB_PASSWORD_FILE"]
fn nas_admin_round_trip() {
    let temp = tempfile::tempdir().unwrap();
    let app = core(temp.path());
    let password =
        fs::read_to_string(std::env::var_os("FILEOS_SMB_PASSWORD_FILE").unwrap()).unwrap();
    let saved = request(&app, "remote_save", draft(password.trim_end())).unwrap();
    let run = |command: Value| {
        app.manage_nas(&json!({"id":saved["id"], "revision":saved["revision"], "command":command}))
    };
    let bad = request(&app, "remote_save", draft("wrong-password")).unwrap();
    assert!(
        app.manage_nas(&json!({"id":bad["id"], "revision":1, "command":{"action":"status"}}))
            .unwrap_err()
            .contains("密码")
    );
    let user = format!("test_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    let key = uuid::Uuid::new_v4().to_string();
    let mut login = draft(&key);
    login["config"]["provider"]["user"] = json!(user);
    let status = run(json!({"action":"status"})).unwrap();
    assert_eq!(status["array"]["name"], "SnapRAID");
    assert_eq!(status["volumes"].as_array().unwrap().len(), 2);
    assert!(!status.to_string().contains(password.trim_end()));
    assert!(run(json!({"action":"delete","user":"fileos","expectedSid":"protected"})).is_err());
    let created =
        run(json!({"action":"create","user":user,"password":key,"readOnly":true,"enabled":true}))
            .unwrap();
    let sid = &created["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["user"] == user)
        .unwrap()["sid"];
    let update = |mut command: Value| {
        command["expectedSid"] = sid.clone();
        command["user"] = json!(user);
        run(command)
    };
    // Remove only the unique account created for this run, including after assertion failures.
    let test = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        assert!(!created.to_string().contains(&key));
        request(&app, "remote_test", login.clone()).unwrap();
        let guest = request(&app, "remote_save", login.clone()).unwrap();
        let folder = format!("fileos-{user}");
        let path = json!({"id":guest["id"],"revision":1,"path":"","name":folder});
        assert!(request(&app, "remote_mkdir", path.clone()).is_err());
        assert!(run(json!({"action":"delete","user":user,"expectedSid":"stale"})).is_err());
        update(json!({"action":"update","readOnly":false})).unwrap();
        request(&app, "remote_mkdir", path).unwrap();
        request(
            &app,
            "remote_delete",
            json!({"id":saved["id"],"revision":1,"path":format!("{folder}/")}),
        )
        .unwrap();
        update(json!({"action":"update","readOnly":true,"enabled":false})).unwrap();
        assert!(request(&app, "remote_test", login.clone()).is_err());
        let next = uuid::Uuid::new_v4().to_string();
        let changed = update(json!({"action":"update","password":next})).unwrap();
        assert!(
            changed["accounts"]
                .as_array()
                .unwrap()
                .iter()
                .any(|row| row["user"] == user && row["enabled"] == false)
        );
        update(json!({"action":"update","enabled":true})).unwrap();
        assert!(request(&app, "remote_test", login.clone()).is_err());
        login["secret"]["value"] = json!(next);
        request(&app, "remote_test", login.clone()).unwrap();
    }));
    let deleted = update(json!({"action":"delete"})).unwrap();
    assert!(!deleted.to_string().contains(&user));
    assert!(request(&app, "remote_test", login).is_err());
    if let Err(error) = test {
        std::panic::resume_unwind(error);
    }
}
