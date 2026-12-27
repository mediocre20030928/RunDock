use crate::command::{build_launch_spec, build_package_spec, resolve_shell};
use crate::model::*;
use crate::scanner::{now_ms, scan_artifacts};
use crate::state::Core;
use crate::text::{detect_diagnostic, detect_line, extract_endpoints, is_ready, LineAssembler};
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const STOP_GRACE: Duration = Duration::from_secs(9);
const READY_TIMEOUT: Duration = Duration::from_secs(120);

pub struct Runtime {
    pub data: Mutex<RuntimeData>,
    pub op: Mutex<()>,
}

pub struct RuntimeData {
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
    pub lines: VecDeque<LogLine>,
    pub seq: u64,
    pub gen: u64,
    pub stop_requested: bool,
    pub paused_at: Option<u64>,
    pub alive: bool,
    pub error: Option<String>,
    pub snapshot: Option<Project>,
}

impl RuntimeData {
    fn new(_id: &str) -> Self {
        Self {
            status: "idle".to_string(),
            pid: None,
            started_at: None,
            finished_at: None,
            exit_code: None,
            signal: None,
            command_line: String::new(),
            mode: String::new(),
            label: String::new(),
            cwd: String::new(),
            urls: Vec::new(),
            port: None,
            hint: None,
            ready: false,
            lines: VecDeque::new(),
            seq: 0,
            gen: 1,
            stop_requested: false,
            paused_at: None,
            alive: false,
            error: None,
            snapshot: None,
        }
    }
}

pub struct Build {
    pub data: Mutex<BuildData>,
    pub op: Mutex<()>,
}

pub struct BuildData {
    pub status: String,
    pub pid: Option<u32>,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
    pub command_line: String,
    pub label: String,
    pub cwd: String,
    pub error: Option<String>,
    pub hint: Option<Hint>,
    pub artifacts: Vec<Artifact>,
    pub lines: VecDeque<LogLine>,
    pub seq: u64,
    pub gen: u64,
    pub alive: bool,
    pub cancelled: bool,
    pub project: Option<Project>,
}

impl BuildData {
    fn new() -> Self {
        Self {
            status: "idle".to_string(),
            pid: None,
            started_at: None,
            finished_at: None,
            exit_code: None,
            signal: None,
            command_line: String::new(),
            label: String::new(),
            cwd: String::new(),
            error: None,
            hint: None,
            artifacts: Vec::new(),
            lines: VecDeque::new(),
            seq: 0,
            gen: 1,
            alive: false,
            cancelled: false,
            project: None,
        }
    }
}

fn now() -> u64 {
    now_ms() as u64
}

fn signal_name(sig: i32) -> String {
    match sig {
        libc::SIGTERM => "SIGTERM".to_string(),
        libc::SIGKILL => "SIGKILL".to_string(),
        libc::SIGINT => "SIGINT".to_string(),
        libc::SIGHUP => "SIGHUP".to_string(),
        libc::SIGSTOP => "SIGSTOP".to_string(),
        libc::SIGCONT => "SIGCONT".to_string(),
        other => format!("SIG{}", other),
    }
}

pub fn signal_group(pid: u32, sig: i32) -> bool {
    let pid = pid as i32;
    unsafe {
        if libc::kill(-pid, sig) == 0 {
            return true;
        }
        libc::kill(pid, sig) == 0
    }
}

pub fn ensure_runtime(core: &Arc<Core>, id: &str) -> Arc<Runtime> {
    let mut data = core.data.lock().unwrap();
    data.runtimes
        .entry(id.to_string())
        .or_insert_with(|| Arc::new(Runtime { data: Mutex::new(RuntimeData::new(id)), op: Mutex::new(()) }))
        .clone()
}

pub fn ensure_build(core: &Arc<Core>, id: &str) -> Arc<Build> {
    let mut data = core.data.lock().unwrap();
    data.builds
        .entry(id.to_string())
        .or_insert_with(|| Arc::new(Build { data: Mutex::new(BuildData::new()), op: Mutex::new(()) }))
        .clone()
}

pub fn runtime_payload(rt: &Arc<Runtime>) -> StatusPayload {
    runtime_payload_from(&rt.data.lock().unwrap(), now())
}

fn runtime_payload_from(d: &RuntimeData, now_ts: u64) -> StatusPayload {
    let uptime = d.started_at.map(|s| now_ts.saturating_sub(s)).unwrap_or(0);
    StatusPayload {
        status: d.status.clone(),
        pid: d.pid,
        started_at: d.started_at,
        finished_at: d.finished_at,
        exit_code: d.exit_code,
        signal: d.signal.clone(),
        command_line: d.command_line.clone(),
        mode: d.mode.clone(),
        label: d.label.clone(),
        cwd: d.cwd.clone(),
        urls: d.urls.clone(),
        port: d.port,
        hint: d.hint.clone(),
        ready: d.ready,
        uptime,
        lines: d.lines.len(),
        error: d.error.clone(),
    }
}

pub fn idle_status() -> StatusPayload {
    let d = RuntimeData::new("");
    runtime_payload_from(&d, now())
}

