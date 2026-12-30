use crate::{Result, err, paths, process, str_arg, system};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::unix::{fs::DirBuilderExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};

const STALE: &str = "设备或挂载状态已变化，请刷新后重试";
const PHONE_ERROR: &str = "无法挂载手机，请解锁并启用 USB 文件传输，关闭其他访问手机的应用";
const PHONE_PREFIX: &str = "filemanager-mtp-";

struct Device {
    id: String,
    name: String,
    path: Option<String>,
    filesystem: String,
    size: Option<u64>,
    target: Target,
}
enum Target {
    Block {
        source: String,
        drive: String,
        can_remove: bool,
    },
    Phone {
        serial: String,
        directory: PathBuf,
    },
}

fn block_devices(tree: &Value) -> Vec<Device> {
    let mut result = Vec::new();
    for drive in tree["blockdevices"].as_array().into_iter().flatten() {
        if drive["type"] != "disk" || !(drive["tran"] == "usb" || drive["rm"] == true) {
            continue;
        }
        let (Some(disk), Some(sequence)) = (drive["path"].as_str(), drive["disk-seq"].as_u64())
        else {
            continue;
        };
        let parts = drive["children"]
            .as_array()
            .map_or(std::slice::from_ref(drive), Vec::as_slice);
        // Reject the entire disk if any sibling backs a system mount, swap or stacked device.
        if parts.iter().chain([drive]).any(|part| {
            (part != drive && (part["type"] != "part" || !part["children"].is_null()))
                || part["fstype"] == "swap"
                || !part["mountpoints"].as_array().is_some_and(|mounts| {
                    matches!(mounts.as_slice(), [point] if point.is_null() || point.as_str().is_some_and(|s|
                        s.starts_with("/media/") || s.starts_with("/mnt/") || s.starts_with("/run/media/")))
                })
        }) || (!drive["children"].is_null() && !drive["mountpoints"][0].is_null()) {
            continue;
        }
        let mounted = parts
            .iter()
            .filter(|p| !p["mountpoints"][0].is_null())
            .count();
        for part in parts {
            let (Some(source), Some(fs_type)) = (part["path"].as_str(), part["fstype"].as_str())
            else {
                continue;
            };
            let path = part["mountpoints"][0].as_str().map(str::to_owned);
            if path.is_none()
                && (matches!(
                    part["parttype"].as_str(),
                    Some("0xef" | "c12a7328-f81f-11d2-ba4b-00a0c93ec93b")
                ) || matches!(
                    fs_type,
                    "crypto_LUKS" | "LVM2_member" | "linux_raid_member" | "BitLocker" | ""
                ))
            {
                continue;
            }
            let name = part["label"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| {
                    format!(
                        "{} ({source})",
                        drive["model"].as_str().unwrap_or("USB").trim()
                    )
                });
            result.push(Device {
                id: format!("{sequence}:{source}:{}", part["uuid"]),
                name,
                filesystem: fs_type.into(),
                size: part["size"].as_u64(),
                target: Target::Block {
                    source: source.into(),
                    drive: disk.into(),
                    can_remove: drive["tran"] == "usb" && mounted == usize::from(path.is_some()),
                },
                path,
            });
        }
    }
    result
}

fn blocks() -> Result<Vec<Device>> {
    let data = process::run(
        "lsblk",
        [
            "-J",
            "-b",
            "-e7",
            "-o",
            "NAME,PATH,TYPE,RM,TRAN,SIZE,MODEL,FSTYPE,LABEL,UUID,PARTTYPE,MOUNTPOINTS,DISK-SEQ",
        ],
        None,
        5,
    )?;
    Ok(block_devices(&serde_json::from_str(&data).map_err(err)?))
}

