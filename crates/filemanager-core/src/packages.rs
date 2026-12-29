use crate::{Core, Result, err, process, str_arg};
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fs,
    path::{Component, Path},
};
fn package(
    manager: &str,
    name: &str,
    version: &str,
    size: Option<u64>,
    reason: &str,
    description: &str,
    install: String,
    remove: String,
) -> Value {
    json!({"id":format!("{manager}:{name}:{version}"),"name":name,"version":version,"manager":manager,"size":size,"reason":reason,"description":description,"install_command":install,"uninstall_command":remove,"last_used":null})
}

fn source<T>(manager: &str, result: Result<T>, errors: &mut Vec<Value>) -> Option<T> {
    result
        .map_err(|error| errors.push(json!({"manager":manager,"error":error})))
        .ok()
}

fn apt_packages(records: &str, manual: Option<&str>, updates: &str) -> Vec<Value> {
    let manual = manual.map(|s| s.lines().collect::<HashSet<_>>());
    let native = records
        .lines()
        .find_map(|l| l.strip_prefix("dpkg\t")?.split('\t').nth(3));
    // apt lists name/suite version arch. The rest (including the header) is localized.
    let upgrades: HashMap<_, _> = updates
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let (name, _) = fields.next()?.split_once('/')?;
            let version = fields.next()?;
            Some(((name, fields.next()?), version))
        })
        .collect();
    let mut items = Vec::new();
    for line in records.lines() {
        let parts: Vec<_> = line.splitn(6, '\t').collect();
        let &[name, version, kb, status, arch, description] = parts.as_slice() else {
            continue;
        };
        let residual = status.starts_with("rc");
        if !residual && status.as_bytes().get(1) != Some(&b'i') {
            continue;
        }
        let base = name.split(':').next().unwrap_or(name);
        let reason = if residual {
            "residual"
        } else if let Some(m) = &manual {
            if m.contains(name) || (native == Some(arch) && m.contains(base)) {
                "manual"
            } else {
                "dependency"
            }
        } else {
            "unknown"
        };
        let quoted = process::quote(name.as_ref());
        let action = if residual { "purge" } else { "remove" };
        let size = if residual {
            None
        } else {
            kb.parse::<u64>().ok().and_then(|v| v.checked_mul(1024))
        };
        let mut row = package(
            "apt",
            name,
            version,
            size,
            reason,
            description,
            format!("sudo apt install {quoted}"),
            format!("sudo apt {action} {quoted}"),
        );
        row["architecture"] = json!(arch);
        if !residual
            && let Some(&candidate) = upgrades.get(&(base, arch))
            && candidate != version
        {
            row["update_version"] = json!(candidate);
            row["update_command"] = json!(format!(
                "sudo apt install --only-upgrade {}",
                process::quote(format!("{name}={candidate}").as_ref())
            ));
        }
        items.push(row);
    }
    items
}