pub fn build_payload(build: &Arc<Build>) -> BuildStatusPayload {
    build_payload_from(&build.data.lock().unwrap(), now())
}

fn build_payload_from(d: &BuildData, now_ts: u64) -> BuildStatusPayload {
    let uptime = d.started_at.map(|s| s.saturating_sub(now_ts).min(0)).unwrap_or(0);
    let uptime = if let Some(start) = d.started_at {
        d.finished_at.unwrap_or(now_ts).saturating_sub(start)
    } else {
        let _ = uptime;
        0
    };
    BuildStatusPayload {
        status: d.status.clone(),
        started_at: d.started_at,
        finished_at: d.finished_at,
        exit_code: d.exit_code,
        command_line: d.command_line.clone(),
        label: d.label.clone(),
        cwd: d.cwd.clone(),
        error: d.error.clone(),
        hint: d.hint.clone(),
        artifacts: d.artifacts.clone(),
        log_lines: d.lines.len(),
        uptime,
    }
}

pub fn idle_build_payload() -> BuildStatusPayload {
    build_payload_from(&BuildData::new(), now())
}

pub fn logs_payload_for(d: &RuntimeData, since: u64, limit: usize, gen: Option<u64>) -> LogsPayload {
    let after = match gen {
        Some(g) if g != d.gen => 0,
        _ => since,
    };
    let pending: Vec<LogLine> = d.lines.iter().filter(|line| line.s > after).cloned().collect();
    let total_pending = pending.len();
    let slice = if total_pending > limit { pending[total_pending - limit..].to_vec() } else { pending };
    let seq = slice.last().map(|line| line.s).unwrap_or(d.seq);
    LogsPayload {
        gen: d.gen,
        seq,
        total: d.lines.len(),
        more: total_pending > slice.len(),
        lines: slice,
    }
}

pub fn empty_logs() -> LogsPayload {
    LogsPayload { gen: 1, seq: 0, total: 0, more: false, lines: Vec::new() }
}

fn build_logs_for(d: &BuildData, since: u64, limit: usize, gen: Option<u64>) -> LogsPayload {
    let after = match gen {
        Some(g) if g != d.gen => 0,
        _ => since,
    };
    let pending: Vec<LogLine> = d.lines.iter().filter(|line| line.s > after).cloned().collect();
    let total_pending = pending.len();
    let slice = if total_pending > limit { pending[total_pending - limit..].to_vec() } else { pending };
    let seq = slice.last().map(|line| line.s).unwrap_or(d.seq);
    LogsPayload { gen: d.gen, seq, total: d.lines.len(), more: total_pending > slice.len(), lines: slice }
}

pub fn runtime_logs(rt: &Arc<Runtime>, since: u64, limit: usize, gen: Option<u64>) -> LogsPayload {
    logs_payload_for(&rt.data.lock().unwrap(), since, limit, gen)
}

pub fn build_logs_public(core: &Arc<Core>, id: &str, since: u64, limit: usize, gen: Option<u64>) -> LogsPayload {
    let build = core.data.lock().unwrap().builds.get(id).cloned();
    match build {
        Some(b) => build_logs_for(&b.data.lock().unwrap(), since, limit, gen),
        None => empty_logs(),
    }
}

fn append_runtime_locked(d: &mut RuntimeData, text: String, log_limit: usize, kind: &str) {
    d.seq += 1;
    d.lines.push_back(LogLine { s: d.seq, t: text.clone() });
    let limit = log_limit.clamp(200, 20000);
    while d.lines.len() > limit {
        d.lines.pop_front();
    }
    if !d.ready && is_ready(kind, &text) {
        d.ready = true;
        if d.status == "starting" {
            d.status = "running".to_string();
        }
    }
    let (urls, port) = extract_endpoints(&text);
    if let Some(p) = port {
        d.port = Some(p);
    }
    for url in urls {
        if d.urls.len() < 6 && !d.urls.contains(&url) {
            d.urls.push(url);
        }
    }
    if let Some(hint) = detect_line(&text) {
        d.hint = Some(hint);
    }
}

fn append_runtime_line(rt: &Arc<Runtime>, text: String, log_limit: usize, kind: &str) {
    let mut d = rt.data.lock().unwrap();
    append_runtime_locked(&mut d, text, log_limit, kind);
}

fn append_build_locked(d: &mut BuildData, text: String, limit: usize) {
    d.seq += 1;
    d.lines.push_back(LogLine { s: d.seq, t: text });
    while d.lines.len() > limit {
        d.lines.pop_front();
    }
}

fn append_build_line(build: &Arc<Build>, text: String) {
    let mut d = build.data.lock().unwrap();
    append_build_locked(&mut d, text, 4000);
}

fn read_stream<R: Read + Send + 'static>(
    stream: R,
    rt: Arc<Runtime>,
    kind: String,
    log_limit: usize,
) {
    let mut reader = BufReader::new(stream);
    let mut assembler = LineAssembler::default();
    loop {
        let mut buf = Vec::new();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) => break,
            Ok(_) => {
                for line in assembler.push(&buf) {
                    append_runtime_line(&rt, line, log_limit, &kind);
                }
            }
            Err(_) => break,
        }
    }
    if let Some(line) = assembler.flush() {
        append_runtime_line(&rt, line, log_limit, &kind);
    }
}

