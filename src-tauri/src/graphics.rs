use filemanager_core::{Core, Result, process};
use serde::Serialize;
use serde_json::json;
use std::{env, fs, path::Path};

const DEVICE: &str = "WEBKIT_WEB_RENDER_DEVICE_FILE";
const DISABLE: &str = "WEBKIT_DISABLE_COMPOSITING_MODE";

#[derive(Serialize)]
pub struct Graphics {
    devices: Vec<Device>,
    preference: String,
    target: String,
    auto_software: bool,
}

#[derive(Serialize)]
struct Device {
    id: String,
    name: String,
    node: String,
    protected: bool,
    integrated: bool,
    #[serde(skip)]
    nvidia: bool,
    #[serde(skip)]
    disable_dmabuf: bool,
}

fn device(drm: &Path, node: &str) -> Option<Device> {
    node.strip_prefix("renderD")?.parse::<u32>().ok()?;
    let root = drm.join(node).join("device");
    let info = fs::read_to_string(root.join("uevent")).ok()?;
    let field = |prefix| info.lines().find_map(|line| line.strip_prefix(prefix));
    let driver = field("DRIVER=")?;
    let pci = field("PCI_ID=")?;
    let slot = field("PCI_SLOT_NAME=")?;
    let nvidia = pci.starts_with("10DE:");
    let integrated = pci.starts_with("8086:") && slot.ends_with(":00:02.0");
    // Without VIRGL (the first sysfs feature bit), WebKit can fail to allocate GBM buffers.
    let disable_dmabuf = driver == "virtio-pci"
        && pci == "1AF4:1050"
        && fs::read_dir(root).is_ok_and(|entries| {
            entries.flatten().any(|entry| {
                entry.file_name().as_encoded_bytes().starts_with(b"virtio")
                    && fs::read(entry.path().join("features"))
                        .is_ok_and(|bits| bits.starts_with(b"0"))
            })
        });
    let vendor = match pci.split_once(':')?.0 {
        "10DE" => "NVIDIA",
        "1002" => "AMD",
        "8086" => "Intel",
        _ => driver,
    };
    let info = fs::read_to_string(format!("/proc/driver/nvidia/gpus/{slot}/information"))
        .unwrap_or_default();
    let model = info.lines().find_map(|l| l.strip_prefix("Model:"));
    Some(Device {
        id: slot.into(),
        name: model.map_or_else(|| format!("{vendor} {pci}"), |v| v.trim().to_string()),
        node: format!("/dev/dri/{node}"),
        protected: driver == "i915" && pci == "8086:A788",
        integrated,
        nvidia,
        disable_dmabuf,
    })
}

fn select<'a>(devices: &'a [Device], preference: &str, auto_software: bool) -> Option<&'a Device> {
    if preference == "software" {
        return None;
    }
    if let Some(device) = devices.iter().find(|d| d.id == preference) {
        return (!device.protected).then_some(device);
    }
    // On A788 hybrids even a separate WebKit render node stalled during scrolling.
    if auto_software {
        return None;
    }
    devices
        .iter()
        .find(|d| d.nvidia)
        .or_else(|| devices.iter().find(|d| !d.integrated && !d.protected))
        .or_else(|| devices.first())
        .filter(|d| !d.protected)
}

fn set_override(key: &str, value: &str, disable_dmabuf: bool) {
    unsafe {
        env::set_var(key, value);
        if disable_dmabuf && env::var_os(process::DMABUF).is_none() {
            env::set_var(process::DMABUF, "1");
            env::set_var(process::GRAPHICS_MARKER, process::DMABUF);
        } else {
            env::set_var(process::GRAPHICS_MARKER, "1");
        }
    }
}

