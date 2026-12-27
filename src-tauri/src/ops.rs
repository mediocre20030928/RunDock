//! High-level operations shared by the CLI and the MCP server.

use crate::control::{Client, RpcError};
use serde_json::{json, Value};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct OpError {
    pub code: String,
    pub message: String,
}

impl OpError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

impl From<RpcError> for OpError {
    fn from(error: RpcError) -> Self {
        Self { code: error.code, message: error.message }
    }
}

impl std::fmt::Display for OpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

pub type OpResult = Result<Value, OpError>;

fn rpc(client: &Client, method: &str, params: Value) -> Result<Value, OpError> {
    client.rpc(method, params).map_err(OpError::from)
}

fn rpc_timeout(client: &Client, method: &str, params: Value, timeout: Duration) -> Result<Value, OpError> {
    client.rpc_timeout(method, params, timeout).map_err(OpError::from)
}

pub fn snapshot(client: &Client, refresh: bool) -> OpResult {
    if refresh {
        rpc_timeout(client, "scan", json!({}), Duration::from_secs(180))?;
    }
    let mut snap = rpc(client, "projects", json!({}))?;
    let empty = snap
        .get("projects")
        .and_then(Value::as_array)
        .map(|projects| projects.is_empty())
        .unwrap_or(true);
    if empty && !refresh {
        // A freshly launched app may not have finished its initial scan yet.
        rpc_timeout(client, "scan", json!({}), Duration::from_secs(180))?;
        snap = rpc(client, "projects", json!({}))?;
    }
    Ok(snap)
}

pub fn scan(client: &Client, root: Option<&str>) -> OpResult {
    let mut params = json!({});
    if let Some(root) = root {
        params["root"] = json!(root);
    }
    let scanned = rpc_timeout(client, "scan", params, Duration::from_secs(180))?;
    let mut snap = rpc(client, "projects", json!({}))?;
    for key in ["root", "scannedAt", "truncated", "durationMs"] {
        if let Some(value) = scanned.get(key) {
            snap[key] = value.clone();
        }
    }
    Ok(snap)
}

fn project_id(project: &Value) -> Result<String, OpError> {
    project
        .get("id")
        .and_then(Value::as_str)
        .map(|value| value.to_string())
        .ok_or_else(|| OpError::new("launchpad/bad-project", "project record has no id"))
}

pub fn project_summary(project: &Value) -> Value {
    json!({
        "id": project.get("id").cloned().unwrap_or(Value::Null),
        "name": project.get("name").cloned().unwrap_or(Value::Null),
        "kind": project.get("kind").cloned().unwrap_or(Value::Null),
        "dir": project.get("dir").cloned().unwrap_or(Value::Null),
        "rel": project.get("rel").cloned().unwrap_or(Value::Null),
        "mode": project.get("mode").cloned().unwrap_or(Value::Null),
    })
}

pub fn find_project<'a>(snap: &'a Value, query: &str) -> Result<&'a Value, OpError> {
    let query = query.trim();
    if query.is_empty() {
        return Err(OpError::new("usage", "project name or id is required"));
    }
    let projects: &[Value] = snap
        .get("projects")
        .and_then(Value::as_array)
        .map(|items| items.as_slice())
        .unwrap_or(&[]);
    let exact_id: Vec<&Value> = projects
        .iter()
        .filter(|p| p.get("id").and_then(Value::as_str) == Some(query))
        .collect();
    if exact_id.len() == 1 {
        return Ok(exact_id[0]);
    }
    let exact_name: Vec<&Value> = projects
        .iter()
        .filter(|p| p.get("name").and_then(Value::as_str) == Some(query))
        .collect();
    if exact_name.len() == 1 {
        return Ok(exact_name[0]);
    }
    let lower = query.to_lowercase();
    let ci_name: Vec<&Value> = projects
        .iter()
        .filter(|p| {
            p.get("name")
                .and_then(Value::as_str)
                .map(|name| name.to_lowercase() == lower)
                .unwrap_or(false)
        })
        .collect();
    if ci_name.len() == 1 {
        return Ok(ci_name[0]);
    }
    let matches: Vec<&Value> = if exact_name.len() > 1 { exact_name } else { ci_name };
    if matches.len() > 1 {
        let ids: Vec<String> = matches
            .iter()
            .filter_map(|p| p.get("id").and_then(Value::as_str).map(|s| s.to_string()))
            .collect();
        return Err(OpError::new(
            "project-ambiguous",
            format!("project '{}' is ambiguous; pass one of these ids: {}", query, ids.join(", ")),
        ));
    }
    let names: Vec<String> = projects
        .iter()
        .filter_map(|project| {
            let name = project.get("name").and_then(Value::as_str)?;
            let id = project.get("id").and_then(Value::as_str)?;
            Some(format!("{} ({})", name, id))
        })
        .take(30)
        .collect();
    let available = if names.is_empty() { "no projects are currently scanned".to_string() } else { format!("available projects: {}", names.join(", ")) };
    Err(OpError::new(
        "project-not-found",
        format!("project '{}' not found; {}", query, available),
    ))
}

