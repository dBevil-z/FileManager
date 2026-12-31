mod chooser;
mod diagnostics;
mod graphics;
mod integration;
mod native;
mod portal_shortcuts;
mod shelf;
mod updates;
use diagnostics::Diagnostics;
use filemanager_core::{Core, Result};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};

struct Labels(&'static Value);

impl Labels {
    fn new(settings: &Value) -> Self {
        static LABELS: std::sync::LazyLock<Value> = std::sync::LazyLock::new(|| {
            serde_json::from_str(include_str!(concat!(
                env!("OUT_DIR"),
                "/native-labels.json"
            )))
            .expect("native labels generated at build time")
        });
        Self(&LABELS[settings["language"].as_str().unwrap_or("zh-CN")])
    }

    fn get<'a>(&self, key: &'a str) -> &'a str {
        self.0[key].as_str().unwrap_or(key)
    }
}

#[derive(Default)]
pub struct NativeState {
    main_polled: std::sync::atomic::AtomicBool,
    memory_busy: std::sync::atomic::AtomicBool,
    main_unresponsive: std::sync::atomic::AtomicBool,
    settings: Mutex<Value>,
    shelf_size: Mutex<Option<tauri::LogicalSize<f64>>>,
    tray_actions: Mutex<std::collections::HashMap<String, Value>>,
    pending_route: Mutex<Option<Value>>,
    registered_shortcut: Mutex<Option<String>>,
    registered_open_shortcut: Mutex<Option<String>>,
    pub(crate) portal_open_shortcut: std::sync::atomic::AtomicBool,
    pub(crate) portal_shelf_shortcut: std::sync::atomic::AtomicBool,
    pub(crate) portal_shortcut_error: Mutex<Option<String>>,
    pub(crate) portal_shortcut_cancel: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    startup_warnings: Mutex<Vec<String>>,
}

#[tauri::command]
async fn request(
    mut input: Value,
    window: tauri::WebviewWindow,
    core: tauri::State<'_, Core>,
    app: tauri::AppHandle,
) -> Result<Value> {
    let core = core.inner().clone();
    let op = input["op"].as_str();
    if op == Some("jobs") && window.label() == "main" {
        app.state::<NativeState>()
            .main_polled
            .store(true, std::sync::atomic::Ordering::Relaxed);
    }
    let catalog_changed = op == Some("catalog_save")
        && matches!(
            input["args"]["namespace"].as_str(),
            None | Some("catalog" | "settings")
        );
    let update = catalog_changed || matches!(op, Some("undo" | "write_text" | "rename_apply"));
    let heavy = matches!(
        op,
        Some("list_directory" | "remote_list" | "search" | "remote_preview")
    );
    // A tray close must also invalidate starts queued on the blocking pool.
    if op == Some("lan_start") {
        input["lan_generation"] = json!(filemanager_core::lan::generation(&core));
    }
    let log = app.state::<Diagnostics>().inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || log.request(&core, input))
        .await
        .map_err(|e| e.to_string())?;
    if heavy {
        app.state::<NativeState>()
            .memory_busy
            .store(true, std::sync::atomic::Ordering::Relaxed);
    }
    let result = result?;
    if update {
        let _ = app.emit("filemanager-data-changed", ());
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let _ = native::refresh_tray(&handle);
        });
    }
    Ok(result)
}
#[tauri::command]
async fn desktop_action(
    action: String,
    args: Value,
    core: tauri::State<'_, Core>,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Value> {
    native::action(app, window, core.inner().clone(), action, args).await
}
fn data_dir() -> PathBuf {
    std::env::var_os("FILEMANAGER_DATA_DIR")
        .or_else(|| std::env::var_os("FILEOS_DATA_DIR"))
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let base = std::env::var_os("XDG_DATA_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| {
                    PathBuf::from(std::env::var_os("HOME").unwrap()).join(".local/share")
                });
            let legacy = base.join("fileos");
            if legacy.join("fileos.sqlite").is_file() {
                legacy
            } else {
                base.join("filemanager")
            }
        })
}
fn configure_process() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    unsafe {
        libc::mallopt(libc::M_ARENA_MAX, 2);
        // Keep full-window paint buffers from raising glibc's dynamic mmap threshold.
        if std::env::var_os("MALLOC_MMAP_THRESHOLD_").is_none() {
            libc::mallopt(libc::M_MMAP_THRESHOLD, 256 * 1024);
        }
    }
    #[cfg(target_os = "linux")]
    {
        use filemanager_core::process;
        // Keep FileManager's own GTK chooser local to avoid routing its file input back
        // through the FileManager portal. External apps still get the desktop portal.
        let mut managed = Vec::new();
        for key in process::runtime_overrides() {
            unsafe { std::env::remove_var(key) };
        }
        for (key, value) in process::RUNTIME_DEFAULTS {
            if key == "GTK_USE_PORTAL" || std::env::var_os(key).is_none() {
                unsafe { std::env::set_var(key, value) };
                managed.push(key);
            }
        }
        unsafe { std::env::set_var(process::RUNTIME_MARKER, managed.join(",")) };
    }
}