fn read_build_stream<R: Read + Send + 'static>(stream: R, build: Arc<Build>) {
    let mut reader = BufReader::new(stream);
    let mut assembler = LineAssembler::default();
    loop {
        let mut buf = Vec::new();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) => break,
            Ok(_) => {
                for line in assembler.push(&buf) {
                    append_build_line(&build, line);
                }
            }
            Err(_) => break,
        }
    }
    if let Some(line) = assembler.flush() {
        append_build_line(&build, line);
    }
}

fn spawn_shell(shell: &str, command_line: &str, cwd: &str, envs: &[(String, String)]) -> Result<Child, String> {
    if !Path::new(cwd).exists() {
        return Err(format!("工作目录不存在：{}", cwd));
    }
    let mut command = Command::new(shell);
    command.arg("-lc").arg(command_line);
    command.current_dir(cwd);
    command.stdin(Stdio::null());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::piped());
    for (key, value) in envs {
        command.env(key, value);
    }
    command.env("NO_COLOR", "1");
    command.env("FORCE_COLOR", "0");
    command.env("TERM", "dumb");
    unsafe {
        command.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    command.spawn().map_err(|error| format!("无法启动 {}：{}", shell, error))
}

fn env_pairs(map: &std::collections::HashMap<String, String>) -> Vec<(String, String)> {
    map.iter().map(|(k, v)| (k.clone(), v.clone())).collect()
}

fn refresh_project_jar(core: &Arc<Core>, project: &mut Project) {
    if !project.is_spring() {
        return;
    }
    let artifacts = scan_artifacts(project);
    let jar = artifacts
        .into_iter()
        .find(|a| a.kind == "file" && a.name.ends_with(".jar") && !crate::scanner::is_encrypted_jar(&a.name));
    project.jar = jar.map(|jar| JarInfo { path: jar.path, name: jar.name, mtime: jar.mtime, size: jar.size });
    let mut data = core.data.lock().unwrap();
    if let Some(existing) = data.projects.get_mut(&project.id) {
        existing.jar = project.jar.clone();
    }
}

