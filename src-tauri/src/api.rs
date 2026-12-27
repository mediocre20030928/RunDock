use crate::command::{build_launch_spec, build_package_spec, detect_tools};
use crate::git;
use crate::model::*;
use crate::port;
use crate::process::{self, Runtime, Build};
use crate::scanner;
use crate::state::{AppState, Core};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tauri::State;

fn err(code: &str, message: impl Into<String>) -> ApiError {
    ApiError::new(code, message)
}

fn p_str(params: &Value, key: &str) -> String {
    params.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

fn p_u64(params: &Value, key: &str) -> Option<u64> {
    params.get(key).and_then(|v| v.as_u64())
}

fn view_for(project: &Project, settings: &Settings, overrides: &Overrides, orphan: bool) -> ProjectView {
    let spec = build_launch_spec(project, settings, overrides);
    let build = build_package_spec(project, settings, overrides);
    ProjectView {
        id: project.id.clone(),
        kind: project.kind.clone(),
        name: project.name.clone(),
        rel: project.rel.clone(),
        dir: project.dir.clone(),
        main_class: project.main_class.clone(),
        artifact_id: project.artifact_id.clone(),
        jar: project.jar.clone(),
        declared_profile: project.declared_profile.clone(),
        script: project.script.clone(),
        scripts: project.scripts.clone(),
        package_manager: project.package_manager.clone(),
        framework: project.framework.clone(),
        suggested_port: project.suggested_port,
        git_repo: project.git_repo.clone(),
        overrides: overrides.clone(),
        mode: spec.mode.clone(),
        command: CommandView {
            preview: spec.command_line.clone(),
            cwd: spec.cwd.clone(),
            label: spec.label.clone(),
            error: spec.error.clone(),
            warnings: spec.warnings.clone(),
        },
        build: BuildView {
            preview: build.command_line.clone(),
            cwd: build.cwd.clone(),
            label: build.label.clone(),
            error: build.error.clone(),
        },
        orphan,
    }
}

fn apply_settings_patch(settings: &mut Settings, patch: &Value) {
    let Some(obj) = patch.as_object() else { return };
    let get_str = |key: &str| obj.get(key).and_then(|v| v.as_str()).map(|s| s.to_string());
    if let Some(v) = get_str("javaPath") { settings.java_path = v; }
    if let Some(v) = get_str("mvnPath") { settings.mvn_path = v; }
    if let Some(v) = get_str("npmPath") { settings.npm_path = v; }
    if let Some(v) = get_str("pnpmPath") { settings.pnpm_path = v; }
    if let Some(v) = get_str("yarnPath") { settings.yarn_path = v; }
    if let Some(v) = get_str("shell") { settings.shell = v; }
    if let Some(v) = get_str("envText") { settings.env_text = v; }
    if let Some(v) = obj.get("logLines").and_then(|v| v.as_u64()) {
        if v > 0 { settings.log_lines = v as usize; }
    }
    if let Some(v) = obj.get("scanDepth").and_then(|v| v.as_u64()) {
        if v > 0 { settings.scan_depth = v as usize; }
    }
    if let Some(items) = obj.get("exclude").and_then(|v| v.as_array()) {
        settings.exclude = items.iter().filter_map(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()).collect();
    }
    settings.normalize();
}

fn scan_root(core: &Arc<Core>) -> String {
    let data = core.data.lock().unwrap();
    if data.scan_root.trim().is_empty() {
        if data.persisted.root.trim().is_empty() {
            crate::state::default_scan_root()
        } else {
            data.persisted.root.clone()
        }
    } else {
        data.scan_root.clone()
    }
}

fn handle_scan(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let requested = p_str(params, "root").trim().to_string();
    let root = if requested.is_empty() { scan_root(core) } else { requested };
    if root.is_empty() || !Path::new(&root).is_dir() {
        return Err(err("launchpad/bad-root", format!("扫描目录不存在：{}", root)));
    }
    let settings = core.settings();
    let result = scanner::scan_workspace(Path::new(&root), settings.scan_depth, &settings.exclude);
    let mut projects = result.projects;
    for project in &mut projects {
        project.git_repo = core.repo_root_cached(&project.dir);
    }
    let now = scanner::now_ms();
    let root_clone = root.clone();
    let views: Vec<ProjectView>;
    let mut orphan_views: Vec<ProjectView> = Vec::new();
    {
        let mut data = core.data.lock().unwrap();
        data.persisted.root = root.clone();
        data.persisted.settings = settings.clone();
        data.scan_root = root.clone();
        let new_ids: std::collections::HashSet<String> = projects.iter().map(|p| p.id.clone()).collect();
        views = projects
            .iter()
            .map(|p| view_for(p, &settings, data.persisted.overrides.get(&p.id).unwrap_or(&Overrides::default()), false))
            .collect();
        data.projects = projects.into_iter().map(|p| (p.id.clone(), p)).collect();
        data.runtimes.retain(|id, rt| new_ids.contains(id) || rt.data.lock().unwrap().alive);
        for (id, rt) in data.runtimes.iter() {
            if !new_ids.contains(id) && rt.data.lock().unwrap().alive {
                if let Some(view) = process::orphan_view(rt) {
                    orphan_views.push(view);
                }
            }
        }
        core.save_locked(&data);
    }
    let mut all = views;
    all.extend(orphan_views);
    Ok(json!({
        "root": root_clone,
        "scannedAt": now as u64,
        "truncated": result.truncated,
        "durationMs": result.duration_ms,
        "projects": all,
        "view": Value::Null,
    }))
}

fn handle_state(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let selected_id = p_str(params, "selectedId");
    let since = p_u64(params, "since").unwrap_or(0);
    let gen = p_u64(params, "gen");
    let build_since = p_u64(params, "buildSince").unwrap_or(0);
    let build_gen = p_u64(params, "buildGen");
    let split_id = p_str(params, "splitId");
    let split_since = p_u64(params, "splitSince").unwrap_or(0);
    let split_gen = p_u64(params, "splitGen");
    let split_build_since = p_u64(params, "splitBuildSince").unwrap_or(0);
    let split_build_gen = p_u64(params, "splitBuildGen");
    let (projects, runtimes, builds) = {
        let data = core.data.lock().unwrap();
        let projects: Vec<String> = data.projects.keys().cloned().collect();
        let runtimes: HashMap<String, Arc<Runtime>> = data.runtimes.clone();
        let builds: HashMap<String, Arc<Build>> = data.builds.clone();
        (projects, runtimes, builds)
    };
    let now = scanner::now_ms() as u64;
    let mut statuses = serde_json::Map::new();
    for id in &projects {
        let payload = match runtimes.get(id) {
            Some(rt) => process::runtime_payload(rt),
            None => process::idle_status(),
        };
        if let Ok(value) = serde_json::to_value(payload) {
            statuses.insert(id.clone(), value);
        }
    }
    for (id, rt) in &runtimes {
        if !projects.iter().any(|p| p == id) {
            if let Ok(value) = serde_json::to_value(process::runtime_payload(rt)) {
                statuses.insert(id.clone(), value);
            }
        }
    }
    let mut build_statuses = serde_json::Map::new();
    for id in &projects {
        let payload = match builds.get(id) {
            Some(b) => process::build_payload(b),
            None => process::idle_build_payload(),
        };
        if let Ok(value) = serde_json::to_value(payload) {
            build_statuses.insert(id.clone(), value);
        }
    }
    let selected = if !selected_id.is_empty() && (projects.iter().any(|p| p == &selected_id) || runtimes.contains_key(&selected_id)) {
        Some(selected_id.clone())
    } else {
        None
    };
    let logs = match &selected {
        Some(id) => match runtimes.get(id) {
            Some(rt) => serde_json::to_value(process::runtime_logs(rt, since, 1200, gen)).unwrap_or(Value::Null),
            None => serde_json::to_value(process::empty_logs()).unwrap_or(Value::Null),
        },
        None => Value::Null,
    };
    let build_logs = match &selected {
        Some(id) => match builds.get(id) {
            Some(_) => serde_json::to_value(process::build_logs_public(core, id, build_since, 1200, build_gen)).unwrap_or(Value::Null),
            None => serde_json::to_value(process::empty_logs()).unwrap_or(Value::Null),
        },
        None => Value::Null,
    };
    let split = if !split_id.is_empty() && (projects.iter().any(|p| p == &split_id) || runtimes.contains_key(&split_id)) {
        Some(split_id.clone())
    } else {
        None
    };
    let split_logs = match &split {
        Some(id) => match runtimes.get(id) {
            Some(rt) => serde_json::to_value(process::runtime_logs(rt, split_since, 1200, split_gen)).unwrap_or(Value::Null),
            None => serde_json::to_value(process::empty_logs()).unwrap_or(Value::Null),
        },
        None => Value::Null,
    };
    let split_build_logs = match &split {
        Some(id) => match builds.get(id) {
            Some(_) => serde_json::to_value(process::build_logs_public(core, id, split_build_since, 1200, split_build_gen)).unwrap_or(Value::Null),
            None => serde_json::to_value(process::empty_logs()).unwrap_or(Value::Null),
        },
        None => Value::Null,
    };
    Ok(json!({
        "now": now,
        "statuses": statuses,
        "selected": selected,
        "logs": logs,
        "buildStatuses": build_statuses,
        "buildLogs": build_logs,
        "split": split,
        "splitLogs": split_logs,
        "splitBuildLogs": split_build_logs,
    }))
}

fn handle_projects(core: &Arc<Core>) -> Value {
    let settings = core.settings();
    let root = scan_root(core);
    let (projects, overrides, runtimes, builds) = {
        let data = core.data.lock().unwrap();
        (
            data.projects.values().cloned().collect::<Vec<_>>(),
            data.persisted.overrides.clone(),
            data.runtimes.clone(),
            data.builds.clone(),
        )
    };
    let mut views: Vec<ProjectView> = projects
        .iter()
        .map(|project| {
            view_for(
                project,
                &settings,
                overrides.get(&project.id).unwrap_or(&Overrides::default()),
                false,
            )
        })
        .collect();
    let mut seen: HashSet<String> = views.iter().map(|view| view.id.clone()).collect();
    for (id, runtime) in &runtimes {
        if seen.contains(id) {
            continue;
        }
        if runtime.data.lock().unwrap().alive {
            if let Some(view) = process::orphan_view(runtime) {
                seen.insert(id.clone());
                views.push(view);
            }
        }
    }
    views.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut statuses = serde_json::Map::new();
    let mut build_statuses = serde_json::Map::new();
    for view in &views {
        let status = match runtimes.get(&view.id) {
            Some(runtime) => process::runtime_payload(runtime),
            None => process::idle_status(),
        };
        statuses.insert(view.id.clone(), serde_json::to_value(status).unwrap_or(Value::Null));
        let build = match builds.get(&view.id) {
            Some(build) => process::build_payload(build),
            None => process::idle_build_payload(),
        };
        build_statuses.insert(view.id.clone(), serde_json::to_value(build).unwrap_or(Value::Null));
    }
    json!({
        "root": root,
        "projects": views,
        "statuses": statuses,
        "buildStatuses": build_statuses,
    })
}

fn handle_logs(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let id = require_id(params);
    let kind = if p_str(params, "kind") == "build" { "build" } else { "run" };
    let lines = p_u64(params, "lines").unwrap_or(100).clamp(1, 20000) as usize;
    let since = p_u64(params, "since").unwrap_or(0);
    let gen = p_u64(params, "gen");
    let (exists, runtime, has_build) = {
        let data = core.data.lock().unwrap();
        (
            data.projects.contains_key(&id)
                || data.runtimes.contains_key(&id)
                || data.builds.contains_key(&id),
            data.runtimes.get(&id).cloned(),
            data.builds.contains_key(&id),
        )
    };
    if !exists {
        return Err(err("launchpad/unknown-project", "项目不在当前扫描结果里，请重新扫描"));
    }
    let payload = if kind == "build" {
        if has_build {
            process::build_logs_public(core, &id, since, lines, gen)
        } else {
            process::empty_logs()
        }
    } else {
        match runtime {
            Some(runtime) => process::runtime_logs(&runtime, since, lines, gen),
            None => process::empty_logs(),
        }
    };
    Ok(json!({ "id": id, "kind": kind, "logs": payload }))
}

fn handle_bootstrap(core: &Arc<Core>) -> Value {
    let root = scan_root(core);
    let settings = core.data.lock().unwrap().persisted.settings.clone();
    json!({
        "root": root,
        "workspaces": [],
        "settings": settings,
        "scanned": Value::Null,
        "platform": "macos",
        "dshHome": "",
        "toolchain": Value::Null,
    })
}

fn handle_preview_project(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let id = p_str(params, "id");
    let project = core.data.lock().unwrap().projects.get(&id).cloned()
        .ok_or_else(|| err("launchpad/unknown-project", "项目不在当前扫描结果里，请重新扫描"))?;
    let settings = core.settings();
    let mut overrides = core.overrides(&id);
    if let Some(patch) = params.get("patch") {
        overrides.merge_patch(patch);
    }
    let spec = build_launch_spec(&project, &settings, &overrides);
    let build = build_package_spec(&project, &settings, &overrides);
    Ok(json!({
        "preview": spec.command_line,
        "cwd": spec.cwd,
        "label": spec.label,
        "mode": spec.mode,
        "error": spec.error,
        "warnings": spec.warnings,
        "buildPreview": build.command_line,
        "buildCwd": build.cwd,
        "buildLabel": build.label,
        "buildError": build.error,
    }))
}

fn handle_save_project(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let id = p_str(params, "id");
    let settings = core.settings();
    let (project, overrides) = {
        let mut data = core.data.lock().unwrap();
        let Some(project) = data.projects.get(&id).cloned() else {
            return Err(err("launchpad/unknown-project", "项目不在当前扫描结果里，请重新扫描"));
        };
        let Some(patch) = params.get("patch") else {
            return Err(err("launchpad/bad-request", "缺少项目设置内容"));
        };
        let mut overrides = data.persisted.overrides.get(&id).cloned().unwrap_or_default();
        overrides.merge_patch(patch);
        if overrides.is_empty() {
            data.persisted.overrides.remove(&id);
        } else {
            data.persisted.overrides.insert(id.clone(), overrides.clone());
        }
        core.save_locked(&data);
        (project, overrides)
    };
    let view = view_for(&project, &settings, &overrides, false);
    Ok(json!({ "project": view, "overrides": overrides }))
}

fn handle_save_settings(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let patch = params.get("patch").cloned().unwrap_or(Value::Null);
    if !patch.is_object() {
        return Err(err("launchpad/bad-request", "缺少设置内容"));
    }
    let (settings, root) = {
        let mut data = core.data.lock().unwrap();
        apply_settings_patch(&mut data.persisted.settings, &patch);
        if let Some(root_value) = params.get("root").and_then(|v| v.as_str()) {
            let trimmed = root_value.trim().to_string();
            data.persisted.root = trimmed.clone();
            data.scan_root = trimmed;
        }
        let root = if data.scan_root.trim().is_empty() { data.persisted.root.clone() } else { data.scan_root.clone() };
        core.save_locked(&data);
        (data.persisted.settings.clone(), root)
    };
    Ok(json!({ "settings": settings, "root": root }))
}

fn require_id(params: &Value) -> String {
    p_str(params, "id")
}

pub fn handle(app: &tauri::AppHandle, core: &Arc<Core>, method: &str, params: Value) -> Result<Value, ApiError> {
    match method {
        "bootstrap" => Ok(handle_bootstrap(core)),
        "scan" => handle_scan(core, &params),
        "state" => handle_state(core, &params),
        "projects" => Ok(handle_projects(core)),
        "logs" => handle_logs(core, &params),
        "start" => {
            let id = require_id(&params);
            process::start_project(core, &id)
        }
        "stop" => {
            let id = require_id(&params);
            process::stop_project(core, &id)
        }
        "pause" => {
            let id = require_id(&params);
            process::pause_project(core, &id)
        }
        "resume" => {
            let id = require_id(&params);
            process::resume_project(core, &id)
        }
        "restart" => {
            let id = require_id(&params);
            process::restart_project(core, &id)
        }
        "build" => {
            let id = require_id(&params);
            process::start_build(core, &id)
        }
        "buildAndWait" => {
            let id = require_id(&params);
            process::build_and_wait(core, &id)
            }
        "cancelBuild" => {
            let id = require_id(&params);
            process::cancel_build(core, &id)
        }
        "clearLogs" => {
            let id = require_id(&params);
            process::clear_logs(core, &id)
        }
        "zipArtifact" => {
            let id = require_id(&params);
            let path = p_str(&params, "path");
            process::zip_artifact(core, &id, &path)
        }
        "reveal" => {
            let id = require_id(&params);
            let path = p_str(&params, "path");
            process::reveal_artifact(core, &id, &path)?;
            Ok(json!({ "ok": true }))
        }
        "saveArtifact" => {
            let id = require_id(&params);
            let path = p_str(&params, "path");
            process::save_artifact(app, core, &id, &path)
        }
        "previewProject" => handle_preview_project(core, &params),
        "saveProject" => handle_save_project(core, &params),
        "saveSettings" => handle_save_settings(core, &params),
        "detectTools" => {
            let settings = core.settings();
            let value = detect_tools(&settings.shell);
            Ok(value)
        }
        "cleanOutputs" => handle_clean_outputs(core, &params),
        "toolVersions" => Ok(handle_tool_versions(core)),
        "exportConfig" => Ok(handle_export_config(core)),
        "importConfig" => handle_import_config(core, &params),
        "diagnostics" => Ok(handle_diagnostics(core)),
        other => Err(err("launchpad/unknown-method", format!("未知操作：{}", other))),
    }
}

#[tauri::command]
pub async fn launchpad_call(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let params = params.unwrap_or(Value::Null);
    tauri::async_runtime::spawn_blocking(move || handle(&app, &core, &method, params))
        .await
        .map_err(|error| err("launchpad/internal", format!("后台任务失败：{}", error)))?
}

#[tauri::command]
pub async fn git_status(state: State<'_, AppState>, cwd: String) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    tauri::async_runtime::spawn_blocking(move || git::status(&cwd))
        .await
        .map_err(|error| err("launchpad/internal", format!("Git 状态失败：{}", error)))
}

#[tauri::command]
pub async fn git_history(
    state: State<'_, AppState>,
    cwd: String,
    scope: Option<String>,
    limit: Option<u32>,
) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    let scope = scope.unwrap_or_else(|| "all".to_string());
    let limit = limit.unwrap_or(200) as usize;
    tauri::async_runtime::spawn_blocking(move || git::history(&cwd, &scope, limit))
        .await
        .map_err(|error| err("launchpad/internal", format!("Git 历史失败：{}", error)))
}


