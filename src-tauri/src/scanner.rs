use crate::model::{Artifact, JarInfo, MainClass, Project};
use regex::Regex;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_DIRS: usize = 8000;
const MAX_JAVA_FILES: usize = 4000;
const MAX_DURATION: Duration = Duration::from_secs(9);

pub const DEFAULT_EXCLUDES: &[&str] = &[
    "node_modules", ".git", ".hg", ".svn", "target", "dist", "build", "out", ".next", ".nuxt", ".output", ".turbo",
    ".gradle", ".idea", ".vscode", ".cache", "coverage", "logs", "__pycache__",
];

fn to_rel(root: &Path, abs: &Path) -> String {
    match abs.strip_prefix(root) {
        Ok(rel) if rel.as_os_str().is_empty() => ".".to_string(),
        Ok(rel) => rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/"),
        Err(_) => abs.to_string_lossy().to_string(),
    }
}

fn read_text(path: &Path, limit: usize) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    let slice = &bytes[..bytes.len().min(limit)];
    Some(String::from_utf8_lossy(slice).to_string())
}

fn mtime_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn spring_annotation() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"@SpringBootApplication\b|@EnableAutoConfiguration\b").unwrap())
}
fn main_method() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"static\s+void\s+main\s*\(").unwrap())
}
fn spring_run() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"SpringApplication\s*\.\s*run\s*\(").unwrap())
}
fn class_name() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:class|record)\s+([A-Za-z_$][\w$]*)").unwrap())
}
fn has_class() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:class|record)\s+[A-Za-z_$]").unwrap())
}
fn parent_block() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<parent>.*?</parent>").unwrap())
}
fn artifact_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<artifactId>\s*([^<\s]+)\s*</artifactId>").unwrap())
}
fn final_name_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<finalName>\s*([^<\s]+)\s*</finalName>").unwrap())
}
fn plain_version_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\d+(\.\d+)*([.-](SNAPSHOT|RELEASE|RC\d+|M\d+))?$").unwrap())
}
fn yml_profile_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)spring\s*:\s*.{0,200}?profiles\s*:\s*.{0,120}?active\s*:\s*([A-Za-z0-9_,.-]+)").unwrap())
}
fn prop_profile_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)spring\.profiles\.active\s*=\s*([A-Za-z0-9_,.-]+)").unwrap())
}
fn yml_port_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)server\s*:\s*.{0,60}?port\s*:\s*(\d{2,5})").unwrap())
}
fn prop_port_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)server\.port\s*=\s*(\d{2,5})").unwrap())
}

fn pom_artifact_id(text: &str) -> Option<String> {
    let without_parent = parent_block().replace_all(text, "");
    artifact_re().captures(&without_parent).and_then(|c| c.get(1)).map(|m| m.as_str().to_string())
}

fn pom_final_name(text: &str) -> Option<String> {
    final_name_re().captures(text).and_then(|c| c.get(1)).map(|m| m.as_str().to_string())
}