pub fn start_project(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let rt = ensure_runtime(core, id);
    let _op = rt.op.lock().unwrap();
    let project = {
        let data = core.data.lock().unwrap();
        data.projects.get(id).cloned()
    };
    let Some(mut project) = project else {
        return Err(ApiError::new("launchpad/unknown-project", "这个项目已不在当前扫描结果里，请重新扫描"));
    };
    if rt.data.lock().unwrap().alive {
        return Err(ApiError::new("launchpad/already-running", "项目已经在运行"));
    }
    refresh_project_jar(core, &mut project);
    let settings = core.settings();
    let overrides = core.overrides(id);
    let settings_mode = overrides.mode.clone().unwrap_or_else(|| if project.is_spring() { "auto".into() } else { "script".into() });
    let has_command = overrides.command.as_deref().map(|v| !v.trim().is_empty()).unwrap_or(false);
    let has_override_jar = overrides.jar_path.as_deref().map(|v| !v.trim().is_empty()).unwrap_or(false);
    if project.is_spring() && (settings_mode == "auto" || settings_mode == "jar") && !has_command && !has_override_jar && project.jar.is_none() {
        let message = if settings_mode == "auto" {
            "打包完成，但 target 下没有找到可运行的 jar；请检查项目的打包配置。"
        } else {
            "没有找到可运行的 jar：使用「打包」或把启动方式改成「启动前自动编译」。"
        };
        return Err(ApiError::new("launchpad/no-jar", message));
    }
    let spec = build_launch_spec(&project, &settings, &overrides);
    if let Some(error) = spec.error.clone() {
        return Err(ApiError::new("launchpad/prepare-failed", error));
    }
    if spec.command_line.is_empty() {
        return Err(ApiError::new("launchpad/prepare-failed", "启动命令为空"));
    }
    if !Path::new(&spec.cwd).exists() {
        return Err(ApiError::new("launchpad/missing-cwd", format!("工作目录不存在：{}", spec.cwd)));
    }
    let shell = resolve_shell(&settings.shell);
    let envs = {
        let mut all = env_pairs(&spec.env);
        all.push(("NO_COLOR".to_string(), "1".to_string()));
        all.push(("FORCE_COLOR".to_string(), "0".to_string()));
        all.push(("TERM".to_string(), "dumb".to_string()));
        all
    };
    let kind = project.kind.clone();
    let log_limit = settings.log_lines.clamp(200, 20000);
    {
        let mut d = rt.data.lock().unwrap();
        d.lines.clear();
        d.seq += 1;
        d.gen += 1;
        d.status = "starting".to_string();
        d.started_at = Some(now());
        d.finished_at = None;
        d.exit_code = None;
        d.signal = None;
        d.ready = false;
        d.urls.clear();
        d.port = None;
        d.hint = None;
        d.error = None;
        d.stop_requested = false;
        d.paused_at = None;
        d.command_line = spec.command_line.clone();
        d.mode = spec.mode.clone();
        d.label = spec.label.clone();
        d.cwd = spec.cwd.clone();
        d.snapshot = Some(project.clone());
        for warning in &spec.warnings {
            append_runtime_locked(&mut d, format!("⚠ {}", warning), log_limit, &kind);
        }
        append_runtime_locked(&mut d, format!("$ {}", spec.command_line), log_limit, &kind);
        append_runtime_locked(&mut d, format!("# 目录 {}", spec.cwd), log_limit, &kind);
    }
    let mut child = match spawn_shell(&shell, &spec.command_line, &spec.cwd, &envs) {
        Ok(child) => child,
        Err(error) => {
            let mut d = rt.data.lock().unwrap();
            d.status = "crashed".to_string();
            d.finished_at = Some(now());
            d.error = Some(error.clone());
            append_runtime_locked(&mut d, format!("✖ 启动失败：{}", error), log_limit, &kind);
            return Err(ApiError::new("launchpad/spawn-failed", format!("启动失败：{}", error)));
        }
    };
    let pid = child.id();
    {
        let mut d = rt.data.lock().unwrap();
        d.pid = Some(pid);
        d.alive = true;
        d.status = "starting".to_string();
    }
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out_handle = stdout.map(|s| {
        let rt = rt.clone();
        let kind = kind.clone();
        thread::spawn(move || read_stream(s, rt, kind, log_limit))
    });
    let err_handle = stderr.map(|s| {
        let rt = rt.clone();
        let kind = kind.clone();
        thread::spawn(move || read_stream(s, rt, kind, log_limit))
    });
    let rt_wait = rt.clone();
    let kind_wait = kind.clone();
    thread::spawn(move || {
        let status = child.wait();
        if let Some(handle) = out_handle {
            let _ = handle.join();
        }
        if let Some(handle) = err_handle {
            let _ = handle.join();
        }
        let (code, sig) = match &status {
            Ok(s) => (s.code(), if s.code().is_none() { s.signal() } else { None }),
            Err(_) => (None, None),
        };
        let mut d = rt_wait.data.lock().unwrap();
        let waited = d.stop_requested;
        d.alive = false;
        d.pid = None;
        d.finished_at = Some(now());
        d.exit_code = code;
        d.signal = sig.map(signal_name);
        d.ready = false;
        d.port = None;
        d.urls.clear();
        let next_status = if waited { "stopped" } else if code == Some(0) { "exited" } else { "crashed" };
        d.status = next_status.to_string();
        if !waited && code != Some(0) && d.hint.is_none() {
            d.hint = Some(Hint {
                code: "exit".to_string(),
                message: format!(
                    "进程退出，退出码 {}{}",
                    code.map(|c| c.to_string()).unwrap_or_else(|| "null".to_string()),
                    sig.map(|s| format!("（信号 {}）", signal_name(s))).unwrap_or_default()
                ),
                line: d.lines.back().map(|l| l.t.clone()).unwrap_or_default(),
            });
        }
        let elapsed = d.started_at.map(|s| now().saturating_sub(s) / 1000).unwrap_or(0);
        let line = if waited {
            "# 已停止".to_string()
        } else {
            format!(
                "# 进程已退出（退出码 {}{}），耗时 {}s",
                code.map(|c| c.to_string()).unwrap_or_else(|| "null".to_string()),
                sig.map(|s| format!("，信号 {}", signal_name(s))).unwrap_or_default(),
                elapsed
            )
        };
        append_runtime_locked(&mut d, line, log_limit, &kind_wait);
        let _ = elapsed;
    });
    let rt_timer = rt.clone();
    let kind_timer = kind.clone();
    thread::spawn(move || {
        thread::sleep(READY_TIMEOUT);
        let mut d = rt_timer.data.lock().unwrap();
        if d.alive && d.status == "starting" {
            d.status = "running".to_string();
            append_runtime_locked(&mut d, "# 未匹配到启动完成标记，按「已运行」处理（可能仍在启动中）".to_string(), log_limit, &kind_timer);
        }
    });
    let _ = READY_TIMEOUT;
    Ok(serde_json::json!({
        "ok": true,
        "pid": pid,
        "commandLine": spec.command_line,
        "mode": spec.mode,
        "state": runtime_payload(&rt),
    }))
}

