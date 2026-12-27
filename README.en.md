<div align="center">
  <img src="docs/screenshots/icon.png" width="120" alt="RunDock icon" />
  <h1>RunDock</h1>
  <p><strong>AI writes the code. RunDock runs the project.</strong><br/>A lightweight project runner and Git workbench for the AI coding era · macOS · Tauri 2 + Rust</p>
  <p>
    <strong>English</strong> · <a href="README.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/mediocre20030928/RunDock/releases/latest"><img src="https://img.shields.io/github/v/release/mediocre20030928/RunDock" alt="Latest release" /></a>
    <img src="https://img.shields.io/badge/platform-macOS%2011%2B%20%7C%20Apple%20Silicon-lightgrey" alt="macOS 11+ | Apple Silicon" />
    <img src="https://img.shields.io/badge/backend-Rust-orange.svg" alt="Rust backend" />
    <img src="https://img.shields.io/badge/agent-CLI%20%2B%20MCP-7c5cff.svg" alt="Agent CLI + MCP" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License" /></a>
  </p>
</div>

![RunDock dark UI](docs/screenshots/dark.png)

## Why RunDock: AI writes the code, RunDock runs the project

AI coding tools (Claude Code, Codex, Cursor, Windsurf, OpenCode, DSH or any CLI agent) can write code, fix bugs and add features fast. But actually **running and verifying the project** is still painfully heavy:

- Starting a backend or frontend, watching live logs, resolving port conflicts, rebuilding and browsing Git history usually means opening a full heavyweight IDE such as IntelliJ IDEA or WebStorm.
- Heavy IDEs start slowly, consume lots of memory, re-index, pop up notifications and steal focus. Opening one just to let an AI-written change run is a bad trade.
- Terminal scripts alone leave stray processes, port conflicts, lost logs and stray build artifacts behind — especially with multiple services.

**RunDock exists for this workflow: AI writes the code, RunDock runs the project.**

It does not write code, autocomplete or host a language server. It focuses on one job — running and verifying:

- **No heavy IDE needed just to run a project**: keep RunDock parked on your desktop and start, restart, stop, build, read logs, inspect ports and browse Git in one click.
- **Pairs with any AI coding tool**: edit with your AI tool/editor while RunDock keeps the workspace scanned and ready. No model, account or cloud service is tied to RunDock.
- **Local and native**: data, logs and processes stay on your machine. No cloud dependency, and no extra terminal window just to watch logs.
- **Callable by AI agents**: a built-in `rundock` CLI and **MCP server** let Claude Code, Codex, Cursor and other agents start/restart/stop/build projects, read logs and inspect status. RunDock launches automatically if it is not running.
- **Friendly to multi-service and frontend + backend work**: project tree, split-view consoles, workspace overview, TODO, build history and a bottom Git window cover the loop from "AI changed code" to "start → read logs → verify → build → inspect changes".

> Keep writing code in the AI tool or editor you like. RunDock is not an IDE replacement — it is the lightweight runner carved out of the IDE.

### What it does

RunDock brings **backend + frontend startup, live logs, build artifacts and Git history** into a single window styled after IntelliJ IDEA's classic Darcula UI:

- Automatically scans a workspace for **Spring Boot backends** (Maven / multi-module / `@SpringBootApplication`) and **Node frontends** (Vue CLI / Vite / Next / Nuxt / plain scripts).
- Manages start, pause/resume, restart, stop, build and artifact cleanup; includes port-conflict checks, quick Profile switching, environment variables, JVM/program arguments and crash auto-restart.
- A **bottom horizontal Git tool window** modelled after IDEA's Git log: commit graph, colored ref labels, structured commit table, and an inline commit-details pane with changed files.
- Split view for watching two services side by side, plus a focused mini log mode.
- Native menus, tray menu, quit confirmation and the entire UI can switch live between **中文 and English**.

