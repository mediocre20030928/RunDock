#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod cli;
mod command;
mod control;
mod git;
mod hotkey;
mod mcp;
mod model;
mod ops;
mod port;
mod process;
mod scanner;
mod state;
mod text;

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

static LANGUAGE: AtomicU8 = AtomicU8::new(0);

fn is_english() -> bool {
    LANGUAGE.load(Ordering::Relaxed) == 1
}

#[derive(serde::Serialize)]
struct SmokeConfig {
    enabled: bool,
    git: bool,
    ui: bool,
    start: bool,
    build: bool,
}

fn env_flag(name: &str) -> bool {
    std::env::var(name).map(|v| v == "1").unwrap_or(false)
}

#[tauri::command]
fn smoke_config() -> SmokeConfig {
    SmokeConfig {
        enabled: env_flag("LAUNCHPAD_SMOKE"),
        git: env_flag("LAUNCHPAD_SMOKE_GIT"),
        ui: env_flag("LAUNCHPAD_SMOKE_UI"),
        start: env_flag("LAUNCHPAD_SMOKE_START"),
        build: env_flag("LAUNCHPAD_SMOKE_BUILD"),
    }
}

#[tauri::command]
fn smoke_report(payload: String, app: tauri::AppHandle) {
    if let Ok(path) = std::env::var("LAUNCHPAD_SMOKE_REPORT") {
        let _ = std::fs::write(path, &payload);
    }
    println!("LAUNCHPAD_SMOKE {}", payload);
    let ok = serde_json::from_str::<serde_json::Value>(&payload)
        .ok()
        .and_then(|value| value.get("ok").and_then(|v| v.as_bool()))
        .unwrap_or(false);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(120));
        app.exit(if ok { 0 } else { 1 });
    });
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let target = std::path::PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("路径不存在：{path}"));
    }
    let status = std::process::Command::new("open")
        .arg(&target)
        .status()
        .map_err(|error| format!("无法打开：{error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("打开失败".to_string())
    }
}

#[tauri::command]
fn notify(title: String, body: String) {
    let escape = |value: &str| {
        value
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', " ")
            .replace('\r', " ")
    };
    let script = format!(
        "display notification \"{}\" with title \"{}\"",
        escape(&body),
        escape(&title)
    );
    let _ = std::process::Command::new("osascript")
        .arg("-e")
        .arg(script)
        .spawn();
}

#[tauri::command]
fn set_always_on_top(app: tauri::AppHandle, flag: bool) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "窗口不存在".to_string())?;
    window.set_always_on_top(flag).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_zoom(app: tauri::AppHandle, scale: f64) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "窗口不存在".to_string())?;
    window
        .set_zoom(scale.clamp(0.5, 2.0))
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn save_text_file(
    app: tauri::AppHandle,
    default_name: String,
    content: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("保存文件")
        .set_file_name(&default_name)
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|error| error.to_string())?;
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let dest = file_path.into_path().map_err(|error| error.to_string())?;
    std::fs::write(&dest, content).map_err(|error| format!("写入失败：{error}"))?;
    Ok(Some(dest.to_string_lossy().to_string()))
}

#[tauri::command]
async fn pick_file(app: tauri::AppHandle, title: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    let dialog = app.dialog().file();
    let dialog = if let Some(value) = title {
        dialog.set_title(&value)
    } else {
        dialog
    };
    dialog.pick_file(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|error| error.to_string())?;
    Ok(picked
        .and_then(|file_path| file_path.into_path().ok())
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|error| format!("读取失败：{error}"))
}