// A restart should restore the session without replaying --background or a launch action.
fn restart_env() -> tauri::Env {
    let mut env = tauri::Env::default();
    env.args_os.truncate(1);
    env
}

pub fn run() {
    configure_process();
    let args = integration::arguments();
    if integration::static_cli(&args) {
        return;
    }
    let core = if let Some(home) = std::env::var_os("FILEMANAGER_TEST_HOME") {
        let home = PathBuf::from(home);
        Core::with_paths(data_dir(), home.clone(), home.join(".local/share/Trash"))
    } else {
        Core::new(data_dir())
    }
    .expect("FileManager local database");
    if integration::cli(&core, &args) {
        return;
    }
    let stored = core
        .request(json!({"op":"catalog_get","args":{"namespace":"settings"}}))
        .expect("FileManager settings")["data"]
        .clone();
    let graphics = graphics::configure(stored["graphicsDevice"].as_str().unwrap_or("auto"));
    let media_core = core.clone();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let app = app.clone();
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if !integration::route_arguments(&handle, &args, std::path::Path::new(&cwd))
                    && !args.iter().any(|a| a == "--background")
                {
                    integration::route(&handle, json!({}));
                }
            });
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(restart_env())
        .manage(graphics)
        .manage(core)
        .manage(NativeState::default())
        .manage(chooser::Chooser::default())
        .manage(updates::UpdateState::default())
        .register_asynchronous_uri_scheme_protocol("filemanager-media", move |_ctx, req, responder| {
            let core = media_core.clone();
            std::thread::spawn(move || {
                let id = req.uri().path().trim_start_matches('/');
                let response = match filemanager_core::media::response(&core, id, req.headers().get("Range").and_then(|s|s.to_str().ok())) {
                    Ok(r) => {
                        let mut b = tauri::http::Response::builder().status(r.status)
                            .header("Content-Type", r.mime).header("Accept-Ranges", "bytes")
                            .header("Access-Control-Allow-Origin", "*").header("X-Content-Type-Options", "nosniff")
                            .header("Content-Security-Policy", "default-src 'none'; sandbox;");
                        if r.status==206 { b=b.header("Content-Range",r.range); }
                        b.body(r.body).unwrap()
                    }
                    Err(e)=>tauri::http::Response::builder().status(404).body(e.into_bytes()).unwrap(),
                };
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![request,desktop_action])
        .on_page_load(|webview, payload| {
            #[cfg(debug_assertions)]
            if payload.event()==tauri::webview::PageLoadEvent::Finished && webview.label()=="main" {
                native::capture_development_window(webview);
            }
            #[cfg(not(debug_assertions))]
            let _ = (webview,payload);
        })
        .setup(move |app| {
            let main = app.get_webview_window("main").unwrap();
            let core = app.state::<Core>();
            let diagnostics = Diagnostics::start(&core.data_dir);
            app.state::<graphics::Graphics>().log(&diagnostics);
            app.manage(diagnostics);
            let settings = if stored.is_object() { stored } else { json!({"showTray":true,"startAtLogin":false,"shelfShortcut":"Control+Alt+Space","shelfOnDrag":false,"shelfOnHover":false}) };
            let mut warnings = Vec::new();
            if let Err(e) = native::install_drag(&main) { warnings.push(e.to_string()); }
            if let Err(e) = native::create_tray(app.handle()) { warnings.push(e); }
            warnings.extend(native::initialize(app.handle(), settings));
            for warning in &warnings { eprintln!("FileManager: {warning}"); }
            if let Ok(mut current) = app.state::<NativeState>().startup_warnings.lock() {
                *current = warnings;
            }
            diagnostics::watch(main.clone());
            shelf::watch(app.handle());
            integration::start_dbus(app.handle());
            let cwd = std::env::current_dir().unwrap_or_else(|_| core.home_dir.clone());
            if !integration::route_arguments(app.handle(), &args, &cwd)
                && (!args.iter().any(|a| a == "--background") || app.tray_by_id("filemanager").is_none())
            {
                main.show()?;
            }
            Ok(())
        })
        .on_window_event(|w,event| {
            if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::CloseRequested { .. }) {
                w.state::<NativeState>().memory_busy.store(true, std::sync::atomic::Ordering::Relaxed);
            }
            if let tauri::WindowEvent::CloseRequested{api,..}=event {
                if w.label()=="main" {
                    let _=filemanager_core::lan::stop_all(w.state::<Core>().inner());
                    w.state::<Core>().cancel_cloud_login();
                    let background=w.app_handle().tray_by_id("filemanager").is_some() && w.state::<NativeState>().settings.lock().is_ok_and(|s|s["showTray"]!=false);
                    if background {api.prevent_close();let _=w.hide();}else{w.app_handle().exit(0);}
                } else if w.label()=="shelf" {api.prevent_close();let _=w.hide();}
            }
        });
    builder
        .build(tauri::generate_context!())
        .expect("FileManager desktop runtime")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Core>().close_remote_previews();
            }
        });
}

