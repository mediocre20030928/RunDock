use crate::model::{BuildSpec, Overrides, Project, Settings, Spec};
use regex::Regex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

fn key_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*$").unwrap())
}

pub fn parse_env_text(text: &str) -> (HashMap<String, String>, Vec<String>) {
    let mut env = HashMap::new();
    let mut errors = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some(index) = line.find('=') else { errors.push(raw.to_string()); continue };
        if index == 0 {
            errors.push(raw.to_string());
            continue;
        }
        let key = line[..index].trim();
        let value = &line[index + 1..];
        if !key_re().is_match(key) {
            errors.push(raw.to_string());
            continue;
        }
        env.insert(key.to_string(), value.to_string());
    }
    (env, errors)
}

pub fn split_args(input: &str) -> Vec<String> {
    let text = input.trim();
    if text.is_empty() {
        return Vec::new();
    }
    let mut words = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for ch in text.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                current.push(ch);
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            continue;
        }
        if ch.is_whitespace() {
            if !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
            continue;
        }
        current.push(ch);
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

pub fn shell_quote(value: &str) -> String {
    if value.is_empty() {
        return "''".to_string();
    }
    if value.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '@' | '%' | '+' | '=' | ':' | ',' | '.' | '/' | '-')) {
        return value.to_string();
    }
    format!("'{}'", value.replace('\'', "'\\''"))
}

pub fn render_command(argv: &[String]) -> String {
    argv.iter().map(|a| shell_quote(a)).collect::<Vec<_>>().join(" ")
}

fn resolve_java(value: &str) -> (String, Option<String>) {
    let text = value.trim();
    if text.is_empty() || text == "java" {
        return ("java".to_string(), None);
    }
    if text.ends_with("/java") || text.ends_with("\\java") || text.ends_with("/java.exe") {
        return (text.to_string(), None);
    }
    let home = text.trim_end_matches(['/', '\\']).to_string();
    let candidate = Path::new(&home).join("bin").join(if cfg!(windows) { "java.exe" } else { "java" });
    if Path::new(&home).is_dir() {
        if candidate.exists() {
            return (candidate.to_string_lossy().to_string(), Some(home));
        }
        return (text.to_string(), None);
    }
    if text.contains('/') || text.contains('\\') {
        return (candidate.to_string_lossy().to_string(), Some(home));
    }
    (text.to_string(), None)
}

fn package_manager_binary(pm: &str, settings: &Settings) -> String {
    let configured = match pm {
        "pnpm" => settings.pnpm_path.trim(),
        "yarn" => settings.yarn_path.trim(),
        _ => settings.npm_path.trim(),
    };
    if !configured.is_empty() {
        return configured.to_string();
    }
    match pm {
        "pnpm" => "pnpm".to_string(),
        "yarn" => "yarn".to_string(),
        _ => "npm".to_string(),
    }
}

fn env_errors(settings: &Settings, overrides: &Overrides) -> Vec<String> {
    let mut warnings = Vec::new();
    let global = parse_env_text(&settings.env_text);
    let project = parse_env_text(overrides.s("env_text"));
    if let Some(err) = global.1.first() {
        warnings.push(format!("全局环境变量格式不正确：{}", err));
    }
    if let Some(err) = project.1.first() {
        warnings.push(format!("项目环境变量格式不正确：{}", err));
    }
    warnings
}

fn merged_env(settings: &Settings, overrides: &Overrides) -> HashMap<String, String> {
    let mut env = parse_env_text(&settings.env_text).0;
    env.extend(parse_env_text(overrides.s("env_text")).0);
    let java_setting = overrides.java_path.as_deref().filter(|v| !v.trim().is_empty()).unwrap_or(&settings.java_path);
    let (_, home) = resolve_java(java_setting);
    if let Some(home) = home {
        env.insert("JAVA_HOME".to_string(), home);
    }
    env
}

