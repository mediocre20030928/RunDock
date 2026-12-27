use serde_json::{json, Value};
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;

fn git_env() -> [(&'static str, &'static str); 5] {
    [
        ("GIT_TERMINAL_PROMPT", "0"),
        ("GIT_OPTIONAL_LOCKS", "0"),
        ("GIT_CONFIG_COUNT", "0"),
        ("GIT_PAGER", "cat"),
        ("LC_ALL", "C"),
    ]
}

pub fn find_git() -> &'static str {
    static GIT: OnceLock<String> = OnceLock::new();
    GIT.get_or_init(|| {
        if let Ok(path) = std::env::var("PATH") {
            for dir in path.split(':') {
                let candidate = Path::new(dir).join("git");
                if candidate.is_file() {
                    return candidate.to_string_lossy().to_string();
                }
            }
        }
        for candidate in ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"] {
            if Path::new(candidate).is_file() {
                return candidate.to_string();
            }
        }
        "git".to_string()
    })
}

fn run_git(cwd: &str, args: &[String]) -> Result<std::process::Output, String> {
    if cwd.is_empty() || !Path::new(cwd).is_dir() {
        return Err(format!("目录不存在：{}", cwd));
    }
    let mut command = Command::new(find_git());
    command.arg("-C").arg(cwd);
    for arg in args {
        command.arg(arg);
    }
    for (key, value) in git_env() {
        command.env(key, value);
    }
    command.output().map_err(|error| format!("无法运行 git：{}", error))
}

fn stderr_text(output: &std::process::Output) -> String {
    let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !err.is_empty() { err } else if !out.is_empty() { out } else { format!("git 退出码 {:?}", output.status.code()) }
}

pub fn repo_root(dir: &str) -> Option<String> {
    if !Path::new(dir).is_dir() {
        return None;
    }
    let output = run_git(dir, &["rev-parse".into(), "--show-toplevel".into()]).ok()?;
    if !output.status.success() {
        return None;
    }
    let root = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if root.is_empty() {
        return None;
    }
    Some(std::fs::canonicalize(&root).map(|p| p.to_string_lossy().to_string()).unwrap_or(root))
}

pub fn status(cwd: &str) -> Value {
    let args: Vec<String> = ["status", "--porcelain=v2", "--branch", "-z"].iter().map(|s| s.to_string()).collect();
    let output = match run_git(cwd, &args) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    if !output.status.success() {
        return json!({ "ok": false, "error": stderr_text(&output) });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut branch = String::new();
    let mut upstream: Option<String> = None;
    let mut ahead = 0i64;
    let mut behind = 0i64;
    let mut oid = String::new();
    let mut entries = 0usize;
    for record in text.split('\0') {
        if record.is_empty() {
            continue;
        }
        if let Some(rest) = record.strip_prefix("# branch.head ") {
            branch = rest.to_string();
        } else if let Some(rest) = record.strip_prefix("# branch.upstream ") {
            upstream = Some(rest.to_string());
        } else if let Some(rest) = record.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(value) = part.strip_prefix('+') {
                    ahead = value.parse().unwrap_or(0);
                } else if let Some(value) = part.strip_prefix('-') {
                    behind = value.parse().unwrap_or(0);
                }
            }
        } else if let Some(rest) = record.strip_prefix("# branch.oid ") {
            oid = rest.to_string();
        } else if !record.starts_with('#') {
            entries += 1;
        }
    }
    if branch == "(detached)" {
        branch = "HEAD".to_string();
    }
    let repo_root = repo_root(cwd).unwrap_or_else(|| cwd.to_string());
    json!({
        "ok": true,
        "cwd": cwd,
        "repoRoot": repo_root,
        "branch": branch,
        "upstream": upstream,
        "ahead": ahead,
        "behind": behind,
        "oid": oid,
        "entries": entries,
    })
}