// Resolve only installed names explicitly declared by Depends / Pre-Depends.
// Match unqualified multiarch libraries to the architecture of their dependent.
fn relationships<'a>(
    records: &'a str,
    name: &str,
) -> Result<(BTreeSet<&'a str>, BTreeSet<&'a str>)> {
    let mut installed = HashMap::new();
    let mut rows = Vec::new();
    for line in records.lines() {
        let mut fields = line.splitn(4, '\t');
        let (Some(pkg), Some(arch), Some(status), Some(deps)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if status.as_bytes().get(1) != Some(&b'i') {
            continue;
        }
        let base = pkg.split(':').next().unwrap_or(pkg);
        installed.insert((base, arch), pkg);
        if base == pkg {
            installed.insert((base, ""), pkg);
        }
        rows.push((pkg, arch, deps));
    }
    let native = rows
        .iter()
        .find(|(pkg, _, _)| *pkg == "dpkg")
        .map(|(_, arch, _)| *arch);
    if !rows.iter().any(|(pkg, _, _)| *pkg == name) {
        return Err("未找到已安装的软件包，请刷新清单".into());
    }
    let mut direct = BTreeSet::new();
    let mut reverse = BTreeSet::new();
    for (pkg, arch, deps) in rows {
        for entry in deps.split([',', '|']) {
            let Some(dep) = entry.split_whitespace().next() else {
                continue;
            };
            let (base, particular) = dep.split_once(':').unwrap_or((dep, arch));
            let wanted = match particular {
                "all" | "native" => native.unwrap_or(arch),
                "any" => arch,
                other => other,
            };
            if let Some(&target) = installed
                .get(&(base, wanted))
                .or_else(|| installed.get(&(base, "")))
            {
                if pkg == name {
                    direct.insert(target);
                }
                if target == name {
                    reverse.insert(pkg);
                }
            }
        }
    }
    Ok((direct, reverse))
}

pub fn details(args: &Value) -> Result<Value> {
    let name = str_arg(args, "name")?;
    if args["manager"] != "apt"
        || !name.starts_with(|c: char| c.is_ascii_alphanumeric())
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"+-.:".contains(&c))
    {
        return Err("无效的 APT 软件包名称".into());
    }
    let records = process::run(
        "dpkg-query",
        [
            "-W",
            "-f=${binary:Package}\t${Architecture}\t${db:Status-Abbrev}\t${Pre-Depends}, ${Depends}\n",
        ],
        None,
        8,
    )?;
    let (dependencies, reverse_dependencies) = relationships(&records, name)?;
    let listing = process::run("dpkg-query", ["--listfiles", "--", name], None, 8)?;
    let mut files = Vec::new();
    let mut file_count = 0usize;
    let mut bytes = 0;
    for path in listing.lines() {
        // Drop the root marker and dpkg's diversion annotations.
        if !path.starts_with('/')
            || path == "/."
            || path == "/"
            || Path::new(path)
                .components()
                .any(|part| part == Component::ParentDir)
        {
            continue;
        }
        file_count += 1;
        bytes += path.len();
        if files.len() < 2000 && bytes <= 512 * 1024 {
            files.push(path);
        }
    }
    Ok(
        json!({"dependencies":dependencies,"reverse_dependencies":reverse_dependencies,
        "files":files,"file_count":file_count,"truncated":files.len()<file_count}),
    )
}

fn snap(line: &str) -> Option<Value> {
    let columns: Vec<_> = line.split_whitespace().collect();
    let &[name, version, revision, channel, publisher, _, ..] = columns.as_slice() else {
        return None;
    };
    let disabled = columns.last()?.contains("disabled");
    let quoted = process::quote(name.as_ref());
    let mut row = package(
        "snap",
        name,
        version,
        None,
        if disabled { "old_version" } else { "unknown" },
        &format!("{publisher} · {channel}"),
        format!("sudo snap install {quoted}"),
        format!(
            "sudo snap remove {quoted} --revision={}",
            process::quote(revision.as_ref())
        ),
    );
    row["id"] = json!(format!("snap:{name}:{revision}"));
    row["revision"] = json!(revision);
    Some(row)
}

