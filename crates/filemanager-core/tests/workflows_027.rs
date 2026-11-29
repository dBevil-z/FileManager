use filemanager_core::{Core, Result};
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    time::{Duration, SystemTime},
};

fn setup() -> (tempfile::TempDir, Core) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let core =
        Core::with_paths(root.join("state"), root.to_path_buf(), root.join("Trash")).unwrap();
    (temp, core)
}

fn call(core: &Core, op: &str, args: Value) -> Result<Value> {
    core.request(json!({"op":op,"args":args}))
}

#[test]
fn filtered_content_search_ignores_links_unmatched_types_and_old_files() {
    let (temp, core) = setup();
    let root = temp.path();
    fs::write(root.join("report.md"), "The αPPROVED draft").unwrap();
    fs::write(root.join("old.md"), "αpproved").unwrap();
    fs::File::open(root.join("old.md"))
        .unwrap()
        .set_modified(SystemTime::now() - Duration::from_secs(7 * 86400))
        .unwrap();
    fs::write(root.join("other.rs"), "αpproved").unwrap();
    std::os::unix::fs::symlink("report.md", root.join("link.md")).unwrap();
    let result = call(&core, "search", json!({"query":"αpproved","text_mode":true,"extension":"md","modified_days":2,"roots":[root,root]})).unwrap();
    assert_eq!(result["total"], 1);
    assert_eq!(result["entries"][0]["name"], "report.md");
}

#[test]
fn encrypted_zip_and_7z_allow_review_and_extraction_by_selection() {
    for format in ["zip", "7z"] {
        let (temp, core) = setup();
        let root = temp.path();
        let input = root.join("source");
        fs::create_dir(&input).unwrap();
        fs::write(input.join("保留.txt"), "中文资料").unwrap();
        fs::write(input.join("skip.txt"), "skip me").unwrap();
        let name = format!("资料.{format}");
        let created = call(&core, "archive_compress", json!({"paths":[input],"destination":root,"name":name,"format":format,"password":"测-test-pass"})).unwrap();
        let package = &created["path"];
        let list = call(
            &core,
            "archive_inspect",
            json!({"path":package,"password":"测-test-pass"}),
        )
        .unwrap();
        let member = list["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["name"] == "source/保留.txt")
            .unwrap();
        let options = json!({"path":package,"destination":root,"members":[member["path"]],"stamp":list["stamp"],"password":"测-test-pass","name":"output"});
        let mut bad = options.clone();
        bad["password"] = json!("bad");
        assert!(call(&core, "archive_extract", bad).is_err());
        bad = options.clone();
        bad["stamp"] = json!("stale");
        assert!(call(&core, "archive_extract", bad).is_err());
        assert!(!root.join("output").exists());
        let result = call(&core, "archive_extract", options.clone()).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("output/source/保留.txt")).unwrap(),
            "中文资料"
        );
        assert!(!root.join("output/source/skip.txt").exists());
        let mut conflict = options;
        conflict["conflict"] = json!("stop");
        assert!(call(&core, "archive_extract", conflict).is_err());
        assert_eq!(
            call(&core, "undo", json!({"id": result["id"]})).unwrap()["count"],
            1
        );
        assert!(!root.join("output").exists());
    }
}