fn parse_decoration(decoration: &str) -> Vec<Value> {
    let mut refs = Vec::new();
    for raw in decoration.split(',') {
        let mut token = raw.trim().to_string();
        if token.is_empty() {
            continue;
        }
        if let Some(rest) = token.strip_prefix("HEAD -> ") {
            token = rest.to_string();
        }
        if token == "HEAD" {
            continue;
        }
        if let Some(rest) = token.strip_prefix("tag: ") {
            let name = rest.strip_prefix("refs/tags/").unwrap_or(rest).to_string();
            if !name.is_empty() {
                refs.push(json!({ "name": name, "kind": "tag" }));
            }
            continue;
        }
        if let Some(name) = token.strip_prefix("refs/heads/") {
            refs.push(json!({ "name": name, "kind": "branch" }));
            continue;
        }
        if let Some(name) = token.strip_prefix("refs/remotes/") {
            if !name.is_empty() && !name.ends_with("/HEAD") {
                refs.push(json!({ "name": name, "kind": "remote" }));
            }
        }
    }
    refs
}

pub fn history(cwd: &str, scope: &str, limit: usize) -> Value {
    let limit = limit.clamp(1, 500);
    let format = "--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%s%x00%D%x1e";
    let mut args: Vec<String> = vec![
        "log".into(),
        "--date-order".into(),
        "--decorate=full".into(),
        format.into(),
    ];
    let scope_text = if scope.is_empty() { "all" } else { scope };
    if scope_text == "current" {
        args.push("HEAD".into());
    } else {
        args.push("--branches".into());
        args.push("--tags".into());
        args.push("--remotes".into());
        if run_git(cwd, &["rev-parse".into(), "--verify".into(), "HEAD".into()]).map(|o| o.status.success()).unwrap_or(false) {
            args.push("HEAD".into());
        }
    }
    args.push(format!("--max-count={}", limit + 1));
    let output = match run_git(cwd, &args) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    if !output.status.success() {
        let error = stderr_text(&output);
        let lower = error.to_lowercase();
        if lower.contains("does not have any commits") || lower.contains("unknown revision") || lower.contains("bad default revision") {
            return json!({ "ok": true, "commits": [], "hasMore": false, "scope": scope_text });
        }
        return json!({ "ok": false, "error": error });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut commits = Vec::new();
    for raw in text.split('\u{1e}') {
        let record = raw.trim_start_matches(['\n', '\r']);
        if record.is_empty() {
            continue;
        }
        let fields: Vec<&str> = record.split('\u{0}').collect();
        if fields.len() < 7 {
            continue;
        }
        let parents: Vec<String> = fields[1].split_whitespace().map(|s| s.to_string()).collect();
        commits.push(json!({
            "sha": fields[0],
            "parents": parents,
            "author": fields[2],
            "authorEmail": fields[3],
            "date": fields[4],
            "subject": fields[5],
            "refs": parse_decoration(fields[6]),
        }));
    }
    let has_more = commits.len() > limit;
    if has_more {
        commits.truncate(limit);
    }
    json!({ "ok": true, "commits": commits, "hasMore": has_more, "scope": scope_text })
}

pub fn branches(cwd: &str) -> Value {
    let args: Vec<String> = ["for-each-ref", "--format=%(HEAD)%00%(refname:short)", "refs/heads"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let output = match run_git(cwd, &args) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    if !output.status.success() {
        return json!({ "ok": false, "error": stderr_text(&output) });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut current = String::new();
    let mut branches = Vec::new();
    for line in text.lines() {
        let mut parts = line.splitn(2, '\0');
        let head = parts.next().unwrap_or("").trim();
        let name = parts.next().unwrap_or("").trim();
        if name.is_empty() {
            continue;
        }
        if head == "*" {
            current = name.to_string();
        }
        branches.push(json!({ "name": name, "current": head == "*" }));
    }
    let user_name = run_git(cwd, &["config".into(), "user.name".into()])
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
        .unwrap_or_default();
    let user_email = run_git(cwd, &["config".into(), "user.email".into()])
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
        .unwrap_or_default();
    json!({
        "ok": true,
        "current": current,
        "branches": branches,
        "user": { "name": user_name, "email": user_email },
    })
}

pub fn changes(cwd: &str) -> Value {
    let args: Vec<String> = ["status", "--porcelain=v1", "--untracked-files=normal"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let output = match run_git(cwd, &args) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    if !output.status.success() {
        return json!({ "ok": false, "error": stderr_text(&output) });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut files = Vec::new();
    for line in text.lines() {
        if line.len() < 4 {
            continue;
        }
        let code = line[..2].trim();
        let path = line[3..].trim().to_string();
        if path.is_empty() {
            continue;
        }
        let status = match code.chars().next().unwrap_or('M') {
            '?' => "??",
            'A' => "A",
            'D' => "D",
            'R' => "R",
            'C' => "C",
            'U' => "U",
            _ => "M",
        };
        files.push(json!({ "status": status, "path": path }));
        if files.len() >= 600 {
            break;
        }
    }
    let count = files.len();
    json!({ "ok": true, "count": count, "files": files })
}

pub fn checkout(cwd: &str, branch: &str) -> Value {
    let name = branch.trim();
    if name.is_empty() || name.starts_with('-') || name.contains(char::is_whitespace) {
        return json!({ "ok": false, "error": "分支名不合法" });
    }
    let verify = run_git(
        cwd,
        &[
            "rev-parse".into(),
            "--verify".into(),
            "--quiet".into(),
            format!("refs/heads/{}", name),
        ],
    );
    let exists = match verify {
        Ok(output) => output.status.success(),
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    if !exists {
        return json!({ "ok": false, "error": "本地分支不存在，请刷新后再试" });
    }
    let output = match run_git(cwd, &["checkout".into(), name.to_string()]) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    let success = output.status.success();
    let message = if success {
        String::from_utf8_lossy(&output.stderr).trim().to_string()
    } else {
        stderr_text(&output)
    };
    json!({
        "ok": success,
        "branch": name,
        "output": message,
        "error": if success { Value::Null } else { Value::String(message) },
    })
}

pub fn action(cwd: &str, action: &str) -> Value {
    let args: Vec<String> = match action {
        "fetch" => vec!["fetch".into(), "--prune".into()],
        "pull" => vec!["pull".into(), "--ff-only".into()],
        "push" => vec!["push".into()],
        _ => return json!({ "ok": false, "error": "不支持的 Git 操作" }),
    };
    let output = match run_git(cwd, &args) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let mut text = String::new();
    if !stdout.is_empty() {
        text.push_str(&stdout);
    }
    if !stderr.is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    if text.chars().count() > 6000 {
        text = text.chars().take(6000).collect();
    }
    let success = output.status.success();
    json!({
        "ok": success,
        "action": action,
        "output": text,
        "error": if success { Value::Null } else { Value::String(if text.is_empty() { "git 执行失败".to_string() } else { text.clone() }) },
    })
}

pub fn show(cwd: &str, sha: &str) -> Value {
    let target = sha.trim();
    if target.is_empty() || target.len() > 64 || !target.chars().all(|c| c.is_ascii_hexdigit()) {
        return json!({ "ok": false, "error": "提交哈希不合法" });
    }
    let args: Vec<String> = vec![
        "show".into(),
        "--name-status".into(),
        "--format=".into(),
        "--find-renames".into(),
        "--first-parent".into(),
        "-m".into(),
        target.to_string(),
    ];
    let output = match run_git(cwd, &args) {
        Ok(output) => output,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    if !output.status.success() {
        return json!({ "ok": false, "error": stderr_text(&output) });
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut files = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, '\t');
        let code = parts.next().unwrap_or("").trim().to_string();
        let path = parts.next().unwrap_or("").trim().to_string();
        if path.is_empty() {
            continue;
        }
        let status = code.chars().next().unwrap_or('M').to_string();
        files.push(json!({ "status": status, "path": path }));
        if files.len() >= 400 {
            break;
        }
    }
    json!({ "ok": true, "sha": target, "files": files })
}
