use crate::model::{Persisted, Project, Settings, Overrides};
use crate::process::{Build, Runtime};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub struct AppState {
    pub inner: Arc<Core>,
}

pub struct Core {
    pub state_file: PathBuf,
    pub data: Mutex<Data>,
    pub repo_cache: Mutex<HashMap<String, Option<String>>>,
}

pub struct Data {
    pub persisted: Persisted,
    pub projects: HashMap<String, Project>,
    pub runtimes: HashMap<String, Arc<Runtime>>,
    pub builds: HashMap<String, Arc<Build>>,
    pub scan_root: String,
}

impl Core {
    pub fn save_locked(&self, data: &Data) {
        let _ = fs::create_dir_all(self.state_file.parent().unwrap_or_else(|| Path::new(".")));
        let tmp = self.state_file.with_extension(format!("json.tmp-{}", std::process::id()));
        if let Ok(text) = serde_json::to_string_pretty(&data.persisted) {
            if fs::write(&tmp, format!("{}\n", text)).is_ok() {
                let _ = fs::rename(&tmp, &self.state_file);
            }
        }
    }

    pub fn settings(&self) -> Settings {
        let data = self.data.lock().unwrap();
        data.persisted.settings.clone()
    }

    pub fn overrides(&self, id: &str) -> Overrides {
        let data = self.data.lock().unwrap();
        data.persisted.overrides.get(id).cloned().unwrap_or_default()
    }

    pub fn repo_root_cached(&self, dir: &str) -> Option<String> {
        if let Ok(cache) = self.repo_cache.lock() {
            if let Some(value) = cache.get(dir) {
                return value.clone();
            }
        }
        let value = crate::git::repo_root(dir);
        if let Ok(mut cache) = self.repo_cache.lock() {
            cache.insert(dir.to_string(), value.clone());
        }
        value
    }
}

pub fn default_scan_root() -> String {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".to_string());
    let idea = Path::new(&home).join("IdeaProjects");
    if idea.is_dir() {
        idea.to_string_lossy().to_string()
    } else {
        home
    }
}

/// Data directory used by the CLI / MCP client. Must match the GUI's app data dir.
pub fn cli_data_dir() -> PathBuf {
    if let Ok(value) = std::env::var("LAUNCHPAD_USER_DATA") {
        if !value.trim().is_empty() {
            return PathBuf::from(value);
        }
    }
    default_app_data_dir()
}

#[cfg(target_os = "macos")]
pub fn default_app_data_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".to_string());
    Path::new(&home).join("Library").join("Application Support").join("com.hong.launchpad")
}

#[cfg(target_os = "windows")]
pub fn default_app_data_dir() -> PathBuf {
    let base = std::env::var("APPDATA")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".to_string());
            Path::new(&home).join("AppData").join("Roaming")
        });
    base.join("com.hong.launchpad")
}

#[cfg(all(unix, not(target_os = "macos")))]
pub fn default_app_data_dir() -> PathBuf {
    let base = std::env::var("XDG_DATA_HOME")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
            Path::new(&home).join(".local").join("share")
        });
    base.join("com.hong.launchpad")
}

impl AppState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        use tauri::Manager;
        let data_dir = match std::env::var("LAUNCHPAD_USER_DATA") {
            Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
            _ => app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from(".")),
        };
        fs::create_dir_all(&data_dir)?;
        let state_file = data_dir.join("state.json");
        let persisted: Persisted = fs::read_to_string(&state_file)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let mut persisted = persisted;
        persisted.version = 1;
        persisted.settings.normalize();
        let scan_root = if persisted.root.trim().is_empty() {
            let fallback = default_scan_root();
            persisted.root = fallback.clone();
            fallback
        } else {
            persisted.root.clone()
        };
        Ok(Self {
            inner: Arc::new(Core {
                state_file,
                data: Mutex::new(Data {
                    persisted,
                    projects: HashMap::new(),
                    runtimes: HashMap::new(),
                    builds: HashMap::new(),
                    scan_root,
                }),
                repo_cache: Mutex::new(HashMap::new()),
            }),
        })
    }
}