#[test]
fn compare_copies_only_unchanged_missing_source_and_undoes_nested_output() {
    let (temp, core) = setup();
    let left = temp.path().join("left");
    let right = temp.path().join("right");
    fs::create_dir_all(left.join("nested/deeper")).unwrap();
    fs::create_dir(&right).unwrap();
    fs::write(left.join("nested/deeper/a.txt"), "source").unwrap();
    fs::write(left.join("overlap.txt"), "old").unwrap();
    fs::write(right.join("overlap.txt"), "newer in target").unwrap();
    let plan = call(&core, "compare_preview", json!({"left":left,"right":right})).unwrap();
    let entry = plan["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["path"] == "nested/deeper/a.txt")
        .unwrap();
    let options = json!({"left":left,"right":right,"roots":plan["roots"],"direction":"left","selected":{(entry["key"].as_str().unwrap()):entry["left_stamp"]}});
    let mut stale = options.clone();
    stale["selected"][entry["key"].as_str().unwrap()] = json!("stale");
    assert!(call(&core, "compare_apply", stale).is_err());
    let done = call(&core, "compare_apply", options.clone()).unwrap();
    assert_eq!(
        fs::read_to_string(right.join("nested/deeper/a.txt")).unwrap(),
        "source"
    );
    assert!(call(&core, "compare_apply", options).is_err());
    assert_eq!(
        fs::read_to_string(right.join("overlap.txt")).unwrap(),
        "newer in target"
    );
    assert_eq!(
        call(&core, "undo", json!({"id":done["id"]})).unwrap()["count"],
        3
    );
    assert!(!right.join("nested").exists());
}

#[test]
fn rules_and_regular_expression_presets_use_the_existing_review_and_undo() {
    let (temp, core) = setup();
    let downloads = temp.path().join("downloads");
    let docs = temp.path().join("docs");
    fs::create_dir(&downloads).unwrap();
    fs::create_dir(&docs).unwrap();
    let source = downloads.join("项目 draft 3.pdf");
    fs::write(&source, "demo").unwrap();
    fs::File::open(&source)
        .unwrap()
        .set_modified(SystemTime::now() - Duration::from_secs(180))
        .unwrap();
    fs::write(downloads.join("another.txt"), "another").unwrap();
    let renamed = call(
        &core,
        "rename_plan",
        json!({"mode":"regex","find":r" draft (\d+)$","text":"-$1","paths":[source]}),
    )
    .unwrap();
    assert_eq!(renamed["items"][0]["name"], "项目-3.pdf");
    let rules = json!([{"name":"项目 PDF","contains":"项目","extension":"pdf","destination":docs,"enabled":true}]);
    let plan = call(
        &core,
        "tidy_plan",
        json!({"path":downloads,"rules_only":true,"rules":rules}),
    )
    .unwrap();
    assert_eq!(plan["items"].as_array().unwrap().len(), 1);
    let result = call(&core, "tidy_apply", json!({"plan":plan})).unwrap();
    assert!(docs.join("项目 draft 3.pdf").exists());
    call(&core, "undo", json!({"id":result["id"]})).unwrap();
    assert!(source.exists());
}

#[test]
fn image_batch_keeps_going_after_an_invalid_input_and_preserves_existing_output() {
    let (temp, core) = setup();
    let root = temp.path();
    let image = root.join("image.png");
    image::RgbImage::from_pixel(3, 2, image::Rgb([10, 50, 90]))
        .save(&image)
        .unwrap();
    let broken = root.join("broken.png");
    fs::write(&broken, "not PNG").unwrap();
    fs::create_dir(root.join("export")).unwrap();
    fs::write(root.join("export/keep"), "existing").unwrap();
    let result = call(&core, "batch_tools", json!({"mode":"images","format":"webp","paths":[broken,image],"destination":root,"name":"export"})).unwrap();
    assert_eq!(result["failures"].as_array().unwrap().len(), 1);
    assert_eq!(
        image::image_dimensions(Path::new(result["outputs"][0].as_str().unwrap())).unwrap(),
        (3, 2)
    );
    call(&core, "undo", json!({"id":result["id"]})).unwrap();
    assert!(root.join("export/keep").exists());
    assert!(image.exists());
}

#[test]
fn compare_retains_linux_names_with_spaces_or_non_utf8_bytes() {
    use std::os::unix::ffi::OsStringExt;
    let (temp, core) = setup();
    let left = temp.path().join("left");
    let right = temp.path().join("right");
    fs::create_dir(&left).unwrap();
    fs::create_dir(&right).unwrap();
    let names = [
        std::ffi::OsString::from(" doc .txt "),
        std::ffi::OsString::from_vec(b"raw-\xff.txt".to_vec()),
    ];
    for name in &names {
        fs::write(left.join(name), b"source").unwrap();
    }
    let plan = call(&core, "compare_preview", json!({"left":left,"right":right})).unwrap();
    let selected: serde_json::Map<_, _> = plan["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| {
            (
                entry["key"].as_str().unwrap().to_owned(),
                entry["left_stamp"].clone(),
            )
        })
        .collect();
    assert_eq!(selected.len(), 2);
    call(&core, "compare_apply", json!({"left":left,"right":right,"roots":plan["roots"],"direction":"left","selected":selected})).unwrap();
    for name in names {
        assert_eq!(fs::read(right.join(name)).unwrap(), b"source");
    }
}

#[test]
fn tar_extended_metadata_is_bounded_before_it_is_buffered() {
    let (temp, core) = setup();
    let path = temp.path().join("large-metadata.tar");
    let mut tar = tar::Builder::new(fs::File::create(&path).unwrap());
    let large_metadata = vec![b'a'; 300_000];
    tar.append_pax_extensions([("comment", large_metadata.as_slice())])
        .unwrap();
    tar.finish().unwrap();
    assert!(
        call(&core, "archive_inspect", json!({"path":path}))
            .unwrap_err()
            .contains("TAR 扩展头")
    );
    assert!(
        call(
            &core,
            "archive_extract",
            json!({"path":path,"destination":temp.path()})
        )
        .unwrap_err()
        .contains("TAR 扩展头")
    );
}

#[test]
fn pdf_tools_merge_in_selection_order_and_split_into_named_pages() {
    if ["pdfinfo", "pdfunite", "pdfseparate"]
        .iter()
        .any(|command| filemanager_core::process::which(command).is_none())
    {
        return;
    }
    fn paper(width: u32) -> Vec<u8> {
        let mut body = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, object) in [
            "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
            format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width} 200] /Resources << >> >>"),
        ]
        .into_iter()
        .enumerate()
        {
            offsets.push(body.len());
            body.extend_from_slice(
                format!("{id} 0 obj\n{object}\nendobj\n", id = i + 1).as_bytes(),
            );
        }
        let start = body.len();
        body.extend_from_slice(b"xref\n0 4\n0000000000 65535 f \n");
        for offset in offsets {
            body.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
        }
        body.extend_from_slice(
            format!("trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n").as_bytes(),
        );
        body
    }
    let (temp, core) = setup();
    let root = temp.path().join("out%name");
    fs::create_dir(&root).unwrap();
    let one = root.join("a.pdf");
    let two = root.join("b.pdf");
    fs::write(&one, paper(300)).unwrap();
    fs::write(&two, paper(400)).unwrap();
    let merged = call(
        &core,
        "batch_tools",
        json!({"mode":"merge_pdf","paths":[two,one],"destination":root,"name":"combined.pdf"}),
    )
    .unwrap();
    let split = call(
        &core,
        "batch_tools",
        json!({"mode":"split_pdf","paths":[merged["path"]],"destination":root,"name":"split"}),
    )
    .unwrap();
    assert_eq!(split["count"], 2);
    let output = split["outputs"].as_array().unwrap();
    for (page, width) in [(0, 300u32 + 100), (1, 300)] {
        let info = filemanager_core::process::run(
            "/usr/bin/env",
            ["LC_ALL=C", "pdfinfo", output[page].as_str().unwrap()],
            None,
            3,
        )
        .unwrap();
        assert!(info.contains(&format!("{width} x 200 pts")));
    }
}
