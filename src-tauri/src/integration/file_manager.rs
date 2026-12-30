use filemanager_core::paths;
use serde_json::{Value, json};
use std::{env, os::unix::ffi::OsStrExt, path::PathBuf};
use tauri::{AppHandle, Manager};
use zbus::{
    blocking::Connection,
    fdo::{self, RequestNameFlags, RequestNameReply},
};

const NAME: &str = "org.freedesktop.FileManager1";
const OBJECT: &str = "/org/freedesktop/FileManager1";

pub fn sync_file_manager(app: &AppHandle) -> Result<String, String> {
    let connection = app.try_state::<Connection>().ok_or("D-Bus unavailable")?;
    let enabled = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
        .is_some_and(|dir| {
            dir.join("filemanager/desktop-integration/enabled")
                .is_file()
        });
    sync(&connection, app, enabled)
        .map(str::to_owned)
        .map_err(|e| e.to_string())
}

fn sync(connection: &Connection, app: &AppHandle, enabled: bool) -> zbus::Result<&'static str> {
    if !enabled {
        if connection.release_name(NAME)? {
            connection
                .object_server()
                .remove::<FileManager, _>(OBJECT)?;
        }
        return Ok("disabled");
    }
    connection
        .object_server()
        .at(OBJECT, FileManager(app.clone()))?;
    // D-Bus replaces an existing owner only if it explicitly permits replacement.
    match connection.request_name_with_flags(NAME, RequestNameFlags::ReplaceExisting.into())? {
        RequestNameReply::PrimaryOwner | RequestNameReply::AlreadyOwner => Ok("active"),
        _ => Ok("queued"),
    }
}

struct FileManager(AppHandle);

#[zbus::interface(name = "org.freedesktop.FileManager1")]
impl FileManager {
    fn show_folders(&self, uris: Vec<String>, _startup_id: &str) -> fdo::Result<()> {
        super::route(&self.0, folders(uris, false)?);
        Ok(())
    }

    fn show_items(&self, uris: Vec<String>, _startup_id: &str) -> fdo::Result<()> {
        super::route(&self.0, folders(uris, true)?);
        Ok(())
    }

    fn show_item_properties(&self, uris: Vec<String>, _startup_id: &str) -> fdo::Result<()> {
        let paths: Vec<_> = local_paths(uris)?
            .iter()
            .map(|p| paths::encode(p))
            .collect();
        super::route(&self.0, json!({"properties":paths}));
        Ok(())
    }
}

fn local_paths(uris: Vec<String>) -> fdo::Result<Vec<PathBuf>> {
    if uris.is_empty() || uris.len() > 256 {
        return Err(fdo::Error::InvalidArgs(
            "Expected 1–256 local file URIs".into(),
        ));
    }
    uris.into_iter()
        .map(|uri| {
            let invalid = || fdo::Error::InvalidArgs("Expected an absolute local file URI".into());
            let url = url::Url::parse(&uri).map_err(|_| invalid())?;
            if url.scheme() != "file"
                || !uri
                    .split_once(':')
                    .is_some_and(|(_, rest)| rest.starts_with('/'))
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err(invalid());
            }
            let path = url.to_file_path().map_err(|_| invalid())?;
            if !path.is_absolute() || path.as_os_str().as_bytes().contains(&0) {
                return Err(invalid());
            }
            Ok(path.components().collect())
        })
        .collect()
}

// Keep folder requests distinct from the normal path route, which can launch files.
fn folders(uris: Vec<String>, reveal: bool) -> fdo::Result<Value> {
    let mut groups: Vec<(String, Vec<String>)> = Vec::new();
    for path in local_paths(uris)? {
        let folder = if reveal {
            path.parent().unwrap_or(&path)
        } else {
            &path
        };
        let key = paths::encode(folder);
        let index = groups
            .iter()
            .position(|(p, _)| *p == key)
            .unwrap_or_else(|| {
                groups.push((key, Vec::new()));
                groups.len() - 1
            });
        if folder != path {
            let item = paths::encode(&path);
            if !groups[index].1.contains(&item) {
                groups[index].1.push(item);
            }
        }
    }
    let folders: Vec<_> = groups
        .into_iter()
        .map(|(path, items)| json!({"path":path, "items":items}))
        .collect();
    Ok(json!({"folders":folders}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_files_are_routed_and_never_as_launchable_paths() {
        for uri in [
            "file:relative",
            "https://site.com/doc",
            "file://remote/home",
            "file:///a%00b",
            "file:///file#fragment",
        ] {
            assert!(folders(vec![uri.into()], true).is_err(), "{uri}");
        }
        assert!(folders(vec![], true).is_err());
        assert!(folders(vec!["file:///x".into(); 257], true).is_err());
        assert_eq!(
            folders(vec!["file:///tmp/tool".into()], false).unwrap(),
            json!({"folders":[{"path":"/tmp/tool", "items":[]}]})
        );
    }

    #[test]
    fn grouped_reveals_preserve_bytes_and_select_folders_in_the_parent() {
        let raw = paths::encode(std::path::Path::new(std::ffi::OsStr::from_bytes(
            b"/tmp/raw-\xff",
        )));
        let uris = [
            "file:///tmp/my%20folder/",
            "file:///tmp/raw-%FF",
            "file:///tmp/raw-%FF",
            "file:///other/a",
            "file:///",
        ];
        assert_eq!(
            folders(uris.map(str::to_string).to_vec(), true).unwrap(),
            json!({"folders":[
                {"path":"/tmp","items":["/tmp/my folder", raw]},
                {"path":"/other", "items":["/other/a"]},
                {"path":"/", "items":[]}
            ]})
        );
    }
}
