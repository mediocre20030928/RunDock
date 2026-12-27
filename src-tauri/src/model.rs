use serde::{Deserialize, Serialize};
use std::collections::HashMap;

fn default_log_lines() -> usize { 5000 }
fn default_scan_depth() -> usize { 6 }

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub java_path: String,
    pub mvn_path: String,
    pub npm_path: String,
    pub pnpm_path: String,
    pub yarn_path: String,
    pub shell: String,
    pub log_lines: usize,
    pub scan_depth: usize,
    pub exclude: Vec<String>,
    pub env_text: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            java_path: String::new(),
            mvn_path: String::new(),
            npm_path: String::new(),
            pnpm_path: String::new(),
            yarn_path: String::new(),
            shell: String::new(),
            log_lines: default_log_lines(),
            scan_depth: default_scan_depth(),
            exclude: Vec::new(),
            env_text: String::new(),
        }
    }
}

impl Settings {
    pub fn normalize(&mut self) {
        if self.log_lines == 0 { self.log_lines = 5000; }
        if self.scan_depth == 0 { self.scan_depth = 6; }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Overrides {
    #[serde(skip_serializing_if = "Option::is_none")] pub mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub jar_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub profiles: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub jvm_args: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub program_args: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub env_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub script: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub package_manager: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub build_command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub build_script: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub java_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub auto_restart: Option<u32>,
}

impl Overrides {
    pub fn merge_patch(&mut self, patch: &serde_json::Value) {
        let Some(obj) = patch.as_object() else { return };
        let get = |key: &str| -> Option<String> {
            obj.get(key).and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
        };
        self.mode = get("mode");
        self.jar_path = get("jarPath");
        self.profiles = get("profiles");
        self.jvm_args = get("jvmArgs");
        self.program_args = get("programArgs");
        self.cwd = get("cwd");
        self.env_text = obj.get("envText").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty());
        self.script = get("script");
        self.package_manager = get("packageManager");
        self.command = obj.get("command").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty());
        self.build_command = obj.get("buildCommand").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty());
        self.build_script = get("buildScript");
        self.java_path = get("javaPath");
        self.auto_restart = obj.get("autoRestart").and_then(|v| v.as_u64()).map(|v| v as u32).filter(|v| *v > 0);
    }

    pub fn is_empty(&self) -> bool {
        self.mode.is_none() && self.jar_path.is_none() && self.profiles.is_none() && self.jvm_args.is_none()
            && self.program_args.is_none() && self.cwd.is_none() && self.env_text.is_none()
            && self.script.is_none() && self.package_manager.is_none() && self.command.is_none()
            && self.build_command.is_none() && self.build_script.is_none() && self.java_path.is_none()
            && self.auto_restart.is_none()
    }

    pub fn s(&self, key: &str) -> &str {
        match key {
            "mode" => self.mode.as_deref().unwrap_or(""),
            "jarPath" => self.jar_path.as_deref().unwrap_or(""),
            "profiles" => self.profiles.as_deref().unwrap_or(""),
            "jvmArgs" => self.jvm_args.as_deref().unwrap_or(""),
            "programArgs" => self.program_args.as_deref().unwrap_or(""),
            "cwd" => self.cwd.as_deref().unwrap_or(""),
            "envText" => self.env_text.as_deref().unwrap_or(""),
            "script" => self.script.as_deref().unwrap_or(""),
            "packageManager" => self.package_manager.as_deref().unwrap_or(""),
            "command" => self.command.as_deref().unwrap_or(""),
            "buildCommand" => self.build_command.as_deref().unwrap_or(""),
            "buildScript" => self.build_script.as_deref().unwrap_or(""),
            "javaPath" => self.java_path.as_deref().unwrap_or(""),
            _ => "",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Persisted {
    pub version: u32,
    pub root: String,
    pub settings: Settings,
    pub overrides: HashMap<String, Overrides>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MainClass {
    pub file: String,
    pub class_name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct JarInfo {
    pub name: String,
    pub path: String,
    pub mtime: i64,
    #[serde(default)] pub size: u64,
}

#[derive(Clone, Debug)]
pub struct Project {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub dir: String,
    pub rel: String,
    pub main_class: Option<MainClass>,
    pub artifact_id: Option<String>,
    pub jar: Option<JarInfo>,
    pub declared_profile: Option<String>,
    pub script: Option<String>,
    pub scripts: Vec<String>,
    pub package_manager: Option<String>,
    pub framework: Option<String>,
    pub suggested_port: Option<u16>,
    pub git_repo: Option<String>,
}

impl Project {
    pub fn is_spring(&self) -> bool { self.kind == "springboot" }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Hint {
    pub code: String,
    pub message: String,
    #[serde(default)] pub line: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommandView {
    pub preview: String,
    pub cwd: String,
    pub label: String,
    pub error: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BuildView {
    pub preview: String,
    pub cwd: String,
    pub label: String,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectView {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub rel: String,
    pub dir: String,
    pub main_class: Option<MainClass>,
    pub artifact_id: Option<String>,
    pub jar: Option<JarInfo>,
    pub declared_profile: Option<String>,
    pub script: Option<String>,
    pub scripts: Vec<String>,
    pub package_manager: Option<String>,
    pub framework: Option<String>,
    pub suggested_port: Option<u16>,
    pub git_repo: Option<String>,
    pub overrides: Overrides,
    pub mode: String,
    pub command: CommandView,
    pub build: BuildView,
    #[serde(default)]
    pub orphan: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub s: u64,
    pub t: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LogsPayload {
    pub gen: u64,
    pub seq: u64,
    pub total: usize,
    pub more: bool,
    pub lines: Vec<LogLine>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StatusPayload {
    pub status: String,
    pub pid: Option<u32>,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
    pub command_line: String,
    pub mode: String,
    pub label: String,
    pub cwd: String,
    pub urls: Vec<String>,
    pub port: Option<u16>,
    pub hint: Option<Hint>,
    pub ready: bool,
    pub uptime: u64,
    pub lines: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub kind: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub mtime: i64,
    pub files: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred: Option<bool>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BuildStatusPayload {
    pub status: String,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub exit_code: Option<i32>,
    pub command_line: String,
    pub label: String,
    pub cwd: String,
    pub error: Option<String>,
    pub hint: Option<Hint>,
    pub artifacts: Vec<Artifact>,
    pub log_lines: usize,
    pub uptime: u64,
}

#[derive(Clone, Debug)]
pub struct Spec {
    pub command_line: String,
    pub cwd: String,
    pub label: String,
    pub error: Option<String>,
    pub warnings: Vec<String>,
    pub env: HashMap<String, String>,
    pub mode: String,
}

#[derive(Clone, Debug)]
pub struct BuildSpec {
    pub command_line: String,
    pub cwd: String,
    pub label: String,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct ApiError {
    pub code: String,
    pub message: String,
}

impl ApiError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_string(), message: message.into() }
    }
}