#[tauri::command]
pub async fn git_branches(state: State<'_, AppState>, cwd: String) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    tauri::async_runtime::spawn_blocking(move || git::branches(&cwd))
        .await
        .map_err(|error| err("launchpad/internal", format!("Git 分支读取失败：{}", error)))
}

#[tauri::command]
pub async fn git_changes(state: State<'_, AppState>, cwd: String) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    tauri::async_runtime::spawn_blocking(move || git::changes(&cwd))
        .await
        .map_err(|error| err("launchpad/internal", format!("Git 工作区读取失败：{}", error)))
}

#[tauri::command]
pub async fn git_checkout(state: State<'_, AppState>, cwd: String, branch: String) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    tauri::async_runtime::spawn_blocking(move || git::checkout(&cwd, &branch))
        .await
        .map_err(|error| err("launchpad/internal", format!("切换分支失败：{}", error)))
}

#[tauri::command]
pub async fn git_run(state: State<'_, AppState>, cwd: String, action: String) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    tauri::async_runtime::spawn_blocking(move || git::action(&cwd, &action))
        .await
        .map_err(|error| err("launchpad/internal", format!("Git 操作失败：{}", error)))
}

#[tauri::command]
pub async fn git_show(state: State<'_, AppState>, cwd: String, sha: String) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    let cwd = if cwd.trim().is_empty() { scan_root(&core) } else { cwd };
    tauri::async_runtime::spawn_blocking(move || git::show(&cwd, &sha))
        .await
        .map_err(|error| err("launchpad/internal", format!("读取提交详情失败：{}", error)))
}

