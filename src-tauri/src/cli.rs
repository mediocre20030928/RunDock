//! Command-line interface for RunDock (`launchpad <command>` / `rundock <command>`).

use crate::control::Client;
use crate::mcp;
use crate::ops::{self, OpError};
use serde_json::{json, Value};

pub fn maybe_run() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let first = args.first()?.as_str();
    let known = matches!(
        first,
        "mcp"
            | "start"
            | "stop"
            | "restart"
            | "pause"
            | "resume"
            | "status"
            | "logs"
            | "log"
            | "build"
            | "projects"
            | "list"
            | "ps"
            | "scan"
            | "help"
            | "version"
            | "--help"
            | "-h"
            | "--version"
            | "-V"
    );
    if !known {
        return None;
    }
    Some(run(&args))
}

pub fn run(args: &[String]) -> i32 {
    let mut json_mode = false;
    let mut rest: Vec<&str> = Vec::new();
    for arg in args {
        if arg == "--json" {
            json_mode = true;
        } else {
            rest.push(arg.as_str());
        }
    }
    let command = rest.first().copied().unwrap_or("help");
    let tail = if rest.len() > 1 { &rest[1..] } else { &[] };
    match command {
        "help" | "--help" | "-h" => {
            print_help();
            0
        }
        "version" | "--version" | "-V" => {
            println!("rundock {}", env!("CARGO_PKG_VERSION"));
            0
        }
        "mcp" => {
            if !tail.is_empty() {
                return usage_error("mcp takes no arguments", json_mode);
            }
            mcp::serve()
        }
        "projects" | "list" | "ps" => cmd_projects(tail, json_mode),
        "status" => cmd_status(tail, json_mode),
        "scan" => cmd_scan(tail, json_mode),
        "start" => cmd_start(tail, json_mode, false),
        "restart" => cmd_start(tail, json_mode, true),
        "stop" => cmd_stop(tail, json_mode),
        "pause" => cmd_pause_resume(tail, json_mode, "pause"),
        "resume" => cmd_pause_resume(tail, json_mode, "resume"),
        "build" => cmd_build(tail, json_mode),
        "logs" | "log" => cmd_logs(tail, json_mode),
        other => usage_error(&format!("unknown command '{}'; run 'rundock help'", other), json_mode),
    }
}

fn connect() -> Result<Client, OpError> {
    Client::connect_or_launch().map_err(|error| OpError::new("control-unavailable", error))
}

fn emit_error(error: OpError, json_mode: bool) -> i32 {
    if json_mode {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "ok": false,
                "error": { "code": error.code, "message": error.message }
            }))
            .unwrap_or_default()
        );
    } else {
        eprintln!("error: {}", error.message);
    }
    if error.code == "usage" { 2 } else { 1 }
}

fn usage_error(message: &str, json_mode: bool) -> i32 {
    emit_error(OpError::new("usage", message), json_mode)
}

fn print_json(value: &Value) {
    println!("{}", serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string()));
}