fn flatpak(line: &str) -> Option<Value> {
    let columns: Vec<_> = line.split('\t').collect();
    let &[
        name,
        description,
        version,
        installation,
        origin,
        branch,
        arch,
        reference,
    ] = columns.as_slice()
    else {
        return None;
    };
    let scope = match installation {
        "user" | "system" => format!("--{installation}"),
        "" => String::new(),
        custom => format!("--installation={}", process::quote(custom.as_ref())),
    };
    let target = process::quote(reference.as_ref());
    let install = if origin.is_empty() {
        String::new()
    } else {
        format!(
            "flatpak install {scope} {} {target}",
            process::quote(origin.as_ref())
        )
    };
    let mut row = package(
        "flatpak",
        name,
        version,
        None,
        "unknown",
        description,
        install,
        format!("flatpak uninstall {scope} {target}"),
    );
    row["id"] = json!(format!("flatpak:{installation}:{reference}"));
    row["installation"] = json!(installation);
    row["origin"] = json!(origin);
    row["branch"] = json!(branch);
    row["architecture"] = json!(arch);
    Some(row)
}
pub fn list(core: &Core, args: &Value) -> Result<Value> {
    let only = args["manager"].as_str();
    let wanted = |s: &str| only.is_none_or(|v| v == "all" || v == s);
    let mut items = Vec::new();
    let mut errors = Vec::<Value>::new();
    let mut managers = Vec::new();
    if wanted("apt") && process::which("dpkg-query").is_some() {
        managers.push("apt");
        let records = process::run(
            "dpkg-query",
            [
                "-W",
                "-f=${binary:Package}\t${Version}\t${Installed-Size}\t${db:Status-Abbrev}\t${Architecture}\t${binary:Synopsis}\n",
            ],
            None,
            12,
        );
        if let Some(records) = source("apt", records, &mut errors) {
            let manual = process::run("apt-mark", ["showmanual"], None, 8)
                .map_err(|e| errors.push(json!({"manager":"apt","kind":"manual","error":e})))
                .ok();
            let updates = process::run(
                "apt",
                ["-o", "APT::Color=0", "list", "--upgradable"],
                None,
                12,
            )
            .map_err(|e| errors.push(json!({"manager":"apt","kind":"updates","error":e})))
            .unwrap_or_default();
            items.extend(apt_packages(&records, manual.as_deref(), &updates));
        }
    }
    if wanted("snap") && process::which("snap").is_some() {
        managers.push("snap");
        let rows = process::run("env", ["LC_ALL=C", "snap", "list", "--all"], None, 12);
        if let Some(s) = source("snap", rows, &mut errors) {
            items.extend(s.lines().skip(1).filter_map(snap));
        }
    }
    if wanted("flatpak") && process::which("flatpak").is_some() {
        managers.push("flatpak");
        let rows = process::run(
            "env",
            [
                "LC_ALL=C",
                "flatpak",
                "list",
                "--columns=application,name,version,installation,origin,branch,arch,ref",
                "--all",
            ],
            None,
            10,
        );
        if let Some(s) = source("flatpak", rows, &mut errors) {
            items.extend(s.lines().filter_map(flatpak));
        }
    }
    for manager in ["npm", "pnpm"] {
        if !wanted(manager) || process::which(manager).is_none() {
            continue;
        }
        managers.push(manager);
        let output = process::run(
            "env",
            [
                "COREPACK_ENABLE_NETWORK=0",
                "npm_config_offline=true",
                "npm_config_update_notifier=false",
                manager,
                "list",
                "--global",
                "--depth=0",
                "--json",
            ],
            None,
            15,
        )
        .and_then(|s| serde_json::from_str::<Value>(&s).map_err(err));
        if let Some(data) = source(manager, output, &mut errors) {
            let root = data.get(0).unwrap_or(&data);
            if let Some(deps) = root["dependencies"].as_object() {
                for (name, p) in deps {
                    let remove = if manager == "npm" {
                        "uninstall"
                    } else {
                        "remove"
                    };
                    let quoted = process::quote(name.as_ref());
                    items.push(package(
                        manager,
                        name,
                        p["version"].as_str().unwrap_or("未知"),
                        None,
                        "manual",
                        "全局 JavaScript 包",
                        format!("{manager} add --global {quoted}"),
                        format!("{manager} {remove} --global {quoted}"),
                    ));
                }
            }
        }
    }
    if wanted("pip") && process::which("python3").is_some() {
        managers.push("pip");
        let rows = process::run(
            "python3",
            [
                "-m",
                "pip",
                "list",
                "--format=json",
                "--disable-pip-version-check",
            ],
            None,
            12,
        )
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).map_err(err));
        if let Some(packages) = source("pip", rows, &mut errors) {
            for p in packages {
                let Some(name) = p["name"].as_str().filter(|s| !s.is_empty()) else {
                    continue;
                };
                let quoted = process::quote(name.as_ref());
                items.push(package(
                    "pip",
                    name,
                    p["version"].as_str().unwrap_or(""),
                    None,
                    "unknown",
                    "当前 Python 环境；部分包由 apt 管理",
                    format!("python3 -m pip install {quoted}"),
                    format!("python3 -m pip uninstall {quoted}"),
                ));
            }
        }
    }
    if wanted("pipx") && process::which("pipx").is_some() {
        managers.push("pipx");
        let output = process::run("pipx", ["list", "--json"], None, 12)
            .and_then(|s| serde_json::from_str::<Value>(&s).map_err(err));
        if let Some(v) = source("pipx", output, &mut errors)
            && let Some(venvs) = v["venvs"].as_object()
        {
            for (name, p) in venvs {
                let quoted = process::quote(name.as_ref());
                items.push(package(
                    "pipx",
                    name,
                    p["metadata"]["main_package"]["package_version"]
                        .as_str()
                        .unwrap_or(""),
                    None,
                    "manual",
                    "隔离的 Python 应用",
                    format!("pipx install {quoted}"),
                    format!("pipx uninstall {quoted}"),
                ));
            }
        }
    }
    if wanted("cargo") && process::which("cargo").is_some() {
        managers.push("cargo");
        if let Some(s) = source(
            "cargo",
            process::run("cargo", ["install", "--list"], None, 10),
            &mut errors,
        ) {
            for line in s.lines().filter(|l| !l.starts_with(' ')) {
                let Some((name, version)) = line.trim_end_matches(':').split_once(" v") else {
                    continue;
                };
                items.push(package(
                    "cargo",
                    name,
                    version.split_whitespace().next().unwrap_or(version),
                    None,
                    "manual",
                    "Rust CLI",
                    format!("cargo install {}", process::quote(name.as_ref())),
                    format!("cargo uninstall {}", process::quote(name.as_ref())),
                ));
            }
        }
    }
    if wanted("gem") && process::which("gem").is_some() {
        managers.push("gem");
        if let Some(s) = source(
            "gem",
            process::run("gem", ["list", "--local"], None, 10),
            &mut errors,
        ) {
            for line in s.lines() {
                let Some((name, versions)) = line.split_once(" (") else {
                    continue;
                };
                for version in versions.trim_end_matches(')').split(", ") {
                    let version = version
                        .trim_start_matches("default: ")
                        .split_whitespace()
                        .next()
                        .unwrap_or(version);
                    items.push(package(
                        "gem",
                        name,
                        version,
                        None,
                        "unknown",
                        "Ruby Gem",
                        format!("gem install {}", process::quote(name.as_ref())),
                        format!(
                            "gem uninstall {} --version {}",
                            process::quote(name.as_ref()),
                            process::quote(version.as_ref())
                        ),
                    ));
                }
            }
        }
    }
    if wanted("brew") && process::which("brew").is_some() {
        managers.push("brew");
        if let Some(s) = source(
            "brew",
            process::run("brew", ["list", "--versions"], None, 15),
            &mut errors,
        ) {
            for line in s.lines() {
                let c: Vec<_> = line.split_whitespace().collect();
                if c.len() > 1 {
                    for ver in &c[1..] {
                        items.push(package(
                            "brew",
                            c[0],
                            ver,
                            None,
                            "unknown",
                            "Homebrew",
                            format!("brew install {}", process::quote(c[0].as_ref())),
                            format!("brew uninstall {}", process::quote(c[0].as_ref())),
                        ));
                    }
                }
            }
        }
    }
    if wanted("go") && process::which("go").is_some() {
        managers.push("go");
        let bin = core.home_dir.join("go/bin");
        for file in fs::read_dir(bin).into_iter().flatten().flatten() {
            let p = file.path();
            if !p.is_file() {
                continue;
            }
            let output = process::run(
                "go",
                ["version".as_ref(), "-m".as_ref(), p.as_os_str()],
                None,
                3,
            );
            if let Some(s) = source("go", output, &mut errors) {
                let import = s
                    .lines()
                    .find_map(|l| l.trim().strip_prefix("path\t"))
                    .unwrap_or("");
                let version = s
                    .lines()
                    .find_map(|l| l.trim().strip_prefix("mod\t")?.split('\t').nth(1))
                    .unwrap_or("未知");
                let quoted = process::quote(import.as_ref());
                let install = if import.contains('/') && !import.starts_with(['-', '.', '/']) {
                    format!("go install {quoted}@latest")
                } else {
                    String::new()
                };
                let name = file.file_name().to_string_lossy().into_owned();
                let mut row = package(
                    "go",
                    &name,
                    version,
                    fs::metadata(&p).ok().map(|m| m.len()),
                    "manual",
                    if import.is_empty() { "Go CLI" } else { import },
                    install,
                    p.to_str()
                        .map(|_| format!("rm -- {}", process::quote(p.as_os_str())))
                        .unwrap_or_default(),
                );
                row["id"] = json!(format!("go:{}", paths_string(&p)));
                items.push(row);
            }
        }
    }
    items.sort_by(|a, b| {
        a["name"]
            .as_str()
            .cmp(&b["name"].as_str())
            .then(a["manager"].as_str().cmp(&b["manager"].as_str()))
    });
    let caches: Vec<_> = [
        ("npm", ".npm/_cacache", "npm cache clean --force"),
        ("pip", ".cache/pip", "python3 -m pip cache purge"),
        ("pnpm", ".local/share/pnpm/store", "pnpm store prune"),
        ("cargo", ".cargo/registry/cache", "cargo cache --autoclean"),
    ]
    .into_iter()
    .filter_map(|(name, p, cmd)| {
        let path = core.home_dir.join(p);
        if !path.exists() {
            return None;
        }
        let cmd = if name == "cargo" && process::which("cargo-cache").is_none() {
            ""
        } else {
            cmd
        };
        Some(json!({"name":name,"path":paths_string(&path),"command":cmd,"size":null}))
    })
    .collect();
    let total_size: u64 = items.iter().filter_map(|v| v["size"].as_u64()).sum();
    Ok(
        json!({"items":items,"managers":managers,"errors":errors,"caches":caches,"total_size":total_size,"total":items.len(),"note":"无统一可靠的上次使用记录；未知值不作为闲置依据。卸载与清缓存命令仅复制，请在终端核对执行。"}),
    )
}
fn paths_string(p: &Path) -> String {
    crate::paths::encode(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apt_joins_candidates_by_architecture_and_does_not_count_residual_size() {
        let records = "dpkg\t1\t100\tii \tamd64\tDebian package manager\n\
            libx:amd64\t1\t2\tii \tamd64\tNative\n\
            libx:i386\t1\t3\tii \ti386\tOther\n\
            gone\t1\t999\trc \tall\tResidual\n";
        let updates = "正在列表…\nlibx/stable 2:1.2-3 i386 [可升级自：1]\ngone/old 2 all\n";
        let packages = apt_packages(records, Some("libx\n"), updates);
        assert_eq!(packages[1]["reason"], "manual");
        assert_eq!(packages[1]["size"], 2048);
        assert!(packages[1]["update_version"].is_null());
        assert_eq!(packages[2]["reason"], "dependency");
        assert_eq!(packages[2]["update_version"], "2:1.2-3");
        assert_eq!(
            packages[2]["update_command"],
            "sudo apt install --only-upgrade 'libx:i386=2:1.2-3'"
        );
        assert_eq!(packages[3]["reason"], "residual");
        assert!(packages[3]["size"].is_null());
        assert!(packages[3]["update_version"].is_null());
        assert_eq!(apt_packages(records, None, "")[0]["reason"], "unknown");
    }

    #[test]
    fn apt_relationships_match_installed_rows_including_arch_and_alternatives() {
        let rows = "dpkg\tamd64\tii \t,\n\
            tool\tall\tii \tlibx (>= 1), missing | pkg:any, gone, pkg\n\
            libx:amd64\tamd64\tii \t,\n\
            libx:i386\ti386\tii \t,\n\
            pkg\tamd64\tii \tlibx:i386\n\
            gone\tall\trc \ttool\n";
        let (deps, reverse) = relationships(rows, "tool").unwrap();
        assert_eq!(deps, BTreeSet::from(["libx:amd64", "pkg"]));
        assert!(reverse.is_empty());
        assert_eq!(
            relationships(rows, "libx:i386").unwrap().1,
            BTreeSet::from(["pkg"])
        );
        assert_eq!(
            relationships(rows, "libx:amd64").unwrap().1,
            BTreeSet::from(["tool"])
        );
        assert!(relationships(rows, "gone").is_err());
        for name in ["", "--help", "foo*", "/tmp/pkg", "tool\nother"] {
            assert!(details(&json!({"manager":"apt","name":name})).is_err());
        }
    }

    #[test]
    fn same_version_snap_revisions_and_flatpak_branches_are_distinct() {
        let a = snap("tool 1.0 18 latest/stable example disabled,classic").unwrap();
        let b = snap("tool 1.0 19 latest/stable example classic").unwrap();
        assert_ne!(a["id"], b["id"]);
        assert_eq!(a["reason"], "old_version");
        assert_eq!(a["description"], "example · latest/stable");
        assert_eq!(
            a["uninstall_command"],
            "sudo snap remove 'tool' --revision='18'"
        );
        let stable = flatpak(
            "org.Example\tExample\t1.0\tuser\tflathub\tstable\tx86_64\torg.Example/x86_64/stable",
        )
        .unwrap();
        let beta = flatpak(
            "org.Example\tExample\t1.0\tuser\tflathub\tbeta\tx86_64\torg.Example/x86_64/beta",
        )
        .unwrap();
        assert_ne!(stable["id"], beta["id"]);
        assert_eq!(
            stable["install_command"],
            "flatpak install --user 'flathub' 'org.Example/x86_64/stable'"
        );
        assert_eq!(
            beta["uninstall_command"],
            "flatpak uninstall --user 'org.Example/x86_64/beta'"
        );
    }
}
