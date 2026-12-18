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