pub fn build_launch_spec(project: &Project, settings: &Settings, overrides: &Overrides) -> Spec {
    let warnings = env_errors(settings, overrides);
    let default_mode = if project.is_spring() { "auto" } else { "script" };
    let mode_override = overrides.mode.as_deref().unwrap_or("");
    let mode = if mode_override.is_empty() { default_mode } else { mode_override };
    let cwd = {
        let value = overrides.cwd.as_deref().unwrap_or("").trim();
        if value.is_empty() { project.dir.clone() } else { value.to_string() }
    };
    let env = merged_env(settings, overrides);
    let java_setting = overrides.java_path.as_deref().filter(|v| !v.trim().is_empty()).unwrap_or(&settings.java_path);
    let (java, _) = resolve_java(java_setting);

    if let Some(command) = overrides.command.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        return Spec {
            command_line: command.to_string(),
            cwd,
            label: "自定义命令".to_string(),
            error: None,
            warnings,
            env,
            mode: "custom".to_string(),
        };
    }

    if project.is_spring() {
        let jvm_args = split_args(overrides.s("jvm_args"));
        let program_args = split_args(overrides.s("program_args"));
        let profiles: Vec<String> = overrides
            .s("profiles")
            .split(|c| c == ',' || c == ' ')
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        if mode == "jar" || mode == "auto" {
            let override_jar = overrides.jar_path.as_deref().unwrap_or("").trim();
            let project_jar = project.jar.as_ref().map(|j| j.path.clone()).unwrap_or_default();
            let mut jar = if mode == "auto" {
                if !project_jar.is_empty() { project_jar } else { override_jar.to_string() }
            } else if !override_jar.is_empty() {
                override_jar.to_string()
            } else {
                project_jar
            };
            if !jar.is_empty() && crate::scanner::is_encrypted_jar(&jar) {
                return Spec {
                    command_line: String::new(),
                    cwd,
                    label: "java -jar".to_string(),
                    error: Some(format!(
                        "已跳过 encrypted jar：{}（RunDock 不会自动启动 encrypted jar，请使用普通 jar 或重新打包）",
                        jar
                    )),
                    warnings,
                    env,
                    mode: mode.to_string(),
                };
            }
            if jar.is_empty() && mode == "jar" {
                return Spec {
                    command_line: String::new(),
                    cwd,
                    label: "java -jar".to_string(),
                    error: Some("没有找到可运行的 jar：先打包该模块，或在项目设置里把启动方式改成 Maven。".to_string()),
                    warnings,
                    env,
                    mode: mode.to_string(),
                };
            }
            if jar.is_empty() {
                jar = "<target/*.jar>".to_string();
            }
            let label = if mode == "auto" { "java -jar（启动前自动编译）" } else { "java -jar" };
            let mut argv: Vec<String> = vec![java];
            argv.extend(jvm_args.iter().cloned());
            argv.push("-jar".to_string());
            argv.push(jar);
            if !profiles.is_empty() {
                argv.push(format!("--spring.profiles.active={}", profiles.join(",")));
            }
            argv.extend(program_args.iter().cloned());
            return Spec {
                command_line: format!("exec {}", render_command(&argv)),
                cwd,
                label: label.to_string(),
                error: None,
                warnings,
                env,
                mode: mode.to_string(),
            };
        }
        let mvn = if settings.mvn_path.trim().is_empty() { "mvn".to_string() } else { settings.mvn_path.trim().to_string() };
        let mut argv: Vec<String> = vec![mvn, "-DskipTests".to_string(), "spring-boot:run".to_string()];
        if !profiles.is_empty() {
            argv.push(format!("-Dspring-boot.run.profiles={}", profiles.join(",")));
        }
        if !jvm_args.is_empty() {
            argv.push(format!("-Dspring-boot.run.jvmArguments={}", jvm_args.join(" ")));
        }
        if !program_args.is_empty() {
            argv.push(format!("-Dspring-boot.run.arguments={}", program_args.join(" ")));
        }
        return Spec {
            command_line: format!("exec {}", render_command(&argv)),
            cwd,
            label: "mvn spring-boot:run".to_string(),
            error: None,
            warnings,
            env,
            mode: "mvn".to_string(),
        };
    }

    let script = overrides.script.as_deref().map(str::trim).filter(|v| !v.is_empty()).unwrap_or_else(|| project.script.as_deref().unwrap_or("dev"));
    let pm = overrides.package_manager.as_deref().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| project.package_manager.as_deref().unwrap_or("npm"));
    let binary = package_manager_binary(pm, settings);
    let mut argv: Vec<String> = vec![binary, "run".to_string(), script.to_string()];
    argv.extend(split_args(overrides.s("program_args")));
    Spec {
        command_line: format!("exec {}", render_command(&argv)),
        cwd,
        label: format!("{} run {}", pm, script),
        error: None,
        warnings,
        env,
        mode: "script".to_string(),
    }
}

fn detect_build_script(project: &Project) -> Option<String> {
    for name in ["build:prod", "build", "build:stage", "build:test"] {
        if project.scripts.iter().any(|s| s == name) {
            return Some(name.to_string());
        }
    }
    None
}

fn find_reactor_root(module_dir: &Path) -> Option<PathBuf> {
    let mut dir = module_dir.parent()?.to_path_buf();
    for _ in 0..8 {
        let pom = dir.join("pom.xml");
        if pom.exists() {
            if let Ok(text) = std::fs::read_to_string(&pom) {
                let modules: Vec<String> = Regex::new(r"<module>\s*([^<]+?)\s*</module>")
                    .unwrap()
                    .captures_iter(&text)
                    .filter_map(|c| c.get(1).map(|m| m.as_str().trim().to_string()))
                    .collect();
                if let Ok(rel) = module_dir.strip_prefix(&dir) {
                    let rel_posix = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
                    if modules.iter().any(|m| rel_posix == *m || rel_posix.starts_with(&format!("{}/", m))) {
                        return Some(dir);
                    }
                }
            }
        }
        dir = dir.parent()?.to_path_buf();
    }
    None
}