pub fn stop_project(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let rt = { core.data.lock().unwrap().runtimes.get(id).cloned() };
    let Some(rt) = rt else {
        return Ok(serde_json::json!({ "ok": true, "stopped": true }));
    };
    let _op = rt.op.lock().unwrap();
    let alive = rt.data.lock().unwrap().alive;
    if !alive {
        let mut d = rt.data.lock().unwrap();
        if d.status != "stopped" {
            d.status = "stopped".to_string();
            d.finished_at = d.finished_at.or(Some(now()));
        }
        let payload = runtime_payload_from(&d, now());
        return Ok(serde_json::json!({ "ok": true, "stopped": true, "state": payload }));
    }
    let (pid, was_paused) = {
        let mut d = rt.data.lock().unwrap();
        d.stop_requested = true;
        d.status = "stopping".to_string();
        let paused = d.paused_at.is_some();
        d.paused_at = None;
        append_runtime_locked(&mut d, "# 正在停止…".to_string(), 5000, "springboot");
        (d.pid, paused)
    };
    let kind = rt.data.lock().unwrap().snapshot.as_ref().map(|p| p.kind.clone()).unwrap_or_default();
    let _ = kind;
    if let Some(pid) = pid {
        if was_paused {
            signal_group(pid, libc::SIGCONT);
        }
        signal_group(pid, libc::SIGTERM);
        let deadline = Instant::now() + STOP_GRACE;
        while Instant::now() < deadline && rt.data.lock().unwrap().alive {
            thread::sleep(Duration::from_millis(40));
        }
        if rt.data.lock().unwrap().alive {
            let mut d = rt.data.lock().unwrap();
            append_runtime_locked(&mut d, "# 进程没有在 9 秒内退出，强制结束".to_string(), 5000, "springboot");
            drop(d);
            signal_group(pid, libc::SIGKILL);
            let deadline2 = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline2 && rt.data.lock().unwrap().alive {
                thread::sleep(Duration::from_millis(40));
            }
        }
    }
    {
        let mut d = rt.data.lock().unwrap();
        if d.alive {
            d.alive = false;
            d.pid = None;
            d.finished_at = Some(now());
            d.status = "stopped".to_string();
        }
    }
    let payload = runtime_payload(&rt);
    Ok(serde_json::json!({ "ok": true, "stopped": true, "state": payload }))
}

pub fn pause_project(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let rt = ensure_runtime(core, id);
    let _op = rt.op.lock().unwrap();
    {
        let mut d = rt.data.lock().unwrap();
        if !d.alive {
            return Err(ApiError::new("launchpad/not-running", "项目没有在运行，无法暂停"));
        }
        if d.status == "paused" {
            let payload = runtime_payload_from(&d, now());
            return Ok(serde_json::json!({ "ok": true, "status": "paused", "state": payload }));
        }
        let Some(pid) = d.pid else {
            return Err(ApiError::new("launchpad/not-running", "项目没有在运行，无法暂停"));
        };
        if !signal_group(pid, libc::SIGSTOP) {
            return Err(ApiError::new("launchpad/signal-failed", "无法暂停：进程组已经不存在"));
        }
        d.status = "paused".to_string();
        d.paused_at = Some(now());
        let kind = d.snapshot.as_ref().map(|p| p.kind.clone()).unwrap_or_default();
        append_runtime_locked(&mut d, "# 已暂停（SIGSTOP），进程仍占用端口".to_string(), 5000, &kind);
    }
    let payload = runtime_payload(&rt);
    Ok(serde_json::json!({ "ok": true, "status": "paused", "state": payload }))
}

pub fn resume_project(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let rt = ensure_runtime(core, id);
    let _op = rt.op.lock().unwrap();
    {
        let mut d = rt.data.lock().unwrap();
        if !d.alive {
            return Err(ApiError::new("launchpad/not-running", "进程已经退出，无法继续"));
        }
        if d.status != "paused" {
            return Err(ApiError::new("launchpad/not-paused", "项目不在暂停状态，无法继续"));
        }
        let Some(pid) = d.pid else {
            return Err(ApiError::new("launchpad/not-running", "进程已经退出，无法继续"));
        };
        if !signal_group(pid, libc::SIGCONT) {
            return Err(ApiError::new("launchpad/signal-failed", "无法继续：进程组已经不存在"));
        }
        d.paused_at = None;
        d.status = if d.ready { "running".to_string() } else { "starting".to_string() };
        let kind = d.snapshot.as_ref().map(|p| p.kind.clone()).unwrap_or_default();
        append_runtime_locked(&mut d, "# 已继续（SIGCONT）".to_string(), 5000, &kind);
    }
    let payload = runtime_payload(&rt);
    Ok(serde_json::json!({ "ok": true, "status": payload.status.clone(), "state": payload }))
}

pub fn restart_project(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let _ = stop_project(core, id)?;
    start_project(core, id)
}

pub fn clear_logs(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let rt = ensure_runtime(core, id);
    let logs = {
        let mut d = rt.data.lock().unwrap();
        d.lines.clear();
        d.seq += 1;
        d.gen += 1;
        logs_payload_for(&d, 0, 1200, None)
    };
    Ok(serde_json::json!({ "ok": true, "gen": logs.gen, "logs": logs }))
}