#[tauri::command]
pub async fn port_info(port: u16) -> Result<Value, ApiError> {
    tauri::async_runtime::spawn_blocking(move || port::port_info(port))
        .await
        .map_err(|error| err("launchpad/internal", format!("端口检测失败：{}", error)))
}

#[tauri::command]
pub async fn kill_port(state: State<'_, AppState>, port: u16) -> Result<Value, ApiError> {
    let core = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || port::kill_port(&core, port))
        .await
        .map_err(|error| err("launchpad/internal", format!("结束端口进程失败：{}", error)))
}

#[tauri::command]
pub async fn pick_directory(app: tauri::AppHandle) -> Result<Option<String>, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("选择扫描根目录")
        .pick_folder(move |folder| {
            let _ = tx.send(folder);
        });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|error| err("launchpad/dialog-failed", format!("选择目录失败：{}", error)))?;
    Ok(picked.and_then(|file_path| file_path.into_path().ok()).map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn open_external(url: String) -> Result<(), ApiError> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(err("launchpad/bad-url", "只允许打开 http(s) 链接"));
    }
    std::process::Command::new("open")
        .arg(&url)
        .spawn()
        .map_err(|error| err("launchpad/open-failed", format!("无法打开链接：{}", error)))?;
    Ok(())
}


