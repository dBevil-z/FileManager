use crate::{Core, Result, err, process};
use serde_json::{Value, json};
use std::{fs, path::Path};

fn text(path: &str) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().chars().take(256).collect::<String>())
        .filter(|s| !s.is_empty())
}

fn load_average(input: &str) -> Option<Vec<f64>> {
    let values: Vec<f64> = input
        .split_whitespace()
        .take(3)
        .map(str::parse)
        .collect::<std::result::Result<_, _>>()
        .ok()?;
    (values.len() == 3 && values.iter().all(|v| v.is_finite() && *v >= 0.0)).then_some(values)
}

fn redact_names(info: &mut Value) {
    info["hostname"] = Value::Null;
    info["user"] = Value::Null;
    if let Some(disks) = info["disks"].as_array_mut() {
        for disk in disks {
            if !matches!(disk["path"].as_str(), Some("/" | "/home")) {
                disk["path"] = Value::Null;
                disk["name"] = Value::Null;
            }
            disk["source"] = Value::Null;
            if let Some(value) = disk["disk"].as_object_mut() {
                value.remove("path");
            }
        }
    }
    if let Some(disk) = info["home_disk"].as_object_mut() {
        disk.remove("path");
    }
    fn block_devices(value: &mut Value) {
        match value {
            Value::Object(fields) => {
                fields.retain(|key, _| {
                    matches!(
                        key.as_str(),
                        "blockdevices" | "children" | "type" | "fstype"
                    )
                });
                for value in fields.values_mut() {
                    block_devices(value);
                }
            }
            Value::Array(items) => {
                for value in items {
                    block_devices(value);
                }
            }
            _ => {}
        }
    }
    block_devices(&mut info["security"]["disk_encryption"]);
}

pub fn disk(path: &Path) -> Option<Value> {
    let s = rustix::fs::statvfs(path).ok()?;
    let mut disk = disk_bytes(s.f_blocks, s.f_bfree, s.f_bavail, s.f_frsize)?;
    disk["path"] = json!(crate::paths::encode(path));
    Some(disk)
}

