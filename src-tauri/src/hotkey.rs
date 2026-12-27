//! 全局快捷键（macOS Carbon RegisterEventHotKey，无需额外 crate）。
#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use tauri::Manager;

    type OSStatus = i32;
    const NO_ERR: OSStatus = 0;

    #[repr(C)]
    struct EventHotKeyID {
        signature: u32,
        id: u32,
    }

    #[repr(C)]
    struct EventTypeSpec {
        event_class: u32,
        event_kind: u32,
    }

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn RegisterEventHotKey(
            hot_key_code: u32,
            hot_key_modifiers: u32,
            hot_key_id: EventHotKeyID,
            target: *mut c_void,
            options: u32,
            out_ref: *mut *mut c_void,
        ) -> OSStatus;
        fn InstallEventHandler(
            target: *mut c_void,
            handler: extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> OSStatus,
            num_types: usize,
            types: *const EventTypeSpec,
            user_data: *mut c_void,
            out_ref: *mut *mut c_void,
        ) -> OSStatus;
        fn GetApplicationEventTarget() -> *mut c_void;
    }

    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

    extern "C" fn on_hotkey(_call_ref: *mut c_void, _event: *mut c_void, _user: *mut c_void) -> OSStatus {
        if let Some(app) = APP.get() {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
        NO_ERR
    }

    pub fn register(app: tauri::AppHandle) {
        let _ = APP.set(app);
        unsafe {
            // kEventClassKeyboard = 'keyb'，kEventHotKeyPressed = 5
            let spec = EventTypeSpec {
                event_class: 0x6b65_7962,
                event_kind: 5,
            };
            let mut handler_ref: *mut c_void = std::ptr::null_mut();
            InstallEventHandler(
                GetApplicationEventTarget(),
                on_hotkey,
                1,
                &spec,
                std::ptr::null_mut(),
                &mut handler_ref,
            );
            let id = EventHotKeyID {
                signature: 0x4c50_4144, // 'LPAD'
                id: 1,
            };
            let mut hotkey_ref: *mut c_void = std::ptr::null_mut();
            // ⌥⌘L：optionKey(0x0800) | cmdKey(0x0100)；kVK_ANSI_L = 0x25
            RegisterEventHotKey(
                0x25,
                0x0800 | 0x0100,
                id,
                GetApplicationEventTarget(),
                0,
                &mut hotkey_ref,
            );
        }
    }
}

#[cfg(target_os = "macos")]
pub fn register(app: tauri::AppHandle) {
    imp::register(app);
}

#[cfg(not(target_os = "macos"))]
pub fn register(_app: tauri::AppHandle) {}