fn handle_clean_outputs(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let id = p_str(params, "id");
    let dir = {
        let data = core.data.lock().unwrap();
        data.projects
            .get(&id)
            .map(|project| project.dir.clone())
            .ok_or_else(|| err("launchpad/unknown-project", "项目不在当前扫描结果里，请重新扫描"))?
    };
    let base = Path::new(&dir);
    let mut removed = Vec::new();
    for name in ["dist", "target", "build"] {
        let candidate = base.join(name);
        if candidate.is_dir() {
            std::fs::remove_dir_all(&candidate).map_err(|error| {
                err("launchpad/clean-failed", format!("删除 {} 失败：{}", name, error))
            })?;
            removed.push(name.to_string());
        }
    }
    let build = {
        core.data
            .lock()
            .unwrap()
            .builds
            .get(&id)
            .cloned()
    };
    if let Some(build) = build {
        let mut data = build.data.lock().unwrap();
        if !data.alive {
            data.artifacts.clear();
            data.status = "idle".to_string();
        }
    }
    Ok(json!({ "ok": true, "removed": removed }))
}

fn handle_export_config(core: &Arc<Core>) -> Value {
    let data = core.data.lock().unwrap();
    json!({ "ok": true, "config": data.persisted.clone() })
}

fn handle_import_config(core: &Arc<Core>, params: &Value) -> Result<Value, ApiError> {
    let config = params
        .get("config")
        .cloned()
        .ok_or_else(|| err("launchpad/bad-request", "缺少配置内容"))?;
    let mut persisted: crate::model::Persisted = serde_json::from_value(config)
        .map_err(|error| err("launchpad/bad-config", format!("配置格式不正确：{}", error)))?;
    persisted.version = 1;
    persisted.settings.normalize();
    if persisted.root.trim().is_empty() {
        return Err(err("launchpad/bad-config", "配置里缺少扫描根目录"));
    }
    let root = persisted.root.clone();
    let settings = persisted.settings.clone();
    {
        let mut data = core.data.lock().unwrap();
        data.persisted = persisted;
        data.scan_root = root.clone();
        core.save_locked(&data);
    }
    Ok(json!({ "ok": true, "root": root, "settings": settings }))
}