pub(crate) fn disk_bytes(blocks: u64, free: u64, available: u64, unit: u64) -> Option<Value> {
    if available > free || free > blocks || blocks == 0 || unit == 0 {
        return None;
    }
    let total = blocks.checked_mul(unit)?;
    Some(json!({"total":total,"free":available*unit,"used":(blocks-free)*unit}))
}
pub fn mounts() -> Result<Value> {
    let content = fs::read_to_string("/proc/self/mountinfo").map_err(err)?;
    let mut rows = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in content.lines() {
        let Some((a, b)) = line.split_once(" - ") else {
            continue;
        };
        let left: Vec<_> = a.split_whitespace().collect();
        let right: Vec<_> = b.split_whitespace().collect();
        if left.len() < 6 || right.len() < 2 {
            continue;
        }
        let path = left[4]
            .replace("\\040", " ")
            .replace("\\011", "\t")
            .replace("\\134", "\\");
        if !(path == "/"
            || path == "/home"
            || path.starts_with("/media/")
            || path.starts_with("/mnt/")
            || path.starts_with("/run/media/"))
            || !seen.insert(path.clone())
        {
            continue;
        }
        rows.push(json!({"path":path,"name":Path::new(&path).file_name().unwrap_or(std::ffi::OsStr::new("文件系统")).to_string_lossy(),"filesystem":right[0],"source":right[1],"read_only":left[5].split(',').any(|s|s=="ro"),"disk":disk(Path::new(&path))}));
    }
    Ok(json!(rows))
}
pub fn info(core: &Core, args: &Value) -> Result<Value> {
    let hide = args["hide_names"] == true;
    let os = fs::read_to_string("/etc/os-release").unwrap_or_default();
    let value = |name: &str| {
        os.lines()
            .find_map(|l| l.strip_prefix(&format!("{name}=")))
            .map(|s| s.trim_matches('"').to_owned())
    };
    let cpu = fs::read_to_string("/proc/cpuinfo").unwrap_or_default();
    let model = cpu.lines().find_map(|l| {
        l.strip_prefix("model name")
            .and_then(|s| s.split_once(':'))
            .map(|(_, s)| s.trim())
    });
    let mem = fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let kb = |key: &str| {
        mem.lines()
            .find_map(|l| l.strip_prefix(key))
            .and_then(|s| s.split_whitespace().next())
            .and_then(|s| s.parse::<u64>().ok())
            .map(|n| n * 1024)
    };
    let batteries:Vec<_>=fs::read_dir("/sys/class/power_supply").into_iter().flatten().filter_map(|v|v.ok()).filter(|v|fs::read_to_string(v.path().join("type")).is_ok_and(|s|s.trim()=="Battery")).map(|v|json!({"name":v.file_name().to_string_lossy(),"capacity":fs::read_to_string(v.path().join("capacity")).ok().and_then(|v|v.trim().parse::<u64>().ok()),"status":fs::read_to_string(v.path().join("status")).ok().map(|s|s.trim().to_owned())})).collect();
    let displays = process::run("xrandr", ["--current"], None, 3)
        .ok()
        .map(|s| {
            s.lines()
                .filter(|l| l.contains(" connected"))
                .map(str::to_owned)
                .collect::<Vec<_>>()
        });
    let secureboot = fs::read_dir("/sys/firmware/efi/efivars")
        .ok()
        .and_then(|v| {
            v.filter_map(|v| v.ok())
                .find(|e| e.file_name().to_string_lossy().starts_with("SecureBoot-"))
        })
        .and_then(|v| fs::read(v.path()).ok())
        .and_then(|v| v.get(4).copied())
        .map(|b| b == 1);
    let disks = crate::devices::volumes(false)?;
    let hardware = |path| {
        text(path).filter(|s| {
            !matches!(
                s.as_str(),
                "To Be Filled By O.E.M."
                    | "Default string"
                    | "System Product Name"
                    | "Not Specified"
                    | "None"
            )
        })
    };
    let environment = |key| {
        std::env::var(key)
            .ok()
            .map(|s| s.trim().chars().take(128).collect::<String>())
            .filter(|s| !s.is_empty())
    };
    let timezone = text("/etc/timezone").or_else(|| {
        fs::read_link("/etc/localtime")
            .ok()?
            .to_str()?
            .split_once("zoneinfo/")
            .map(|(_, value)| value.to_owned())
    });
    let mut info = json!({
        "os": value("PRETTY_NAME"),
        "kernel": text("/proc/sys/kernel/osrelease"),
        "hostname": if hide { None } else { text("/etc/hostname") },
        "user": if hide { None } else { core.home_dir.file_name().map(|s| s.to_string_lossy().into_owned()) },
        "cpu": model,
        "threads": std::thread::available_parallelism().map(|v| v.get()).unwrap_or(1),
        "hardware": {"vendor":hardware("/sys/class/dmi/id/sys_vendor"),"model":hardware("/sys/class/dmi/id/product_name"),"family":hardware("/sys/class/dmi/id/product_family"),"architecture":std::env::consts::ARCH},
        "session": {"desktop":environment("XDG_CURRENT_DESKTOP").or_else(||environment("DESKTOP_SESSION")),"type":environment("XDG_SESSION_TYPE"),"timezone":timezone,"firmware":Path::new("/sys/firmware/efi").is_dir().then_some("UEFI")},
        "load_average": fs::read_to_string("/proc/loadavg").ok().and_then(|s|load_average(&s)),
        "memory":{"total":kb("MemTotal:"),"available":kb("MemAvailable:"),"swap_total":kb("SwapTotal:"),"swap_free":kb("SwapFree:")},
        "disks":disks,"home_disk":disk(&core.home_dir),"batteries":batteries,"displays":displays,
        "security":{"secure_boot":secureboot,"apparmor":fs::read_to_string("/sys/module/apparmor/parameters/enabled").ok().map(|s|s.trim()=="Y"),"disk_encryption":process::run("lsblk",["-J","-o","NAME,TYPE,FSTYPE,MOUNTPOINTS"],None,3).ok().and_then(|s|serde_json::from_str::<Value>(&s).ok())},
        "uptime_seconds":fs::read_to_string("/proc/uptime").ok().and_then(|s|s.split_whitespace().next().and_then(|s|s.parse::<f64>().ok())),
        "captured_at":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok().map(|v|v.as_secs())
    });
    if hide {
        redact_names(&mut info);
    }
    Ok(info)
}

