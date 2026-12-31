//! Wayland global shortcuts through xdg-desktop-portal.
//!
//! GTK/Tauri's global-shortcut plugin cannot grab keys from a Wayland
//! compositor.  The portal owns that registration instead.  This module keeps
//! the D-Bus connection alive for the lifetime of the session and forwards the
//! portal's `Activated` signal back onto Tauri's main thread.

use crate::NativeState;
use filemanager_core::Result;
use futures_lite::StreamExt;
use glib::prelude::ObjectExt;
use serde_json::json;
use std::{collections::HashMap, path::PathBuf, sync::atomic::Ordering};
use tauri::{Emitter, Manager};
use zbus::{
    Connection, Proxy,
    zvariant::{OwnedObjectPath, OwnedValue, Value},
};

const DESKTOP_SERVICE: &str = "org.freedesktop.portal.Desktop";
const DESKTOP_PATH: &str = "/org/freedesktop/portal/desktop";
const GLOBAL_SHORTCUTS: &str = "org.freedesktop.portal.GlobalShortcuts";
const REGISTRY: &str = "org.freedesktop.host.portal.Registry";
const REQUEST: &str = "org.freedesktop.portal.Request";
const SESSION: &str = "org.freedesktop.portal.Session";

/// Start (or replace) the portal session.  This is intentionally a no-op on
/// non-Wayland desktops and when no installed desktop entry can identify the
/// host application.
pub fn configure(app: &tauri::AppHandle, settings: &serde_json::Value) {
    if !is_wayland() {
        return;
    }

    let open = shortcut(settings, "openShortcut", "Control+Alt+E");
    let shelf = shortcut(settings, "shelfShortcut", "Control+Alt+Space");
    let state = app.state::<NativeState>();
    if let Ok(mut cancel) = state.portal_shortcut_cancel.lock() {
        if let Some(cancel) = cancel.take() {
            let _ = cancel.send(());
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        *cancel = Some(tx);
        state.portal_open_shortcut.store(false, Ordering::Relaxed);
        state.portal_shelf_shortcut.store(false, Ordering::Relaxed);
        if let Ok(mut error) = state.portal_shortcut_error.lock() {
            *error = None;
        }
        emit_status(app);
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            run(handle, open, shelf, rx).await;
        });
    }
}

pub fn status(app: &tauri::AppHandle) -> serde_json::Value {
    let state = app.state::<NativeState>();
    let error = state
        .portal_shortcut_error
        .lock()
        .ok()
        .and_then(|error| error.clone());
    json!({
        "wayland": is_wayland(),
        "open": state.portal_open_shortcut.load(Ordering::Relaxed),
        "shelf": state.portal_shelf_shortcut.load(Ordering::Relaxed),
        "error": error,
    })
}

fn shortcut(settings: &serde_json::Value, key: &str, default: &str) -> String {
    settings[key].as_str().unwrap_or(default).to_owned()
}

fn is_wayland() -> bool {
    gdk::Display::default().is_some_and(|display| display.type_().name().contains("Wayland"))
}

