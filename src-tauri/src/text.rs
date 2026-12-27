use crate::model::Hint;
use regex::Regex;
use std::sync::OnceLock;

fn ansi_patterns() -> &'static Vec<Regex> {
    static PATS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATS.get_or_init(|| {
        vec![
            Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]").unwrap(),
            Regex::new(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)").unwrap(),
            Regex::new(r"\x1b[@-Z\\-_]").unwrap(),
        ]
    })
}

pub fn strip_ansi(text: &str) -> String {
    let mut out = text.to_string();
    for pattern in ansi_patterns() {
        out = pattern.replace_all(&out, "").to_string();
    }
    out
}

fn clean_line(line: &str) -> String {
    let mut text = strip_ansi(line).trim_end().to_string();
    if text.chars().count() > 4000 {
        text = text.chars().take(4000).collect::<String>() + "…";
    }
    text
}

/** Splits arbitrary byte chunks into console lines (\\n, \\r\\n and \\r all terminate). */
#[derive(Default)]
pub struct LineAssembler {
    pending: Vec<u8>,
}

impl LineAssembler {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(bytes);
        let mut lines = Vec::new();
        loop {
            let Some(pos) = self.pending.iter().position(|b| *b == b'\n' || *b == b'\r') else { break };
            let terminator = self.pending[pos];
            let mut consume = pos + 1;
            if terminator == b'\r' && self.pending.get(pos + 1) == Some(&b'\n') {
                consume += 1;
            }
            let raw: Vec<u8> = self.pending.drain(..consume).collect();
            let text = String::from_utf8_lossy(&raw[..raw.len().min(pos)]);
            lines.push(clean_line(&text));
        }
        if self.pending.len() > 65536 {
            let raw = std::mem::take(&mut self.pending);
            lines.push(clean_line(&String::from_utf8_lossy(&raw)));
        }
        lines
    }

    pub fn flush(&mut self) -> Option<String> {
        if self.pending.is_empty() {
            return None;
        }
        let raw = std::mem::take(&mut self.pending);
        Some(clean_line(&String::from_utf8_lossy(&raw)))
    }
}

fn url_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"https?://[^\s"'<>)\]]+"#).unwrap())
}

fn port_patterns() -> &'static Vec<Regex> {
    static RE: OnceLock<Vec<Regex>> = OnceLock::new();
    RE.get_or_init(|| {
        vec![
            Regex::new(r"(?i)Tomcat started on port(?:\(s\))?:?\s*(\d{2,5})").unwrap(),
            Regex::new(r"(?i)Netty started on port(?:\(s\))?:?\s*(\d{2,5})").unwrap(),
            Regex::new(r"(?i)Listening on (?:port )?(\d{2,5})").unwrap(),
            Regex::new(r"(?i)(?:Local|Network):\s+https?://[^:/]+:(\d{2,5})").unwrap(),
            Regex::new(r"(?i)port\s+(\d{2,5})\s+(?:with context path|\(http\))").unwrap(),
        ]
    })
}

fn context_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)with context path '([^']+)'").unwrap())
}

/// URLs and a listening port found in one output line.
pub fn extract_endpoints(line: &str) -> (Vec<String>, Option<u16>) {
    let mut urls = Vec::new();
    for capture in url_regex().find_iter(line) {
        let cleaned = capture.as_str().trim_end_matches(|c| matches!(c, '.' | ',' | ';' | ':'));
        if !cleaned.is_empty() && urls.len() < 6 && !urls.iter().any(|u| u == cleaned) {
            urls.push(cleaned.to_string());
        }
    }
    let mut port = None;
    for pattern in port_patterns() {
        if let Some(caps) = pattern.captures(line) {
            if let Some(value) = caps.get(1).and_then(|m| m.as_str().parse::<u16>().ok()) {
                if value > 0 {
                    port = Some(value);
                    break;
                }
            }
        }
    }
    // Fall back to a localhost URL with a context path when the line had one.
    if urls.is_empty() {
        if let Some(port) = port {
            let ctx = context_regex().captures(line).and_then(|c| c.get(1)).map(|m| m.as_str().trim_end_matches('/').to_string()).unwrap_or_default();
            urls.push(format!("http://localhost:{}{}", port, if ctx == "/" { "" } else { &ctx }));
        }
    }
    (urls, port)
}