pub fn resolve_project(client: &Client, query: &str) -> Result<(Value, Value), OpError> {
    let snap = snapshot(client, false)?;
    let found = find_project(&snap, query).ok().cloned();
    if let Some(project) = found {
        return Ok((snap, project));
    }
    // The workspace may have changed since the last scan (common while an AI
    // agent is creating projects); rescan once before giving up.
    let snap = scan(client, None)?;
    let project = find_project(&snap, query)?.clone();
    Ok((snap, project))
}

pub fn status_for(snap: &Value, id: &str) -> Value {
    snap.get("statuses")
        .and_then(|statuses| statuses.get(id))
        .cloned()
        .unwrap_or_else(|| json!({ "status": "idle" }))
}

pub fn build_status_for(snap: &Value, id: &str) -> Value {
    snap.get("buildStatuses")
        .and_then(|statuses| statuses.get(id))
        .cloned()
        .unwrap_or_else(|| json!({ "status": "idle" }))
}

pub fn wait_running(client: &Client, id: &str, timeout: Duration) -> Result<Value, OpError> {
    let started = Instant::now();
    loop {
        let snap = rpc(client, "projects", json!({}))?;
        let status = status_for(&snap, id);
        let state = status.get("status").and_then(Value::as_str).unwrap_or("idle").to_string();
        let project = snap
            .get("projects")
            .and_then(Value::as_array)
            .and_then(|projects| projects.iter().find(|p| p.get("id").and_then(Value::as_str) == Some(id)))
            .cloned()
            .unwrap_or(Value::Null);
        let elapsed_ms = started.elapsed().as_millis() as u64;
        let mut result = json!({
            "project": project,
            "status": status,
            "state": state,
            "failed": false,
            "timed_out": false,
            "elapsed_ms": elapsed_ms,
        });
        if state == "running" {
            return Ok(result);
        }
        if matches!(state.as_str(), "crashed" | "exited" | "stopped" | "paused") {
            result["failed"] = json!(true);
            return Ok(result);
        }
        if Instant::now() >= started + timeout {
            result["timed_out"] = json!(true);
            return Ok(result);
        }
        thread::sleep(Duration::from_millis(250));
    }
}

fn action_with_wait(client: &Client, method: &str, query: &str, wait_secs: f64, timeout: Duration) -> OpResult {
    let (_snap, project) = resolve_project(client, query)?;
    let id = project_id(&project)?;
    let response = rpc(client, method, json!({ "id": id }))?;
    let mut out = json!({
        "project": project_summary(&project),
        "start": if method == "start" || method == "restart" { response.clone() } else { Value::Null },
        "status": response.get("state").cloned().unwrap_or(Value::Null),
        "failed": false,
        "timed_out": false,
    });
    if wait_secs > 0.0 {
        let waited = wait_running(client, &id, timeout)?;
        out["project"] = waited.get("project").cloned().unwrap_or_else(|| project_summary(&project));
        out["status"] = waited.get("status").cloned().unwrap_or(Value::Null);
        out["failed"] = waited.get("failed").cloned().unwrap_or(json!(false));
        out["timed_out"] = waited.get("timed_out").cloned().unwrap_or(json!(false));
        out["elapsed_ms"] = waited.get("elapsed_ms").cloned().unwrap_or(json!(0));
    }
    Ok(out)
}

pub fn start(client: &Client, query: &str, wait_secs: f64) -> OpResult {
    let timeout = Duration::from_secs_f64(wait_secs.clamp(0.0, 1800.0));
    action_with_wait(client, "start", query, wait_secs, timeout)
}