fn run_tool_version(program: &str, args: &[&str]) -> Value {
    let output = match std::process::Command::new(program)
        .args(args)
        .env("NO_COLOR", "1")
        .output()
    {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error.to_string(), "version": "" }),
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let text = if stdout.trim().is_empty() { stderr } else { stdout };
    let first = text
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_string();
    let version: String = first.chars().take(180).collect();
    json!({ "ok": output.status.success(), "version": version })
}

fn handle_tool_versions(core: &Arc<Core>) -> Value {
    let settings = core.settings();
    let detected = crate::command::detect_tools(&settings.shell);
    let tools = detected.get("tools").cloned().unwrap_or(json!({}));
    let detected_path = |key: &str| {
        tools
            .get(key)
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string()
    };
    let pick = |configured: &str, key: &str, fallback: &str| -> String {
        let value = configured.trim();
        if !value.is_empty() {
            let path = Path::new(value);
            if path.is_file() {
                return value.to_string();
            }
            if path.is_dir() {
                let candidate = path.join("bin").join(fallback);
                if candidate.is_file() {
                    return candidate.to_string_lossy().to_string();
                }
            }
        }
        let found = detected_path(key);
        if !found.is_empty() {
            found
        } else {
            fallback.to_string()
        }
    };
    let java = pick(&settings.java_path, "java", "java");
    let mvn = pick(&settings.mvn_path, "mvn", "mvn");
    let node = pick("", "node", "node");
    let npm = pick(&settings.npm_path, "npm", "npm");
    let pnpm = pick(&settings.pnpm_path, "pnpm", "pnpm");
    let yarn = pick(&settings.yarn_path, "yarn", "yarn");
    let mut rows: Vec<Value> = Vec::new();
    for (name, path, args) in [
        ("Java", java.as_str(), vec!["-version"]),
        ("Maven", mvn.as_str(), vec!["-v"]),
        ("Node", node.as_str(), vec!["-v"]),
        ("npm", npm.as_str(), vec!["-v"]),
        ("pnpm", pnpm.as_str(), vec!["-v"]),
        ("yarn", yarn.as_str(), vec!["-v"]),
    ] {
        let check = run_tool_version(path, &args);
        rows.push(json!({
            "name": name,
            "path": path,
            "ok": check.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
            "version": check.get("version").cloned().unwrap_or(json!("")),
            "error": check.get("error").cloned().unwrap_or(Value::Null),
        }));
    }
    json!({
        "ok": true,
        "shell": detected.get("shell").cloned().unwrap_or(json!("")),
        "tools": rows,
    })
}