async fn run(
    app: tauri::AppHandle,
    open: String,
    shelf: String,
    mut cancel: tokio::sync::oneshot::Receiver<()>,
) {
    let setup = setup(&open, &shelf);
    let result = tokio::select! {
        result = setup => result,
        _ = &mut cancel => return,
    };
    let (connection, session, open_bound, shelf_bound) = match result {
        Ok(value) => value,
        Err(error) => {
            set_status(&app, false, false, Some(error));
            return;
        }
    };
    let state = app.state::<NativeState>();
    state
        .portal_open_shortcut
        .store(open_bound, Ordering::Relaxed);
    state
        .portal_shelf_shortcut
        .store(shelf_bound, Ordering::Relaxed);
    if let Ok(mut error) = state.portal_shortcut_error.lock() {
        *error = None;
    }
    emit_status(&app);

    let proxy = match Proxy::new(&connection, DESKTOP_SERVICE, DESKTOP_PATH, GLOBAL_SHORTCUTS).await
    {
        Ok(proxy) => proxy,
        Err(error) => {
            close_session(&connection, &session).await;
            set_status(
                &app,
                false,
                false,
                Some(format!("无法监听 Wayland 快捷键：{error}")),
            );
            return;
        }
    };
    let mut signals = match proxy.receive_signal("Activated").await {
        Ok(signals) => signals,
        Err(error) => {
            close_session(&connection, &session).await;
            set_status(
                &app,
                false,
                false,
                Some(format!("无法监听 Wayland 快捷键：{error}")),
            );
            return;
        }
    };

    loop {
        tokio::select! {
            _ = &mut cancel => {
                close_session(&connection, &session).await;
                return;
            }
            signal = signals.next() => {
                let Some(signal) = signal else {
                    close_session(&connection, &session).await;
                    set_status(&app, false, false, Some("Wayland 快捷键门户连接已结束".to_owned()));
                    return;
                };
                let Ok((signal_session, id, _timestamp, _options)) = signal.body().deserialize::<(OwnedObjectPath, String, u64, HashMap<String, OwnedValue>)>() else {
                    continue;
                };
                if signal_session != session {
                    continue;
                }
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if id == "open" {
                        crate::integration::route(&handle, json!({}));
                    } else if id == "shelf" {
                        let _ = crate::shelf::toggle(&handle, true);
                    }
                });
            }
        }
    }
}

fn set_status(app: &tauri::AppHandle, open: bool, shelf: bool, error: Option<String>) {
    let state = app.state::<NativeState>();
    state.portal_open_shortcut.store(open, Ordering::Relaxed);
    state.portal_shelf_shortcut.store(shelf, Ordering::Relaxed);
    if let Ok(mut current) = state.portal_shortcut_error.lock() {
        *current = error;
    }
    emit_status(app);
}

fn emit_status(app: &tauri::AppHandle) {
    let _ = app.emit("portal-shortcut-status", status(app));
}