#[cfg(all(test, target_os = "linux"))]
mod process_tests {
    #[test]
    fn restart_drops_launch_arguments_even_without_a_gpu_override() {
        use tauri::Manager;
        let app = tauri::test::mock_builder()
            .manage(super::restart_env())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        assert_eq!(
            app.env().args_os,
            std::env::args_os().take(1).collect::<Vec<_>>()
        );
    }

    #[test]
    fn graphics_defaults_preserve_explicit_environment() {
        const KEY: &str = "WEBKIT_SKIA_GPU_PAINTING_THREADS";
        if std::env::var_os("FILEMANAGER_TEST_GRAPHICS_CHILD").is_some() {
            super::configure_process();
            super::configure_process();
            let keys: Vec<_> = filemanager_core::process::runtime_overrides().collect();
            assert!(keys.contains(&"TOKIO_WORKER_THREADS"));
            assert!(!keys.contains(&"JSC_useJIT"));
            assert_eq!(std::env::var("JSC_useJIT").unwrap(), "true");
            assert!(keys.contains(&"GTK_USE_PORTAL"));
            assert_eq!(std::env::var("GTK_USE_PORTAL").unwrap(), "0");
            println!("graphics-threads={}", std::env::var(KEY).unwrap());
            return;
        }
        // Each check runs before any GTK threads, without mutating the test runner's environment.
        for inherited in [None, Some("3")] {
            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command
                .args([
                    "--exact",
                    "process_tests::graphics_defaults_preserve_explicit_environment",
                    "--nocapture",
                ])
                .env("FILEMANAGER_TEST_GRAPHICS_CHILD", "1")
                .env_remove(filemanager_core::process::RUNTIME_MARKER)
                .env_remove("TOKIO_WORKER_THREADS")
                .env("JSC_useJIT", "true")
                .env_remove(KEY);
            if let Some(value) = inherited {
                command.env(KEY, value);
            }
            let output = command.output().unwrap();
            assert!(output.status.success());
            assert!(
                String::from_utf8_lossy(&output.stdout)
                    .contains(&format!("graphics-threads={}", inherited.unwrap_or("1")))
            );
        }
    }
}