> The current release targets **macOS 11+ on Apple Silicon (arm64)**. Other platforms are not packaged; the source is primarily macOS-focused. See [Known limitations](#known-limitations--notes) for Windows / Linux status.

## Performance: a Rust-native core without the IDE baggage

RunDock's entire backend core is written in **Rust** (Tauri 2), and the UI runs in the system WebView (macOS WKWebView). It **does not bundle Chromium or a Node.js runtime**, and it is not an Electron shell:

- **Tiny installer**: the v1.1.1 DMG is **3.2 MB**; the installed `RunDock.app` is about **9.6 MB**.
- **Far less memory than a full IDE**: the v1.1.1 main process measured about **110–120 MB RSS** (varies with workspace size and open panes); system WebView processes are managed by macOS and measured separately. That is still a fraction of a full IDE that routinely needs 1 GB or more.
- **No heavyweight runtime startup**: launching needs only a native binary plus static frontend assets — no embedded browser engine or Node service to spin up first. That is a fraction of the cost of opening an IDE just to read logs.
- **Optimized for frequent actions**: workspace scanning, process-group management, port/URL readiness parsing, Git calls and log reading all happen in Rust. Logs use ring buffers plus a virtualized list that renders only visible rows. Release builds enable `lto = true`, `codegen-units = 1`, `opt-level = "s"` and `strip = true` for a smaller, leaner binary.
- **Comfortable to keep running**: leave it resident in the background and summon it with the global `⌥⌘L` hotkey; after an AI edit, one click restarts the project without waiting for an IDE to open, index and load the entire codebase.

> Figures are measured on macOS with the v1.1.1 build (DMG / app bundle size and resident main process). Actual memory varies with workspace size, open panes, log volume and the system WebView version.

## Screenshots

| Darcula dark (Chinese) | Light theme |
| --- | --- |
| ![Dark UI](docs/screenshots/dark.png) | ![Light UI](docs/screenshots/light.png) |

| Bottom Git window (IDEA style) | English UI |
| --- | --- |
| ![Git window](docs/screenshots/git-window.png) | ![English UI](docs/screenshots/english.png) |

## Features

### IDEA-style workspace
- Permanent tool-window rails on both sides: **top-left: Project**, **bottom-left: Overview**, **top-right: TODO**, **bottom-right: Build**.
- Each tool window can be opened/closed independently; drag the horizontal splitters to rebalance, double-click to reset. Open state and ratios are remembered.
- **Bottom Git tool window**: the bottom bar always shows a `Git` button (commit count + current branch). Click it or press `⌘9` to open/close a full-width Git log horizontally; drag its top splitter to resize (double-click to reset to 300px, `↑`/`↓` to nudge).
- Project and Git windows can be **pinned**; all pane splitters support pointer drag plus keyboard nudging.
- Tool-window rails stay visible even when their panes are open. Close every pane in a column and the central area expands automatically.
- Two-row top bar: title row (brand, workspace switcher, language `中/EN`, always-on-top, mini mode, themes) + grouped toolbar.
- Every button/control has an immediate custom hover tooltip, including disabled controls.

### Project launch & lifecycle
- Spring Boot detection: `@SpringBootApplication`, Maven multi-module projects, `spring.profiles.active` and ports from `application.yml`.
- Frontend detection: `dev` / `serve` / `start` / `build` scripts from `package.json`; npm / pnpm / yarn and Vue CLI / Vite / Next / Nuxt.
- Run modes: `Build before start (Maven package → java -jar)`, `java -jar`, `mvn spring-boot:run`, `package manager script`, or a custom command.
- Picks a normal runnable jar and **skips `*-encrypted.jar`**; even an explicitly configured encrypted jar is refused with a clear error instead of being launched as the service.
- Per-project options: Profile (auto-detected by default), JVM options, program arguments, custom commands, build command, working directory, environment variables, auto-restart count (1/2/3/5; the counter resets after 60s of stable running).
- Port checks: suggests the project port, detects occupants before start and offers **Kill occupant & Start**; shows PID, port, URLs and live uptime while running.
- Bulk actions: `Start backend (N)`, `Stop All (N)` (with confirmation), and `Presets` to start/stop groups of projects in a preset order.
- Restore last session: if projects were still running when you last quit, RunDock asks whether to restore them on next launch.
- Auto-restart on crashes/non-zero exit; macOS notifications for start/stop/failure/build results.

### Logs, builds & artifacts
- Per-project run and build logs are retained when switching between projects.
- Console supports search (`⌘F`, `Enter` / `Shift+Enter` to jump), level filters (All / INFO / WARN / ERROR / DEBUG), auto-scroll, copy, export to `.log`, and clear.
- Line numbers are excluded from text selection; long lines are not clipped and scroll horizontally; vertical rendering is virtualized.
- When there is no output, a blend-in empty-state guide shows project chips (kind / port / run mode), the start command with copy button, `Start Project / Build / Open Folder` actions and the last build result on the Build tab; starting or building switches to the matching output tab automatically.
- Per-project last 10 builds (success / failed / cancelled, duration, artifact count), merged across projects in the right-hand `Build` window. Artifacts can be opened, revealed in Finder, saved as, or zipped; `Clean artifacts` removes `dist / target / build` and clears stale artifacts.
- Split view: the toolbar `Split View` button gives each pane its own project header, actions and console (independent tabs/search/level/auto-scroll/log actions); the second project is switchable, and selection swaps panes automatically.

### Git workflow
- **IDEA-style Git log**: fixed columns `Graph | Refs + Subject | Author | Date | SHA`; 26px compact rows; themed blue selection; colored local/remote/tag pills; hollow nodes for merge commits.
- Inline commit details on the right: click any commit to update the pane (no modal). Shows subject, refs, author/email, date, full SHA with copy button, parents and changed files (A/M/D/R badges + paths). For merge commits, changed files are compared with the first parent.
- Toolbar: branch selector, ahead/behind indicators, `All / Current branch` scope, working-tree changes, commit search, `Mine` filter, Fetch / Pull / Push (pull/push confirm and show output in a dialog), refresh, pin and close.
- Pagination via `Load more`; selection falls back to the first visible commit when filters change.

### Workspace tools
- **Overview**: running projects (status dot, port/PID, live uptime, open in browser, stop, Stop All), empty-state quick actions, recent builds and shortcut hints.
- **TODO**: local per-workspace todo list; add with Enter or the button, optionally link a project, toggle done, delete, and filter `All / Open / Done`; clicking a project tag selects that project.
- **Build**: cross-project list of active and recent builds (up to 80), click a row to select the project and jump to its build output.
- **Project tree**: group filter, pin-running-projects, collapse/expand all groups, right-click menu (pause/restart/stop/build/settings/open folder/copy path/copy start command), custom group names.
- Multi-workspace: the workspace button opens recent workspaces (up to 8) or lets you choose another folder. Default scan root is `~/IdeaProjects` (or your home directory if missing).
- Settings: scan root, scan depth, retained log lines, extra excludes, toolchain paths (Java / Maven / npm / pnpm / yarn / login shell), environment variables; **Toolchain check** with versions; **Export / Import settings JSON**; **Export diagnostics bundle**.

### AI agent integration (CLI + MCP)
- **`rundock` CLI**: `projects / status / scan / start / stop / restart / pause / resume / build / logs`, with `--json`, `start --wait`, `logs --build` and `stop --all`; projects can be addressed by name or id.
- **MCP server**: `launchpad mcp` (or `rundock mcp` via symlink) exposes 10 tools over stdio: `rundock_projects`, `rundock_scan`, `rundock_status`, `rundock_start`, `rundock_stop`, `rundock_restart`, `rundock_pause`, `rundock_resume`, `rundock_build`, `rundock_logs`.
- **Automatic launch**: if the app is not running, the first CLI/MCP call starts RunDock and waits for the control interface (about 1–2 seconds in testing).
- **Local security**: the control server listens only on a random `127.0.0.1` port and uses a random token stored in `control.json` in the app data directory (mode `0600`). Nothing is exposed to the LAN and no account or cloud service is involved.
- See [CLI & URL scheme](#cli--url-scheme) for setup/config snippets and [Testing](#testing) for a quick MCP check.

### Appearance, fonts & system integration
- 7 theme choices: `Follow System`, `Darcula Classic`, `Light`, `Midnight New UI`, `Solarized Dark`, `Nord`, `Monokai`.
- Three UI font sizes; **custom fonts** read from the macOS system font library (separate UI and monospace families), applied immediately and remembered.
- Always-on-top window, mini log mode, subtle slide/expand/modal/progress animations with `prefers-reduced-motion` support.
- **中文 / English** switch covering the full UI, dialogs and hints, and rebuilding the native app menu, tray menu and quit confirmation dialog.
- Menu-bar tray icon: closing the window hides to the tray; left-click shows/hides; tray menu offers Show, Hide and Quit; clicking the Dock icon reopens the window.
- Global hotkey `⌥⌘L` to show and focus RunDock from anywhere.
- Custom app icon (dark indigo squircle with a glowing teal→blue `>_` terminal prompt), generated by `make_icon.py`.

## Download & install

Get the latest build from [Releases](https://github.com/mediocre20030928/RunDock/releases/latest):

- `RunDock-1.1.1-arm64.dmg` (Apple Silicon)

Install:

1. Open the DMG and drag **RunDock.app** into `Applications`.
2. The build is ad-hoc signed and not notarized by Apple. If Gatekeeper blocks the first launch:
   - Right-click `RunDock.app` in Finder → **Open**, or
   - Run `xattr -dr com.apple.quarantine /Applications/RunDock.app` and open it again.
3. On first launch RunDock scans `~/IdeaProjects`. Select a project in the tree and use the center toolbar to Start / Pause / Restart / Stop / Build.

### Requirements
- macOS 11 Big Sur or newer (current release is Apple Silicon / arm64 only)
- Node.js for frontend projects; a JDK and Maven for Spring Boot projects (configure paths in Settings or via your login shell)

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘K` | Quick switch project |
| `⌘↩` | Start selected project (ignored while typing in inputs) |
| `⌘.` | Stop selected project |
| `⌘B` | Build selected project |
| `⌘F` | Focus log search |
| `⌘,` | Open RunDock settings |
| `⌘1` / `⌘2` | Toggle left Project / Overview tool window |
| `⌘3` / `⌘4` | Toggle right TODO / Build tool window |
| `⌘9` | Expand/collapse the bottom Git window |
| `⌥⌘L` | Global: show and focus RunDock |
| `↑` / `↓` / `Home` | Nudge a focused splitter; reset default ratio |
| `Esc` | Close dialogs / menus |

## CLI & URL scheme

### Install the `rundock` command (optional)

The executable inside the app bundle is named `launchpad`; symlink it to use `rundock`:

```bash
sudo ln -sf "/Applications/RunDock.app/Contents/MacOS/launchpad" /usr/local/bin/rundock
```

You can also skip the symlink and point MCP configs directly at `/Applications/RunDock.app/Contents/MacOS/launchpad`.

### CLI

```bash
rundock projects                 # projects + run status + ports/PIDs
rundock status demo-web --json   # detailed status for one project (JSON)
rundock scan ~/IdeaProjects      # rescan / switch workspace
rundock start demo-web --wait    # start and wait until running (default 30s; 0 = return immediately)
rundock logs demo-web -n 100     # last 100 run-log lines
rundock build demo-web           # build and wait for status/artifacts (--no-wait returns immediately)
rundock restart demo-web         # restart
rundock stop demo-web            # stop one project
rundock stop --all               # stop all running projects
rundock pause demo-web && rundock resume demo-web
rundock logs demo-web --build -n 50
```

- Project arguments accept an **id** (e.g. `frontend:demo-web`) or a **name** (e.g. `demo-web`); names are case-insensitive and duplicates require the id.
- If RunDock is not running, the command launches it automatically and waits for the control interface.
- Exit codes: `0` ok, `1` operation failed/error, `2` usage error or `--wait` timeout. Add `--json` for raw JSON (errors: `{"ok":false,"error":{"code":"...","message":"..."}}`).
- `rundock logs` returns `{gen, seq, total, more, lines:[{s,t}]}`; pass `seq`/`gen` back via `--since`/`--gen` to fetch only newer lines.

### MCP server (Claude Code / Codex / Cursor, etc.)

```bash
rundock mcp      # stdio JSON-RPC (MCP 2024-11-05 / 2025-03-26 / 2025-06-18)
```

Generic client config (Claude Desktop, Cursor, etc.):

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

- **Claude Code**: `claude mcp add rundock -- /Applications/RunDock.app/Contents/MacOS/launchpad mcp`
- **Cursor**: add the JSON above to `~/.cursor/mcp.json` or `.cursor/mcp.json` in your project.
- **Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.rundock]
command = "/Applications/RunDock.app/Contents/MacOS/launchpad"
args = ["mcp"]
```

MCP tools: `rundock_projects`, `rundock_scan`, `rundock_status`, `rundock_start`, `rundock_stop`, `rundock_restart`, `rundock_pause`, `rundock_resume`, `rundock_build`, `rundock_logs`.

- `rundock_start` / `rundock_restart` default `wait_seconds` to **30** (waits for `running`; on timeout returns `timed_out: true` so the agent can inspect logs/status).
- `rundock_build` waits for completion by default (up to 30 minutes) and returns `status` and `artifacts`; `wait: false` returns immediately.
- `rundock_stop` without `project` stops every running project; `rundock_logs` accepts `kind: "run" | "build"`, `lines`, `since` and `gen`.
- Suggested agent loop: edit code → `rundock_build` (backend) → `rundock_restart` → `rundock_logs` to verify; for frontends or self-reloading services just call `rundock_restart`.

### Legacy arguments & URL scheme

**Legacy cold-launch arguments** (still supported; prefer the CLI or URL scheme while RunDock is running):

```bash
open -a RunDock --args --root /path/to/workspace --start <project-name>
# Supported: --start / --stop / --build / --select / --mini / --root <dir>
```

**URL scheme**:

```bash
open 'rundock://start/<project-name>'
open 'rundock://stop/<project-name>'
open 'rundock://build/<project-name>'
open 'rundock://select/<project-name>'
open 'rundock://mini'
```

## Data & configuration

- App state: `~/Library/Application Support/com.hong.launchpad/state.json` (scan root, toolchain paths, project overrides).
- Control interface: `control.json` in the same data directory (`127.0.0.1` port + random token, mode `0600`; removed on normal exit and replaced automatically if a crash leaves it stale).
- UI preferences (theme, fonts, pane sizes, tool windows, TODOs, presets, etc.) live in WebView `localStorage`.
- Override the data directory with `LAUNCHPAD_USER_DATA` (tests / multiple instances).
- Internal names keep the early codename `launchpad` (bundle identifier `com.hong.launchpad`, some `LAUNCHPAD_*` env vars); the public URL scheme is `rundock://`.

## Build from source

**Requirements:** macOS 11+, Xcode Command Line Tools, Rust 1.77+, Node.js + npm.

```bash
git clone https://github.com/mediocre20030928/RunDock.git
cd RunDock
npm install
bash build.sh
```

Outputs:

- `dist/RunDock.dmg` — distributable disk image
- `target/release/bundle/macos/RunDock.app` — app bundle

Build only the `.app` for debugging (no DMG):

```bash
bash build-dev.sh
```

Regenerate the icon (optional; requires Python 3 with Pillow + numpy):

```bash
python3 make_icon.py   # updates src-tauri/icons/icon.{icns,png} and preview/RunDock-图标.png
```

> `build.sh` injects the `rundock://` URL scheme into Info.plist and signs ad-hoc with `codesign --sign -`. For public distribution, replace this with your Developer ID signature and Apple notarization.

## Project structure

```text
.
├── build.sh / build-dev.sh      # Build DMG / quick .app build
├── make_icon.py                 # Generates the 1024 PNG and .icns app icon
├── package.json                 # Tauri CLI (used after npm install)
├── ui/                          # Frontend (no bundler; React 18 UMD)
│   ├── index.html
│   ├── i18n.js                  # Chinese/English dictionaries + dynamic templates
│   ├── shell.js                 # Main UI and feature components
│   ├── style.css                # Darcula / Light / theme tokens and layout
│   ├── boot.js / loader.js
│   ├── smoke.js                 # Smoke-test hook (LAUNCHPAD_SMOKE=1)
│   └── vendor/                  # React 18 UMD
└── src-tauri/
    ├── tauri.conf.json          # Window, bundle and icon configuration
    ├── icons/                   # App icons (icon.icns / icon.png)
    ├── capabilities/            # Window permissions
    └── src/
        ├── main.rs              # Window, tray, menus, shortcuts, notifications, dialogs
        ├── hotkey.rs            # Carbon global hotkey ⌥⌘L
        ├── api.rs               # Tauri commands, projects/logs endpoints and action dispatch
        ├── cli.rs               # rundock CLI parsing and output
        ├── control.rs           # Loopback control server (token/HTTP) and auto-launch client
        ├── ops.rs               # Shared project operations for CLI and MCP
        ├── mcp.rs               # MCP stdio JSON-RPC server and 10 tools
        ├── model.rs             # Settings/project/overrides/logs/status/artifact models
        ├── state.rs             # State file and default scan root
        ├── scanner.rs           # Workspace scan (Spring Boot / frontend)
        ├── command.rs           # Start/build command generation and PATH/toolchain checks
        ├── process.rs           # Process groups, log ring buffer, port/URL/readiness parsing, artifacts
        ├── git.rs               # status / log / branches / changes / checkout / fetch,pull,push / show
        ├── port.rs              # lsof port inspection and occupant termination
        └── text.rs              # ANSI stripping, URL/port/diagnostics parsing
```

## Testing

The repository includes a WebView-driven smoke-test hook (`ui/smoke.js`) covering themes, tool windows, Git, project settings, start/port-check/logs, build/artifacts, stop, kill-port, splitters, split view and the Chinese/English switch. It expects a temporary fixture containing two scannable frontend projects (`demo-web` and `demo-admin`, each with `serve` / `build` scripts) and a Git repository with branches and a merge commit:

```bash
LAUNCHPAD_USER_DATA=/tmp/rundock-smoke \
LAUNCHPAD_SMOKE=1 LAUNCHPAD_SMOKE_GIT=1 LAUNCHPAD_SMOKE_UI=1 \
LAUNCHPAD_SMOKE_START=1 LAUNCHPAD_SMOKE_BUILD=1 \
LAUNCHPAD_SMOKE_REPORT=/tmp/rundock-report.json \
/Applications/RunDock.app/Contents/MacOS/launchpad
# Check ok/error and phases in /tmp/rundock-report.json
```

You can also verify manually: `npm install && bash build.sh && open target/release/bundle/macos/RunDock.app`.

After installing, you can run a minimal CLI/MCP check (RunDock launches itself automatically):

```bash
/Applications/RunDock.app/Contents/MacOS/launchpad projects
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
  | /Applications/RunDock.app/Contents/MacOS/launchpad mcp
# Or the full loop: rundock start <project> --wait / rundock logs <project> / rundock stop --all
```

## Known limitations & notes

- macOS only; the current release DMG is Apple Silicon (arm64), with no Intel build.
- **Windows / Linux packages are not available yet**: Tauri itself supports both platforms, but the current code relies on macOS-specific capabilities (Unix process groups and signals, `lsof` port checks, `osascript` notifications/dialogs, `open`, CoreText font listing, Carbon global hotkey, macOS packaging script, etc.). A cross-platform port plus a CI build matrix is required before shipping usable packages — see "Cross-platform status" below.
- Ad-hoc signed and not notarized; right-click Open or strip the quarantine attribute on first launch.
- In English mode, the UI, dialogs, menus and system prompts are translated; raw backend process logs, third-party tool output (Maven / npm / git) and system-level error text remain as produced.
- The Git window provides commit details and a changed-files list, but does not include a built-in file-level diff viewer yet (use your IDE or `git show`).
- No auto-update, notarization, or universal binary yet — PRs welcome.
- The internal codename `launchpad` is kept in package names, bundle identifier and some env vars.
- CLI / MCP ship with the macOS app and depend on the local GUI app (auto-launched when needed). The control interface binds loopback `127.0.0.1` with a random token, but avoid sharing `control.json`. Tool calls really start/stop local processes and read logs and project directories.

## Cross-platform status (Windows / Linux)

The current release supports macOS (Apple Silicon) only. **Windows and Linux packages cannot be built from the current code as-is**:

- **Linux (closer)**: Unix process groups/signals can largely be reused, but port inspection (`lsof` is not preinstalled everywhere), notifications/confirm dialogs (`osascript`), opening paths (`open`), system font listing (CoreText), global hotkey, URL scheme, tray and `.deb`/AppImage packaging need replacements; Tauri's Linux build also depends on WebKitGTK and system libraries.
- **Windows (larger port)**: process supervision is built around POSIX signals and process groups; it needs a Windows backend (Job Objects, process-tree termination, pause/resume via native APIs or adjusted pause semantics). Port inspection, shell commands and paths, `.cmd`/`.exe` resolution, notifications, fonts, hotkeys, `.ico` icon, `nsis`/`msi` packaging must be adapted too, along with frontend `⌘` shortcuts/key handling and native title-bar styling.
- **Build strategy**: Windows packages must be built on a Windows runner; Linux packages on an Ubuntu runner (or matching container) with system dependencies installed; macOS builds continue on a macOS runner. A GitHub Actions macOS / Ubuntu / Windows matrix can build and upload each asset to a Release once the port is done.
- Current roadmap: Linux support and CI builds first, then the Windows platform layer and packaging (PRs / build-machine sponsorship welcome).

## Contributing

Issues and pull requests are welcome! Before submitting, please run the smoke test above or at least make sure `bash build.sh` succeeds.

## License

[MIT](LICENSE) © 2026 Li Ji Hong