async fn setup(open: &str, shelf: &str) -> Result<(Connection, OwnedObjectPath, bool, bool)> {
    let app_id = app_id().ok_or_else(|| {
        "Wayland 门户未找到 FileManager.desktop，请在系统快捷键中绑定 filemanager".to_owned()
    })?;
    let connection = Connection::session()
        .await
        .map_err(|error| format!("无法连接 Wayland 快捷键门户：{error}"))?;
    let registry = Proxy::new(&connection, DESKTOP_SERVICE, DESKTOP_PATH, REGISTRY)
        .await
        .map_err(|error| format!("无法连接 Wayland 应用注册门户：{error}"))?;
    if let Err(error) = registry
        .call::<_, _, ()>(
            "Register",
            &(app_id.as_str(), HashMap::<&str, Value<'_>>::new()),
        )
        .await
    {
        // Host registration was added after GlobalShortcuts. Older portals can
        // still derive the app identity from the desktop session, so only
        // ignore a missing Registry method or interface.
        let message = error.to_string();
        if !["UnknownMethod", "UnknownInterface", "UnknownObject"]
            .iter()
            .any(|name| message.contains(name))
        {
            return Err(format!("Wayland 门户未接受 FileManager 应用标识：{error}").into());
        }
    }

    let global = Proxy::new(&connection, DESKTOP_SERVICE, DESKTOP_PATH, GLOBAL_SHORTCUTS)
        .await
        .map_err(|error| format!("无法连接 Wayland 全局快捷键门户：{error}"))?;
    let (request_path, mut responses) = request_stream(&connection, "create").await?;
    let mut options = HashMap::new();
    options.insert("handle_token", Value::from(request_token("create")));
    options.insert(
        "session_handle_token",
        Value::from(request_token("session")),
    );
    let returned: OwnedObjectPath = global
        .call("CreateSession", &(options))
        .await
        .map_err(|error| format!("Wayland 全局快捷键会话创建失败：{error}"))?;
    let (_, results) = response(&connection, returned, request_path, &mut responses).await?;
    let session = results
        .get("session_handle")
        .ok_or_else(|| "Wayland 全局快捷键会话缺少句柄".to_owned())
        .and_then(session_handle)?;

    let shortcuts = vec![
        (
            "open".to_owned(),
            shortcut_options("打开 FileManager", open),
        ),
        (
            "shelf".to_owned(),
            shortcut_options("显示 Drop Shelf", shelf),
        ),
    ];
    let mut options = HashMap::new();
    options.insert("handle_token", Value::from(request_token("bind")));
    let (request_path, mut responses) = request_stream(&connection, "bind").await?;
    let returned: OwnedObjectPath = global
        .call("BindShortcuts", &(&session, &shortcuts, "", &options))
        .await
        .map_err(|error| format!("Wayland 全局快捷键绑定失败：{error}"))?;
    let (_, results) = response(&connection, returned, request_path, &mut responses).await?;
    let (open_bound, shelf_bound) = bound_shortcuts(&results);
    if !open_bound && !shelf_bound {
        return Err(
            "Wayland 门户没有接受 FileManager 的快捷键，请在系统快捷键中绑定 filemanager".into(),
        );
    }
    Ok((connection, session, open_bound, shelf_bound))
}

// The portal specification documents this result as an object path, but the
// original implementation returned a string and keeps that type for
// compatibility. Accept both forms so GNOME, KDE and older portals work.
fn session_handle(value: &OwnedValue) -> Result<OwnedObjectPath> {
    let value = value
        .try_clone()
        .map_err(|error| format!("Wayland 全局快捷键会话句柄无效：{error}"))?;
    if let Ok(path) = value.try_clone().and_then(|value| value.try_into()) {
        return Ok(path);
    }
    let path: String = value
        .try_into()
        .map_err(|error| format!("Wayland 全局快捷键会话句柄无效：{error}"))?;
    OwnedObjectPath::try_from(path)
        .map_err(|error| format!("Wayland 全局快捷键会话句柄无效：{error}").into())
}

fn shortcut_options(description: &str, trigger: &str) -> HashMap<&'static str, Value<'static>> {
    let mut options = HashMap::new();
    options.insert("description", Value::from(description.to_owned()));
    options.insert("preferred_trigger", Value::from(portal_trigger(trigger)));
    options
}

fn bound_shortcuts(results: &HashMap<String, OwnedValue>) -> (bool, bool) {
    let Some(shortcuts) = results.get("shortcuts") else {
        // Older portal backends may omit the list but a successful response
        // still means the requested keys are registered.
        return (true, true);
    };
    let Ok(value) = shortcuts.try_clone() else {
        return (true, true);
    };
    let Ok(shortcuts): std::result::Result<Vec<(String, HashMap<String, OwnedValue>)>, _> =
        value.try_into()
    else {
        return (true, true);
    };
    (
        shortcuts.iter().any(|(id, _)| id == "open"),
        shortcuts.iter().any(|(id, _)| id == "shelf"),
    )
}

fn portal_trigger(shortcut: &str) -> String {
    let mut parts = shortcut.split('+').filter(|part| !part.is_empty());
    let Some(key) = parts.next_back() else {
        return shortcut.to_owned();
    };
    let modifiers = parts
        .map(|modifier| match modifier.to_ascii_lowercase().as_str() {
            "control" | "ctrl" => "<Control>".to_owned(),
            "alt" => "<Alt>".to_owned(),
            "shift" => "<Shift>".to_owned(),
            "super" | "meta" | "command" | "commandorcontrol" => "<Super>".to_owned(),
            other => format!("<{other}>"),
        })
        .collect::<String>();
    format!(
        "{modifiers}{}",
        if key.eq_ignore_ascii_case("space") {
            "space".to_owned()
        } else {
            key.to_ascii_lowercase()
        }
    )
}

fn app_id() -> Option<String> {
    let data_home = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")));
    let candidates = [
        data_home
            .as_ref()
            .map(|base| base.join("applications/io.filemanager.linux.desktop")),
        Some(PathBuf::from(
            "/usr/share/applications/io.filemanager.linux.desktop",
        )),
        data_home
            .as_ref()
            .map(|base| base.join("applications/FileManager.desktop")),
        Some(PathBuf::from("/usr/share/applications/FileManager.desktop")),
    ];
    candidates
        .into_iter()
        .flatten()
        .find_map(|path| {
            path.is_file().then(|| {
                path.file_stem()
                    .and_then(|name| name.to_str())
                    .map(str::to_owned)
            })
        })
        .flatten()
}

async fn request_stream<'a>(
    connection: &'a Connection,
    token: &str,
) -> Result<(String, zbus::proxy::SignalStream<'a>)> {
    let sender = connection
        .unique_name()
        .ok_or_else(|| "Wayland 门户连接缺少 D-Bus 名称".to_owned())?
        .as_str()
        .trim_start_matches(':')
        .replace('.', "_");
    let path = format!("{DESKTOP_PATH}/request/{sender}/{token}");
    let proxy = Proxy::new(connection, DESKTOP_SERVICE, path.as_str(), REQUEST)
        .await
        .map_err(|error| format!("无法监听 Wayland 门户响应：{error}"))?;
    let stream = proxy
        .receive_signal("Response")
        .await
        .map_err(|error| format!("无法监听 Wayland 门户响应：{error}"))?;
    Ok((path, stream))
}