pub fn start_build(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let build = ensure_build(core, id);
    let _op = build.op.lock().unwrap();
    let project = {
        let data = core.data.lock().unwrap();
        data.projects.get(id).cloned()
    };
    let Some(project) = project else {
        return Err(ApiError::new("launchpad/unknown-project", "这个项目已不在当前扫描结果里，请重新扫描"));
    };
    if build.data.lock().unwrap().alive {
        return Err(ApiError::new("launchpad/already-building", "这个项目正在打包"));
    }
    let settings = core.settings();
    let overrides = core.overrides(id);
    let spec = build_package_spec(&project, &settings, &overrides);
    if let Some(error) = spec.error.clone() {
        return Err(ApiError::new("launchpad/prepare-failed", error));
    }
    if !Path::new(&spec.cwd).exists() {
        return Err(ApiError::new("launchpad/missing-cwd", format!("工作目录不存在：{}", spec.cwd)));
    }
    let shell = resolve_shell(&settings.shell);
    {
        let mut d = build.data.lock().unwrap();
        d.lines.clear();
        d.seq += 1;
        d.gen += 1;
        d.status = "building".to_string();
        d.started_at = Some(now());
        d.finished_at = None;
        d.exit_code = None;
        d.signal = None;
        d.error = None;
        d.hint = None;
        d.cancelled = false;
        d.command_line = spec.command_line.clone();
        d.label = spec.label.clone();
        d.cwd = spec.cwd.clone();
        d.artifacts.clear();
        d.project = Some(project.clone());
        append_build_locked(&mut d, format!("$ {}", spec.command_line), 4000);
        append_build_locked(&mut d, format!("# 目录 {}", spec.cwd), 4000);
    }
    let mut child = match spawn_shell(&shell, &spec.command_line, &spec.cwd, &[]) {
        Ok(child) => child,
        Err(error) => {
            let mut d = build.data.lock().unwrap();
            d.status = "failed".to_string();
            d.finished_at = Some(now());
            d.error = Some(error.clone());
            append_build_locked(&mut d, format!("✖ 打包失败：{}", error), 4000);
            return Err(ApiError::new("launchpad/spawn-failed", format!("打包失败：{}", error)));
        }
    };
    let pid = child.id();
    {
        let mut d = build.data.lock().unwrap();
        d.pid = Some(pid);
        d.alive = true;
        d.status = "building".to_string();
    }
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out_handle = stdout.map(|s| {
        let build = build.clone();
        thread::spawn(move || read_build_stream(s, build))
    });
    let err_handle = stderr.map(|s| {
        let build = build.clone();
        thread::spawn(move || read_build_stream(s, build))
    });
    let build_wait = build.clone();
    let project_wait = project.clone();
    thread::spawn(move || {
        let status = child.wait();
        if let Some(handle) = out_handle {
            let _ = handle.join();
        }
        if let Some(handle) = err_handle {
            let _ = handle.join();
        }
        let (code, sig) = match &status {
            Ok(s) => (s.code(), if s.code().is_none() { s.signal() } else { None }),
            Err(_) => (None, None),
        };
        let elapsed = {
            let d = build_wait.data.lock().unwrap();
            d.started_at.map(|s| now().saturating_sub(s) / 1000).unwrap_or(0)
        };
        let cancelled = build_wait.data.lock().unwrap().cancelled;
        if cancelled {
            let mut d = build_wait.data.lock().unwrap();
            d.alive = false;
            d.pid = None;
            d.finished_at = Some(now());
            d.exit_code = code;
            d.signal = sig.map(signal_name);
            d.status = "cancelled".to_string();
            append_build_locked(&mut d, "# 打包已取消".to_string(), 4000);
            return;
        }
        if code == Some(0) {
            append_build_line(&build_wait, format!("# 打包完成（{}s），正在查找产物…", elapsed));
            let artifacts = scan_artifacts(&project_wait);
            let mut d = build_wait.data.lock().unwrap();
            for artifact in &artifacts {
                let size = if artifact.kind == "dir" {
                    format!("{} 个文件", artifact.files.unwrap_or(0))
                } else {
                    format_size(artifact.size)
                };
                append_build_locked(&mut d, format!("# 产物：{}（{}）", artifact.path, size), 4000);
            }
            if artifacts.is_empty() {
                append_build_locked(&mut d, "# 打包成功，但没有找到 target/*.jar 或 dist/ 产物".to_string(), 4000);
            }
            d.artifacts = artifacts;
            d.status = "success".to_string();
            d.alive = false;
            d.pid = None;
            d.finished_at = Some(now());
            d.exit_code = code;
            d.signal = sig.map(signal_name);
        } else {
            let hint = {
                let d = build_wait.data.lock().unwrap();
                let tail: Vec<String> = d.lines.iter().rev().take(160).map(|l| l.t.clone()).collect::<Vec<_>>().into_iter().rev().collect();
                detect_diagnostic(&tail)
            };
            let mut d = build_wait.data.lock().unwrap();
            d.status = "failed".to_string();
            d.alive = false;
            d.pid = None;
            d.finished_at = Some(now());
            d.exit_code = code;
            d.signal = sig.map(signal_name);
            d.hint = hint;
            append_build_locked(
                &mut d,
                format!(
                    "# 打包失败（退出码 {}，耗时 {}s）",
                    code.map(|c| c.to_string()).unwrap_or_else(|| "null".to_string()),
                    elapsed
                ),
                4000,
            );
        }
    });
    let payload = build_payload(&build);
    Ok(serde_json::json!({
        "status": "building",
        "commandLine": spec.command_line,
        "cwd": spec.cwd,
        "build": payload,
    }))
}