// Called once, before GTK or worker threads start. Keep the PCI slot across render-node renumbering.
pub fn configure(preference: &str) -> Graphics {
    let drm = Path::new("/sys/class/drm");
    let mut protected = false;
    let mut devices: Vec<_> = fs::read_dir(drm)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| device(drm, entry.file_name().to_str()?))
        .filter(|d| {
            protected |= d.protected;
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&d.node)
                .is_ok()
        })
        .collect();
    devices.sort_by(|a, b| a.id.cmp(&b.id));
    // Tauri restarts inherit our own overrides. Keep explicit launcher overrides intact.
    for key in process::graphics_overrides() {
        unsafe { env::remove_var(key) };
    }
    let target = if [DEVICE, DISABLE, "WEBKIT_FORCE_COMPOSITING_MODE"]
        .iter()
        .any(|key| env::var_os(key).is_some())
    {
        "external"
    } else if let Some(selected) = select(&devices, preference, protected) {
        set_override(DEVICE, &selected.node, selected.disable_dmabuf);
        &selected.id
    } else if preference == "software" || protected {
        set_override(DISABLE, "1", true);
        "software"
    } else {
        "system"
    };
    Graphics {
        target: target.to_owned(),
        auto_software: protected,
        preference: preference.to_owned(),
        devices,
    }
}

impl Graphics {
    pub fn fallback_after_hang(&self, core: &Core) -> Result<bool> {
        if !self.devices.iter().any(|d| d.id == self.target) {
            return Ok(false);
        }
        let settings = core.request(json!({"op":"catalog_get","args":{"namespace":"settings"}}))?;
        let mut data = settings["data"].clone();
        if data["graphicsDevice"].as_str().unwrap_or("auto") != self.preference {
            return Ok(false);
        }
        // Respect a new choice made while the old renderer is still running.
        data["graphicsDevice"] = json!("software");
        core.request(json!({"op":"catalog_save","args":{
            "namespace":"settings", "revision":settings["revision"], "data":data
        }}))?;
        Ok(true)
    }