async fn response(
    connection: &Connection,
    returned: OwnedObjectPath,
    expected: String,
    stream: &mut zbus::proxy::SignalStream<'_>,
) -> Result<(u32, HashMap<String, OwnedValue>)> {
    if returned.as_str() != expected {
        let proxy = Proxy::new(connection, DESKTOP_SERVICE, returned.as_str(), REQUEST)
            .await
            .map_err(|error| format!("无法监听 Wayland 门户响应：{error}"))?;
        *stream = proxy
            .receive_signal("Response")
            .await
            .map_err(|error| format!("无法监听 Wayland 门户响应：{error}"))?;
    }
    loop {
        let Some(signal) = stream.next().await else {
            return Err("Wayland 门户响应流已结束".into());
        };
        if signal
            .header()
            .path()
            .is_none_or(|path| path.as_str() != returned.as_str())
        {
            continue;
        }
        return signal
            .body()
            .deserialize()
            .map_err(|error| format!("Wayland 门户响应格式错误：{error}"));
    }
}

async fn close_session(connection: &Connection, session: &OwnedObjectPath) {
    if let Ok(proxy) = Proxy::new(connection, DESKTOP_SERVICE, session.as_str(), SESSION).await {
        let _: std::result::Result<(), _> = proxy.call("Close", &()).await;
    }
}

fn request_token(prefix: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static TOKEN: AtomicU64 = AtomicU64::new(1);
    format!("fm_{prefix}_{}", TOKEN.fetch_add(1, Ordering::Relaxed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_tauri_shortcuts_to_portal_triggers() {
        assert_eq!(portal_trigger("Control+Alt+E"), "<Control><Alt>e");
        assert_eq!(portal_trigger("Super+Shift+Space"), "<Super><Shift>space");
        assert_eq!(portal_trigger("F12"), "f12");
    }

    #[test]
    fn accepts_the_legacy_string_session_handle() {
        let value = OwnedValue::try_from(Value::from(
            "/org/freedesktop/portal/desktop/session/abc".to_owned(),
        ))
        .unwrap();
        let path = session_handle(&value).unwrap();
        assert_eq!(path.as_str(), "/org/freedesktop/portal/desktop/session/abc");
    }

    #[test]
    fn installed_app_id_is_a_desktop_stem() {
        if let Some(id) = app_id() {
            assert!(!id.is_empty());
            assert!(!id.ends_with(".desktop"));
            assert!(id.chars().all(|character| character.is_ascii_alphanumeric()
                || matches!(character, '.' | '-' | '_')));
        }
    }
}