fn find_spring_main_class(module_dir: &Path, deadline: Instant) -> Option<MainClass> {
    let sources = module_dir.join("src/main/java");
    let mut visited = 0usize;
    let mut queue: VecDeque<PathBuf> = VecDeque::new();
    queue.push_back(sources);
    while let Some(dir) = queue.pop_front() {
        if Instant::now() > deadline || visited > MAX_JAVA_FILES {
            return None;
        }
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(file_type) = entry.file_type() else { continue };
            if file_type.is_dir() {
                queue.push_back(path);
                continue;
            }
            if path.extension().and_then(|e| e.to_str()) != Some("java") {
                continue;
            }
            visited += 1;
            let Ok(meta) = fs::metadata(&path) else { continue };
            if meta.len() > 512 * 1024 {
                continue;
            }
            let Ok(head) = fs::read(&path) else { continue };
            let head = String::from_utf8_lossy(&head);
            let window: String = head.chars().take(6000).collect();
            if spring_annotation().is_match(&window) && main_method().is_match(&window) {
                let name = class_name().captures(&window).and_then(|c| c.get(1)).map(|m| m.as_str().to_string())
                    .unwrap_or_else(|| path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
                return Some(MainClass { file: to_rel(module_dir, &path), class_name: name });
            }
            if main_method().is_match(&window) && spring_run().is_match(&window) && has_class().is_match(&window) {
                let name = class_name().captures(&window).and_then(|c| c.get(1)).map(|m| m.as_str().to_string())
                    .unwrap_or_else(|| path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
                return Some(MainClass { file: to_rel(module_dir, &path), class_name: name });
            }
        }
    }
    None
}

pub fn is_encrypted_jar(name: &str) -> bool {
    let file = Path::new(name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or(name)
        .to_ascii_lowercase();
    file.ends_with(".jar") && file.contains("encrypted")
}

fn find_jar(module_dir: &Path, artifact_id: &Option<String>, final_name: &Option<String>) -> Option<JarInfo> {
    let target = module_dir.join("target");
    let entries = fs::read_dir(&target).ok()?;
    let mut candidates: Vec<(i32, i64, String, u64)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".jar") {
            continue;
        }
        if name.ends_with("-sources.jar") || name.ends_with("-javadoc.jar") || name.ends_with("-tests.jar") || name.ends_with(".original") {
            continue;
        }
        if is_encrypted_jar(&name) {
            continue;
        }
        let mut score = 0;
        if let Some(fin) = final_name {
            if name == format!("{}.jar", fin) { score += 60; }
        }
        if let Some(aid) = artifact_id {
            if name == format!("{}.jar", aid) { score += 50; }
            if name.starts_with(&format!("{}-", aid)) {
                let remainder = &name[aid.len() + 1..name.len() - 4];
                if plain_version_re().is_match(remainder) { score += 40; }
                score += 10;
            }
        }
        let path = target.join(&name);
        let meta = fs::metadata(&path).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = mtime_ms(&path);
        candidates.push((score, mtime, name, size));
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)).then(a.2.cmp(&b.2)));
    let (_, mtime, name, size) = candidates.into_iter().next()?;
    let path = target.join(&name);
    Some(JarInfo { path: path.to_string_lossy().to_string(), name, mtime, size })
}

fn find_declared_profile(module_dir: &Path) -> Option<String> {
    let resources = module_dir.join("src/main/resources");
    for name in ["application.yml", "application.yaml", "application.properties"] {
        let Some(text) = read_text(&resources.join(name), 32 * 1024) else { continue };
        let captured = yml_profile_re().captures(&text).or_else(|| prop_profile_re().captures(&text));
        if let Some(c) = captured {
            if let Some(m) = c.get(1) {
                return Some(m.as_str().to_string());
            }
        }
    }
    None
}

fn find_spring_port(module_dir: &Path) -> Option<u16> {
    let resources = module_dir.join("src/main/resources");
    for name in ["application.yml", "application.yaml", "application.properties"] {
        let Some(text) = read_text(&resources.join(name), 64 * 1024) else { continue };
        let captured = yml_port_re().captures(&text).or_else(|| prop_port_re().captures(&text));
        if let Some(c) = captured {
            if let Some(port) = c.get(1).and_then(|m| m.as_str().parse::<u16>().ok()) {
                return Some(port);
            }
        }
    }
    None
}

fn inspect_maven_module(root: &Path, dir: &Path, deadline: Instant) -> Option<Project> {
    let pom = read_text(&dir.join("pom.xml"), 128 * 1024);
    let main_class = find_spring_main_class(dir, deadline)?;
    let artifact_id = pom.as_deref().and_then(pom_artifact_id);
    let final_name = pom.as_deref().and_then(pom_final_name);
    let jar = find_jar(dir, &artifact_id, &final_name);
    let declared_profile = find_declared_profile(dir);
    let rel = to_rel(root, dir);
    let name = if rel == "." {
        root.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| dir.to_string_lossy().to_string())
    } else {
        dir.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
    };
    Some(Project {
        id: format!("springboot:{}", rel),
        kind: "springboot".to_string(),
        name,
        dir: dir.to_string_lossy().to_string(),
        rel,
        main_class: Some(main_class),
        artifact_id,
        jar,
        declared_profile,
        script: None,
        scripts: Vec::new(),
        package_manager: None,
        framework: None,
        suggested_port: Some(find_spring_port(dir).unwrap_or(8080)),
        git_repo: None,
    })
}

