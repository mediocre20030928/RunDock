//! Minimal MCP (Model Context Protocol) stdio server exposing RunDock to AI agents.
//! Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout (MCP stdio).

use crate::control::Client;
use crate::ops::{self, OpError};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

pub fn serve() -> i32 {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(request) => handle_message(&request),
            Err(_) => Some(json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32700, "message": "Parse error" }
            })),
        };
        if let Some(response) = response {
            let text = serde_json::to_string(&response).unwrap_or_else(|_| {
                "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32603,\"message\":\"Internal error\"}}".to_string()
            });
            if writeln!(stdout, "{}", text).is_err() || stdout.flush().is_err() {
                break;
            }
        }
    }
    0
}

fn handle_message(request: &Value) -> Option<Value> {
    let id = request.get("id").cloned();
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    // Notifications (no id) never receive a response.
    let Some(id) = id else { return None };
    let outcome: Result<Value, (i64, String)> = match method {
        "initialize" => Ok(initialize_result(request)),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => Ok(call_tool(request.get("params").cloned().unwrap_or(Value::Null))),
        "resources/list" => Ok(json!({ "resources": [] })),
        "prompts/list" => Ok(json!({ "prompts": [] })),
        other => Err((-32601, format!("Method not found: {}", other))),
    };
    match outcome {
        Ok(result) => Some(json!({ "jsonrpc": "2.0", "id": id, "result": result })),
        Err((code, message)) => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": message }
        })),
    }
}

fn initialize_result(request: &Value) -> Value {
    let requested = request
        .get("params")
        .and_then(|params| params.get("protocolVersion"))
        .and_then(Value::as_str)
        .unwrap_or("2024-11-05");
    let version = if PROTOCOL_VERSIONS.contains(&requested) { requested } else { "2024-11-05" };
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": { "listChanged": false } },
        "serverInfo": { "name": "rundock", "version": env!("CARGO_PKG_VERSION") },
        "instructions": "RunDock is a local project runner for AI coding workflows. Call rundock_projects first to discover projects by name/id and their status. RunDock is launched automatically when a tool needs it. Use rundock_start/rundock_restart with wait_seconds (default 30) to wait until a project is running, rundock_logs to read recent run or build logs, rundock_build to wait for a build and list artifacts, and rundock_stop to stop one project or all running projects. Project arguments accept either the project id or its name."
    })
}

fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "rundock_projects",
            "description": "List scanned RunDock projects with run/build status, ports, PIDs, directories and commands. Starts RunDock automatically if needed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "refresh": { "type": "boolean", "description": "Rescan the workspace before listing (default false)." }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_scan",
            "description": "Rescan the RunDock workspace, optionally switching to a different absolute root directory, and return projects with status.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root": { "type": "string", "description": "Optional absolute workspace root to scan and remember." }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_status",
            "description": "Get workspace status or one project's run and build status (status, ready, pid, port, urls, uptime, hint, error).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "description": "Project id or name; omit for all projects." }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_start",
            "description": "Start a project. By default waits up to 30 seconds until it is running; returns status, port, pid and urls. Call rundock_build first for backends whose jar is missing.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "description": "Project id or name." },
                    "wait_seconds": { "type": "number", "minimum": 0, "maximum": 1800, "default": 30, "description": "Seconds to wait for status 'running'; 0 returns immediately after spawning." }
                },
                "required": ["project"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_stop",
            "description": "Stop one project, or all running projects when project is omitted. Waits for graceful SIGTERM and escalates to SIGKILL when needed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "description": "Project id or name. Omit to stop every running project." }
                },
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_restart",
            "description": "Restart a project (stop + start). By default waits up to 30 seconds until running.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "description": "Project id or name." },
                    "wait_seconds": { "type": "number", "minimum": 0, "maximum": 1800, "default": 30, "description": "Seconds to wait for status 'running'; 0 returns immediately." }
                },
                "required": ["project"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_pause",
            "description": "Pause a running project's process group (SIGSTOP).",
            "inputSchema": {
                "type": "object",
                "properties": { "project": { "type": "string", "description": "Project id or name." } },
                "required": ["project"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_resume",
            "description": "Resume a paused project's process group (SIGCONT).",
            "inputSchema": {
                "type": "object",
                "properties": { "project": { "type": "string", "description": "Project id or name." } },
                "required": ["project"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_build",
            "description": "Build a project. By default waits for completion (up to 30 minutes) and returns build status, log line count and artifacts. Set wait=false to start and return immediately.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "description": "Project id or name." },
                    "wait": { "type": "boolean", "default": true, "description": "Wait for the build to finish (default true)." }
                },
                "required": ["project"],
                "additionalProperties": false
            }
        }),
        json!({
            "name": "rundock_logs",
            "description": "Read recent run or build logs for a project. Use the returned seq/gen with 'since' and 'gen' to fetch only newer lines (long polling is not implemented; call again).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "description": "Project id or name." },
                    "kind": { "type": "string", "enum": ["run", "build"], "default": "run", "description": "Log stream to read." },
                    "lines": { "type": "integer", "minimum": 1, "maximum": 20000, "default": 100, "description": "Maximum number of trailing log lines." },
                    "since": { "type": "integer", "minimum": 0, "description": "Only return lines with sequence greater than this value." },
                    "gen": { "type": "integer", "minimum": 0, "description": "Generation from a previous logs response; if it changed, all retained lines are returned." }
                },
                "required": ["project"],
                "additionalProperties": false
            }
        }),
    ]
}