fn diagnostics() -> &'static Vec<(Regex, &'static str, &'static str)> {
    static RULES: OnceLock<Vec<(Regex, &'static str, &'static str)>> = OnceLock::new();
    RULES.get_or_init(|| {
        let rule = |p: &str, code: &'static str, msg: &'static str| (Regex::new(p).unwrap(), code, msg);
        vec![
            rule(r"(?i)Port \d{2,5} was already in use", "port-in-use", "端口已被占用：先停掉占用它的进程，或在项目设置里改端口。"),
            rule(r"(?i)Address already in use|EADDRINUSE", "port-in-use", "端口已被占用：先停掉占用它的进程，或换一个端口。"),
            rule(r"(?i)command not found|: not found$", "missing-command", "找不到命令：在设置里检查 Maven / Java / Node 的路径是否正确。"),
            rule(r"(?i)Could not resolve dependencies|Could not find artifact|Non-resolvable parent POM", "dependency", "依赖解析失败：先在 backend 根目录执行一次 mvn -DskipTests install，再回来启动。"),
            rule(r"(?i)No plugin found for prefix 'spring-boot'|Unable to find a suitable main class|Could not find or load main class", "no-main-class", "没有找到可启动的主类：确认这个模块是 Spring Boot 应用，或在项目设置里换启动方式。"),
            rule(r"(?i)COMPILATION ERROR|Compilation failure", "compile", "编译失败：先修掉日志里第一个 ERROR 指向的源码，再重启。"),
            rule(r"(?i)BUILD FAILURE", "build", "Maven 构建失败，往上翻第一个 ERROR。"),
            rule(r"(?i)Web server failed to start|Application run failed", "startup", "应用启动失败：通常是端口、数据库/Redis 连接或配置问题，看日志里的 Caused by。"),
            rule(r"OutOfMemoryError", "oom", "JVM 内存不足：把项目设置里的 JVM 参数调大，例如 -Xmx2g。"),
            rule(r"(?i)Cannot find module|npm ERR! code ENOENT|failed to load config", "node-modules", "前端依赖缺失：先在项目目录执行 npm install（或 pnpm install）。"),
            rule(r"(?i)ENOENT: no such file or directory", "missing-path", "路径不存在：检查项目目录、jar 路径或工作目录。"),
            rule(r"(?i)Java home|JAVA_HOME|UnsupportedClassVersionError", "java-version", "Java 版本不匹配：在设置里把 Java 路径指向正确的 JDK（例如 JDK 8/17）。"),
            rule(r#"(?i)Exception in thread "main"|Error: Could not find or load"#, "main-exception", "主线程异常退出，看日志里第一条 Exception 的堆栈。"),
        ]
    })
}

pub fn detect_line(line: &str) -> Option<Hint> {
    for (pattern, code, message) in diagnostics() {
        if pattern.is_match(line) {
            return Some(Hint { code: (*code).to_string(), message: (*message).to_string(), line: line.to_string() });
        }
    }
    None
}

pub fn detect_diagnostic(lines: &[String]) -> Option<Hint> {
    for line in lines.iter().rev() {
        if let Some(hint) = detect_line(line) {
            return Some(hint);
        }
    }
    None
}

pub fn is_ready(kind: &str, line: &str) -> bool {
    let patterns: Vec<Regex> = if kind == "frontend" {
        vec![
            Regex::new(r"(?i)Local:\s+https?://").unwrap(),
            Regex::new(r"(?i)App running at").unwrap(),
            Regex::new(r"(?i)Compiled successfully").unwrap(),
            Regex::new(r"(?i)ready in \d+").unwrap(),
            Regex::new(r"(?i)VITE v[\d.]+ ready").unwrap(),
        ]
    } else {
        vec![
            Regex::new(r"(?i)Started [\w.$]+ in [\d.]+ seconds").unwrap(),
            Regex::new(r"(?i)Tomcat started on port").unwrap(),
            Regex::new(r"(?i)Netty started on port").unwrap(),
            Regex::new(r"(?i)LiveReload server is running").unwrap(),
        ]
    };
    patterns.iter().any(|p| p.is_match(line))
}
