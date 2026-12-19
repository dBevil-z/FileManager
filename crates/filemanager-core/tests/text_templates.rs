use filemanager_core::Core;
use serde_json::json;
use std::fs;

#[test]
fn new_text_files_reject_invalid_names_and_existing_symlinks() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let core = Core::with_paths(root.join("state"), root.into(), root.join("Trash")).unwrap();
    let call = |name: &str, text: &str| {
        core.request(json!({"op":"create_text","args":{"directory":root,"name":name,"text":text}}))
    };
    for name in ["../escape.md", "nested/notes.txt", ".", "..", ""] {
        assert!(call(name, "test").is_err());
    }
    fs::write(root.join("original.txt"), "preserve").unwrap();
    std::os::unix::fs::symlink("original.txt", root.join("link.txt")).unwrap();
    assert!(call("link.txt", "overwrite").is_err());
    assert_eq!(
        fs::read_to_string(root.join("original.txt")).unwrap(),
        "preserve"
    );
}

#[test]
fn office_templates_are_valid_packages_with_safe_creation_and_undo() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let core = Core::with_paths(root.join("state"), root.into(), root.join("Trash")).unwrap();
    let call = |template: &str, name: &str| {
        core.request(json!({"op":"create_document","args":{"directory":root,"name":name,"template":template}}))
    };
    for (kind, part) in [
        ("docx", "word/document.xml"),
        ("xlsx", "xl/workbook.xml"),
        ("pptx", "ppt/presentation.xml"),
    ] {
        let name = format!("空白文档.{kind}");
        let created = call(kind, &name).unwrap();
        let path = root.join(&name);
        let mut zip = zip::ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        assert!(zip.by_name("[Content_Types].xml").is_ok());
        assert!(zip.by_name(part).unwrap().size() > 0);
        assert!(
            zip.file_names()
                .all(|name| !name.ends_with("vbaProject.bin"))
        );
        let original = fs::read(&path).unwrap();
        assert!(call(kind, &name).is_err());
        assert_eq!(fs::read(&path).unwrap(), original);
        core.request(json!({"op":"undo","args":{"id":created["id"]}}))
            .unwrap();
        assert!(!path.exists());
    }
    for name in [
        "../escape.docx",
        "nested/a.docx",
        "",
        ".",
        "..",
        "wrong.txt",
    ] {
        assert!(call("docx", name).is_err());
    }
    assert!(call("unknown", "test.docx").is_err());
    fs::write(root.join("original.docx"), "preserve").unwrap();
    std::os::unix::fs::symlink("original.docx", root.join("link.docx")).unwrap();
    assert!(call("docx", "link.docx").is_err());
    assert_eq!(
        fs::read_to_string(root.join("original.docx")).unwrap(),
        "preserve"
    );
    let created = call("docx", "edited.docx").unwrap();
    fs::write(root.join("edited.docx"), "user edited content").unwrap();
    let undo = core
        .request(json!({"op":"undo","args":{"id":created["id"]}}))
        .unwrap();
    assert_eq!(undo["count"], 0);
    assert_eq!(
        fs::read_to_string(root.join("edited.docx")).unwrap(),
        "user edited content"
    );
}