fn handle_diagnostics(core: &Arc<Core>) -> Value {
    let (project_ids, runtimes, builds, root, settings, count) = {
        let data = core.data.lock().unwrap();
        (
            data.projects.keys().cloned().collect::<Vec<String>>(),
            data.runtimes.clone(),
            data.builds.clone(),
            data.persisted.root.clone(),
            data.persisted.settings.clone(),
            data.projects.len(),
        )
    };
    let mut statuses = serde_json::Map::new();
    for id in &project_ids {
        let value = match runtimes.get(id) {
            Some(rt) => {
                let d = rt.data.lock().unwrap();
                json!({ "status": d.status, "alive": d.alive, "pid": d.pid, "port": d.port, "exitCode": d.exit_code })
            }
            None => json!({ "status": "idle", "alive": false }),
        };
        statuses.insert(id.clone(), value);
    }
    let mut build_ids: Vec<String> = builds.keys().cloned().collect();
    build_ids.sort();
    json!({
        "ok": true,
        "generatedAt": scanner::now_ms(),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "root": root,
        "settings": settings,
        "projectCount": count,
        "statuses": statuses,
        "buildProjects": build_ids,
        "toolchain": handle_tool_versions(core),
    })
}

#[allow(dead_code)]
fn wait_shutdown() {
    let _ = Duration::from_millis(1);
}