pub fn wait_build(build: &Arc<Build>, timeout: Duration) -> Result<BuildStatusPayload, ApiError> {
    let deadline = Instant::now() + timeout;
    loop {
        {
            let d = build.data.lock().unwrap();
            let terminal = matches!(d.status.as_str(), "success" | "failed" | "cancelled");
            if terminal {
                return Ok(build_payload_from(&d, now()));
            }
        }
        if Instant::now() > deadline {
            return Err(ApiError::new("launchpad/build-timeout", "打包超时"));
        }
        thread::sleep(Duration::from_millis(100));
    }
}

pub fn build_and_wait(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    start_build(core, id)?;
    let build = ensure_build(core, id);
    let payload = wait_build(&build, Duration::from_secs(30 * 60))?;
    Ok(serde_json::json!({ "build": payload }))
}

pub fn cancel_build(core: &Arc<Core>, id: &str) -> Result<serde_json::Value, ApiError> {
    let build = ensure_build(core, id);
    let _op = build.op.lock().unwrap();
    let alive = build.data.lock().unwrap().alive;
    if !alive {
        return Ok(serde_json::json!({ "ok": true, "cancelled": false }));
    }
    let pid = {
        let mut d = build.data.lock().unwrap();
        d.cancelled = true;
        d.status = "cancelling".to_string();
        append_build_locked(&mut d, "# 正在取消…".to_string(), 4000);
        d.pid
    };
    if let Some(pid) = pid {
        signal_group(pid, libc::SIGTERM);
        let deadline = Instant::now() + Duration::from_secs(6);
        while Instant::now() < deadline && build.data.lock().unwrap().alive {
            thread::sleep(Duration::from_millis(50));
        }
        if build.data.lock().unwrap().alive {
            signal_group(pid, libc::SIGKILL);
            let deadline2 = Instant::now() + Duration::from_secs(2);
            while Instant::now() < deadline2 && build.data.lock().unwrap().alive {
                thread::sleep(Duration::from_millis(50));
            }
        }
    }
    {
        let mut d = build.data.lock().unwrap();
        if d.alive {
            d.alive = false;
            d.pid = None;
            d.status = "cancelled".to_string();
        }
    }
    Ok(serde_json::json!({ "ok": true, "cancelled": true }))
}

fn format_size(bytes: u64) -> String {
    if bytes == 0 {
        return "0 B".to_string();
    }
    let units = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit < units.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if value >= 10.0 || unit == 0 {
        format!("{:.0} {}", value, units[unit])
    } else {
        format!("{:.1} {}", value, units[unit])
    }
}

pub fn zip_artifact(core: &Arc<Core>, id: &str, path: &str) -> Result<serde_json::Value, ApiError> {
    let build = ensure_build(core, id);
    let artifact = {
        let d = build.data.lock().unwrap();
        d.artifacts.iter().find(|a| a.path == path).cloned()
    };
    let Some(artifact) = artifact else {
        return Err(ApiError::new("launchpad/unknown-artifact", "找不到这个产物，请重新打包"));
    };
    if artifact.kind != "dir" {
        return Err(ApiError::new("launchpad/not-a-directory", "只有目录产物需要压缩"));
    }
    let base = artifact.path.trim_end_matches('/');
    let zip_path = format!("{}.zip", base);
    let _ = fs::remove_file(&zip_path);
    let output = Command::new("/usr/bin/ditto")
        .args(["-c", "-k", "--sequesterRsrc", "--keepParent", &artifact.path, &zip_path])
        .output()
        .map_err(|error| ApiError::new("launchpad/zip-failed", format!("压缩失败：{}", error)))?;
    if !output.status.success() {
        return Err(ApiError::new("launchpad/zip-failed", format!("压缩失败：{}", String::from_utf8_lossy(&output.stderr).trim())));
    }
    let meta = fs::metadata(&zip_path).map_err(|error| ApiError::new("launchpad/zip-failed", format!("读取 zip 失败：{}", error)))?;
    let zip = Artifact {
        kind: "file".to_string(),
        name: format!("{}.zip", artifact.name),
        path: zip_path.clone(),
        size: meta.len(),
        mtime: crate::scanner::now_ms(),
        files: None,
        preferred: Some(true),
    };
    let (artifacts, payload) = {
        let mut d = build.data.lock().unwrap();
        if !d.artifacts.iter().any(|a| a.path == zip.path) {
            d.artifacts.insert(0, zip.clone());
        }
        append_build_locked(&mut d, format!("# 已压缩：{}（{}）", zip.path, format_size(zip.size)), 4000);
        let artifacts = d.artifacts.clone();
        let payload = build_payload_from(&d, now());
        (artifacts, payload)
    };
    Ok(serde_json::json!({ "artifact": zip, "artifacts": artifacts, "build": payload }))
}

pub fn artifact_of(core: &Arc<Core>, id: &str, path: &str) -> Option<Artifact> {
    let build = core.data.lock().unwrap().builds.get(id).cloned()?;
    let d = build.data.lock().unwrap();
    d.artifacts.iter().find(|a| a.path == path).cloned()
}

pub fn reveal_artifact(core: &Arc<Core>, id: &str, path: &str) -> Result<(), ApiError> {
    let artifact = artifact_of(core, id, path)
        .ok_or_else(|| ApiError::new("launchpad/unknown-artifact", "找不到这个产物，请重新打包"))?;
    let mut command = Command::new("open");
    if artifact.kind == "dir" {
        command.arg(&artifact.path);
    } else {
        command.arg("-R").arg(&artifact.path);
    }
    let _ = command.spawn();
    Ok(())
}

