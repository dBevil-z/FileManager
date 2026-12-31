use crate::{
    Core, Result, err, files, jobs,
    operations::{self, Fingerprint, Journal, UndoStep},
    paths, str_arg,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
pub fn category(kind: &str, name: &str) -> &'static str {
    if name.to_lowercase().contains("screenshot") || name.contains("截图") {
        "截图"
    } else {
        match kind {
            "image" => "图片",
            "video" => "视频",
            "audio" => "音频",
            "archive" => "压缩包",
            "installer" => "安装包",
            "code" => "代码",
            "pdf" | "document" | "spreadsheet" | "presentation" | "markdown" | "text" => "文档",
            _ => "其他",
        }
    }
}
#[derive(Deserialize)]
struct Rule {
    name: String,
    contains: String,
    extension: String,
    destination: String,
    enabled: bool,
}

fn directory_identity(path: &Path) -> Result<(u64, u64)> {
    let metadata = fs::symlink_metadata(path).map_err(err)?;
    if !metadata.is_dir() {
        return Err("整理规则的目标目录已改变，请重新预览".into());
    }
    Ok((metadata.dev(), metadata.ino()))
}

fn rule_target(core: &Core, row: &Value) -> Result<PathBuf> {
    let path = paths::decode(core, str_arg(row, "destination")?)?;
    let canonical = path.canonicalize().map_err(err)?;
    if canonical != path
        || canonical.starts_with(core.data_dir.canonicalize().map_err(err)?)
        || row["target_identity"] != json!(directory_identity(&canonical)?)
    {
        return Err("整理规则的目标目录已改变，请重新预览".into());
    }
    Ok(canonical)
}