fn phones() -> Result<Vec<Device>> {
    let runtime = PathBuf::from(format!("/run/user/{}", rustix::process::getuid().as_raw()));
    let mut mounted: Vec<_> = paths::mount_points()?
        .into_iter()
        .filter(|p| {
            p.parent() == Some(&runtime)
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .and_then(|n| n.strip_prefix(PHONE_PREFIX))
                    .is_some_and(|id| id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        })
        .collect();
    let mut result = Vec::new();
    for entry in fs::read_dir("/sys/bus/usb/devices")
        .into_iter()
        .flatten()
        .flatten()
    {
        let read = |key: &str| {
            fs::read_to_string(entry.path().join(key))
                .unwrap_or_default()
                .trim()
                .to_owned()
        };
        let dev = read("dev");
        if dev.is_empty()
            || !fs::read_to_string(format!("/run/udev/data/c{dev}"))
                .is_ok_and(|data| data.lines().any(|line| line == "E:ID_MTP_DEVICE=1"))
        {
            continue;
        }
        let serial = read("serial");
        let product = read("product");
        let name = format!(
            "{} {}",
            read("manufacturer"),
            product.split(" _SN:").next().unwrap_or_default()
        );
        let hash = format!("{:x}", Sha256::digest(format!("{dev}:{name}:{serial}")));
        let id = format!("{PHONE_PREFIX}{}", &hash[..24]);
        let directory = runtime.join(&id);
        let path = mounted
            .iter()
            .position(|m| m == &directory)
            .map(|i| paths::encode(&mounted.swap_remove(i)));
        result.push(Device {
            id,
            path,
            name: name.trim().to_owned(),
            filesystem: "MTP".into(),
            size: None,
            target: Target::Phone { serial, directory },
        });
    }
    // A phone unplugged without ejecting can leave a disconnected FUSE mount.
    for directory in mounted {
        result.push(Device {
            id: directory
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            path: Some(paths::encode(&directory)),
            name: "MTP".into(),
            filesystem: "MTP".into(),
            size: None,
            target: Target::Phone {
                serial: String::new(),
                directory,
            },
        });
    }
    Ok(result)
}

pub fn volumes(manage: bool) -> Result<Value> {
    let Value::Array(mut rows) = system::mounts()? else {
        return Err(STALE.into());
    };
    // Keep ordinary mount points on systems without lsblk or a USB monitor.
    for device in blocks().unwrap_or_default().into_iter().chain(phones()?) {
        if !manage && device.path.is_none() {
            continue;
        }
        let (kind, can_remove) = match &device.target {
            Target::Phone { .. } => ("phone", false),
            Target::Block { can_remove, .. } => ("external", *can_remove),
        };
        // The system overview only needs a category, never device identifiers.
        let metadata = if manage {
            json!({"id":device.id, "kind":kind, "size":device.size, "can_remove":can_remove})
        } else {
            json!({"kind":kind})
        };
        if let (Some(path), Target::Block { source, .. }) = (&device.path, &device.target) {
            if let Some(row) = rows
                .iter_mut()
                .find(|r| r["path"] == *path && r["source"] == *source)
            {
                row["device"] = metadata;
            }
        } else {
            rows.push(json!({
                "path":device.path, "name":device.name, "filesystem":device.filesystem,
                "disk":null, "device": metadata
            }));
        }
    }
    Ok(Value::Array(rows))
}

fn mount_phone(serial: &str, directory: &Path) -> Result<()> {
    if serial.is_empty() {
        return Err(PHONE_ERROR.into());
    }
    let command = process::which("go-mtpfs").ok_or("请安装 go-mtpfs 和 FUSE 以挂载手机")?;
    unmount_tool()?;
    // Only hand FUSE a new, private, empty directory. Never reuse a symlink or existing files.
    fs::DirBuilder::new()
        .mode(0o700)
        .create(directory)
        .map_err(err)?;
    let mut child = Command::new(command)
        .args(["-dev", &format!("[ /]{}$", regex::escape(serial))])
        .arg(directory)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| {
            let _ = fs::remove_dir(directory);
            err(e)
        })?;
    for _ in 0..150 {
        if child.try_wait().map_err(err)?.is_some() {
            let _ = fs::remove_dir(directory);
            return Err(PHONE_ERROR.into());
        }
        if paths::mount_points().is_ok_and(|paths| paths.iter().any(|p| p == directory)) {
            let directory = directory.to_owned();
            thread::spawn(move || {
                let _ = child.wait();
                // A desktop unmount may bypass our unmount action.
                let _ = fs::remove_dir(directory);
            });
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    let _ = fs::remove_dir(directory);
    Err(PHONE_ERROR.into())
}

fn unmount_tool() -> Result<&'static str> {
    ["fusermount3", "fusermount"]
        .into_iter()
        .find(|name| process::which(name).is_some())
        .ok_or_else(|| "请安装 go-mtpfs 和 FUSE 以挂载手机".into())
}

fn udisks(action: &str, path: &str) -> Result<()> {
    if process::which("udisksctl").is_none() {
        return Err("请安装 udisks2 以管理外接存储".into());
    }
    process::run("udisksctl", [action, "--block-device", path], None, 60)?;
    Ok(())
}

pub fn action(args: &Value) -> Result<Value> {
    let id = str_arg(args, "id")?;
    let action = str_arg(args, "action")?;
    let devices = if id.starts_with(PHONE_PREFIX) {
        phones()?
    } else {
        blocks()?
    };
    let device = devices.iter().find(|d| d.id == id).ok_or(STALE)?;
    if args.get("path") != Some(&json!(device.path)) {
        return Err(STALE.into());
    }
    let mounted = device.path.is_some();
    match &device.target {
        Target::Block {
            source,
            drive,
            can_remove,
        } => match action {
            "mount" if !mounted => udisks("mount", source)?,
            "unmount" if mounted => udisks("unmount", source)?,
            "remove" if *can_remove => {
                if mounted {
                    udisks("unmount", source)?;
                    let result = blocks().and_then(|current| {
                        if !current.iter().any(|d| {
                            d.id == id
                                && d.path.is_none()
                                && matches!(
                                    d.target,
                                    Target::Block {
                                        can_remove: true,
                                        ..
                                    }
                                )
                        }) {
                            return Err(STALE.into());
                        }
                        udisks("power-off", drive)
                    });
                    if let Err(error) = result {
                        // The UI must leave the old mount even if power-off fails.
                        return Ok(json!({"remove_error":error}));
                    }
                } else {
                    udisks("power-off", drive)?;
                }
            }
            _ => return Err(STALE.into()),
        },
        Target::Phone { serial, directory } => match action {
            "mount" if !mounted => {
                if devices.iter().any(|other| other.id != id && matches!(&other.target, Target::Phone { serial: other_serial, .. } if other_serial == serial)) {
                    return Err(PHONE_ERROR.into());
                }
                mount_phone(serial, directory)?;
            }
            "unmount" if mounted => {
                process::run(
                    unmount_tool()?,
                    ["-u".as_ref(), directory.as_os_str()],
                    None,
                    30,
                )?;
                let _ = fs::remove_dir(directory);
            }
            _ => return Err(STALE.into()),
        },
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn usb() -> Value {
        json!({"blockdevices":[{"type":"disk","path":"/dev/sdc","tran":"usb","rm":false,
        "disk-seq":7,"mountpoints":[null], "children":[
            {"type":"part","path":"/dev/sdc1","fstype":"exfat","label":"Portable","size":1024,"mountpoints":["/media/test/Portable"]},
            {"type":"part","path":"/dev/sdc2","fstype":"vfat","parttype":"0xef","mountpoints":[null]}
        ]}]})
    }

    #[test]
    fn portable_disks_are_not_necessarily_marked_removable_and_efi_is_hidden() {
        let mut tree = usb();
        let list = block_devices(&tree);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Portable");
        assert_eq!(list[0].path.as_deref(), Some("/media/test/Portable"));
        assert!(matches!(
            list[0].target,
            Target::Block {
                can_remove: true,
                ..
            }
        ));
        let part = &mut tree["blockdevices"][0]["children"][0];
        part["mountpoints"] = json!([null]);
        let unmounted = block_devices(&tree);
        assert_eq!(list[0].id, unmounted[0].id);
        assert_eq!(unmounted[0].path, None);
        tree["blockdevices"][0]["disk-seq"] = json!(8);
        assert_ne!(list[0].id, block_devices(&tree)[0].id);
    }

    #[test]
    fn denies_internal_disks_and_drives_with_a_protected_sibling() {
        let mut internal = usb();
        internal["blockdevices"][0]["tran"] = json!("nvme");
        assert!(block_devices(&internal).is_empty());
        for sibling in [
            json!({"type":"part","mountpoints":["/"]}),
            json!({"type":"part","mountpoints":["/home"]}),
            json!({"type":"part","mountpoints":["/mnt/data","/var/lib/db"]}),
            json!({"type":"part","mountpoints":[null],"fstype":"swap"}),
            json!({"type":"part","mountpoints":[null],"children":[{"type":"crypt"}]}),
        ] {
            let mut tree = usb();
            tree["blockdevices"][0]["children"][1] = sibling;
            assert!(block_devices(&tree).is_empty());
        }
    }

    #[test]
    fn two_mounted_partitions_allow_individual_unmount_but_not_drive_power_off() {
        let mut tree = usb();
        tree["blockdevices"][0]["children"][1]["mountpoints"] = json!(["/mnt/B"]);
        let rows = block_devices(&tree);
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|d| matches!(
            d.target,
            Target::Block {
                can_remove: false,
                ..
            }
        )));
    }

    #[test]
    fn device_listing_keeps_system_locations_read_only_for_device_actions() {
        let rows = volumes(true).unwrap();
        for row in rows.as_array().unwrap() {
            if matches!(row["path"].as_str(), Some("/" | "/home")) {
                assert!(row["device"].is_null());
            }
        }
        for row in volumes(false).unwrap().as_array().unwrap() {
            assert!(row["device"]["id"].is_null());
            assert!(row["path"].is_string());
        }
    }

    #[test]
    fn eject_checks_mount_and_drive_identity_again_after_unmount() {
        use std::os::unix::fs::PermissionsExt;
        // Keep fake helpers on the child test's PATH only.
        if std::env::var_os("FILEMANAGER_DEVICE_FIXTURE").is_none() {
            let dir = tempfile::tempdir().unwrap();
            for (name, script) in [
                ("lsblk", "/bin/cat state"),
                (
                    "udisksctl",
                    r#"echo "$*" >> actions
if [ "$1" = unmount ]; then /bin/cp after state; fi"#,
                ),
            ] {
                let path = dir.path().join(name);
                fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
                fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
            }
            assert!(
                Command::new(std::env::current_exe().unwrap())
                    .args(["--exact", thread::current().name().unwrap()])
                    .env("PATH", dir.path())
                    .env("FILEMANAGER_DEVICE_FIXTURE", "1")
                    .current_dir(dir.path())
                    .status()
                    .unwrap()
                    .success()
            );
            return;
        }
        assert_eq!(
            process::which("udisksctl").unwrap().parent(),
            Some(std::env::current_dir().unwrap().as_path())
        );
        let row = block_devices(&usb()).remove(0);
        let request = json!({"id":row.id, "action":"remove", "path":row.path});
        let mut after = usb();
        after["blockdevices"][0]["children"][0]["mountpoints"] = json!([null]);
        for sequence in [7, 8] {
            after["blockdevices"][0]["disk-seq"] = json!(sequence);
            fs::write("state", usb().to_string()).unwrap();
            fs::write("after", after.to_string()).unwrap();
            fs::write("actions", "").unwrap();
            assert_eq!(
                action(&request).unwrap()["remove_error"].is_null(),
                sequence == 7
            );
            let trace = fs::read_to_string("actions").unwrap();
            let mut expected = "unmount --block-device /dev/sdc1\n".to_owned();
            if sequence == 7 {
                expected.push_str("power-off --block-device /dev/sdc\n");
            }
            assert_eq!(trace, expected);
        }
    }
}
