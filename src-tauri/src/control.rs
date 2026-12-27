//! Local control channel for the CLI and MCP server.
//!
//! The GUI app runs a tiny loopback-only JSON-RPC HTTP server and writes its
//! port + random token to `control.json` next to `state.json` (mode 0600 on
//! Unix). `launchpad <command>` and `launchpad mcp` reuse the same binary to
//! talk to the running app; if the app is not running, they spawn it once and
//! wait for the control channel to appear.

use crate::state::{self, Core};
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct RpcError {
    pub code: String,
    pub message: String,
}

impl RpcError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

#[derive(serde::Deserialize)]
struct ControlFile {
    port: u16,
    token: String,
    #[serde(default)]
    #[allow(dead_code)]
    pid: u32,
    #[serde(default)]
    #[allow(dead_code)]
    version: String,
}

pub fn cli_control_path() -> PathBuf {
    state::cli_data_dir().join("control.json")
}

fn gui_control_path(core: &Core) -> PathBuf {
    core.state_file
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("control.json")
}

fn write_control_file(path: &Path, payload: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| format!("无法创建数据目录：{error}"))?;
    }
    let tmp = path.with_extension(format!("json.tmp-{}", std::process::id()));
    fs::write(&tmp, payload).map_err(|error| format!("无法写入控制文件：{error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|error| format!("无法写入控制文件：{error}"))
}

fn random_token() -> String {
    let mut bytes = [0u8; 16];
    if let Ok(mut file) = fs::File::open("/dev/urandom") {
        if file.read_exact(&mut bytes).is_ok() {
            return hex(&bytes);
        }
    }
    // Fallback for systems without /dev/urandom (mix time, pid and address).
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
        .hash(&mut hasher);
    std::process::id().hash(&mut hasher);
    (&bytes as *const _ as usize).hash(&mut hasher);
    let first = hasher.finish().to_le_bytes();
    let mut hasher2 = std::collections::hash_map::DefaultHasher::new();
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
        .hash(&mut hasher2);
    1u8.hash(&mut hasher2);
    let second = hasher2.finish().to_le_bytes();
    bytes[..8].copy_from_slice(&first);
    bytes[8..].copy_from_slice(&second);
    hex(&bytes)
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[(byte >> 4) as usize] as char);
        out.push(DIGITS[(byte & 0x0f) as usize] as char);
    }
    out
}

fn allowed_method(method: &str) -> bool {
    matches!(
        method,
        "scan"
            | "projects"
            | "state"
            | "logs"
            | "start"
            | "stop"
            | "restart"
            | "pause"
            | "resume"
            | "build"
            | "buildAndWait"
            | "cancelBuild"
            | "clearLogs"
            | "cleanOutputs"
            | "previewProject"
            | "saveProject"
            | "saveSettings"
            | "detectTools"
            | "toolVersions"
            | "exportConfig"
            | "importConfig"
            | "bootstrap"
    )
}

pub fn start(app: tauri::AppHandle, core: Arc<Core>) -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|error| format!("控制接口启动失败：{error}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|error| format!("控制接口启动失败：{error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("控制接口启动失败：{error}"))?
        .port();
    let token = random_token();
    let path = gui_control_path(&core);
    let payload = json!({
        "port": port,
        "token": token,
        "pid": std::process::id(),
        "version": env!("CARGO_PKG_VERSION"),
    })
    .to_string();
    let thread_token = token.clone();
    std::thread::Builder::new()
        .name("rundock-control".into())
        .spawn(move || accept_loop(listener, app, core, thread_token))
        .map_err(|error| format!("控制接口线程启动失败：{error}"))?;
    write_control_file(&path, &payload)?;
    Ok(port)
}

pub fn cleanup(core: &Arc<Core>) {
    let path = gui_control_path(core);
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(value) = serde_json::from_str::<Value>(&text) {
            if value.get("pid").and_then(|v| v.as_u64()) == Some(std::process::id() as u64) {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn accept_loop(listener: TcpListener, app: tauri::AppHandle, core: Arc<Core>, token: String) {
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                let app = app.clone();
                let core = core.clone();
                let token = token.clone();
                let _ = std::thread::Builder::new()
                    .name("rundock-rpc".into())
                    .spawn(move || {
                        let _ = handle_connection(stream, &app, &core, &token);
                    });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(120)),
        }
    }
}

fn respond(stream: &mut TcpStream, status: u16, body: &str) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        _ => "Error",
    };
    write!(
        stream,
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        reason,
        body.len(),
        body
    )?;
    stream.flush()
}