pub fn save_artifact(
    app: &tauri::AppHandle,
    core: &Arc<Core>,
    id: &str,
    path: &str,
) -> Result<serde_json::Value, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let artifact = artifact_of(core, id, path)
        .ok_or_else(|| ApiError::new("launchpad/unknown-artifact", "找不到这个产物，请重新打包"))?;
    if artifact.kind != "file" {
        return Err(ApiError::new("launchpad/not-a-file", "这个产物不是文件"));
    }
    if !Path::new(&artifact.path).exists() {
        return Err(ApiError::new("launchpad/not-a-file", "产物文件已经不存在，请重新打包"));
    }
    let picked = app
        .dialog()
        .file()
        .set_title("保存产物")
        .set_file_name(&artifact.name)
        .blocking_save_file();
    let Some(file_path) = picked else {
        return Ok(serde_json::json!({ "ok": true, "saved": false }));
    };
    let dest = file_path
        .into_path()
        .map_err(|error| ApiError::new("launchpad/save-failed", format!("无法选择保存位置：{}", error)))?;
    if dest == Path::new(&artifact.path) {
        return Ok(serde_json::json!({ "ok": true, "saved": true, "path": dest.to_string_lossy() }));
    }
    fs::copy(&artifact.path, &dest).map_err(|error| ApiError::new("launchpad/save-failed", format!("保存失败：{}", error)))?;
    Ok(serde_json::json!({ "ok": true, "saved": true, "path": dest.to_string_lossy() }))
}

pub fn mark_stop_requested_by_pids(core: &Arc<Core>, pids: &[u32]) {
    let runtimes: Vec<Arc<Runtime>> = {
        let data = core.data.lock().unwrap();
        data.runtimes.values().cloned().collect()
    };
    for rt in runtimes {
        let mut d = rt.data.lock().unwrap();
        if let Some(pid) = d.pid {
            let group_hit = pids.iter().any(|target| {
                *target == pid || unsafe { libc::getpgid(*target as i32) == pid as i32 }
            });
            if group_hit {
                d.stop_requested = true;
                if d.status == "running" || d.status == "starting" || d.status == "paused" {
                    d.status = "stopping".to_string();
                }
            }
        }
    }
}

pub fn orphan_view(rt: &Arc<Runtime>) -> Option<ProjectView> {
    let d = rt.data.lock().unwrap();
    let snapshot = d.snapshot.clone()?;
    let command = CommandView {
        preview: d.command_line.clone(),
        cwd: d.cwd.clone(),
        label: d.label.clone(),
        error: None,
        warnings: Vec::new(),
    };
    let build = BuildView { preview: String::new(), cwd: snapshot.dir.clone(), label: String::new(), error: None };
    Some(ProjectView {
        id: snapshot.id.clone(),
        kind: snapshot.kind.clone(),
        name: snapshot.name.clone(),
        rel: snapshot.rel.clone(),
        dir: snapshot.dir.clone(),
        main_class: snapshot.main_class.clone(),
        artifact_id: None,
        jar: snapshot.jar.clone(),
        declared_profile: snapshot.declared_profile.clone(),
        script: snapshot.script.clone(),
        scripts: Vec::new(),
        package_manager: snapshot.package_manager.clone(),
        framework: snapshot.framework.clone(),
        suggested_port: snapshot.suggested_port,
        git_repo: snapshot.git_repo.clone(),
        overrides: Overrides::default(),
        mode: d.mode.clone(),
        command,
        build,
        orphan: true,
    })
}


/** Stop every managed process group when the app is quitting. */
pub fn shutdown_all(core: &Arc<Core>) {
    let (runtimes, builds) = {
        let data = core.data.lock().unwrap();
        let runtimes: Vec<Arc<Runtime>> = data.runtimes.values().cloned().collect();
        let builds: Vec<Arc<Build>> = data.builds.values().cloned().collect();
        (runtimes, builds)
    };
    let mut pids: Vec<u32> = Vec::new();
    for rt in &runtimes {
        let mut d = rt.data.lock().unwrap();
        if d.alive {
            d.stop_requested = true;
            if let Some(pid) = d.pid {
                pids.push(pid);
                signal_group(pid, libc::SIGTERM);
            }
        }
    }
    for build in &builds {
        let mut d = build.data.lock().unwrap();
        if d.alive {
            d.cancelled = true;
            if let Some(pid) = d.pid {
                pids.push(pid);
                signal_group(pid, libc::SIGTERM);
            }
        }
    }
    if pids.is_empty() {
        return;
    }
    let deadline = Instant::now() + Duration::from_millis(1600);
    while Instant::now() < deadline {
        let still_running = runtimes
            .iter()
            .any(|rt| rt.data.lock().unwrap().alive)
            || builds.iter().any(|b| b.data.lock().unwrap().alive);
        if !still_running {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    for pid in pids {
        signal_group(pid, libc::SIGKILL);
    }
}