fn require_project<'a>(args: &'a [&'a str], command: &str, json_mode: bool) -> Result<&'a str, i32> {
    match args {
        [project] if !project.starts_with('-') => Ok(project),
        [] => Err(usage_error(&format!("{} requires a project name or id", command), json_mode)),
        _ => Err(usage_error(&format!("usage: rundock {} <project>", command), json_mode)),
    }
}

fn cmd_projects(args: &[&str], json_mode: bool) -> i32 {
    let mut refresh = false;
    for arg in args {
        match *arg {
            "--refresh" => refresh = true,
            other => return usage_error(&format!("unknown option '{}' for projects", other), json_mode),
        }
    }
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    match ops::projects(&client, refresh) {
        Ok(value) => {
            if json_mode {
                print_json(&value);
            } else {
                print_projects_table(&value);
            }
            0
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn cmd_scan(args: &[&str], json_mode: bool) -> i32 {
    let mut root: Option<&str> = None;
    for arg in args {
        if arg.starts_with('-') {
            return usage_error(&format!("unknown option '{}' for scan", arg), json_mode);
        }
        if root.is_some() {
            return usage_error("usage: rundock scan [root]", json_mode);
        }
        root = Some(arg);
    }
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    match ops::scan(&client, root) {
        Ok(value) => {
            if json_mode {
                print_json(&value);
            } else {
                let count = value.get("projects").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
                let root = value.get("root").and_then(Value::as_str).unwrap_or("?");
                println!("Scanned {} ({} project{})", root, count, if count == 1 { "" } else { "s" });
                print_projects_table(&value);
            }
            0
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn cmd_status(args: &[&str], json_mode: bool) -> i32 {
    let mut refresh = false;
    let mut project: Option<&str> = None;
    for arg in args {
        if *arg == "--refresh" {
            refresh = true;
        } else if arg.starts_with('-') {
            return usage_error(&format!("unknown option '{}' for status", arg), json_mode);
        } else if project.is_none() {
            project = Some(arg);
        } else {
            return usage_error("usage: rundock status [project]", json_mode);
        }
    }
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    let result = match project {
        Some(query) => {
            if refresh {
                if let Err(error) = ops::scan(&client, None) {
                    return emit_error(error, json_mode);
                }
            }
            ops::status(&client, Some(query), false)
        }
        None => ops::status(&client, None, refresh),
    };
    match result {
        Ok(value) => {
            if json_mode {
                print_json(&value);
            } else if project.is_some() {
                print_project_status(&value);
            } else {
                print_projects_table(&value);
            }
            0
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn cmd_start(args: &[&str], json_mode: bool, restart: bool) -> i32 {
    let command = if restart { "restart" } else { "start" };
    let mut project: Option<&str> = None;
    let mut wait: Option<f64> = None;
    let mut index = 0;
    while index < args.len() {
        let arg = args[index];
        if arg == "--wait" {
            let mut seconds = 30.0;
            if let Some(next) = args.get(index + 1) {
                if let Ok(parsed) = next.parse::<f64>() {
                    seconds = parsed;
                    index += 1;
                }
            }
            wait = Some(seconds);
        } else if let Some(value) = arg.strip_prefix("--wait=") {
            match value.parse::<f64>() {
                Ok(seconds) => wait = Some(seconds),
                Err(_) => return usage_error("--wait expects a number of seconds", json_mode),
            }
        } else if arg.starts_with('-') {
            return usage_error(&format!("unknown option '{}' for {}", arg, command), json_mode);
        } else if project.is_none() {
            project = Some(arg);
        } else {
            return usage_error(&format!("usage: rundock {} <project> [--wait [seconds]]", command), json_mode);
        }
        index += 1;
    }
    let Some(project) = project else {
        return usage_error(&format!("{} requires a project name or id", command), json_mode);
    };
    let wait_seconds = wait.unwrap_or(0.0);
    if !(0.0..=1800.0).contains(&wait_seconds) {
        return usage_error("--wait must be between 0 and 1800 seconds", json_mode);
    }
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    let result = if restart {
        ops::restart(&client, project, wait_seconds)
    } else {
        ops::start(&client, project, wait_seconds)
    };
    match result {
        Ok(value) => finish_start_like(&value, json_mode, command),
        Err(error) => emit_error(error, json_mode),
    }
}

fn finish_start_like(value: &Value, json_mode: bool, command: &str) -> i32 {
    if json_mode {
        print_json(value);
        if value.get("failed").and_then(Value::as_bool).unwrap_or(false) {
            return 1;
        }
        if value.get("timed_out").and_then(Value::as_bool).unwrap_or(false) {
            return 2;
        }
        return 0;
    }
    let name = value
        .get("project")
        .and_then(|project| project.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("project");
    let status = value.get("status").cloned().unwrap_or(Value::Null);
    let state = status.get("status").and_then(Value::as_str).unwrap_or("unknown");
    if value.get("failed").and_then(Value::as_bool).unwrap_or(false) {
        let hint = status
            .get("hint")
            .and_then(|hint| hint.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let error = status.get("error").and_then(Value::as_str).unwrap_or("");
        eprintln!(
            "error: {} failed to {} (status: {}){}{}",
            name,
            if command == "restart" { "restart" } else { "start" },
            state,
            if !hint.is_empty() { format!(": {}", hint) } else { String::new() },
            if error.is_empty() { String::new() } else { format!(" ({})", error) }
        );
        return 1;
    }
    if value.get("timed_out").and_then(Value::as_bool).unwrap_or(false) {
        let elapsed = value.get("elapsed_ms").and_then(Value::as_u64).unwrap_or(0) / 1000;
        eprintln!(
            "{} is still {} after {}s; it has not printed a readiness marker yet (use 'rundock status {}' or 'rundock logs {}')",
            name, state, elapsed, name, name
        );
        return 2;
    }
    let mut parts = vec![format!("status: {}", state)];
    if let Some(port) = status.get("port").and_then(Value::as_u64) {
        parts.push(format!("port: {}", port));
    }
    if let Some(pid) = status.get("pid").and_then(Value::as_u64) {
        parts.push(format!("pid: {}", pid));
    }
    if let Some(urls) = status.get("urls").and_then(Value::as_array) {
        let urls: Vec<&str> = urls.iter().filter_map(Value::as_str).collect();
        if !urls.is_empty() {
            parts.push(format!("url: {}", urls.join(", ")));
        }
    }
    println!(
        "{} {} ({})",
        if command == "restart" { "Restarted" } else { "Started" },
        name,
        parts.join(", ")
    );
    0
}

fn cmd_stop(args: &[&str], json_mode: bool) -> i32 {
    let mut all = false;
    let mut project: Option<&str> = None;
    for arg in args {
        if *arg == "--all" {
            all = true;
        } else if arg.starts_with('-') {
            return usage_error(&format!("unknown option '{}' for stop", arg), json_mode);
        } else if project.is_none() {
            project = Some(arg);
        } else {
            return usage_error("usage: rundock stop <project> | rundock stop --all", json_mode);
        }
    }
    if all && project.is_some() {
        return usage_error("use either a project name or --all, not both", json_mode);
    }
    if !all && project.is_none() {
        return usage_error("usage: rundock stop <project> | rundock stop --all", json_mode);
    }
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    let result = if all {
        ops::stop(&client, None)
    } else {
        ops::stop(&client, project)
    };
    match result {
        Ok(value) => {
            if json_mode {
                print_json(&value);
                let errors = value.get("errors").and_then(Value::as_array).map(|a| !a.is_empty()).unwrap_or(false);
                return if errors { 1 } else { 0 };
            }
            if all {
                let stopped = value.get("stopped").and_then(Value::as_array).cloned().unwrap_or_default();
                if stopped.is_empty() {
                    println!("No running projects.");
                } else {
                    for item in &stopped {
                        let name = item.get("project").and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or("project");
                        let state = item
                            .get("state")
                            .and_then(|state| state.get("status"))
                            .and_then(Value::as_str)
                            .unwrap_or("stopped");
                        println!("Stopped {} ({})", name, state);
                    }
                }
                let errors = value.get("errors").and_then(Value::as_array).cloned().unwrap_or_default();
                if !errors.is_empty() {
                    for item in &errors {
                        let name = item.get("project").and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or("project");
                        let message = item.get("error").and_then(|e| e.get("message")).and_then(Value::as_str).unwrap_or("failed to stop");
                        eprintln!("error: {}: {}", name, message);
                    }
                    return 1;
                }
            } else {
                let name = value.get("project").and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or("project");
                let state = value
                    .get("state")
                    .and_then(|state| state.get("status"))
                    .and_then(Value::as_str)
                    .unwrap_or("stopped");
                println!("Stopped {} ({})", name, state);
            }
            0
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn cmd_pause_resume(args: &[&str], json_mode: bool, method: &str) -> i32 {
    let project = match require_project(args, method, json_mode) {
        Ok(project) => project,
        Err(code) => return code,
    };
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    match ops::pause_or_resume(&client, method, project) {
        Ok(value) => {
            if json_mode {
                print_json(&value);
            } else {
                let name = value.get("project").and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or(project);
                let state = value.get("status").and_then(Value::as_str).unwrap_or("");
                println!("{} {} ({})", if method == "pause" { "Paused" } else { "Resumed" }, name, state);
            }
            0
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn cmd_build(args: &[&str], json_mode: bool) -> i32 {
    let mut project: Option<&str> = None;
    let mut wait = true;
    for arg in args {
        match *arg {
            "--no-wait" => wait = false,
            "--wait" => wait = true,
            option if option.starts_with('-') => {
                return usage_error(&format!("unknown option '{}' for build", option), json_mode)
            }
            value => {
                if project.is_some() {
                    return usage_error("usage: rundock build <project> [--no-wait]", json_mode);
                }
                project = Some(value);
            }
        }
    }
    let Some(project) = project else {
        return usage_error("build requires a project name or id", json_mode);
    };
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    match ops::build(&client, project, wait) {
        Ok(value) => {
            let ok = value.get("ok").and_then(Value::as_bool).unwrap_or(false);
            if json_mode {
                print_json(&value);
                return if ok { 0 } else { 1 };
            }
            let name = value.get("project").and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or(project);
            if !wait {
                println!("Build started: {}", name);
                return 0;
            }
            let build = value.get("build").cloned().unwrap_or(Value::Null);
            let status = build.get("status").and_then(Value::as_str).unwrap_or("unknown");
            if ok {
                let uptime = build.get("uptime").and_then(Value::as_u64).unwrap_or(0);
                let artifacts = build.get("artifacts").and_then(Value::as_array).cloned().unwrap_or_default();
                println!(
                    "Build succeeded: {} ({:.1}s, {} artifact{})",
                    name,
                    uptime as f64 / 1000.0,
                    artifacts.len(),
                    if artifacts.len() == 1 { "" } else { "s" }
                );
                for artifact in artifacts.iter().take(20) {
                    if let (Some(kind), Some(artifact_path)) = (artifact.get("name").and_then(Value::as_str), artifact.get("path").and_then(Value::as_str)) {
                        println!("  {}  {}", kind, artifact_path);
                    }
                }
            } else {
                let error = build
                    .get("error")
                    .and_then(Value::as_str)
                    .or_else(|| build.get("hint").and_then(|hint| hint.get("message")).and_then(Value::as_str))
                    .unwrap_or("build did not succeed");
                eprintln!("error: build {}: {}: {}", status, name, error);
            }
            if ok { 0 } else { 1 }
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn cmd_logs(args: &[&str], json_mode: bool) -> i32 {
    let mut project: Option<&str> = None;
    let mut kind = "run";
    let mut lines: u64 = 100;
    let mut since: Option<u64> = None;
    let mut gen: Option<u64> = None;
    let mut index = 0;
    while index < args.len() {
        let arg = args[index];
        match arg {
            "--build" => kind = "build",
            "--run" => kind = "run",
            "-n" | "--lines" => {
                index += 1;
                let Some(value) = args.get(index) else {
                    return usage_error("-n/--lines requires a number", json_mode);
                };
                match value.parse::<u64>() {
                    Ok(parsed) => lines = parsed,
                    Err(_) => return usage_error("-n/--lines expects a positive integer", json_mode),
                }
            }
            "--since" | "--gen" => {
                index += 1;
                let Some(value) = args.get(index) else {
                    return usage_error(&format!("{} requires a number", arg), json_mode);
                };
                match value.parse::<u64>() {
                    Ok(parsed) if arg == "--since" => since = Some(parsed),
                    Ok(parsed) => gen = Some(parsed),
                    Err(_) => return usage_error(&format!("{} expects a non-negative integer", arg), json_mode),
                }
            }
            option if option.starts_with("--lines=") => {
                match option["--lines=".len()..].parse::<u64>() {
                    Ok(parsed) => lines = parsed,
                    Err(_) => return usage_error("--lines expects a positive integer", json_mode),
                }
            }
            option if option.starts_with('-') => {
                return usage_error(&format!("unknown option '{}' for logs", option), json_mode)
            }
            value => {
                if project.is_some() {
                    return usage_error("usage: rundock logs <project> [-n lines] [--build]", json_mode);
                }
                project = Some(value);
            }
        }
        index += 1;
    }
    let Some(project) = project else {
        return usage_error("logs requires a project name or id", json_mode);
    };
    if lines == 0 || lines > 20000 {
        return usage_error("-n/--lines must be between 1 and 20000", json_mode);
    }
    let client = match connect() {
        Ok(client) => client,
        Err(error) => return emit_error(error, json_mode),
    };
    match ops::logs(&client, project, kind, lines as usize, since, gen) {
        Ok(value) => {
            if json_mode {
                print_json(&value);
            } else {
                let logs = value.get("logs").cloned().unwrap_or(Value::Null);
                let payload = logs.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
                for line in &payload {
                    if let Some(text) = line.get("t").and_then(Value::as_str) {
                        println!("{}", text);
                    }
                }
                if payload.is_empty() {
                    eprintln!("(no logs yet)");
                } else if logs.get("more").and_then(Value::as_bool).unwrap_or(false) {
                    let total = logs.get("total").and_then(Value::as_u64).unwrap_or(0);
                    eprintln!("... (showing last {} of {} lines; use -n to fetch more)", payload.len(), total);
                }
            }
            0
        }
        Err(error) => emit_error(error, json_mode),
    }
}

fn format_uptime(ms: u64) -> String {
    let seconds = ms / 1000;
    if seconds >= 3600 {
        format!("{}h {}m", seconds / 3600, (seconds % 3600) / 60)
    } else if seconds >= 60 {
        format!("{}m {}s", seconds / 60, seconds % 60)
    } else {
        format!("{}s", seconds)
    }
}

fn print_projects_table(snapshot: &Value) {
    let root = snapshot.get("root").and_then(Value::as_str).unwrap_or("?");
    let projects = snapshot.get("projects").and_then(Value::as_array).cloned().unwrap_or_default();
    println!("Workspace: {}", root);
    if projects.is_empty() {
        println!("No projects found.");
        return;
    }
    let mut rows: Vec<[String; 6]> = Vec::new();
    for project in &projects {
        let id = project.get("id").and_then(Value::as_str).unwrap_or("");
        let name = project.get("name").and_then(Value::as_str).unwrap_or("?");
        let kind = project.get("kind").and_then(Value::as_str).unwrap_or("?");
        let kind = if kind == "springboot" { "backend" } else { kind };
        let status = snapshot
            .get("statuses")
            .and_then(|statuses| statuses.get(id))
            .cloned()
            .unwrap_or(Value::Null);
        let state = status.get("status").and_then(Value::as_str).unwrap_or("idle");
        let port = status.get("port").and_then(Value::as_u64).map(|v| v.to_string()).unwrap_or_else(|| "-".to_string());
        let pid = status.get("pid").and_then(Value::as_u64).map(|v| v.to_string()).unwrap_or_else(|| "-".to_string());
        rows.push([name.to_string(), kind.to_string(), state.to_string(), port, pid, id.to_string()]);
    }
    let headers = ["NAME", "KIND", "STATUS", "PORT", "PID", "ID"];
    let mut widths = headers.iter().map(|header| header.len()).collect::<Vec<_>>();
    for row in &rows {
        for (index, cell) in row.iter().enumerate() {
            widths[index] = widths[index].max(cell.len());
        }
    }
    let format_row = |cells: &[String]| {
        cells
            .iter()
            .enumerate()
            .map(|(index, cell)| format!("{:<width$}", cell, width = widths[index]))
            .collect::<Vec<_>>()
            .join("  ")
    };
    println!("{}", format_row(&headers.iter().map(|s| s.to_string()).collect::<Vec<_>>()));
    for row in &rows {
        println!("{}", format_row(row));
    }
}

fn print_project_status(value: &Value) {
    let project = value.get("project").cloned().unwrap_or(Value::Null);
    let status = value.get("status").cloned().unwrap_or(Value::Null);
    let build = value.get("build").cloned().unwrap_or(Value::Null);
    let get_project = |key: &str| project.get(key).and_then(Value::as_str).map(|s| s.to_string());
    if let Some(root) = value.get("root").and_then(Value::as_str) {
        println!("Workspace: {}", root);
    }
    if let Some(name) = get_project("name") {
        println!("Name: {}", name);
    }
    if let Some(id) = get_project("id") {
        println!("ID: {}", id);
    }
    if let Some(kind) = get_project("kind") {
        println!("Kind: {}", if kind == "springboot" { "backend".to_string() } else { kind });
    }
    if let Some(dir) = get_project("dir") {
        println!("Dir: {}", dir);
    }
    if let Some(state) = status.get("status").and_then(Value::as_str) {
        println!("Status: {}", state);
    }
    if let Some(ready) = status.get("ready").and_then(Value::as_bool) {
        println!("Ready: {}", if ready { "yes" } else { "no" });
    }
    if let Some(pid) = status.get("pid").and_then(Value::as_u64) {
        println!("PID: {}", pid);
    }
    if let Some(port) = status.get("port").and_then(Value::as_u64) {
        println!("Port: {}", port);
    }
    if let Some(urls) = status.get("urls").and_then(Value::as_array) {
        let urls: Vec<&str> = urls.iter().filter_map(Value::as_str).collect();
        if !urls.is_empty() {
            println!("URLs: {}", urls.join(", "));
        }
    }
    if let Some(ms) = status.get("uptime").and_then(Value::as_u64) {
        if status.get("startedAt").and_then(Value::as_u64).is_some() {
            println!("Uptime: {}", format_uptime(ms));
        }
    }
    if let Some(command) = project.get("command").and_then(|command| command.get("preview")).and_then(Value::as_str) {
        if !command.is_empty() {
            println!("Command: {}", command);
        }
    }
    if let Some(hint) = status.get("hint").and_then(|hint| hint.get("message")).and_then(Value::as_str) {
        if !hint.is_empty() {
            println!("Hint: {}", hint);
        }
    }
    if let Some(error) = status.get("error").and_then(Value::as_str) {
        if !error.is_empty() {
            println!("Error: {}", error);
        }
    }
    if let Some(build_state) = build.get("status").and_then(Value::as_str) {
        println!("Build: {}", build_state);
        if let Some(error) = build.get("error").and_then(Value::as_str) {
            if !error.is_empty() {
                println!("Build error: {}", error);
            }
        }
    }
}

fn print_help() {
    println!(
        r#"RunDock {version} — AI writes the code, RunDock runs the project.

USAGE:
  rundock <command> [options]
  (directly: /Applications/RunDock.app/Contents/MacOS/launchpad <command>)

COMMANDS:
  projects [--refresh]                  List scanned projects with status, port and pid
  status [project] [--refresh]          Workspace status or one project's detailed status
  scan [root]                           Rescan the workspace (optionally switch root)
  start <project> [--wait [seconds]]    Start a project; --wait defaults to 30s
  stop <project> | stop --all           Stop one project or all running projects
  restart <project> [--wait [seconds]]  Restart a project
  pause <project>                       Pause a running project (SIGSTOP)
  resume <project>                      Resume a paused project (SIGCONT)
  build <project> [--no-wait]           Build a project (waits and prints artifacts)
  logs <project> [options]              Print recent run logs (or build logs)
  mcp                                   Run the MCP stdio server for AI agents
  help | version

OPTIONS:
  --json                  Print the raw JSON result for any command
  logs options: -n/--lines N, --build, --since N, --gen N
  start/restart: --wait [seconds] (default 30 when --wait is given without a value)

PROJECT:
  A project id (e.g. frontend:demo-web) or name (e.g. demo-web). Names are
  matched case-insensitively; duplicate names require the id.

BEHAVIOUR:
  RunDock is launched automatically in the background when not running.
  Exit codes: 0 ok, 1 operation failed/error, 2 usage error or --wait timeout.
  JSON errors look like {{"ok":false,"error":{{"code":"...","message":"..."}}}}.

MCP:
  Config example (Claude Code, Cursor, Claude Desktop ...):
    {{"mcpServers":{{"rundock":{{"command":"/Applications/RunDock.app/Contents/MacOS/launchpad","args":["mcp"]}}}}}}
  Claude Code CLI:
    claude mcp add rundock -- /Applications/RunDock.app/Contents/MacOS/launchpad mcp
  Codex (~/.codex/config.toml):
    [mcp_servers.rundock]
    command = "/Applications/RunDock.app/Contents/MacOS/launchpad"
    args = ["mcp"]

ENVIRONMENT:
  LAUNCHPAD_USER_DATA     Override app data directory (state.json + control.json)
"#,
        version = env!("CARGO_PKG_VERSION")
    );
}