fn inspect_node_project(root: &Path, dir: &Path) -> Option<Project> {
    let text = read_text(&dir.join("package.json"), 512 * 1024)?;
    let pkg: serde_json::Value = serde_json::from_str(&text).ok()?;
    let scripts_obj = pkg.get("scripts").and_then(|v| v.as_object()).cloned().unwrap_or_default();
    let scripts: HashMap<String, String> = scripts_obj
        .iter()
        .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
        .collect();
    let mut deps: HashMap<String, bool> = HashMap::new();
    for key in ["dependencies", "devDependencies"] {
        if let Some(obj) = pkg.get(key).and_then(|v| v.as_object()) {
            for name in obj.keys() {
                deps.insert(name.clone(), true);
            }
        }
    }
    let is_vue_cli = deps.contains_key("@vue/cli-service") || deps.contains_key("vue-cli-service");
    let is_vite = deps.contains_key("vite");
    let is_next = deps.contains_key("next");
    let is_nuxt = deps.contains_key("nuxt");
    let preferred: [&str; 3] = if is_vue_cli { ["serve", "dev", "start"] } else { ["dev", "serve", "start"] };
    let script = preferred.iter().find(|name| scripts.get(**name).map(|v| !v.trim().is_empty()).unwrap_or(false)).map(|s| s.to_string())?;
    let mut package_manager = "npm".to_string();
    if dir.join("pnpm-lock.yaml").exists() {
        package_manager = "pnpm".to_string();
    } else if dir.join("yarn.lock").exists() {
        package_manager = "yarn".to_string();
    } else if pkg.get("packageManager").and_then(|v| v.as_str()).map(|v| v.starts_with("pnpm")).unwrap_or(false) {
        package_manager = "pnpm".to_string();
    }
    let framework = if is_vue_cli { "vue-cli" } else if is_vite { "vite" } else if is_next { "next" } else if is_nuxt { "nuxt" } else { "node" };
    let rel = to_rel(root, dir);
    let name = pkg.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string()).unwrap_or_else(|| {
        if rel == "." { root.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default() }
        else { dir.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default() }
    });
    let suggested_port = match framework {
        "vite" => Some(5173),
        "vue-cli" => Some(8080),
        "next" | "nuxt" => Some(3000),
        _ => None,
    };
    Some(Project {
        id: format!("frontend:{}", rel),
        kind: "frontend".to_string(),
        name,
        dir: dir.to_string_lossy().to_string(),
        rel,
        main_class: None,
        artifact_id: None,
        jar: None,
        declared_profile: None,
        script: Some(script),
        scripts: scripts.keys().cloned().collect(),
        package_manager: Some(package_manager),
        framework: Some(framework.to_string()),
        suggested_port,
        git_repo: None,
    })
}

pub struct ScanResult {
    pub projects: Vec<Project>,
    pub truncated: bool,
    pub duration_ms: u64,
}

pub fn scan_workspace(root: &Path, max_depth: usize, extra_excludes: &[String]) -> ScanResult {
    let started = Instant::now();
    let deadline = started + MAX_DURATION;
    let max_depth = max_depth.clamp(1, 12);
    let mut excludes: HashSet<String> = DEFAULT_EXCLUDES.iter().map(|s| s.to_string()).collect();
    for item in extra_excludes {
        excludes.insert(item.trim().to_string());
    }
    let mut spring = Vec::new();
    let mut node = Vec::new();
    let mut visited = 0usize;
    let mut truncated = false;
    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), 0));
    while let Some((dir, depth)) = queue.pop_front() {
        if Instant::now() > deadline || visited >= MAX_DIRS {
            truncated = true;
            break;
        }
        visited += 1;
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        let entries: Vec<fs::DirEntry> = entries.flatten().collect();
        let names: HashSet<String> = entries.iter().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        if names.contains("pom.xml") {
            if let Some(project) = inspect_maven_module(root, &dir, deadline) {
                spring.push(project);
            }
        }
        if names.contains("package.json") {
            if let Some(project) = inspect_node_project(root, &dir) {
                node.push(project);
            }
        }
        if depth >= max_depth {
            continue;
        }
        for entry in entries {
            let Ok(ft) = entry.file_type() else { continue };
            if !ft.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || excludes.contains(&name) {
                continue;
            }
            queue.push_back((entry.path(), depth + 1));
        }
    }
    let mut projects = spring;
    projects.extend(node);
    projects.sort_by(|a, b| {
        let kind_order = (if a.kind == "springboot" { 0 } else { 1 }).cmp(&(if b.kind == "springboot" { 0 } else { 1 }));
        kind_order.then_with(|| a.rel.cmp(&b.rel))
    });
    ScanResult { projects, truncated, duration_ms: started.elapsed().as_millis() as u64 }
}

