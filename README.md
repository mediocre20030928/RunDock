<div align="center">
  <img src="docs/screenshots/icon.png" width="120" alt="RunDock 图标" />
  <h1>RunDock</h1>
  <p><strong>AI 写代码，RunDock 跑项目</strong><br/>为 AI 编程时代打造的轻量项目运行台与 Git 工作台 · macOS · Tauri 2 + Rust</p>
  <p>
    <a href="README.en.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/mediocre20030928/RunDock/releases/latest"><img src="https://img.shields.io/github/v/release/mediocre20030928/RunDock" alt="最新 Release" /></a>
    <img src="https://img.shields.io/badge/platform-macOS%2011%2B%20%7C%20Apple%20Silicon-lightgrey" alt="macOS 11+ | Apple Silicon" />
    <img src="https://img.shields.io/badge/backend-Rust-orange.svg" alt="Rust backend" />
    <img src="https://img.shields.io/badge/agent-CLI%20%2B%20MCP-7c5cff.svg" alt="Agent CLI + MCP" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License" /></a>
  </p>
</div>

![RunDock 暗色界面](docs/screenshots/dark.png)

## 为什么做 RunDock：AI 写代码，RunDock 跑项目

AI 编程工具（Claude Code、Codex、Cursor、Windsurf、OpenCode、DSH 或任意 CLI Agent）已经能很快地写代码、改 Bug、加功能，但「把项目真正跑起来并验证」仍然很笨重：

- 为了启动一个后端或前端、看实时日志、处理端口占用、重新打包、翻 Git 提交，往往要打开整个 IntelliJ IDEA / WebStorm 之类的重型 IDE；
- IDE 启动慢、吃内存，还要重新索引、弹提示、抢焦点；如果只是让 AI 改完代码后跑一下看结果，这一步非常不划算；
- 只用终端脚本又容易忘记进程、端口冲突、日志刷丢、构建产物找不到，多服务联调更难。

**RunDock 就是为这个场景做的：AI 负责写代码，RunDock 负责把项目跑起来。**

它不写代码、不做补全、不装语言服务器，只专注「运行与验证」这一件事：

- **不用为了跑项目而开笨重的 IDE**：留在桌面角落，随时一键启动、重启、停止、打包、看日志、看端口和 Git 提交；
- **和任意 AI 编程工具搭配**：AI 在编辑器/终端里改代码，RunDock 同步看到文件变化并重新扫描、启动；不绑定任何模型、账号或云服务；
- **本地原生运行**：数据、日志、进程都在本机，零云端依赖；不需要为看日志再开一个终端窗口；
- **AI Agent 可调用**：内置 `rundock` CLI 与 **MCP Server**，Claude Code、Codex、Cursor 等 agent 可以直接启动/重启/停止/构建项目、读日志、查状态；应用未开启时会自动拉起；
- **多项目 / 前后端联调友好**：左侧项目树、分屏双输出、工作区概览、TODO、构建记录和底部 Git 窗口，足够覆盖「AI 改完 → 启动 → 看日志 → 验证 → 打包 → 看改动」的日常闭环。

> 写代码仍然用你顺手的 AI 工具或编辑器；RunDock 不是 IDE 替代品，而是把「跑项目」从 IDE 里拆出来的轻量运行台。

### 它能做什么

RunDock 把「启动后端 + 启动前端 + 看日志 + 打包产物 + 翻 Git 提交」收进一个仿 IntelliJ IDEA Darcula 风格的窗口：

- 自动扫描工作区里的 **Spring Boot 后端**（Maven / 多模块 / `@SpringBootApplication`）与 **Node 前端**（Vue CLI / Vite / Next / Nuxt / 普通脚本）。
- 统一管理启动、暂停/继续、重启、停止、打包、清理产物；支持端口占用检测、Profile 快切、环境变量、JVM/程序参数、崩溃自动重启。
- 底部横向 **Git 日志窗口** 参照 IDEA Git 工具窗口：提交图、引用标签、提交表、右侧内嵌提交详情与变更文件列表。
- 可以同时看两个项目的输出（分屏），也可以把任意一个项目切到迷你日志模式。
- 原生菜单、托盘、退出确认与全部界面文案支持 **中文 / English** 实时切换。