fn handle_connection(stream: TcpStream, app: &tauri::AppHandle, core: &Arc<Core>, token: &str) -> std::io::Result<()> {
    let mut writer = stream;
    let _ = writer.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = writer.set_write_timeout(Some(Duration::from_secs(30)));
    let clone = writer.try_clone()?;
    let mut reader = BufReader::new(clone);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");
    let mut provided_token = String::new();
    let mut content_length = 0usize;
    for _ in 0..100 {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            let name = name.trim().to_ascii_lowercase();
            let value = value.trim();
            if name == "x-rundock-token" {
                provided_token = value.to_string();
            } else if name == "content-length" {
                content_length = value.parse::<usize>().unwrap_or(0);
            }
        }
    }
    if method != "POST" || path != "/rpc" {
        return respond(
            &mut writer,
            404,
            &json!({"ok": false, "error": {"code": "not-found", "message": "not found"}}).to_string(),
        );
    }
    if token.is_empty() || provided_token != token {
        return respond(
            &mut writer,
            401,
            &json!({"ok": false, "error": {"code": "unauthorized", "message": "invalid control token"}}).to_string(),
        );
    }
    if content_length == 0 || content_length > 4 * 1024 * 1024 {
        return respond(
            &mut writer,
            400,
            &json!({"ok": false, "error": {"code": "bad-request", "message": "invalid body size"}}).to_string(),
        );
    }
    let mut body = vec![0u8; content_length];
    reader.read_exact(&mut body)?;
    let request: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(_) => {
            return respond(
                &mut writer,
                400,
                &json!({"ok": false, "error": {"code": "bad-request", "message": "invalid JSON"}}).to_string(),
            );
        }
    };
    let api_method = request.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = request.get("params").cloned().unwrap_or(Value::Null);
    let response = if api_method == "ping" {
        json!({
            "ok": true,
            "result": { "version": env!("CARGO_PKG_VERSION"), "pid": std::process::id() }
        })
    } else if !allowed_method(api_method) {
        json!({
            "ok": false,
            "error": { "code": "launchpad/forbidden", "message": format!("method is not exposed to the agent API: {}", api_method) }
        })
    } else {
        match crate::api::handle(app, core, api_method, params) {
            Ok(result) => json!({ "ok": true, "result": result }),
            Err(error) => json!({ "ok": false, "error": { "code": error.code, "message": error.message } }),
        }
    };
    respond(&mut writer, 200, &response.to_string())
}

pub struct Client {
    port: u16,
    token: String,
}

impl Client {
    pub fn connect_or_launch() -> Result<Client, String> {
        if let Some(client) = wait_existing(Duration::from_millis(0)) {
            return Ok(client);
        }
        let path = cli_control_path();
        if path.exists() {
            // A stale control file is common after a crash; give a just-started
            // app a brief moment before deciding to relaunch it.
            if let Some(client) = wait_existing(Duration::from_millis(900)) {
                return Ok(client);
            }
            let _ = fs::remove_file(&path);
        }
        launch_backend()?;
        if let Some(client) = wait_existing(Duration::from_secs(25)) {
            return Ok(client);
        }
        Err(format!(
            "RunDock did not become ready. If RunDock is already running an older build, quit and reopen RunDock.app once, then retry. Control file: {}",
            path.display()
        ))
    }

    fn ping(&self) -> Result<Value, RpcError> {
        self.rpc_timeout("ping", Value::Null, Duration::from_millis(1500))
    }

    pub fn rpc(&self, method: &str, params: Value) -> Result<Value, RpcError> {
        self.rpc_timeout(method, params, Duration::from_secs(120))
    }

    pub fn rpc_timeout(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, RpcError> {
        let body = json!({ "method": method, "params": params }).to_string();
        let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).map_err(|error| {
            RpcError::new(
                "launchpad/disconnected",
                format!("cannot connect to the RunDock control server: {error}"),
            )
        })?;
        let _ = stream.set_read_timeout(Some(timeout));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
        let request = format!(
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nX-Rundock-Token: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            self.token,
            body.len(),
            body
        );
        stream.write_all(request.as_bytes()).map_err(|error| {
            RpcError::new("launchpad/write-failed", format!("cannot write to the RunDock control server: {error}"))
        })?;
        stream.flush().map_err(|error| {
            RpcError::new("launchpad/write-failed", format!("cannot write to the RunDock control server: {error}"))
        })?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).map_err(|error| {
            if matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) {
                RpcError::new("launchpad/timeout", format!("RunDock did not respond within {}s", timeout.as_secs()))
            } else {
                RpcError::new("launchpad/read-failed", format!("lost connection to RunDock: {error}"))
            }
        })?;
        let text = String::from_utf8_lossy(&raw);
        let (head, body) = text.split_once("\r\n\r\n").ok_or_else(|| {
            RpcError::new("launchpad/bad-response", "RunDock returned an invalid HTTP response")
        })?;
        let status = head
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .unwrap_or("");
        if status != "200" {
            return Err(RpcError::new(
                "launchpad/bad-response",
                format!("RunDock control server returned HTTP {}", if status.is_empty() { "?" } else { status }),
            ));
        }
        let response: Value = serde_json::from_str(body).map_err(|error| {
            RpcError::new("launchpad/bad-response", format!("RunDock returned invalid JSON: {error}"))
        })?;
        if response.get("ok").and_then(|value| value.as_bool()) == Some(true) {
            return Ok(response.get("result").cloned().unwrap_or(Value::Null));
        }
        let error = response.get("error").cloned().unwrap_or(Value::Null);
        Err(RpcError::new(
            error.get("code").and_then(|value| value.as_str()).unwrap_or("launchpad/internal"),
            error
                .get("message")
                .and_then(|value| value.as_str())
                .unwrap_or("RunDock returned an error"),
        ))
    }
}

fn wait_existing(timeout: Duration) -> Option<Client> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(text) = fs::read_to_string(cli_control_path()) {
            if let Ok(info) = serde_json::from_str::<ControlFile>(&text) {
                if info.port != 0 && !info.token.is_empty() {
                    let client = Client { port: info.port, token: info.token };
                    if client.ping().is_ok() {
                        return Some(client);
                    }
                }
            }
        }
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn launch_backend() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|error| format!("无法定位 RunDock 可执行文件：{error}"))?;
    let exe = fs::canonicalize(&exe).unwrap_or(exe);
    Command::new(&exe)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("无法启动 RunDock：{error}"))?;
    Ok(())
}