fn maven_binary(dir: &Path, settings: &Settings) -> String {
    if dir.join("mvnw").exists() {
        return "./mvnw".to_string();
    }
    if settings.mvn_path.trim().is_empty() {
        "mvn".to_string()
    } else {
        settings.mvn_path.trim().to_string()
    }
}

pub fn build_package_spec(project: &Project, settings: &Settings, overrides: &Overrides) -> BuildSpec {
    if let Some(command) = overrides.build_command.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        return BuildSpec {
            command_line: command.to_string(),
            cwd: project.dir.clone(),
            label: "自定义打包命令".to_string(),
            error: None,
        };
    }
    if project.is_spring() {
        let module_dir = Path::new(&project.dir);
        if let Some(reactor) = find_reactor_root(module_dir) {
            let mvn = maven_binary(&reactor, settings);
            let module_path = module_dir.strip_prefix(&reactor).map(|p| p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/")).unwrap_or_default();
            let argv = vec![mvn, "-DskipTests".to_string(), "-pl".to_string(), module_path.clone(), "-am".to_string(), "package".to_string()];
            return BuildSpec {
                command_line: format!("exec {}", render_command(&argv)),
                cwd: reactor.to_string_lossy().to_string(),
                label: format!("mvn -pl {} -am package", module_path),
                error: None,
            };
        }
        let mvn = maven_binary(module_dir, settings);
        return BuildSpec {
            command_line: format!("exec {}", render_command(&[mvn, "-DskipTests".to_string(), "package".to_string()])),
            cwd: project.dir.clone(),
            label: "mvn -DskipTests package".to_string(),
            error: None,
        };
    }
    let script = overrides.build_script.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(|s| s.to_string()).or_else(|| detect_build_script(project));
    let Some(script) = script else {
        return BuildSpec {
            command_line: String::new(),
            cwd: project.dir.clone(),
            label: "无构建脚本".to_string(),
            error: Some("这个前端项目没有 build / build:prod 脚本，请在项目设置里填一条打包命令。".to_string()),
        };
    };
    let pm = project.package_manager.as_deref().unwrap_or("npm");
    let binary = package_manager_binary(pm, settings);
    let argv = vec![binary, "run".to_string(), script.clone()];
    BuildSpec {
        command_line: format!("exec {}", render_command(&argv)),
        cwd: project.dir.clone(),
        label: format!("{} run {}", pm, script),
        error: None,
    }
}

pub fn resolve_shell(configured: &str) -> String {
    let candidates = [
        configured.trim().to_string(),
        std::env::var("SHELL").unwrap_or_default(),
        "/bin/zsh".to_string(),
        "/bin/bash".to_string(),
        "/bin/sh".to_string(),
    ];
    for candidate in candidates {
        if !candidate.is_empty() && Path::new(&candidate).exists() {
            return candidate;
        }
    }
    "/bin/sh".to_string()
}

pub fn detect_tools(shell: &str) -> serde_json::Value {
    let lookup = [
        r#"printf "__SHELL__%s\n" "$SHELL""#,
        r#"printf "__java__%s\n" "$(command -v java 2>/dev/null)""#,
        r#"printf "__mvn__%s\n" "$(command -v mvn 2>/dev/null)""#,
        r#"printf "__node__%s\n" "$(command -v node 2>/dev/null)""#,
        r#"printf "__npm__%s\n" "$(command -v npm 2>/dev/null)""#,
        r#"printf "__pnpm__%s\n" "$(command -v pnpm 2>/dev/null)""#,
        r#"printf "__yarn__%s\n" "$(command -v yarn 2>/dev/null)""#,
        r#"printf "__JAVA_HOME__%s\n" "${JAVA_HOME:-}""#,
    ].join("; ");
    let chosen = {
        let candidates = [shell.trim().to_string(), std::env::var("SHELL").unwrap_or_default(), "/bin/zsh".to_string(), "/bin/bash".to_string(), "/bin/sh".to_string()];
        candidates.into_iter().find(|c| !c.is_empty()).unwrap_or_else(|| "/bin/sh".to_string())
    };
    let output = Command::new(&chosen).args(["-lc", &lookup]).env("NO_COLOR", "1").output();
    let mut tools = serde_json::Map::new();
    let mut actual_shell = chosen.clone();
    match output {
        Ok(out) => {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("__") {
                    if let Some(pos) = rest.find("__") {
                        let key = &rest[..pos];
                        let value = rest[pos + 2..].trim();
                        if !value.is_empty() {
                            if key == "SHELL" {
                                actual_shell = value.to_string();
                            }
                            tools.insert(key.to_string(), serde_json::Value::String(value.to_string()));
                        }
                    }
                }
            }
        }
        Err(_) => {}
    }
    serde_json::json!({ "ok": !tools.is_empty(), "shell": actual_shell, "tools": tools })
}