fn directory_stats(dir: &Path, limit: usize) -> (u64, usize) {
    let mut size = 0u64;
    let mut files = 0usize;
    let mut queue: VecDeque<PathBuf> = VecDeque::new();
    queue.push_back(dir.to_path_buf());
    while let Some(current) = queue.pop_front() {
        if files >= limit {
            break;
        }
        let Ok(entries) = fs::read_dir(&current) else { continue };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                queue.push_back(entry.path());
                continue;
            }
            files += 1;
            if let Ok(meta) = entry.metadata() {
                size += meta.len();
            }
            if files >= limit {
                break;
            }
        }
    }
    (size, files)
}

fn file_artifact(target: &Path, name: &str) -> Option<Artifact> {
    let path = target.join(name);
    let meta = fs::metadata(&path).ok()?;
    Some(Artifact {
        kind: "file".to_string(),
        name: name.to_string(),
        path: path.to_string_lossy().to_string(),
        size: meta.len(),
        mtime: mtime_ms(&path),
        files: None,
        preferred: None,
    })
}

pub fn scan_artifacts(project: &Project) -> Vec<Artifact> {
    if project.is_spring() {
        let target = Path::new(&project.dir).join("target");
        let Ok(entries) = fs::read_dir(&target) else { return Vec::new() };
        let mut names: Vec<String> = entries.flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.retain(|name| {
            name.ends_with(".jar") && !name.ends_with("-sources.jar") && !name.ends_with("-javadoc.jar") && !name.ends_with("-tests.jar") && !name.ends_with(".original")
                || name.ends_with(".war")
        });
        let mut artifacts: Vec<(bool, bool, Artifact)> = names.into_iter().filter_map(|name| {
            let artifact = file_artifact(&target, &name)?;
            let encrypted = is_encrypted_jar(&name);
            let preferred = !encrypted
                && project
                    .artifact_id
                    .as_deref()
                    .map(|aid| {
                        name == format!("{}.jar", aid)
                            || (name.starts_with(&format!("{}-", aid)) && name.ends_with(".jar"))
                    })
                    .unwrap_or(false);
            Some((preferred, encrypted, artifact))
        }).collect();
        artifacts.sort_by(|a, b| {
            (b.0 as u8)
                .cmp(&(a.0 as u8))
                .then((a.1 as u8).cmp(&(b.1 as u8)))
                .then(b.2.mtime.cmp(&a.2.mtime))
        });
        artifacts.truncate(5);
        return artifacts.into_iter().map(|(preferred, _, mut artifact)| {
            if preferred { artifact.preferred = Some(true); }
            artifact
        }).collect();
    }
    let mut artifacts = Vec::new();
    for name in ["dist", "build", "out"] {
        let dir = Path::new(&project.dir).join(name);
        if !dir.is_dir() {
            continue;
        }
        let (size, files) = directory_stats(&dir, 6000);
        artifacts.push(Artifact {
            kind: "dir".to_string(),
            name: name.to_string(),
            path: dir.to_string_lossy().to_string(),
            size,
            mtime: now_ms(),
            files: Some(files),
            preferred: Some(name == "dist"),
        });
    }
    artifacts.sort_by(|a, b| (b.preferred.unwrap_or(false) as u8).cmp(&(a.preferred.unwrap_or(false) as u8)));
    artifacts
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