    pub fn log(&self, diagnostics: &crate::Diagnostics) {
        let target = self
            .devices
            .iter()
            .find(|d| d.id == self.target)
            .map(|d| format!("{}  {}", d.name, d.node))
            .unwrap_or_else(|| self.target.clone());
        diagnostics.record(format!("INFO  WebKit graphics target={target}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restart_replaces_only_managed_overrides_and_keeps_them_out_of_children() {
        const CHECK: &str = "FILEMANAGER_TEST_WEBKIT_ENV";
        if let Ok(mode) = env::var(CHECK) {
            let graphics = configure("software");
            if mode == "external" {
                assert_eq!(graphics.target, "external");
                assert_eq!(env::var(DEVICE).unwrap(), "/dev/dri/renderD199");
                assert!(env::var_os(DISABLE).is_none());
                assert!(env::var_os(process::DMABUF).is_none());
            } else {
                assert_eq!(graphics.target, "software");
                assert!(env::var_os(DEVICE).is_none());
                assert_eq!(env::var(DISABLE).unwrap(), "1");
                if mode == "custom" {
                    assert_eq!(env::var(process::DMABUF).unwrap(), "0");
                    assert!(!process::graphics_overrides().any(|k| k == process::DMABUF));
                    return;
                }
                assert_eq!(env::var(process::DMABUF).unwrap(), "1");
                let output = process::run(
                    "sh",
                    [
                        "-c",
                        r#"test -z "$WEBKIT_DISABLE_COMPOSITING_MODE$FILEMANAGER_WEBKIT_OVERRIDE$WEBKIT_DISABLE_DMABUF_RENDERER""#,
                    ],
                    None,
                    2,
                );
                assert!(output.is_ok());
            }
            return;
        }
        for mode in ["external", "managed", "custom"] {
            let mut cmd = std::process::Command::new(env::current_exe().unwrap());
            cmd.args(["--exact", "graphics::tests::restart_replaces_only_managed_overrides_and_keeps_them_out_of_children"])
                .env_remove(DISABLE).env_remove("WEBKIT_FORCE_COMPOSITING_MODE")
                .env_remove(process::GRAPHICS_MARKER)
                .env_remove(process::DMABUF)
                .env(DEVICE, "/dev/dri/renderD199").env(CHECK,mode);
            if mode != "external" {
                cmd.env(process::GRAPHICS_MARKER, "1");
            }
            if mode == "custom" {
                cmd.env(process::DMABUF, "0");
            }
            assert!(cmd.status().unwrap().success());
        }
    }

    #[test]
    fn selection_tracks_slot_and_preserves_hang_protection() {
        let dir = tempfile::tempdir().unwrap();
        let make = |node: &str, slot: &str, driver: &str, pci: &str| {
            let root = dir.path().join(node).join("device");
            fs::create_dir_all(&root).unwrap();
            fs::write(
                root.join("uevent"),
                format!("DRIVER={driver}\nPCI_ID={pci}\nPCI_SLOT_NAME={slot}\n"),
            )
            .unwrap();
            device(dir.path(), node).unwrap()
        };
        let devices = [
            make("renderD131", "0000:00:02.0", "i915", "8086:A788"),
            make("renderD132", "0000:04:00.0", "nvidia", "10DE:28E0"),
        ];
        assert!(devices[0].protected);
        assert!(select(&devices, "auto", true).is_none());
        assert!(select(&devices, "missing", true).is_none());
        assert_eq!(
            select(&devices, "0000:04:00.0", true).unwrap().node,
            "/dev/dri/renderD132"
        );
        assert!(select(&devices, "software", true).is_none());
        assert!(select(&devices, "0000:00:02.0", true).is_none());
        assert!(select(&devices[..1], "auto", true).is_none());
        let mut normal = [
            make("renderD129", "0000:00:02.0", "i915", "8086:1234"),
            make("renderD130", "0000:04:00.0", "nvidia", "10DE:28E0"),
        ];
        assert_eq!(
            select(&normal, "0000:04:00.0", false).unwrap().node,
            "/dev/dri/renderD130"
        );
        assert!(select(&normal, "0000:00:02.0", false).unwrap().integrated);
        assert!(select(&normal[..1], "auto", false).unwrap().integrated);
        assert!(
            select(&normal[..1], "0000:04:00.0", false)
                .unwrap()
                .integrated
        );
        assert!(select(&normal, "auto", false).unwrap().nvidia);
        normal[0] = make("renderD129", "0000:00:02.0", "xe", "8086:A788");
        assert!(!normal[0].protected);

        let virtio = || make("renderD133", "0000:00:01.0", "virtio-pci", "1AF4:1050");
        assert!(!virtio().disable_dmabuf);
        let gpu = dir.path().join("renderD133/device/virtio7");
        fs::create_dir(&gpu).unwrap();
        fs::write(gpu.join("features"), "1100\n").unwrap();
        assert!(!virtio().disable_dmabuf);
        fs::write(gpu.join("features"), "0100\n").unwrap();
        normal[0] = virtio();
        assert!(select(&normal[..1], "auto", false).unwrap().disable_dmabuf);
        assert!(!select(&normal, "auto", false).unwrap().disable_dmabuf);
    }

    #[test]
    fn fallback_only_changes_the_running_gpu_preference() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::new(dir.path().to_owned()).unwrap();
        let mut graphics = Graphics {
            devices: vec![Device {
                id: "slot".into(),
                name: "GPU".into(),
                node: String::new(),
                protected: false,
                integrated: false,
                nvidia: true,
                disable_dmabuf: false,
            }],
            preference: "auto".into(),
            target: "slot".into(),
            auto_software: false,
        };
        let read = || {
            core.request(json!({"op":"catalog_get","args":{"namespace":"settings"}}))
                .unwrap()
        };
        assert!(graphics.fallback_after_hang(&core).unwrap());
        assert_eq!(read()["data"]["graphicsDevice"], "software");
        assert!(!graphics.fallback_after_hang(&core).unwrap());
        core.request(json!({"op":"catalog_save","args":{"namespace":"settings","data":{"graphicsDevice":"slot","skin":"ocean"}}})).unwrap();
        assert!(!graphics.fallback_after_hang(&core).unwrap());
        graphics.preference = "slot".into();
        assert!(graphics.fallback_after_hang(&core).unwrap());
        assert_eq!(
            read()["data"],
            json!({"graphicsDevice":"software","skin":"ocean"})
        );
        graphics.target = "software".into();
        graphics.preference = "software".into();
        assert!(!graphics.fallback_after_hang(&core).unwrap());
    }
}