#[cfg(target_os = "macos")]
fn system_font_families() -> Vec<String> {
    #[link(name = "CoreText", kind = "framework")]
    extern "C" {
        fn CTFontManagerCopyAvailableFontFamilyNames() -> *const std::ffi::c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(array: *const std::ffi::c_void) -> isize;
        fn CFArrayGetValueAtIndex(array: *const std::ffi::c_void, index: isize) -> *const std::ffi::c_void;
        fn CFStringGetLength(string: *const std::ffi::c_void) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFStringGetCString(
            string: *const std::ffi::c_void,
            buffer: *mut u8,
            buffer_size: isize,
            encoding: u32,
        ) -> bool;
        fn CFRelease(value: *const std::ffi::c_void);
    }
    let mut families: Vec<String> = Vec::new();
    unsafe {
        let array = CTFontManagerCopyAvailableFontFamilyNames();
        if array.is_null() {
            return families;
        }
        let count = CFArrayGetCount(array);
        for index in 0..count {
            let value = CFArrayGetValueAtIndex(array, index);
            if value.is_null() {
                continue;
            }
            let length = CFStringGetLength(value);
            let capacity = CFStringGetMaximumSizeForEncoding(length, 0x0800_0100) + 1;
            if capacity <= 0 {
                continue;
            }
            let mut buffer = vec![0u8; capacity as usize];
            if CFStringGetCString(value, buffer.as_mut_ptr(), capacity, 0x0800_0100) {
                if let Ok(text) = String::from_utf8(buffer) {
                    let name = text.trim_end_matches('\0').trim().to_string();
                    if !name.is_empty() && !name.starts_with('.') {
                        families.push(name);
                    }
                }
            }
        }
        CFRelease(array);
    }
    families.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    families.dedup();
    families
}

#[cfg(not(target_os = "macos"))]
fn system_font_families() -> Vec<String> {
    Vec::new()
}

#[tauri::command]
fn list_fonts() -> Vec<String> {
    system_font_families()
}

#[tauri::command]
fn cli_args() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with("-psn_"))
        .collect()
}

static PENDING_URL: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn pending_url() -> &'static Mutex<Option<String>> {
    PENDING_URL.get_or_init(|| Mutex::new(None))
}

