/**
 * RunDock i18n: Chinese (default) / English switch.
 * Exposes window.RunDockI18n = { t, getLanguage, setLanguage }.
 */
;(function () {
  const STORAGE_KEY = 'launchpad-language'
  const EN = {
  "取消": "Cancel",
  "关闭": "Close",
  "后端": "Backend",
  "前端": "Frontend",
  "失败": "Failed",
  "启动": "Start",
  "打包": "Build",
  "打开目录": "Open Folder",
  "复制失败": "Copy failed",
  "打包中": "Building",
  "保存失败": "Save failed",
  "成功": "Success",
  "打包中…": "Building…",
  "搜索日志": "Search logs",
  "停止": "Stop",
  "打开项目目录…": "Open project folder…",
  "复制启动命令": "Copy start command",
  "继续运行": "Resume",
  "退出分屏": "Exit Split View",
  "重启": "Restart",
  "项目设置": "Project Settings",
  "（无提交信息）": "(no commit message)",
  "添加待办": "Add todo",
  "工作区概览": "Workspace Overview",
  "启动方案": "Presets",
  "打包失败": "Build failed",
  "导出失败": "Export failed",
  "启动中": "Starting",
  "运行中": "Running",
  "停止中": "Stopping",
  "已暂停": "Paused",
  "启动失败": "Failed to start",
  "跟随系统": "Follow System",
  "Darcula 经典": "Darcula Classic",
  "检测中…": "Checking…",
  "保存中…": "Saving…",
  "保存": "Save",
  "额外环境变量": "Extra environment variables",
  "自定义命令": "Custom command",
  "打包命令": "Build command",
  "程序参数": "Program arguments",
  "复制路径": "Copy path",
  "全部": "All",
  "已取消": "Cancelled",
  "打包当前项目": "Build current project",
  "右键": "Right-click",
  "清理产物": "Clean artifacts",
  "启动中…": "Starting…",
  "端口": "Port",
  "重新检测端口": "Re-detect port",
  "暂停": "Pause",
  "设置": "Settings",
  "读取变更文件失败": "Failed to read changed files",
  "这个仓库还没有提交": "This repository has no commits yet",
  "提交详情": "Commit Details",
  "作者": "Author",
  "时间": "Date",
  "复制完整 SHA": "Copy full SHA",
  "父提交": "Parents",
  "没有文件变更信息": "No file changes",
  "Git 树": "Git",
  "切换本地分支": "Switch branch",
  "工作区干净": "Working tree clean",
  "获取": "Fetch",
  "拉取": "Pull",
  "推送": "Push",
  "刷新 Git 树": "Refresh Git",
  "取消固定": "Unpin",
  "固定": "Pin",
  "标记为未完成": "Mark as open",
  "标记为已完成": "Mark as done",
  "删除待办": "Delete todo",
  "构建中": "Building",
  "停止所有正在运行的项目": "Stop all running projects",
  "全部停止": "Stop All",
  "没有运行中的项目": "No running projects",
  "启动所有未运行的后端项目": "Start all stopped backend projects",
  "没有扫描到可启动的项目": "No runnable projects found",
  "没有匹配的项目": "No matching projects",
  "主题": "Theme",
  "扫描失败": "Scan failed",
  "打开失败": "Open failed",
  "已复制路径": "Path copied",
  "完成": "Done",
  "切换分支失败": "Branch switch failed",
  "读取提交详情失败": "Failed to read commit details",
  "重新扫描": "Rescan",
  "分屏": "Split View",
  "关闭项目窗口 (⌘1)": "Close Project window (⌘1)",
  "关闭工作区概览窗口 (⌘2)": "Close Overview window (⌘2)",
  "关闭 TODO 窗口 (⌘3)": "Close TODO window (⌘3)",
  "关闭构建窗口 (⌘4)": "Close Build window (⌘4)",
  "项目": "Project",
  "全部后端": "All backend",
  "构建": "Build",
  "退出迷你日志模式": "Exit mini log mode",
  "窗口置顶": "Always on Top",
  "未知进程": "Unknown process",
  "未启动": "Not started",
  "已停止": "Stopped",
  "已退出": "Exited",
  "Tauri 运行时不可用": "Tauri runtime unavailable",
  "请求失败": "Request failed",
  "随 macOS 外观切换": "Follows macOS appearance",
  "老版 IDEA 灰": "Classic IDEA gray",
  "亮色": "Light",
  "白底经典": "Classic light",
  "午夜 New UI": "Midnight New UI",
  "近黑深蓝": "Near-black navy",
  "深青暖字": "Solarized teal & warm text",
  "蓝灰极光": "Blue-gray aurora",
  "暖灰高饱和": "Warm gray, vivid accents",
  "没有检测到路径，请手动填写。": "No paths detected; please fill them in manually.",
  "检测失败": "Detection failed",
  "检查失败": "Check failed",
  "选择目录失败": "Failed to choose folder",
  "已安装": "Installed",
  "未找到": "Not found",
  "RunDock 设置": "RunDock Settings",
  "自动检测路径": "Auto-detect paths",
  "界面字号": "UI font size",
  "立即生效并记住；主题跟随系统可在顶栏主题按钮切换到「跟随系统」。": "Applied immediately and remembered; to follow the system theme, use “Follow System” in the top-bar theme menu.",
  "小": "Small",
  "中": "Medium",
  "大": "Large",
  "字体（读取系统字体）": "Fonts (from system font library)",
  "字体来自 macOS 字体库；等宽字体用于日志、命令与端口。修改后立即生效并记住。": "Fonts come from the macOS font library; the monospace font is used for logs, commands and ports. Changes apply immediately and are remembered.",
  "界面字体": "UI font",
  "系统默认（San Francisco / 苹方）": "System default (San Francisco / PingFang)",
  "等宽字体": "Monospace font",
  "系统默认（SF Mono / Menlo）": "System default (SF Mono / Menlo)",
  "字体预览：RunDock · 0123456789": "Font preview: RunDock · 0123456789",
  "后端分组名称": "Backend group name",
  "前端分组名称": "Frontend group name",
  "扫描根目录": "Scan root",
  "选择目录": "Choose Folder",
  "跟随最近使用的工作区": "Follow most recent workspace",
  "Java 路径": "Java path",
  "JDK 安装目录或 java 可执行文件；留空用 PATH。": "JDK home or java executable; leave empty to use PATH.",
  "Maven 路径": "Maven path",
  "留空用 PATH 里的 mvn。": "Leave empty to use mvn from PATH.",
  "npm 路径": "npm path",
  "pnpm 路径": "pnpm path",
  "yarn 路径": "yarn path",
  "登录 Shell": "Login shell",
  "用于解析 PATH，例如 /bin/zsh。": "Used to resolve PATH, e.g. /bin/zsh.",
  "扫描深度": "Scan depth",
  "每个项目保留行数": "Log lines kept per project",
  "额外排除目录": "Extra excluded folders",
  "逗号或换行分隔；node_modules、target、dist、.git 等默认已排除。": "Comma- or newline-separated; node_modules, target, dist, .git etc. are excluded by default.",
  "每行一个 KEY=VALUE，会注入到启动的进程。": "One KEY=VALUE per line, injected into started processes.",
  "工具链体检": "Toolchain Check",
  "检查 Java / Maven / Node / npm / pnpm / yarn 的路径与版本。": "Check paths and versions of Java / Maven / Node / npm / pnpm / yarn.",
  "检查中…": "Checking…",
  "检查环境版本": "Check Tool Versions",
  "配置与诊断": "Config & Diagnostics",
  "设置 JSON 可导出备份/换机导入；诊断包包含版本、工具链、项目状态，便于排查问题。": "Settings JSON can be exported for backup or migration; the diagnostics bundle includes versions, toolchain and project state for troubleshooting.",
  "导出设置": "Export Settings",
  "导入设置": "Import Settings",
  "导出诊断包": "Export Diagnostics",
  "启动前自动编译（Maven 打包 → java -jar）": "Build before start (Maven package → java -jar)",
  "包管理器脚本": "Package manager script",
  "恢复自动": "Reset to Auto",
  "启动方式": "Run mode",
  "命令": "Command",
  "这条命令会通过登录 Shell 在项目目录里执行。": "This command runs through the login shell in the project folder.",
  "jar 路径": "jar path",
  "运行脚本": "Run script",
  "包管理器": "Package manager",
  "例如 test、staging，多个用逗号分隔；留空则不传这个参数。": "e.g. test, staging; separate with commas; leave empty to omit.",
  "JVM 参数": "JVM options",
  "例如 -Xmx2g -Dfile.encoding=UTF-8": "e.g. -Xmx2g -Dfile.encoding=UTF-8",
  "附加在 java -jar 之后，或作为 spring-boot:run 的 arguments。": "Appended after java -jar, or passed as arguments to spring-boot:run.",
  "附加在脚本命令之后。": "Appended after the script command.",
  "异常退出自动重启": "Auto-restart on crash",
  "进程崩溃或非 0 退出码时自动重启指定次数；稳定运行 60 秒后重新计数。": "Restart automatically when the process crashes or exits non-zero; counter resets after 60s of stable running.",
  "1 次": "1 time",
  "2 次": "2 times",
  "3 次": "3 times",
  "5 次": "5 times",
  "工作目录": "Working directory",
  "每行一个 KEY=VALUE。": "One KEY=VALUE per line.",
  "将执行": "Will run",
  "打包将执行": "Build will run",
  "用默认应用打开": "Open with default app",
  "在 Finder 中显示": "Reveal in Finder",
  "打开文件夹": "Open folder",
  "另存为…": "Save As…",
  "压缩为 zip": "Compress to zip",
  "当前项目": "Current project",
  "启动前自动编译": "Build before start",
  "还没有打包输出": "No build output yet",
  "构建输出会实时出现在这里；完成后产物会列在上方产物条。": "Build output will appear here live; artifacts will be listed in the bar above when done.",
  "这次打包还没有输出": "No output for this build",
  "重新打包会生成新的构建输出；上一次的结果可以先参考下面。": "Rebuilding will generate fresh build output; see the previous result below.",
  "重新打包": "Rebuild",
  "开始打包": "Start Build",
  "开始/重新打包": "Start / rebuild",
  "打包产物会出现在上方产物条，可打开、下载或压缩为 zip；构建日志支持搜索、级别过滤、复制与导出。": "Artifacts appear in the bar above (open, download, or zip); build logs support search, level filters, copying and export.",
  "点下方「启动项目」或按 ⌘↩；运行输出会实时流式显示在这里。": "Click “Start Project” below or press ⌘↩; live output will stream here.",
  "进程就绪后，控制台会立刻开始输出日志。": "The console will start streaming logs as soon as the process is ready.",
  "请修正配置后重新启动，或查看运行输出排查原因。": "Fix the configuration and restart, or check the run output for details.",
  "重新启动后，新的运行日志会从第一行开始显示。": "After restarting, new run logs will start from the first line again.",
  "继续或重启后，输出会重新出现。": "Output will reappear after resuming or restarting.",
  "暂时还没有新的输出；服务打印日志后会实时显示在这里。": "No new output yet; logs will appear here as soon as the service prints them.",
  "更多操作": "More Actions",
  "启动命令": "Start command",
  "启动当前项目": "Start current project",
  "已在运行": "Running",
  "启动项目": "Start Project",
  "日志支持搜索（⌘F）、级别过滤、复制与导出；选中的行号不会被拖选复制带上。": "Logs support search (⌘F), level filters, copying and export; line numbers are excluded when copying a selection.",
  "还没有输出。点「启动项目」后，运行输出会实时显示在这里。": "No output yet. Click “Start Project” and runtime output will appear here live.",
  "正在打包，输出马上出现在这里…": "Building; output will appear here shortly…",
  "还没有打包记录，点「打包」生成产物。": "No build records yet. Click “Build” to generate artifacts.",
  "没有匹配的日志行": "No matching log lines",
  "运行输出": "Run Output",
  "打包输出": "Build Output",
  "搜索日志… Enter 下一个": "Search logs… Enter for next",
  "自动滚动到底部": "Auto-scroll to bottom",
  "自动滚动": "Auto-scroll",
  "级别": "Level",
  "显示全部级别": "Show all levels",
  "复制当前页签日志": "Copy current tab logs",
  "复制": "Copy",
  "导出当前页签日志到文件": "Export current tab logs to file",
  "导出": "Export",
  "清空运行日志": "Clear run logs",
  "清空": "Clear",
  "更换分屏显示的项目": "Change split project",
  "选择分屏项目": "Select split project",
  "当前没有可复制的启动命令": "No start command to copy",
  "复制命令": "Copy command",
  "清理 dist / target / build 输出目录（不可恢复）": "Delete dist / target / build output folders (irreversible)",
  "Spring Profile（写入项目覆盖配置，重启后生效）": "Spring Profile (saved in project overrides; takes effect after restart)",
  "默认": "Default",
  "已不在扫描结果": "Not in scan results",
  "自动 / 输入": "Auto / enter",
  "运行后自动识别，或输入端口号检测": "Auto-detected after start, or enter a port to check",
  "被占用": "In use",
  "空闲": "Free",
  "未定位到进程": "No process found",
  "本服务": "This service",
  "结束占用": "Kill Occupant",
  "继续中": "Resuming",
  "继续": "Resume",
  "启动前自动编译，然后启动": "Build before start, then run",
  "仅运行中的服务可以暂停": "Only running services can be paused",
  "暂停（挂起进程）": "Pause (suspend process)",
  "暂停中": "Pausing",
  "项目已不在扫描结果中": "Project is not in the current scan",
  "运行中的服务可以重启": "Running services can be restarted",
  "重启中": "Restarting",
  "运行中的服务可以停止": "Running services can be stopped",
  "停止进程组（先 SIGTERM，再 SIGKILL）": "Stop process group (SIGTERM, then SIGKILL)",
  "正在打包…": "Building…",
  "取消打包": "Cancel build",
  "正在定位 Git 仓库…": "Locating Git repository…",
  "当前模块不在 Git 仓库里": "This module is not inside a Git repository",
  "正在读取 Git 树…": "Loading Git tree…",
  "没有匹配的提交": "No matching commits",
  "Git 提交列表": "Git commits",
  "加载中…": "Loading…",
  "加载更多": "Load more",
  "提交": "Commit",
  "已复制": "Copied",
  "变更文件": "Changed files",
  "正在读取变更文件…": "Loading changed files…",
  "领先远端提交数": "Commits ahead of remote",
  "落后远端提交数": "Commits behind remote",
  "查看工作区未提交改动": "View uncommitted changes",
  "Git 范围": "Git scope",
  "显示所有分支": "Show all branches",
  "只显示当前分支": "Show current branch only",
  "当前分支": "Current branch",
  "搜索提交 / 作者…": "Search commits / authors…",
  "搜索提交": "Search commits",
  "我的": "Mine",
  "获取…": "Fetching…",
  "拉取…": "Pulling…",
  "推送…": "Pushing…",
  "取消固定 Git 窗口": "Unpin Git window",
  "固定 Git 窗口（固定后不可关闭）": "Pin Git window (cannot be closed while pinned)",
  "固定 Git 窗口": "Pin Git window",
  "Git 窗口已固定，取消固定后可关闭": "Git window is pinned; unpin it to close",
  "关闭底部 Git 窗口 (⌘9)": "Close bottom Git window (⌘9)",
  "关闭 Git 窗口": "Close Git window",
  "已固定，取消固定后可关闭": "Pinned; unpin to close",
  "添加待办，按 Enter 保存…": "Add a todo and press Enter to save…",
  "关联项目（可选）": "Link project (optional)",
  "关联项目": "Link project",
  "不关联": "No project",
  "待办筛选": "Filter todos",
  "关联的项目已不在当前工作区": "Linked project is no longer in this workspace",
  "已移除项目": "Removed project",
  "还没有已完成的待办": "No completed todos yet",
  "没有未完成的待办": "No open todos",
  "还没有待办": "No todos yet",
  "输入任务后按 Enter 添加；可以关联到项目，点击项目标签即可选中它。待办按工作区保存在本机。": "Type a task and press Enter to add it; you can link it to a project and click the project tag to select it. Todos are stored locally per workspace.",
  "还没有构建记录": "No build records yet",
  "在项目上点「打包」或按 ⌘B；完成后这里会出现每条记录，点击可跳到打包输出。": "Click “Build” on a project or press ⌘B; each build will appear here after it finishes, and clicking one jumps to the build output.",
  "快速切换": "Quick Switch",
  "切换工具窗": "Toggle Tool Windows",
  "底部 Git": "Bottom Git",
  "停止中…": "Stopping…",
  "还没有项目": "No projects yet",
  "先选工作区并扫描，再启动项目": "Choose a workspace and scan before starting projects",
  "在项目上点 ▶ 或按 ⌘↩ 启动": "Click ▶ on a project or press ⌘↩ to start",
  "打开启动方案": "Open Presets",
  "最近构建": "Recent Builds",
  "还没有打包记录": "No build records yet",
  "在项目上点「打包」或按 ⌘B": "Click “Build” on a project or press ⌘B",
  "快捷键": "Shortcuts",
  "右键项目可查看更多操作 · 鼠标悬停按钮会显示名称与说明": "Right-click a project for more actions · hover buttons for tooltips",
  "尚未选择扫描目录": "No scan folder selected",
  "筛选项目…": "Filter projects…",
  "筛选项目": "Filter projects",
  "清除筛选": "Clear filter",
  "运行中的项目置顶": "Pin running projects",
  "运行中置顶": "Pin running",
  "折叠全部分组": "Collapse all groups",
  "折叠全部": "Collapse All",
  "展开全部分组": "Expand all groups",
  "展开全部": "Expand All",
  "项目列表": "Project list",
  "快速切换项目": "Quick Switch Project",
  "输入项目名 / 路径，↑↓ 选择，Enter 打开，Esc 关闭…": "Type a project name / path; ↑↓ to choose, Enter to open, Esc to close…",
  "方案名称": "Preset name",
  "例如：联调环境 / 全部后端": "e.g. Integration / All backend",
  "还没有启动方案。点「新建方案」，勾选要一起启动的项目并命名。": "No presets yet. Click “New Preset”, select the projects to start together, and name it.",
  "编辑": "Edit",
  "删除": "Delete",
  "返回": "Back",
  "保存方案": "Save Preset",
  "新建方案": "New Preset",
  "复制 SHA": "Copy SHA",
  "引用": "Refs",
  "（读取中…）": " (loading…)",
  "工作区没有未提交的改动": "No uncommitted changes in the working tree",
  "读取失败": "Failed to load",
  "操作失败": "Operation failed",
  "打开目录失败": "Failed to open folder",
  "读取 Git 历史失败": "Failed to load Git history",
  "没有可复制的启动命令": "No start command to copy",
  "已复制启动命令": "Start command copied",
  "已取消保存": "Save cancelled",
  "已生成 zip": "Zip created",
  "压缩失败": "Compression failed",
  "结束占用失败": "Failed to kill occupant",
  "，重启后生效": ", takes effect after restart",
  "，下次启动生效": ", takes effect on next start",
  "已清除 Profile 覆盖": "Profile override cleared",
  "Profile 保存失败": "Failed to save Profile",
  "没有需要启动的项目": "No projects to start",
  "没有可清理的输出目录（dist / target / build）": "No output folders to clean (dist / target / build)",
  "清理失败": "Clean failed",
  "当前没有可复制的日志": "No logs to copy",
  "已复制当前日志": "Current logs copied",
  "当前没有可导出的日志": "No logs to export",
  "选择 RunDock 设置文件（JSON）": "Choose RunDock settings file (JSON)",
  "设置已导入，正在重新扫描": "Settings imported; rescanning",
  "导入失败": "Import failed",
  "Git 操作结果": "Git operation result",
  "启动成功": "Started successfully",
  "进程异常退出": "Process exited abnormally",
  "进程退出": "Process exited",
  "自动重启": "Auto-restart",
  "打包成功": "Build succeeded",
  "至少需要两个项目才能分屏": "At least two projects are required for split view",
  "正在读取项目模块…": "Loading project modules…",
  "重试": "Retry",
  "RunDock 会扫描目录里的 Spring Boot 启动类（@SpringBootApplication）和带 dev / serve 脚本的前端项目。项目在别的目录时，换个目录再扫。": "RunDock scans the folder for Spring Boot entry classes (@SpringBootApplication) and frontend projects with dev / serve scripts. If your projects live elsewhere, choose another folder to scan.",
  "打开项目目录": "Open Project Folder",
  "设置扫描目录": "Scan Folder Settings",
  "主屏": "Primary",
  "根目录 ": "Root: ",
  "打开项目窗口 (⌘1)": "Open Project window (⌘1)",
  "打开工作区概览窗口 (⌘2)": "Open Overview window (⌘2)",
  "打开 TODO 窗口 (⌘3)": "Open TODO window (⌘3)",
  "打开构建窗口 (⌘4)": "Open Build window (⌘4)",
  "关闭工具窗口": "Close tool window",
  "打开工具窗口": "Open tool window",
  "有项目正在运行": "Projects are running",
  "固定项目窗口（固定后不可关闭）": "Pin Project window (cannot be closed while pinned)",
  "取消固定项目窗口": "Unpin Project window",
  "调整左侧项目 / 概览的上下比例": "Resize left Project / Overview split",
  "拖动调整项目 / 概览上下比例，双击恢复默认": "Drag to resize Project / Overview; double-click to reset",
  "调整右侧 TODO / 构建的上下比例": "Resize right TODO / Build split",
  "拖动调整 TODO / 构建上下比例，双击恢复默认": "Drag to resize TODO / Build; double-click to reset",
  "概览": "Overview",
  "拖动调整左侧工具窗口宽度，双击恢复默认": "Drag to resize left tool window; double-click to reset",
  "拖动调整右侧工具窗口宽度，双击恢复默认": "Drag to resize right tool window; double-click to reset",
  "调整底部 Git 窗口高度（拖动、方向键微调，双击恢复默认）": "Resize bottom Git window (drag, arrow keys, double-click to reset)",
  "拖动调整 Git 窗口高度，双击恢复默认": "Drag to resize Git window; double-click to reset",
  "Git 窗口已固定（点击图钉解锁）": "Git window is pinned (click pin to unpin)",
  "收起底部 Git 窗口 (⌘9)": "Collapse bottom Git window (⌘9)",
  "在底部横向打开 Git 树 (⌘9)": "Open Git tree horizontally at bottom (⌘9)",
  "Git 窗口": "Git window",
  "点击「Git 树」在下方横向展开": "Click “Git” to open it horizontally below",
  "退出迷你": "Exit Mini",
  "重新扫描项目": "Rescan projects",
  "扫描中…": "Scanning…",
  "启动方案：按预设顺序启动/停止一组项目": "Presets: start/stop a group of projects in order",
  "分屏查看两个项目输出（如前后端一起）": "View two projects' output side by side (e.g. frontend + backend)",
  "后端已启动": "Backend running",
  "RunDock 设置 (⌘,)": "RunDock Settings (⌘,)",
  "最近工作区": "Recent Workspaces",
  "还没有最近工作区": "No recent workspaces yet",
  "选择其他目录…": "Choose another folder…",
  "在 Finder 打开根目录": "Reveal root in Finder",
  "取消窗口置顶": "Disable Always on Top",
  "迷你日志模式（只显示当前项目输出）": "Mini log mode (show only the current project's output)",
  "迷你日志模式": "Mini log mode",
  "切换主题": "Switch theme",
  "正在结束…": "Killing…",
  "结束进程": "Kill Process",
  "端口 ": "Port ",
  " 正在被以下进程监听，结束会立即中断该服务：": " is being listened to by the following processes. Killing it will immediately interrupt the service:",
  "没有定位到监听进程，仍可尝试结束占用。": "No listening process found; you can still try to kill the occupant.",
  "会先发送 SIGTERM，等待 1.6 秒仍未退出再发送 SIGKILL。": "Sends SIGTERM first, then SIGKILL after 1.6 seconds if still alive.",
  "已保存，点「重启」后生效": "Saved; restart to apply",
  "项目设置已保存": "Project settings saved",
  "将停止以下项目：": "The following projects will be stopped:",
  "仍然启动": "Start Anyway",
  "结束占用并启动": "Kill Occupant & Start",
  "项目准备启动，但端口 ": "Project is about to start, but port ",
  " 已被下面的进程占用：": " is in use by the following processes:",
  "没有定位到监听进程，仍可结束占用后启动。": "No listening process found; you can still kill the occupant and start.",
  "结束占用会先发送 SIGTERM，1.6 秒仍未退出再发送 SIGKILL。": "Killing the occupant sends SIGTERM first, then SIGKILL after 1.6 seconds.",
  "恢复上次运行的项目": "Restore Last Running Projects",
  "不恢复": "Don't Restore",
  "上次运行的项目": "Last running projects",
  "恢复启动": "Restore & Start",
  "上次退出时以下项目仍在运行：": "The following projects were still running at last exit:",
  "确认清理": "Confirm Clean",
  " 目录（如果存在），不可恢复。": " folders (if present). This cannot be undone.",
  "只删除项目根目录下的这三个输出目录，不会动源码。若项目或构建正在运行，请先停止。": "Only deletes these three output folders at the project root; source files are untouched. Stop the project or build first if running.",
  "切换分支": "Switch Branch",
  "拉取远端更新": "Pull Remote Updates",
  "推送本地提交": "Push Local Commits",
  "（工作区有未提交改动，可能会失败）": " (uncommitted changes; pull may fail)",
  "将把当前分支推送到远端（git push）。继续？": "This will push the current branch to the remote (git push). Continue?",
  "确认切换": "Confirm Switch",
  "确认拉取": "Confirm Pull",
  "确认推送": "Confirm Push",
  "Git 输出": "Git Output",
  "已复制输出": "Output copied",
  "复制输出": "Copy Output",
  "dist、target、build": "dist, target, build",
  "、": ", ",
  "RunDock 界面加载失败：": "RunDock UI failed to load: ",
  "界面语言": "Language",
  "中文": "中文",
  "切换界面语言": "Switch UI language",
  "自定义打包命令": "Custom build command",
  "无构建脚本": "No build script",
  "java -jar（启动前自动编译）": "java -jar (build before start)",
  "；": "; ",
  "：": ": "
}
  const PATTERNS = [
  [
    "运行中 :{0}",
    "Running :{0}"
  ],
  [
    "项目设置 · {0}",
    "Project Settings · {0}"
  ],
  [
    "留空自动：{0}",
    "Auto if empty: {0}"
  ],
  [
    "application.yml 里检测到 {0}；留空则不传 --spring.profiles.active，由它自己决定。",
    "Detected {0} in application.yml; leave empty to omit --spring.profiles.active and let the app decide."
  ],
  [
    "产物（{0}）",
    "Artifacts ({0})"
  ],
  [
    "{0} 个文件",
    "{0} files"
  ],
  [
    "端口 {0}",
    "Port {0}"
  ],
  [
    "点下方「开始打包」为 {0} 生成产物，构建日志会实时显示在这里。",
    "Click “Start Build” below to build {0}; build logs will stream here."
  ],
  [
    "正在打包 {0}…",
    "Building {0}…"
  ],
  [
    "上次打包{0}{1}",
    "Last build: {0}{1}"
  ],
  [
    " · {0} 个产物",
    " · {0} artifacts"
  ],
  [
    "启动 {0} 后在这里看实时日志",
    "Start {0} to see live logs here"
  ],
  [
    "正在启动 {0}…",
    "Starting {0}…"
  ],
  [
    "{0} 启动失败",
    "{0} failed to start"
  ],
  [
    "{0} 已停止",
    "{0} stopped"
  ],
  [
    "{0} 已暂停",
    "{0} paused"
  ],
  [
    "{0} 正在运行",
    "{0} is running"
  ],
  [
    "没有 {0} 级别的日志",
    "No {0} logs"
  ],
  [
    "显示 {0} / 共 {1} 行",
    "Showing {0} / {1} lines"
  ],
  [
    "（总 {0}）",
    " (total {0})"
  ],
  [
    "{0} 行{1}",
    "{0} lines{1}"
  ],
  [
    "只显示 {0} 级别",
    "Show {0} only"
  ],
  [
    "启动诊断：{0}",
    "Startup diagnostics: {0}"
  ],
  [
    "运行错误：{0}",
    "Runtime error: {0}"
  ],
  [
    "在 Finder 中打开：{0}",
    "Open in Finder: {0}"
  ],
  [
    "复制启动命令：{0}",
    "Copy start command: {0}"
  ],
  [
    "{0} · {1} 个产物",
    "{0} · {1} artifacts"
  ],
  [
    "启动方式：{0}",
    "Run mode: {0}"
  ],
  [
    "已运行 {0}",
    "Up {0}"
  ],
  [
    "匹配 {0} / 共 {1} 条提交",
    "Matching {0} / {1} commits"
  ],
  [
    "已显示最近 {0} 条提交",
    "Showing latest {0} commits"
  ],
  [
    "共显示 {0} 条提交",
    "Showing all {0} commits"
  ],
  [
    "{0} 处改动",
    "{0} changes"
  ],
  [
    "仅显示 {0} 的提交",
    "Only commits by {0}"
  ],
  [
    "全部 {0}",
    "All {0}"
  ],
  [
    "未完成 {0}",
    "Open {0}"
  ],
  [
    "已完成 {0}",
    "Done {0}"
  ],
  [
    "选中项目：{0}",
    "Select project: {0}"
  ],
  [
    "{0} 个产物",
    "{0} artifacts"
  ],
  [
    "{0}\n{1}\n点击选中项目并查看打包输出",
    "{0}\n{1}\nClick to select and view build output"
  ],
  [
    "{0} 后端 · {1} 前端",
    "{0} backend · {1} frontend"
  ],
  [
    "{0}\n点击选中项目",
    "{0}\nClick to select project"
  ],
  [
    "在浏览器打开 {0}",
    "Open in browser: {0}"
  ],
  [
    "停止 {0}",
    "Stop {0}"
  ],
  [
    "启动后端 ({0})",
    "Start backend ({0})"
  ],
  [
    "{0}（{1} 个项目）",
    "{0} ({1} projects)"
  ],
  [
    "{0}有 {1} 个项目正在运行",
    "{0} has {1} running projects"
  ],
  [
    "{0} 运行中",
    "{0} running"
  ],
  [
    "{0} · {1}（右键更多操作）",
    "{0} · {1} (right-click for more)"
  ],
  [
    "包含的项目（已选 {0}，按列表顺序依次启动）",
    "Projects (selected {0}; started in list order)"
  ],
  [
    "变更文件（{0}）",
    "Changed files ({0})"
  ],
  [
    "变更文件{0}",
    "Changed files{0}"
  ],
  [
    "工作区改动（{0}）",
    "Working tree changes ({0})"
  ],
  [
    "已结束 {0} 个进程，仍有 {1} 个占用",
    "Killed {0} processes; {1} still holding the port"
  ],
  [
    "已结束占用端口的 {0} 个进程",
    "Killed {0} processes holding the port"
  ],
  [
    "已复制提交 {0}",
    "Copied commit {0}"
  ],
  [
    "已保存到 {0}",
    "Saved to {0}"
  ],
  [
    "已结束端口 {0} 的占用进程",
    "Killed processes on port {0}"
  ],
  [
    "Profile 已切换为 {0}{1}",
    "Profile switched to {0}{1}"
  ],
  [
    "已启动：{0}",
    "Started: {0}"
  ],
  [
    "已清理：{0}",
    "Cleaned: {0}"
  ],
  [
    "日志已导出：{0}",
    "Logs exported: {0}"
  ],
  [
    "设置已导出：{0}",
    "Settings exported: {0}"
  ],
  [
    "诊断包已导出：{0}",
    "Diagnostics exported: {0}"
  ],
  [
    "{0}结果",
    "{0} result"
  ],
  [
    "已切换到分支 {0}",
    "Switched to branch {0}"
  ],
  [
    "找不到项目：{0}",
    "Project not found: {0}"
  ],
  [
    "不支持的操作：{0}",
    "Unsupported action: {0}"
  ],
  [
    " · 端口 {0}",
    " · port {0}"
  ],
  [
    "退出码 {0}",
    "Exit code {0}"
  ],
  [
    "{0} 将在 3 秒后自动重启（{1}）",
    "{0} will auto-restart in 3s ({1})"
  ],
  [
    "读取失败：{0}",
    "Failed to load: {0}"
  ],
  [
    "{0} 个项目",
    "{0} projects"
  ],
  [
    "{0} 窗口已固定（点击图钉解锁）",
    "{0} window is pinned (click the pin to unpin)"
  ],
  [
    "关闭{0}窗口",
    "Close {0} window"
  ],
  [
    "打开{0}窗口",
    "Open {0} window"
  ],
  [
    "共 {0} 项",
    "{0} items"
  ],
  [
    "全部停止 ({0})",
    "Stop All ({0})"
  ],
  [
    "当前扫描根目录：{0}（点击切换最近工作区）",
    "Current workspace: {0} (click to switch recent workspace)"
  ],
  [
    "主题：{0}（点击选择）",
    "Theme: {0} (click to choose)"
  ],
  [
    "结束端口占用 · {0}",
    "Kill Port Occupant · {0}"
  ],
  [
    "停止所有运行中的项目（{0}）",
    "Stop All Running Projects ({0})"
  ],
  [
    "端口 {0} 已被占用",
    "Port {0} is in use"
  ],
  [
    "清理产物 · {0}",
    "Clean Artifacts · {0}"
  ],
  [
    "将删除 {0} 下的 ",
    "Will delete inside {0}: "
  ],
  [
    "当前工作区有 {0} 处未提交改动，仍要切换到分支「{1}」吗？若改动会冲突，Git 会拒绝切换。",
    "There are {0} uncommitted changes. Switch to branch “{1}”? Git will refuse if they would conflict."
  ],
  [
    "将对当前分支执行 git pull --ff-only{0}。继续？",
    "Will run git pull --ff-only on the current branch{0}. Continue?"
  ],
  [
    "已在运行（{0}），可暂停 / 重启 / 停止",
    "Already running ({0}); you can pause / restart / stop"
  ]
]
  const compiled = PATTERNS.map(([zh, en]) => {
    const parts = zh.split(/(\{\d+\})/)
    let source = '^'
    const order = []
    for (const part of parts) {
      const ph = /^\{(\d+)\}$/.exec(part)
      if (ph) {
        source += '([\\s\\S]*?)'
        order.push(Number(ph[1]))
      } else {
        source += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      }
    }
    source += '$'
    return { rx: new RegExp(source), en, order }
  }).sort((a, b) => b.rx.source.length - a.rx.source.length)

  let current = 'zh'
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved === 'en' || saved === 'zh') current = saved
  } catch (e) {
    // storage may be unavailable
  }

  try {
    document.documentElement.lang = current === 'en' ? 'en' : 'zh-CN'
  } catch (e) {
    // ignore
  }

  function getLanguage() {
    return current
  }

  function setLanguage(next) {
    if (next !== 'en' && next !== 'zh') return current
    current = next
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch (e) {
      // ignore
    }
    try {
      document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN'
    } catch (e) {
      // ignore
    }
    return current
  }

  function t(text) {
    if (current !== 'en') return text
    if (typeof text !== 'string' || !text) return text
    if (Object.prototype.hasOwnProperty.call(EN, text)) return EN[text]
    for (let i = 0; i < compiled.length; i += 1) {
      const item = compiled[i]
      const match = item.rx.exec(text)
      if (!match) continue
      return item.en.replace(/\{(\d+)\}/g, (all, num) => {
        const pos = item.order.indexOf(Number(num))
        return pos === -1 ? all : match[pos + 1]
      })
    }
    return text
  }

  window.RunDockI18n = { t, getLanguage, setLanguage }
})()