pub fn plan(core: &Core, args: &Value) -> Result<Value> {
    let root = paths::decode(core, str_arg(args, "path")?)?;
    let rules_only = args["rules_only"] == true;
    let rules: Vec<Rule> = args
        .get("rules")
        .cloned()
        .map(serde_json::from_value)
        .transpose()
        .map_err(err)?
        .unwrap_or_default();
    if rules.len() > 50 {
        return Err("最多保存 50 条整理规则".into());
    }
    let canonical_root = root.canonicalize().map_err(err)?;
    let state_root = core.data_dir.canonicalize().map_err(err)?;
    let rules = rules
        .into_iter()
        .filter(|rule| rule.enabled)
        .map(|rule| {
            let name = rule.name.trim().to_owned();
            let contains = rule.contains.trim().to_lowercase();
            let extension = rule.extension.trim().trim_start_matches('.').to_lowercase();
            if name.is_empty() || (contains.is_empty() && extension.is_empty()) {
                return Err("整理规则需要名称和文件匹配条件".to_owned());
            }
            let destination = paths::decode(core, &rule.destination)?
                .canonicalize()
                .map_err(err)?;
            if !destination.is_dir() || destination == canonical_root {
                return Err("整理规则的目标必须是不同的现有目录".to_owned());
            }
            if destination.starts_with(&state_root) {
                return Err("不能将文件整理到应用数据目录".into());
            }
            let identity = directory_identity(&destination)?;
            Ok((name, contains, extension, destination, identity))
        })
        .collect::<Result<Vec<_>>>()?;
    let mut items = Vec::new();
    let mut skipped = Vec::new();
    for item in fs::read_dir(&root).map_err(err)? {
        jobs::checkpoint()?;
        let item = item.map_err(err)?;
        let e = files::entry(&item.path())?;
        if e.is_dir || e.hidden || e.is_symlink || !item.file_type().map_err(err)?.is_file() {
            continue;
        }
        let name = e.name.to_lowercase();
        let recent = fs::metadata(item.path())
            .ok()
            .and_then(|m| m.modified().ok())
            .is_none_or(|t| {
                SystemTime::now()
                    .duration_since(t)
                    .unwrap_or(Duration::ZERO)
                    .as_secs()
                    < 120
            });
        if recent
            || [".part", ".crdownload", ".download", ".tmp"]
                .iter()
                .any(|x| name.ends_with(x))
        {
            skipped
                .push(json!({"entry":e,"reason":if recent{"最近两分钟修改"}else{"下载尚未完成"}}));
            continue;
        }
        let rule = rules.iter().find(|(_, contains, extension, _, _)| {
            (contains.is_empty() || name.contains(contains))
                && (extension.is_empty() || e.extension == *extension)
        });
        if rules_only && rule.is_none() {
            continue;
        }
        let group = rule
            .map(|(name, ..)| name.as_str())
            .unwrap_or_else(|| category(&e.kind, &e.name));
        let target = if let Some((_, _, _, destination, _)) = rule {
            destination.clone()
        } else if group == "截图" {
            args["screenshots"]
                .as_str()
                .map(|p| paths::decode(core, p))
                .transpose()?
                .unwrap_or_else(|| root.join(group))
        } else {
            root.join(group)
        };
        items.push(json!({"entry":e,"category":group,"destination":paths::encode(&target),"fingerprint":operations::fingerprint(&item.path())?,"selected":true,"rule":rule.is_some(),"target_identity":rule.map(|(_,_,_,_,identity)|identity),"action":if rule.is_none()&&group=="安装包"&&args["trash_installers"]==true{"trash"}else{"move"}}));
    }
    items.sort_by(|a, b| {
        a["entry"]["name"]
            .as_str()
            .cmp(&b["entry"]["name"].as_str())
    });
    Ok(json!({"root":paths::encode(&root),"items":items,"skipped":skipped}))
}
pub fn apply(core: &Core, args: &Value) -> Result<Value> {
    let plan = &args["plan"];
    let items = plan["items"].as_array().ok_or("整理计划无效")?;
    let chosen: Vec<_> = items.iter().filter(|v| v["selected"] != false).collect();
    for v in &chosen {
        let source = paths::decode(core, str_arg(&v["entry"], "path")?)?;
        let expected: Fingerprint =
            serde_json::from_value(v["fingerprint"].clone()).map_err(err)?;
        if operations::fingerprint(&source)? != expected {
            return Err(format!("{} 已改变，请重新生成整理计划", source.display()));
        }
        paths::protect(core, &source)?;
        if v["rule"] == true {
            rule_target(core, v)?;
        }
    }
    let journal = Journal::begin(core, "整理文件")?;
    let mut steps = Vec::new();
    let mut completed = Vec::new();
    for (index, v) in chosen.iter().enumerate() {
        jobs::checkpoint()?;
        let source = paths::decode(core, str_arg(&v["entry"], "path")?)?;
        jobs::progress(
            &source.to_string_lossy(),
            0,
            index as u64,
            chosen.len() as u64,
        );
        if v["action"] == "trash" {
            let item = crate::trash::plan(core, &source)?;
            steps.push(UndoStep::Trash { item: item.clone() });
            journal.record(&steps)?;
            crate::trash::apply(core, &item)?;
            completed.push(json!({"from":item.original,"to":null}));
            jobs::partial_result(
                &json!({"id":journal.id,"completed":completed.clone(),"count":completed.len()}),
            );
            continue;
        }
        let dest = if v["rule"] == true {
            let expected: Fingerprint =
                serde_json::from_value(v["fingerprint"].clone()).map_err(err)?;
            if operations::fingerprint(&source)? != expected {
                return Err("源文件已改变，请重新生成整理计划".into());
            }
            rule_target(core, v)?
        } else {
            paths::decode(core, str_arg(v, "destination")?)?
        };
        if fs::canonicalize(&dest)
            .ok()
            .is_some_and(|d| d.starts_with(&source))
        {
            return Err("不能整理进源文件自身".into());
        }
        if !dest.exists() {
            fs::create_dir(&dest).map_err(err)?;
            let m = fs::metadata(&dest).map_err(err)?;
            steps.push(UndoStep::EmptyDir {
                path: paths::encode(&dest),
                inode: m.ino(),
                device: m.dev(),
            });
            journal.record(&steps)?;
        }
        let target = paths::unique(&dest.join(source.file_name().ok_or("无效文件名")?));
        operations::move_logged(core, &source, &target, &journal, &mut steps)?;
        completed.push(json!({"from":paths::encode(&source),"to":paths::encode(&target)}));
        jobs::partial_result(
            &json!({"id":journal.id,"completed":completed.clone(),"count":completed.len()}),
        );
    }
    journal.finish(steps)?;
    Ok(json!({"id":journal.id,"completed":completed,"count":completed.len()}))
}
pub fn insights(core: &Core, args: &Value) -> Result<Value> {
    let root = paths::decode(core, str_arg(args, "path")?)?;
    let mut groups = std::collections::BTreeMap::<String, Value>::new();
    for i in fs::read_dir(root).map_err(err)? {
        let i = i.map_err(err)?;
        let e = files::entry(&i.path())?;
        if e.is_dir || e.hidden {
            continue;
        }
        let c = category(&e.kind, &e.name).to_string();
        let g = groups
            .entry(c.clone())
            .or_insert(json!({"name":c,"count":0,"size":0}));
        g["count"] = json!(g["count"].as_u64().unwrap_or(0) + 1);
        g["size"] = json!(g["size"].as_u64().unwrap_or(0) + e.size.unwrap_or(0));
    }
    Ok(json!({"groups":groups.values().collect::<Vec<_>>()}))
}
pub(crate) const CACHE_DIRS: &[&str] = &[
    ".cache/pip",
    ".cache/uv",
    ".cache/npm",
    ".cache/yarn",
    ".cache/pnpm",
    ".cache/thumbnails",
    ".cache/mesa_shader_cache",
    ".npm/_cacache",
    ".gradle/caches",
    ".cargo/registry/cache",
];

pub fn allowed_cache(core: &Core, p: &Path) -> bool {
    p.strip_prefix(&core.home_dir)
        .is_ok_and(|rel| CACHE_DIRS.iter().any(|x| rel.starts_with(x)))
        || p.ends_with(".next/cache")
        || p.ends_with(".parcel-cache")
}