fn call_tool(params: Value) -> Value {
    let name = params.get("name").and_then(Value::as_str).unwrap_or("");
    let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
    let outcome: Result<(Value, bool), OpError> = (|| {
        match name {
            "rundock_projects" => {
                let refresh = arg_bool(&args, "refresh")?.unwrap_or(false);
                let value = with_client(|client| ops::projects(client, refresh))?;
                Ok((value, false))
            }
            "rundock_scan" => {
                let root = arg_opt_str(&args, "root")?;
                let value = with_client(|client| ops::scan(client, root.as_deref()))?;
                Ok((value, false))
            }
            "rundock_status" => {
                let project = arg_opt_str(&args, "project")?;
                let value = with_client(|client| ops::status(client, project.as_deref(), false))?;
                Ok((value, false))
            }
            "rundock_start" => {
                let project = arg_string(&args, "project")?;
                let wait = arg_f64(&args, "wait_seconds")?.unwrap_or(30.0);
                if !(0.0..=1800.0).contains(&wait) {
                    return Err(OpError::new("invalid-arguments", "wait_seconds must be between 0 and 1800"));
                }
                let value = with_client(|client| ops::start(client, &project, wait))?;
                let error = value.get("failed").and_then(Value::as_bool).unwrap_or(false)
                    || value.get("timed_out").and_then(Value::as_bool).unwrap_or(false);
                Ok((value, error))
            }
            "rundock_restart" => {
                let project = arg_string(&args, "project")?;
                let wait = arg_f64(&args, "wait_seconds")?.unwrap_or(30.0);
                if !(0.0..=1800.0).contains(&wait) {
                    return Err(OpError::new("invalid-arguments", "wait_seconds must be between 0 and 1800"));
                }
                let value = with_client(|client| ops::restart(client, &project, wait))?;
                let error = value.get("failed").and_then(Value::as_bool).unwrap_or(false)
                    || value.get("timed_out").and_then(Value::as_bool).unwrap_or(false);
                Ok((value, error))
            }
            "rundock_stop" => {
                let project = arg_opt_str(&args, "project")?;
                let value = with_client(|client| ops::stop(client, project.as_deref()))?;
                let error = value.get("errors").and_then(Value::as_array).map(|a| !a.is_empty()).unwrap_or(false);
                Ok((value, error))
            }
            "rundock_pause" => {
                let project = arg_string(&args, "project")?;
                let value = with_client(|client| ops::pause_or_resume(client, "pause", &project))?;
                Ok((value, false))
            }
            "rundock_resume" => {
                let project = arg_string(&args, "project")?;
                let value = with_client(|client| ops::pause_or_resume(client, "resume", &project))?;
                Ok((value, false))
            }
            "rundock_build" => {
                let project = arg_string(&args, "project")?;
                let wait = arg_bool(&args, "wait")?.unwrap_or(true);
                let value = with_client(|client| ops::build(client, &project, wait))?;
                let error = value.get("ok").and_then(Value::as_bool) == Some(false);
                Ok((value, error))
            }
            "rundock_logs" => {
                let project = arg_string(&args, "project")?;
                let kind = arg_opt_str(&args, "kind")?.unwrap_or_else(|| "run".to_string());
                if kind != "run" && kind != "build" {
                    return Err(OpError::new("invalid-arguments", "kind must be 'run' or 'build'"));
                }
                let lines = arg_u64(&args, "lines")?.unwrap_or(100).clamp(1, 20000) as usize;
                let since = arg_u64(&args, "since")?;
                let gen = arg_u64(&args, "gen")?;
                let value = with_client(|client| ops::logs(client, &project, &kind, lines, since, gen))?;
                Ok((value, false))
            }
            other => Err(OpError::new("unknown-tool", format!("unknown tool: {}", other))),
        }
    })();
    match outcome {
        Ok((value, is_error)) => tool_result(value, is_error),
        Err(error) => tool_result(
            json!({ "error": { "code": error.code, "message": error.message } }),
            true,
        ),
    }
}

fn with_client<T>(f: impl FnOnce(&Client) -> Result<T, OpError>) -> Result<T, OpError> {
    let client = Client::connect_or_launch().map_err(|error| OpError::new("control-unavailable", error))?;
    f(&client)
}

fn tool_result(value: Value, is_error: bool) -> Value {
    let text = serde_json::to_string_pretty(&value).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [ { "type": "text", "text": text } ],
        "isError": is_error
    })
}

fn arg_string(args: &Value, key: &str) -> Result<String, OpError> {
    match args.get(key) {
        Some(Value::String(value)) if !value.trim().is_empty() => Ok(value.clone()),
        _ => Err(OpError::new(
            "invalid-arguments",
            format!("missing required string argument '{}'", key),
        )),
    }
}

fn arg_opt_str(args: &Value, key: &str) -> Result<Option<String>, OpError> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) if !value.trim().is_empty() => Ok(Some(value.clone())),
        Some(Value::String(_)) => Err(OpError::new("invalid-arguments", format!("argument '{}' must not be empty", key))),
        Some(_) => Err(OpError::new("invalid-arguments", format!("argument '{}' must be a string", key))),
    }
}

fn arg_bool(args: &Value, key: &str) -> Result<Option<bool>, OpError> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(value)) => Ok(Some(*value)),
        Some(_) => Err(OpError::new("invalid-arguments", format!("argument '{}' must be a boolean", key))),
    }
}

fn arg_f64(args: &Value, key: &str) -> Result<Option<f64>, OpError> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) if value.is_number() => value
            .as_f64()
            .map(Some)
            .ok_or_else(|| OpError::new("invalid-arguments", format!("argument '{}' must be a number", key))),
        Some(_) => Err(OpError::new("invalid-arguments", format!("argument '{}' must be a number", key))),
    }
}

fn arg_u64(args: &Value, key: &str) -> Result<Option<u64>, OpError> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_u64()
            .map(Some)
            .ok_or_else(|| OpError::new("invalid-arguments", format!("argument '{}' must be a non-negative integer", key))),
    }
}