/// PSS accounts for shared pages once; RSS is also returned for task-manager comparison.
/// Read only this application's process tree, not other applications' command lines.
pub fn resources() -> Result<Value> {
    let mut pending = vec![std::process::id()];
    let mut seen = std::collections::HashSet::new();
    let mut rows = Vec::new();
    while let Some(pid) = pending.pop() {
        if !seen.insert(pid) || seen.len() > 64 {
            continue;
        }
        let base = std::path::PathBuf::from(format!("/proc/{pid}"));
        let Ok(status) = fs::read_to_string(base.join("status")) else {
            continue;
        };
        let field = |key: &str| {
            status
                .lines()
                .find_map(|l| l.strip_prefix(key))
                .and_then(|v| v.split_whitespace().next()?.parse::<u64>().ok())
        };
        if field("Uid:") != Some(unsafe { libc::getuid() } as u64) {
            continue;
        }
        let pss = fs::read_to_string(base.join("smaps_rollup"))
            .ok()
            .and_then(|s| {
                s.lines()
                    .find_map(|l| l.strip_prefix("Pss:"))
                    .and_then(|v| v.split_whitespace().next()?.parse::<u64>().ok())
            });
        let rss = field("VmRSS:").unwrap_or(0) * 1024;
        let name = status
            .lines()
            .find_map(|l| l.strip_prefix("Name:"))
            .unwrap_or("")
            .trim()
            .to_owned();
        rows.push(json!({"pid":pid,"name":name,"pss":pss.map(|v|v*1024),"rss":rss,"threads":field("Threads:")}));
        for task in fs::read_dir(base.join("task"))
            .into_iter()
            .flatten()
            .flatten()
        {
            if let Ok(children) = fs::read_to_string(task.path().join("children")) {
                pending.extend(
                    children
                        .split_whitespace()
                        .filter_map(|v| v.parse::<u32>().ok()),
                );
            }
        }
    }
    Ok(
        json!({"pss":if rows.iter().any(|r|r["pss"].is_null()){None}else{Some(rows.iter().filter_map(|r|r["pss"].as_u64()).sum::<u64>())},"rss":rows.iter().filter_map(|r|r["rss"].as_u64()).sum::<u64>(),"processes":rows.len(),"rows":rows}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disk_usage_excludes_reserved_blocks_and_rejects_invalid_stats() {
        assert_eq!(
            disk_bytes(100, 25, 20, 1024),
            Some(json!({"total":102400, "used":76800, "free":20480}))
        );
        assert!(disk_bytes(100, 101, 0, 1024).is_none());
        assert!(disk_bytes(100, 10, 30, 1024).is_none());
        assert!(disk_bytes(u64::MAX, 1, 1, 2).is_none());
    }

    #[test]
    fn load_averages_require_three_finite_nonnegative_values() {
        assert_eq!(
            load_average("0.10 1.23 2.42 3/500 123"),
            Some(vec![0.1, 1.23, 2.42])
        );
        for input in ["", "1 2", "NaN 1 2", "-1 0 0", "1 x 3"] {
            assert!(load_average(input).is_none());
        }
    }

    #[test]
    fn privacy_redacts_names_and_nested_mounts_without_losing_capacity_or_encryption() {
        let mut value = json!({
            "hostname":"alice-laptop", "user":"alice",
            "disks":[
                {"path":"/", "name":"root", "source":"/dev/mapper/alice-root", "disk":{"path":"/","total":100,"free":25,"used":70}},
                {"path":"/media/alice/private", "name":"private", "source":"/dev/alice-private", "disk":{"path":"/media/alice/private","total":200,"free":150,"used":50}}
            ],
            "home_disk":{"path":"/home/alice","total":100,"free":25},
            "security":{"disk_encryption":{"blockdevices":[{"name":"alice-disk","type":"disk","mountpoints":["/media/alice/private"],"children":[{"name":"alice-crypt","type":"crypt","fstype":"ext4","mountpoints":["/home/alice"]}]}]}}
        });
        redact_names(&mut value);
        assert!(!value.to_string().contains("alice"));
        assert!(!value.to_string().contains("private"));
        assert_eq!(value["disks"][0]["path"], "/");
        assert_eq!(value["disks"][1]["disk"]["total"], 200);
        assert_eq!(
            value["security"]["disk_encryption"]["blockdevices"][0]["children"][0]["type"],
            "crypt"
        );
    }

    #[test]
    fn system_snapshot_keeps_existing_capacity_fields_and_adds_read_only_environment_data() {
        let temp = tempfile::tempdir().unwrap();
        let core = Core::with_paths(
            temp.path().join("state"),
            temp.path().join("home"),
            temp.path().join("Trash"),
        )
        .unwrap();
        fs::create_dir_all(&core.home_dir).unwrap();
        let value = core
            .request(json!({"op":"system_info","args":{"hide_names":true}}))
            .unwrap();
        assert!(value["hostname"].is_null());
        assert!(value["user"].is_null());
        assert!(value["home_disk"].get("path").is_none());
        assert!(value["home_disk"]["total"].is_u64());
        assert!(value["memory"].get("available").is_some());
        assert_eq!(value["hardware"]["architecture"], std::env::consts::ARCH);
        assert!(value["session"].is_object());
        assert!(value["captured_at"].is_u64());
    }
}