> 当前 Release 面向 **macOS 11+ / Apple Silicon（arm64）**。源码可自行在其他平台尝试构建（主要面向 macOS）；Windows / Linux 打包说明见[已知限制](#已知限制与说明)。

## 性能：Rust 原生内核，轻量且启动快

RunDock 的后端内核全部使用 **Rust** 编写（Tauri 2），界面使用系统自带 WebView（macOS WKWebView），**不打包 Chromium、不内置 Node.js 运行时**，也不是 Electron 壳：

- **安装包极小**：v1.1.1 的 DMG 只有 **3.2 MB**，安装后的 `RunDock.app` 约 **9.6 MB**。
- **内存占用远低于完整 IDE**：实测 1.1.1 主进程常驻约 **110–120 MB RSS**（随工作区规模与面板状态变化）；系统 WebView 进程由 macOS 管理，另计。相比动辄 1 GB 以上的完整 IDE，仍然只是一小部分。
- **没有重量级运行时启动**：启动时只需要拉起一个原生二进制和静态前端资源，不需要先启动浏览器内核或 Node 服务；相比跑一个 IDE 只为看日志，打开成本低得多。
- **为高频操作优化**：工作区扫描、进程组管理、端口/URL 就绪解析、Git 调用、日志读取都在 Rust 侧完成；日志使用环形缓冲 + 虚拟列表，只渲染可见行；发布构建启用 `lto = true`、`codegen-units = 1`、`opt-level = "s"`、`strip = true`，二进制更小、常驻更省。
- **适合常驻**：可以一直开着放在后台，需要时用全局快捷键 `⌥⌘L` 唤出；改完代码点一下重启即可，不用等 IDE 打开、索引和加载整个工程。

> 数据来源：v1.1.1 在本机 macOS 上对 DMG/应用包体积与运行中主进程的实测；实际内存会随工作区规模、面板状态、日志量和系统 WebView 版本变化。

## 界面预览

| Darcula 暗色（中文） | 亮色主题 |
| --- | --- |
| ![暗色界面](docs/screenshots/dark.png) | ![亮色界面](docs/screenshots/light.png) |

| 底部横向 Git 窗口（IDEA 风格） | English UI |
| --- | --- |
| ![Git 窗口](docs/screenshots/git-window.png) | ![English UI](docs/screenshots/english.png) |

## 功能特性

### IDEA 风格工作台
- 左右常驻工具窗口竖条：**左上：项目**、**左下：工作区概览**、**右上：TODO**、**右下：构建**。
- 各工具窗格可独立开关、上下拖动改变比例、双击复位；比例与开关状态自动记住。
- **底部 Git 工具窗口**：底部工具条常驻 `Git 树` 按钮（显示提交数与当前分支），点击或 `⌘9` 在下方横向展开/收起；高度可拖动调节（双击恢复 300px，`↑`/`↓` 微调）。
- 项目与 Git 窗口支持**图钉固定**；窗格之间有 1px 分隔条，支持指针拖动与键盘微调。
- 工具窗口竖条可收起对应列；把一列窗格全部关闭后，中间输出区自动占满空间。
- 顶栏两行：标题行（品牌、当前工作区、`中/EN` 语言切换、置顶、迷你、主题）+ 分组工具栏。
- 所有按钮/控件都有即时悬浮名称提示；禁用按钮同样可用。

### 项目启动与生命周期
- Spring Boot：自动检测 `@SpringBootApplication`、Maven 多模块、`application.yml` 中的 `spring.profiles.active` 与端口。
- 前端：读取 `package.json` 的 `dev` / `serve` / `start` / `build` 脚本，识别 npm / pnpm / yarn 与 Vue CLI / Vite / Next / Nuxt。
- 运行模式：`启动前自动编译（Maven 打包 → java -jar）`、`java -jar`、`mvn spring-boot:run`、`包管理器脚本`、`自定义命令`。
- 自动选择可运行的普通 jar，**跳过 `*-encrypted.jar`**；即使把 encrypted jar 手动设为启动 jar 也会拒绝启动并提示，避免把加密包误当服务启动。
- 每个项目可配置：Profile（含自动识别）、JVM 参数、程序参数、自定义命令、打包命令、工作目录、环境变量、自动重启次数（1/2/3/5 次，稳定 60 秒重置计数）。
- 端口检查：启动前检测建议端口是否被占用，展示占用进程并可「结束占用并启动」；运行时自动显示 PID/端口/URL/运行时长。
- 批量操作：`启动后端 (N)`、`全部停止 (N)`（带确认）；`启动方案` 可按预设顺序启动/停止一组项目。
- 恢复上次运行：启动时若发现上次退出仍有项目在运行，询问是否恢复启动。
- 崩溃或非 0 退出自动重启，启动/停止/失败/打包均有系统通知。

### 日志、打包与产物
- 每个项目保留自己的运行/打包日志，切换项目再切回来不丢。
- 输出台支持：搜索（`⌘F`，`Enter` / `Shift+Enter` 跳转）、级别过滤（全部 / INFO / WARN / ERROR / DEBUG）、自动滚动、复制、导出 `.log`、清空。
- 日志行号不可选中；长行不截断，可**左右横向滚动**查看完整内容；纵向虚拟滚动。
- 无输出时显示与背景融合的空状态引导：项目类型/端口/启动方式、启动命令与一键复制、`启动项目 / 打包 / 打开目录` 操作、打包页签的上次构建结果；启动或打包后自动切到对应输出页签。
- 打包记录：每个项目保留最近 10 次构建状态（成功/失败/取消/耗时/产物数），右侧「构建」窗格跨项目汇总；打包产物可打开、在 Finder 显示、另存为、压缩 zip；「清理产物」可删除 `dist / target / build` 并清空旧产物。
- 分屏：顶栏 `分屏`（或 `退出分屏`），左右两屏各自拥有独立项目头、操作按钮与输出台（独立页签/搜索/级别/滚动/复制导出），第二屏可切换项目；状态随工作区记住。

### Git 工作流
- **IDEA 风格 Git 日志**：Graph | Refs + Subject | Author | Date | SHA 固定列；26px 紧凑行、主题蓝选中高亮；本地分支/远程分支/Tag 用不同颜色标签；合并提交为空心节点。
- 右侧内嵌提交详情：点击提交即更新（不弹窗）——主题、引用、作者/邮箱、时间、完整 SHA（一键复制）、父提交、变更文件（A/M/D/R 状态色块 + 路径）；合并提交相对第一父提交显示变更文件。
- 工具栏：分支下拉切换、领先/落后标记、`全部 / 当前分支` 范围、工作区改动、提交搜索、`我的` 过滤、获取 / 拉取 / 推送（拉取/推送前确认并展示输出弹窗）、刷新、固定、关闭。
- 支持加载更多历史提交；刷新后自动保持或修正选中提交。

### 工作区工具
- **工作区概览**：运行中项目列表（状态灯、端口/PID、实时运行时长、浏览器打开、停止、全部停止）、无运行项目时的快捷入口、最近构建、快捷键提示。
- **TODO**：本地待办按工作区保存；添加（Enter / 按钮）、关联项目、完成/取消完成、删除、`全部 / 未完成 / 已完成` 筛选；点击项目标签跳转选中项目。
- **构建**：跨项目汇总进行中的构建与最近构建记录（最多 80 条），点击可选中项目并跳到打包输出。
- **项目树**：分组筛选、运行中置顶、折叠/展开全部分组、右键菜单（暂停/重启/停止/打包/设置/打开目录/复制路径/复制启动命令）、自定义分组名称。
- 多工作区：顶栏工作区按钮打开「最近工作区（最多 8 个）」或选择其他目录；根目录默认 `~/IdeaProjects`（不存在则主目录）。
- 设置：扫描根目录、扫描深度、日志行数、排除目录、工具链路径（Java/Maven/npm/pnpm/yarn/登录 Shell）、环境变量；**工具链体检**（显示路径与版本）；**导出/导入设置 JSON**；**导出诊断包**。

### AI Agent 集成（CLI + MCP）
- **`rundock` CLI**：`projects / status / scan / start / stop / restart / pause / resume / build / logs`，支持 `--json`、`start --wait`、`logs --build`、`stop --all`，可按项目名称或 id 操作。
- **MCP Server**：`launchpad mcp`（或软链后的 `rundock mcp`）通过 stdio 暴露 10 个工具：`rundock_projects`、`rundock_scan`、`rundock_status`、`rundock_start`、`rundock_stop`、`rundock_restart`、`rundock_pause`、`rundock_resume`、`rundock_build`、`rundock_logs`。
- **自动拉起**：应用未开启时，CLI / MCP 的第一次调用会自动启动 RunDock 并等待控制接口就绪（实测约 1–2 秒）。
- **本地安全**：控制接口只监听 `127.0.0.1` 的随机端口，随机 Token 写入数据目录的 `control.json`（权限 `0600`）；不暴露到局域网，不需要账号或云服务。
- 接入配置、命令示例见[命令行与 URL Scheme](#命令行与-url-scheme)；下方[测试](#测试)也有 MCP 快速验证方法。

### 外观、字体与系统集成
- 7 套主题：`跟随系统`、`Darcula 经典`、`亮色`、`午夜 New UI`、`Solarized Dark`、`Nord`、`Monokai`。
- 界面字号三档（小/中/大）；**自定义字体**：从 macOS 系统字体库读取，可分别选择界面字体与等宽字体，立即生效并记住。
- 窗口置顶、迷你日志模式；细腻的滑入/展开/弹窗/进度流光动画与按钮反馈，并对 `prefers-reduced-motion` 自动降级。
- **中文 / English** 界面切换：覆盖全部界面、弹窗、提示文案，并同步切换原生应用菜单、托盘菜单与退出确认框。
- 菜单栏托盘图标：关闭窗口收进托盘，左键显示/隐藏；托盘菜单含显示、隐藏、退出；Dock 点击（Reopen）可重新显示窗口。
- 全局快捷键 `⌥⌘L` 随时唤出并聚焦 RunDock。
- 自动恢复上次会话、启动/停止/打包系统通知。
- 自定义应用图标（深靛蓝圆角底 + 青蓝渐变 `>_` 终端提示符），由仓库内 `make_icon.py` 生成。

## 下载与安装

前往 [Releases](https://github.com/mediocre20030928/RunDock/releases/latest) 下载：

- `RunDock-1.1.1-arm64.dmg`（Apple Silicon）

安装步骤：

1. 打开 DMG，将 **RunDock.app** 拖入「应用程序」。
2. 首次启动若被 Gatekeeper 拦截（本项目为 ad-hoc 签名、未做 Apple 公证）：
   - 在 Finder 中右键 `RunDock.app` → **打开**；或
   - 终端执行 `xattr -dr com.apple.quarantine /Applications/RunDock.app` 后再打开。
3. 第一次打开会扫描 `~/IdeaProjects`，在左侧项目树选中项目，中间工具栏即可 `启动 / 暂停 / 重启 / 停止 / 打包`。

### 系统要求
- macOS 11 Big Sur 或更新（当前发布包为 Apple Silicon / arm64）
- 运行前端项目需要系统有 Node.js；运行 Spring Boot 需要 JDK / Maven（可在设置中指定路径或登录 Shell）

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `⌘K` | 快速切换项目 |
| `⌘↩` | 启动当前项目（输入框聚焦时不触发） |
| `⌘.` | 停止当前项目 |
| `⌘B` | 打包当前项目 |
| `⌘F` | 聚焦日志搜索 |
| `⌘,` | 打开 RunDock 设置 |
| `⌘1` / `⌘2` | 开关左侧「项目 / 概览」窗口 |
| `⌘3` / `⌘4` | 开关右侧「TODO / 构建」窗口 |
| `⌘9` | 在底部展开 / 收起 Git 窗口 |
| `⌥⌘L` | 全局：显示并聚焦 RunDock |
| `↑` / `↓` / `Home` | 分隔条聚焦时微调高度，或复位默认比例 |
| `Esc` | 关闭弹窗 / 菜单 |

## 命令行与 URL Scheme

### 安装 `rundock` 命令（可选）

应用包内的可执行文件名为 `launchpad`；做一个软链就能直接用 `rundock`：

```bash
sudo ln -sf "/Applications/RunDock.app/Contents/MacOS/launchpad" /usr/local/bin/rundock
```

也可以不建软链，直接把 `/Applications/RunDock.app/Contents/MacOS/launchpad` 填到 MCP 配置里。

### CLI

```bash
rundock projects                 # 项目 + 运行状态 + 端口/PID
rundock status demo-web --json   # 单项目详细状态（JSON）
rundock scan ~/IdeaProjects      # 重新扫描 / 切换工作区
rundock start demo-web --wait    # 启动并等待就绪（默认等待 30s；0 表示立即返回）
rundock logs demo-web -n 100     # 最近 100 行运行日志
rundock build demo-web           # 构建并等待结果与产物（--no-wait 立即返回）
rundock restart demo-web         # 重启
rundock stop demo-web            # 停止单项目
rundock stop --all               # 停止全部运行中的项目
rundock pause demo-web && rundock resume demo-web
rundock logs demo-web --build -n 50
```

- 项目参数可以是 **id**（如 `frontend:demo-web`）或**名称**（如 `demo-web`）；名称不区分大小写，重名时用 id。
- 应用没开时命令会自动启动 RunDock，等控制接口就绪后执行。
- 退出码：`0` 成功，`1` 操作失败/错误，`2` 参数错误或 `--wait` 超时；加 `--json` 输出原始 JSON（错误为 `{"ok":false,"error":{"code":"...","message":"..."}}`）。
- `rundock logs` 返回 `{gen, seq, total, more, lines:[{s,t}]}`；把 `seq`/`gen` 传给 `--since`/`--gen` 可以只取新日志。

### MCP Server（Claude Code / Codex / Cursor 等）

```bash
rundock mcp      # stdio JSON-RPC（MCP 2024-11-05 / 2025-03-26 / 2025-06-18）
```

通用客户端配置（Claude Desktop / Cursor 等）：

```json
{
  "mcpServers": {
    "rundock": {
      "command": "/Applications/RunDock.app/Contents/MacOS/launchpad",
      "args": ["mcp"]
    }
  }
}
```

- **Claude Code**：`claude mcp add rundock -- /Applications/RunDock.app/Contents/MacOS/launchpad mcp`
- **Cursor**：写入 `~/.cursor/mcp.json` 或项目 `.cursor/mcp.json`（同上 JSON）。
- **Codex**（`~/.codex/config.toml`）：

```toml
[mcp_servers.rundock]
command = "/Applications/RunDock.app/Contents/MacOS/launchpad"
args = ["mcp"]
```

MCP 工具：`rundock_projects`、`rundock_scan`、`rundock_status`、`rundock_start`、`rundock_stop`、`rundock_restart`、`rundock_pause`、`rundock_resume`、`rundock_build`、`rundock_logs`。

- `rundock_start` / `rundock_restart` 的 `wait_seconds` 默认 **30**（等待进入 `running`；超时返回 `timed_out: true`，方便 agent 继续查日志/状态）。
- `rundock_build` 默认等待完成（最长 30 分钟）并返回 `status` 与 `artifacts`；`wait: false` 立即返回。
- `rundock_stop` 省略 `project` 时停止所有运行中的项目；`rundock_logs` 的 `kind` 可为 `run` / `build`，支持 `lines`、`since`、`gen`。
- 建议 agent 工作流：改代码 → `rundock_build`（后端）→ `rundock_restart` → `rundock_logs` 验证；前端或自重启服务可直接 `rundock_restart`。

### 兼容参数与 URL Scheme

**旧版冷启动参数**（仍兼容；应用已运行时请用 CLI 或 URL Scheme）：

```bash
open -a RunDock --args --root /path/to/workspace --start <项目名>
# 支持：--start / --stop / --build / --select / --mini / --root <目录>
```

**URL Scheme**：

```bash
open 'rundock://start/<项目名>'
open 'rundock://stop/<项目名>'
open 'rundock://build/<项目名>'
open 'rundock://select/<项目名>'
open 'rundock://mini'
```

## 数据与配置

- 应用状态：`~/Library/Application Support/com.hong.launchpad/state.json`（扫描根目录、工具链路径、项目覆盖配置）。
- 控制接口：数据目录下的 `control.json`（`127.0.0.1` 端口 + 随机 Token，权限 `0600`；应用退出后清理，异常退出留下的陈旧文件会在下次 CLI 调用时自动覆盖）。
- 界面偏好（主题、字体、宽度、工具窗口、TODO、启动方案等）保存在 WebView `localStorage`。
- 可通过环境变量 `LAUNCHPAD_USER_DATA` 覆盖数据目录（测试/多实例用）。
- 内部沿用早期工程名 `launchpad`（Bundler ID 仍为 `com.hong.launchpad`，部分环境变量以 `LAUNCHPAD_` 开头）；公开 URL Scheme 为 `rundock://`。

## 从源码构建

**依赖：** macOS 11+、Xcode Command Line Tools、Rust 1.77+、Node.js + npm。

```bash
git clone https://github.com/mediocre20030928/RunDock.git
cd RunDock
npm install
bash build.sh
```

产物：

- `dist/RunDock.dmg`：可直接分发的安装镜像
- `target/release/bundle/macos/RunDock.app`：应用本体

只调试构建 `.app`（不打 DMG）：

```bash
bash build-dev.sh
```

重新生成图标（可选，需要 Python 3 + Pillow + numpy）：

```bash
python3 make_icon.py   # 更新 src-tauri/icons/icon.{icns,png} 与 preview/RunDock-图标.png
```

> `build.sh` 会注入 `rundock://` URL Scheme 到 Info.plist，并使用 ad-hoc 签名（`codesign --sign -`）。正式分发请替换为你自己的 Developer ID 签名并完成 Apple 公证。

## 项目结构

```text
.
├── build.sh / build-dev.sh      # 打包 DMG / 快速构建 .app
├── make_icon.py                 # 生成 1024 PNG 与 .icns 图标
├── package.json                 # Tauri CLI（npm install 后使用）
├── ui/                          # 前端（无打包器，React 18 UMD）
│   ├── index.html
│   ├── i18n.js                  # 中英文词典与动态模板翻译
│   ├── shell.js                 # 主界面与全部业务组件
│   ├── style.css                # Darcula / 亮色 / 多主题样式
│   ├── boot.js / loader.js
│   ├── smoke.js                 # 冒烟测试钩子（LAUNCHPAD_SMOKE=1）
│   └── vendor/                  # React 18 UMD
└── src-tauri/
    ├── tauri.conf.json          # 窗口、bundle、图标配置
    ├── icons/                   # 应用图标（icon.icns / icon.png）
    ├── capabilities/            # 窗口权限
    └── src/
        ├── main.rs              # 窗口、托盘、菜单、快捷键、通知、文件对话框
        ├── hotkey.rs            # Carbon 全局快捷键 ⌥⌘L
        ├── api.rs               # Tauri commands、projects/logs 接口与 action 分发
        ├── cli.rs               # rundock CLI 命令解析与输出
        ├── control.rs           # loopback 控制接口（Token/HTTP）与自动拉起客户端
        ├── ops.rs               # CLI / MCP 共用的项目操作层
        ├── mcp.rs               # MCP stdio JSON-RPC Server 与 10 个工具
        ├── model.rs             # 设置/项目/覆盖/日志/状态/产物模型
        ├── state.rs             # 状态文件、默认扫描根目录
        ├── scanner.rs           # 工作区扫描（Spring Boot / 前端）
        ├── command.rs           # 启动/打包命令生成与 PATH 工具链检测
        ├── process.rs           # 进程组管理、日志环形缓冲、端口/URL/就绪解析、产物
        ├── git.rs               # status / log / branches / changes / checkout / fetch,pull,push / show
        ├── port.rs              # lsof 端口查询与结束占用
        └── text.rs              # ANSI 清理、URL/端口/诊断解析
```

## 测试

仓库内置了一套基于 WebView 的冒烟测试钩子 `ui/smoke.js`，覆盖主题、工具窗口、Git、项目设置、启动/端口检查/日志、打包/产物、停止、结束占用、面板拖拽、分屏与中英文切换。它需要一个包含两个可扫描项目（`demo-web`、`demo-admin` 前端项目，带 `serve` / `build` 脚本）及 Git 历史（含分支与合并提交）的临时夹具目录：

```bash
LAUNCHPAD_USER_DATA=/tmp/rundock-smoke \
LAUNCHPAD_SMOKE=1 LAUNCHPAD_SMOKE_GIT=1 LAUNCHPAD_SMOKE_UI=1 \
LAUNCHPAD_SMOKE_START=1 LAUNCHPAD_SMOKE_BUILD=1 \
LAUNCHPAD_SMOKE_REPORT=/tmp/rundock-report.json \
/Applications/RunDock.app/Contents/MacOS/launchpad
# 结果见 /tmp/rundock-report.json 的 phases 与 ok/error 字段
```

也可以直接启动应用人工验证：`npm install && bash build.sh && open target/release/bundle/macos/RunDock.app`。

安装好应用后，也可以直接用 CLI/MCP 做最小验证（应用会自动拉起）：

```bash
/Applications/RunDock.app/Contents/MacOS/launchpad projects
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
  | /Applications/RunDock.app/Contents/MacOS/launchpad mcp
# 或走完整流程：rundock start <项目> --wait / rundock logs <项目> / rundock stop --all
```

## 已知限制与说明

- 仅面向 macOS；当前 Release 安装包为 Apple Silicon（arm64），未提供 Intel 构建。
- **Windows / Linux 尚未发布**：Tauri 本身支持 Windows / Linux，但当前代码依赖 macOS 专用能力（Unix 进程组与信号、`lsof` 端口检测、`osascript` 通知/确认框、`open`、CoreText 字体列表、Carbon 全局快捷键、macOS 打包脚本等），需要完成跨平台适配并接入 CI 构建矩阵后才能提供可用安装包，详见下方「跨平台状态」。
- 应用使用 ad-hoc 签名、未经过 Apple 公证，首次启动需要右键「打开」或移除 quarantine 属性。
- 英文模式下，界面、弹窗、菜单与系统提示均为英文；但 **后端进程原始日志、第三方工具（Maven / npm / git 等）输出、系统原始错误文本** 保持原文。
- Git 窗口提供提交详情与变更文件列表，暂未内置文件级 diff 查看器（可结合 IDEA / `git show` 查看）。
- 暂无自动更新、代码签名公证、Intel 通用包；欢迎提交 PR。
- 项目早期内部代号为 `launchpad`，因此包名/Bundle ID/环境变量保留了该前缀。
- CLI / MCP 随 macOS 应用一起提供，依赖本机 GUI 应用（未运行时自动拉起）；控制接口只监听 `127.0.0.1` 并使用随机 Token，但仍建议不要公开 `control.json`。工具调用会真实启动/停止本机进程、读取日志与项目目录。

## 跨平台状态（Windows / Linux）

当前发布包仅支持 macOS（Apple Silicon）。**Windows / Linux 安装包不能从现有代码直接构建**：

- **Linux（较接近）**：Unix 进程组/信号逻辑可复用，但端口检测（`lsof` 并非所有发行版预装）、通知/确认框（`osascript`）、打开文件（`open`）、系统字体（CoreText）、全局快捷键、URL Scheme、托盘与 `.deb`/AppImage 打包需要替换；Tauri Linux 依赖 WebKitGTK 与系统库。
- **Windows（工作量更大）**：进程控制目前围绕 POSIX 信号与进程组构建，需要改为 Windows Job Object / 进程树终止 / 暂停恢复（或调整暂停能力）；端口检测、Shell 命令与路径、`.cmd`/`.exe` 解析、通知、字体、快捷键、图标（`.ico`）、`nsis`/`msi` 打包均需适配，前端 `⌘` 快捷键与标题栏布局也要适配 `Ctrl` / 系统窗口样式。
- **构建方式**：Windows 包必须在 Windows runner 上构建；Linux 包需在 Ubuntu runner（或相应容器）上构建并安装系统依赖；macOS 包继续在 macOS runner 上构建。后续可通过 GitHub Actions 的 macOS / Ubuntu / Windows 矩阵分别出包并上传 Release。
- 当前 roadmap：先补 Linux 适配与 CI 构建，再完成 Windows 平台层与打包（欢迎 PR / 赞助构建机）。

## 贡献

欢迎 Issue 与 Pull Request！提交前建议先运行上面的冒烟测试，或至少运行 `bash build.sh` 确认构建通过。

## License

[MIT](LICENSE) © 2026 Li Ji Hong
