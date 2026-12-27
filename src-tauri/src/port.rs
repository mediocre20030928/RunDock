use crate::state::Core;
use serde_json::{json, Value};
use std::io::ErrorKind;
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

fn lsof_binary() -> String {
    if Path::new("/usr/sbin/lsof").exists() {
        "/usr/sbin/lsof".to_string()
    } else {
        "lsof".to_string()
    }
}

fn lsof_listeners(port: u16) -> Option<Vec<(u32, String)>> {
    let output = Command::new(lsof_binary())
        .args(["-nP", &format!("-iTCP:{}", port), "-sTCP:LISTEN", "-Fpc"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut order: Vec<u32> = Vec::new();
    let mut names: std::collections::HashMap<u32, String> = std::collections::HashMap::new();
    let mut current: Option<u32> = None;
    for line in text.lines() {
        let line = line.trim();
        if let Some(pid) = line.strip_prefix('p').and_then(|v| v.parse::<u32>().ok()) {
            current = Some(pid);
            if !names.contains_key(&pid) {
                names.insert(pid, String::new());
                order.push(pid);
            }
        } else if let Some(command) = line.strip_prefix('c') {
            if let Some(pid) = current {
                names.insert(pid, command.trim().to_string());
            }
        }
    }
    Some(order.into_iter().map(|pid| (pid, names.get(&pid).cloned().unwrap_or_default())).collect())
}

fn bind_probe_in_use(port: u16) -> bool {
    matches!(
        TcpListener::bind(("127.0.0.1", port)),
        Err(error) if error.kind() == ErrorKind::AddrInUse
    )
}

pub fn port_info(port: u16) -> Value {
    if port == 0 {
        return json!({ "ok": true, "port": 0, "inUse": false, "listeners": [] });
    }
    let mut listeners = lsof_listeners(port).unwrap_or_default();
    let mut in_use = !listeners.is_empty();
    if !in_use && bind_probe_in_use(port) {
        in_use = true;
    }
    listeners.sort_by_key(|(pid, _)| *pid);
    let items: Vec<Value> = listeners
        .iter()
        .map(|(pid, command)| json!({ "pid": pid, "command": if command.is_empty() { "未知进程" } else { command } }))
        .collect();
    json!({ "ok": true, "port": port, "inUse": in_use, "listeners": items })
}

pub fn kill_port(core: &Arc<Core>, port: u16) -> Value {
    let Some(initial) = lsof_listeners(port) else {
        return json!({ "ok": false, "error": "系统中找不到 lsof，无法定位占用端口的进程" });
    };
    if initial.is_empty() {
        let in_use = bind_probe_in_use(port);
        return json!({
            "ok": true,
            "port": port,
            "killed": [],
            "remaining": [],
            "note": if in_use { "端口被占用，但无法定位占用进程（可能需要更高权限）" } else { "" },
        });
    }
    let pids: Vec<u32> = initial.iter().map(|(pid, _)| *pid).collect();
    crate::process::mark_stop_requested_by_pids(core, &pids);
    let my_pid = std::process::id();
    for (pid, _) in &initial {
        let group = unsafe { libc::getpgid(*pid as i32) };
        if group > 1 {
            crate::process::mark_stop_requested_by_pids(core, &[group as u32]);
        }
    }
    for pid in &pids {
        if *pid <= 1 || *pid == my_pid {
            continue;
        }
        unsafe {
            libc::kill(*pid as i32, libc::SIGTERM);
        }
    }
    // If a killed listener belongs to a Launchpad-managed process group, stop the
    // whole group too (so npm/mvn wrappers exit with their child).
    for (pid, _) in &initial {
        let group = unsafe { libc::getpgid(*pid as i32) };
        if group > 1 && group as u32 != *pid {
            unsafe {
                libc::kill(-group, libc::SIGTERM);
            }
        }
    }
    let deadline = Instant::now() + Duration::from_millis(1600);
    let mut current = lsof_listeners(port).unwrap_or_default();
    while !current.is_empty() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(80));
        current = lsof_listeners(port).unwrap_or_default();
        if current.iter().all(|(pid, _)| initial.iter().any(|(ip, _)| ip == pid)) && current.len() == initial.len() {
            // still waiting for graceful exit
        }
    }
    if !current.is_empty() {
        for (pid, _) in &current {
            if *pid <= 1 || *pid == my_pid {
                continue;
            }
            unsafe {
                libc::kill(*pid as i32, libc::SIGKILL);
            }
        }
        let deadline2 = Instant::now() + Duration::from_millis(1000);
        current = lsof_listeners(port).unwrap_or_default();
        while !current.is_empty() && Instant::now() < deadline2 {
            thread::sleep(Duration::from_millis(80));
            current = lsof_listeners(port).unwrap_or_default();
        }
    }
    let remaining_pids: Vec<u32> = current.iter().map(|(pid, _)| *pid).collect();
    let to_json = |list: &Vec<(u32, String)>| -> Vec<Value> {
        list.iter()
            .map(|(pid, command)| json!({ "pid": pid, "command": if command.is_empty() { "未知进程" } else { command } }))
            .collect()
    };
    let killed: Vec<Value> = initial
        .iter()
        .filter(|(pid, _)| !remaining_pids.contains(pid))
        .map(|(pid, command)| json!({ "pid": pid, "command": if command.is_empty() { "未知进程" } else { command } }))
        .collect();
    json!({ "ok": true, "port": port, "killed": killed, "remaining": to_json(&current) })
}
