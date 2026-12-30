use serde_json::{Value, json};
use std::{env, fs, path::PathBuf};

fn main() {
    // The tray and KRunner only need a small subset of the web UI catalogs.
    println!("cargo:rerun-if-changed=../src/locales");
    let mut labels = json!({});
    for entry in fs::read_dir("../src/locales").unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|ext| ext != "json") {
            continue;
        }
        let resource: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        let locale = resource["locale"].as_str().unwrap();
        if locale == "zh-CN" {
            continue;
        }
        for key in [
            "打开 {0}",
            "退出 FileManager",
            "最近：{0}",
            "文件",
            "文件夹",
            "主目录",
            "桌面",
            "文档",
            "下载",
            "图片",
            "音乐",
            "视频",
            "文件系统",
            "位置",
            "收藏",
            "所有工作空间",
            "所有书签",
            "收藏目录",
            "工作空间",
            "集合",
            "书签",
            "远程存储",
            "智能清理",
            "校验清单核对",
            "插件中心",
            "关于本机",
            "关于 FileManager",
            "软件包",
            "设置",
            "任务中心",
            "回收站",
        ] {
            let label = &resource["messages"][key];
            assert!(
                label.as_str().is_some_and(|text| !text.trim().is_empty()),
                "Missing {locale} desktop label: {key}"
            );
            labels[locale][key] = label.clone();
        }
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(out.join("native-labels.json"), labels.to_string()).unwrap();
    tauri_build::build()
}