pub fn restart(client: &Client, query: &str, wait_secs: f64) -> OpResult {
    let timeout = Duration::from_secs_f64(wait_secs.clamp(0.0, 1800.0));
    action_with_wait(client, "restart", query, wait_secs, timeout)
}

pub fn stop(client: &Client, query: Option<&str>) -> OpResult {
    if let Some(query) = query {
        let (_snap, project) = resolve_project(client, query)?;
        let id = project_id(&project)?;
        let response = rpc(client, "stop", json!({ "id": id }))?;
        return Ok(json!({
            "project": project_summary(&project),
            "state": response.get("state").cloned().unwrap_or(Value::Null),
            "stopped": true,
            "results": [],
            "errors": [],
        }));
    }
    let snap = snapshot(client, false)?;
    let projects = snap.get("projects").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut results = Vec::new();
    let mut errors = Vec::new();
    for project in projects {
        let id = project_id(&project)?;
        let state = status_for(&snap, &id)
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("idle")
            .to_string();
        if !matches!(state.as_str(), "starting" | "running" | "paused" | "stopping") {
            continue;
        }
        match rpc(client, "stop", json!({ "id": id })) {
            Ok(response) => results.push(json!({
                "project": project_summary(&project),
                "state": response.get("state").cloned().unwrap_or(Value::Null),
            })),
            Err(error) => errors.push(json!({
                "project": project_summary(&project),
                "error": { "code": error.code, "message": error.message },
            })),
        }
    }
    Ok(json!({
        "stopped": results,
        "errors": errors,
        "count": results.len(),
    }))
}

pub fn pause_or_resume(client: &Client, method: &str, query: &str) -> OpResult {
    let (_snap, project) = resolve_project(client, query)?;
    let id = project_id(&project)?;
    let response = rpc(client, method, json!({ "id": id }))?;
    Ok(json!({
        "project": project_summary(&project),
        "state": response.get("state").cloned().unwrap_or(Value::Null),
        "status": response.get("status").cloned().unwrap_or(Value::Null),
    }))
}

pub fn build(client: &Client, query: &str, wait: bool) -> OpResult {
    let (_snap, project) = resolve_project(client, query)?;
    let id = project_id(&project)?;
    if !wait {
        let response = rpc(client, "build", json!({ "id": id }))?;
        return Ok(json!({
            "project": project_summary(&project),
            "build": response.get("build").cloned().unwrap_or(Value::Null),
            "status": "building",
            "ok": true,
            "waited": false,
        }));
    }
    let response = rpc_timeout(client, "buildAndWait", json!({ "id": id }), Duration::from_secs(35 * 60))?;
    let build = response.get("build").cloned().unwrap_or(Value::Null);
    let status = build.get("status").and_then(Value::as_str).unwrap_or("").to_string();
    Ok(json!({
        "project": project_summary(&project),
        "build": build,
        "status": status.clone(),
        "ok": status == "success",
        "waited": true,
    }))
}

pub fn logs(
    client: &Client,
    query: &str,
    kind: &str,
    lines: usize,
    since: Option<u64>,
    gen: Option<u64>,
) -> OpResult {
    let (_snap, project) = resolve_project(client, query)?;
    let id = project_id(&project)?;
    let kind = if kind == "build" { "build" } else { "run" };
    let mut params = json!({
        "id": id,
        "kind": kind,
        "lines": lines.clamp(1, 20000),
    });
    if let Some(since) = since {
        params["since"] = json!(since);
    }
    if let Some(gen) = gen {
        params["gen"] = json!(gen);
    }
    let response = rpc(client, "logs", params)?;
    Ok(json!({
        "project": project_summary(&project),
        "kind": kind,
        "logs": response.get("logs").cloned().unwrap_or(Value::Null),
    }))
}

pub fn projects(client: &Client, refresh: bool) -> OpResult {
    snapshot(client, refresh)
}

pub fn status(client: &Client, query: Option<&str>, refresh: bool) -> OpResult {
    if let Some(query) = query {
        let (snap, project) = resolve_project(client, query)?;
        let id = project_id(&project)?;
        return Ok(json!({
            "root": snap.get("root").cloned().unwrap_or(Value::Null),
            "project": project.clone(),
            "status": status_for(&snap, &id),
            "build": build_status_for(&snap, &id),
        }));
    }
    snapshot(client, refresh)
}
