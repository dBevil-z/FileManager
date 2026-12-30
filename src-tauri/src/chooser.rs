use filemanager_core::{Result, err};
use gtk::gio;
use serde_json::{Value, json};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, async_runtime};

const PROVIDER: &str = "org.freedesktop.impl.portal.desktop.filemanager";
const CANCEL: &str = r#"{"action":"cancel"}"#;
const FALLBACK: &str = r#"{"action":"kde"}"#;

struct Pending {
    label: String,
    request: Value,
    response: async_runtime::Sender<String>,
}

#[derive(Default)]
pub struct Chooser(Mutex<Option<Pending>>);

pub async fn authorize(
    connection: &zbus::Connection,
    header: &zbus::message::Header<'_>,
) -> zbus::fdo::Result<()> {
    let proxy = zbus::fdo::DBusProxy::new(connection).await?;
    let owner = proxy.get_name_owner(PROVIDER.try_into().unwrap()).await?;
    if header
        .sender()
        .is_some_and(|s| s.as_str() == owner.as_str())
    {
        Ok(())
    } else {
        Err(zbus::fdo::Error::AccessDenied(
            "Only the desktop file chooser may request a selection".into(),
        ))
    }
}

pub async fn choose(app: &AppHandle, token: &str, input: &str) -> String {
    if token.len() != 32
        || !token.bytes().all(|b| b.is_ascii_hexdigit())
        || input.len() > 512 * 1024
    {
        return FALLBACK.into();
    }
    let Ok(request @ Value::Object(_)) = serde_json::from_str(input) else {
        return FALLBACK.into();
    };
    let label = format!("chooser-{token}");
    let (tx, mut rx) = async_runtime::channel(1);
    {
        let state = app.state::<Chooser>();
        let Ok(mut slot) = state.0.lock() else {
            return FALLBACK.into();
        };
        // A second application can use KDE while the first dialog is open.
        if slot.is_some() {
            return FALLBACK.into();
        }
        *slot = Some(Pending {
            label: label.clone(),
            request,
            response: tx,
        });
    }
    let handle = app.clone();
    let id = label.clone();
    if app
        .run_on_main_thread(move || {
            if pending(&handle, &id).is_ok() && create(&handle, &id).is_err() {
                finish(&handle, &id, FALLBACK);
            }
        })
        .is_err()
    {
        finish(app, &label, FALLBACK);
    }
    rx.recv().await.unwrap_or_else(|| CANCEL.into())
}

fn pending(app: &AppHandle, label: &str) -> Result<Value> {
    app.state::<Chooser>()
        .0
        .lock()
        .map_err(err)?
        .as_ref()
        .filter(|p| p.label == label)
        .map(|p| p.request.clone())
        .ok_or_else(|| "Chooser closed".into())
}

fn create(app: &AppHandle, label: &str) -> Result<()> {
    let window = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App("index.html?window=chooser".into()),
    )
    .title("FileManager")
    .inner_size(940., 640.)
    .min_inner_size(560., 380.)
    .resizable(true)
    .visible(false)
    .center()
    .disable_drag_drop_handler()
    .build()
    .map_err(err)?;
    let a = app.clone();
    let id = label.to_owned();
    let watch = gio::bus_watch_name(
        gio::BusType::Session,
        PROVIDER,
        gio::BusNameWatcherFlags::NONE,
        |_, _, _| {},
        move |_, _| finish(&a, &id, CANCEL),
    );
    let watch = Mutex::new(Some(watch));
    let a = app.clone();
    let id = label.to_owned();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if let Some(watch) = watch.lock().ok().and_then(|mut w| w.take()) {
                gio::bus_unwatch_name(watch);
            }
            resolve(&a, &id, CANCEL);
        }
    });
    let a = app.clone();
    let id = label.to_owned();
    window
        .with_webview(move |webview| {
            use webkit2gtk::WebViewExt;
            webview
                .inner()
                .connect_web_process_terminated(move |_, _| finish(&a, &id, FALLBACK));
        })
        .map_err(err)?;
    let a = app.clone();
    let id = label.to_owned();
    glib::timeout_add_seconds_local_once(12, move || {
        if a.get_webview_window(&id)
            .is_some_and(|w| !w.is_visible().unwrap_or(false))
        {
            finish(&a, &id, FALLBACK);
        }
    });
    if pending(app, label).is_err() {
        let _ = window.destroy();
    }
    Ok(())
}

fn resolve(app: &AppHandle, label: &str, result: &str) -> bool {
    let state = app.state::<Chooser>();
    let Ok(mut slot) = state.0.lock() else {
        return false;
    };
    if let Some(p) = slot.take_if(|p| p.label == label) {
        let _ = p.response.try_send(result.to_owned());
        true
    } else {
        false
    }
}

pub fn finish(app: &AppHandle, label: &str, result: &str) {
    if resolve(app, label, result) {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.destroy();
        }
    }
}

pub fn cancel(app: &AppHandle, token: &str) {
    finish(app, &format!("chooser-{token}"), CANCEL)
}

pub fn action(window: &WebviewWindow, action: &str, args: Value) -> Result<Value> {
    let app = window.app_handle();
    let id = window.label();
    let request = pending(app, id)?;
    match action {
        "chooser_request" => return Ok(request),
        "chooser_ready" => {
            if let (Some(width), Some(height), Ok(Some(screen))) = (
                args["width"].as_u64(),
                args["height"].as_u64(),
                window.current_monitor(),
            ) {
                let area = screen
                    .work_area()
                    .size
                    .to_logical::<f64>(screen.scale_factor());
                let size = tauri::LogicalSize::new(
                    (width as f64).clamp(560., (area.width - 32.).max(560.)),
                    (height as f64).clamp(380., (area.height - 64.).max(380.)),
                );
                let _ = window.set_size(size);
                // GTK reports the pre-layout size until the first frame.
                let origin = screen
                    .work_area()
                    .position
                    .to_logical::<f64>(screen.scale_factor());
                let _ = window.set_position(tauri::LogicalPosition::new(
                    origin.x + (area.width - size.width).max(0.) / 2.,
                    origin.y + (area.height - size.height).max(0.) / 2.,
                ));
            }
            window.show().map_err(err)?;
            let _ = window.set_focus();
        }
        "chooser_result" => {
            let result = match args["action"].as_str() {
                Some("accept") => args.to_string(),
                Some("kde") => FALLBACK.into(),
                _ => CANCEL.into(),
            };
            finish(app, id, &result);
        }
        _ => return Err("Invalid picker request".into()),
    }
    Ok(json!(null))
}