#[tauri::command]
fn take_launch_url() -> Option<String> {
    pending_url().lock().ok().and_then(|mut guard| guard.take())
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn alive_count(core: &Arc<state::Core>) -> usize {
    let runtimes: Vec<Arc<process::Runtime>> = {
        let data = core.data.lock().unwrap();
        data.runtimes.values().cloned().collect()
    };
    runtimes
        .iter()
        .filter(|rt| rt.data.lock().unwrap().alive)
        .count()
}

fn confirm_exit_dialog(alive: usize) -> bool {
    if is_english() {
        let script = format!(
            r#"display dialog "{} project(s) are still running. Quitting RunDock will stop all processes." buttons {{"Cancel", "Quit"}} default button "Cancel" with title "RunDock" with icon caution"#,
            alive
        );
        return match std::process::Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
        {
            Ok(output) => String::from_utf8_lossy(&output.stdout).contains("Quit"),
            Err(_) => true,
        };
    }
    let script = format!(
        r#"display dialog "仍有 {} 个项目正在运行。退出将停止全部进程。" buttons {{"取消", "退出"}} default button "取消" with title "RunDock" with icon caution"#,
        alive
    );
    match std::process::Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
    {
        Ok(output) => String::from_utf8_lossy(&output.stdout).contains("退出"),
        Err(_) => true,
    }
}

fn build_menus<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<(Menu<R>, Menu<R>)> {
    let en = is_english();
    let tr = |zh: &'static str, english: &'static str| if en { english } else { zh };
    let app_menu = Submenu::with_items(
        app,
        "RunDock",
        true,
        &[
            &PredefinedMenuItem::about(app, Some(tr("关于 RunDock", "About RunDock")), None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some(tr("隐藏 RunDock", "Hide RunDock")))?,
            &PredefinedMenuItem::hide_others(app, Some(tr("隐藏其他", "Hide Others")))?,
            &PredefinedMenuItem::show_all(app, Some(tr("全部显示", "Show All")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some(tr("退出 RunDock", "Quit RunDock")))?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        tr("编辑", "Edit"),
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(tr("撤销", "Undo")))?,
            &PredefinedMenuItem::redo(app, Some(tr("重做", "Redo")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some(tr("剪切", "Cut")))?,
            &PredefinedMenuItem::copy(app, Some(tr("拷贝", "Copy")))?,
            &PredefinedMenuItem::paste(app, Some(tr("粘贴", "Paste")))?,
            &PredefinedMenuItem::select_all(app, Some(tr("全选", "Select All")))?,
        ],
    )?;
    let window_menu = Submenu::with_items(
        app,
        tr("窗口", "Window"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(tr("最小化", "Minimize")))?,
            &PredefinedMenuItem::maximize(app, Some(tr("缩放", "Zoom")))?,
            &PredefinedMenuItem::fullscreen(app, Some(tr("进入全屏幕", "Enter Full Screen")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, Some(tr("关闭窗口", "Close Window")))?,
        ],
    )?;
    let menu = Menu::with_items(app, &[&app_menu, &edit_menu, &window_menu])?;
    let show_item = MenuItem::with_id(app, "tray-show", tr("显示 RunDock", "Show RunDock"), true, None::<&str>)?;
    let hide_item = MenuItem::with_id(app, "tray-hide", tr("隐藏 RunDock", "Hide RunDock"), true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray-quit", tr("退出 RunDock", "Quit RunDock"), true, None::<&str>)?;
    let tray_menu = Menu::with_items(app, &[&show_item, &hide_item, &quit_item])?;
    Ok((menu, tray_menu))
}

#[tauri::command]
fn set_language(app: tauri::AppHandle, lang: String) {
    let en = lang == "en";
    LANGUAGE.store(if en { 1 } else { 0 }, Ordering::Relaxed);
    if let Ok((menu, tray_menu)) = build_menus(&app) {
        let _ = app.set_menu(menu);
        if let Some(tray) = app.tray_by_id("main-tray") {
            let _ = tray.set_menu(Some(tray_menu));
            let _ = tray.set_tooltip(Some("RunDock"));
        }
    }
}

fn main() {
    if let Some(code) = cli::maybe_run() {
        std::process::exit(code);
    }
    let force_quit = Arc::new(AtomicBool::new(false));
    let force_setup = force_quit.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // 关闭窗口 = 收进菜单栏，进程继续运行；真正退出走菜单/托盘「退出」。
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(move |app| {
            let state = state::AppState::new(app.handle()).map_err(|error| error.to_string())?;
            app.manage(state);
            let control_core = app.state::<state::AppState>().inner.clone();
            if let Err(error) = control::start(app.handle().clone(), control_core) {
                eprintln!("RunDock: agent control interface failed to start: {error}");
            }

            let (menu, tray_menu) = build_menus(app.handle())?;
            app.set_menu(menu)?;

            // 菜单栏托盘图标
            let force_tray = force_setup.clone();
            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("RunDock")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "tray-show" => show_main(app),
                    "tray-hide" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.hide();
                        }
                    }
                    "tray-quit" => {
                        let core = app.state::<state::AppState>().inner.clone();
                        let alive = alive_count(&core);
                        if alive == 0 || confirm_exit_dialog(alive) {
                            force_tray.store(true, Ordering::SeqCst);
                            app.exit(0);
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;

            // 全局快捷键 ⌥⌘L：显示/聚焦窗口
            hotkey::register(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api::launchpad_call,
            api::git_status,
            api::git_history,
            api::git_branches,
            api::git_changes,
            api::git_checkout,
            api::git_run,
            api::git_show,
            api::port_info,
            api::kill_port,
            api::pick_directory,
            api::open_external,
            open_path,
            notify,
            set_always_on_top,
            set_zoom,
            set_language,
            save_text_file,
            pick_file,
            read_text_file,
            list_fonts,
            cli_args,
            take_launch_url,
            smoke_config,
            smoke_report,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Launchpad");

    let cleaned = AtomicBool::new(false);
    let force_run = force_quit.clone();
    app.run(move |app_handle, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            if code.is_none() && !force_run.load(Ordering::SeqCst) {
                let core = app_handle.state::<state::AppState>().inner.clone();
                let alive = alive_count(&core);
                if alive > 0 {
                    api.prevent_exit();
                    if confirm_exit_dialog(alive) {
                        force_run.store(true, Ordering::SeqCst);
                        app_handle.exit(0);
                    }
                    return;
                }
            }
            if !cleaned.swap(true, Ordering::SeqCst) {
                let core = app_handle.state::<state::AppState>().inner.clone();
                process::shutdown_all(&core);
            }
        }
        tauri::RunEvent::Exit => {
            let core = app_handle.state::<state::AppState>().inner.clone();
            control::cleanup(&core);
            if !cleaned.swap(true, Ordering::SeqCst) {
                process::shutdown_all(&core);
            }
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Opened { urls } => {
            if let Some(first) = urls.first() {
                if let Ok(mut guard) = pending_url().lock() {
                    *guard = Some(first.to_string());
                }
            }
            show_main(app_handle);
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            show_main(app_handle);
        }
        _ => {}
    });
}
