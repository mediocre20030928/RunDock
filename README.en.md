<div align="center">
  <img src="docs/screenshots/icon.png" width="120" alt="RunDock icon" />
  <h1>RunDock</h1>
  <p><strong>An IDEA-style project launcher and Git workbench for macOS</strong><br/>Built with Tauri 2, Rust and React.</p>
  <p>
    <strong>English</strong> · <a href="README.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/mediocre20030928/RunDock/releases/latest"><img src="https://img.shields.io/github/v/release/mediocre20030928/RunDock" alt="Latest release" /></a>
    <img src="https://img.shields.io/badge/platform-macOS%2011%2B%20%7C%20Apple%20Silicon-lightgrey" alt="macOS 11+ | Apple Silicon" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License" /></a>
  </p>
</div>

![RunDock dark UI](docs/screenshots/dark.png)

## Overview

RunDock brings **backend + frontend startup, live logs, build artifacts and Git history** into a single window styled after IntelliJ IDEA's classic Darcula UI:

- Automatically scans a workspace for **Spring Boot backends** (Maven / multi-module / `@SpringBootApplication`) and **Node frontends** (Vue CLI / Vite / Next / Nuxt / plain scripts).
- Manages start, pause/resume, restart, stop, build and artifact cleanup; includes port-conflict checks, quick Profile switching, environment variables, JVM/program arguments and crash auto-restart.
- A **bottom horizontal Git tool window** modelled after IDEA's Git log: commit graph, colored ref labels, structured commit table, and an inline commit-details pane with changed files.
- Split view for watching two services side by side, plus a focused mini log mode.
- Native menus, tray menu, quit confirmation and the entire UI can switch live between **中文 and English**.

> The current release targets **macOS 11+ on Apple Silicon (arm64)**. Other platforms are not packaged; the source is primarily macOS-focused.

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

- `RunDock-1.0.0-arm64.dmg` (Apple Silicon)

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

**CLI arguments** (honored on a cold launch; use the URL scheme while RunDock is already running):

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
        ├── api.rs               # Tauri commands and action dispatch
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

## Known limitations & notes

- macOS only; the current release DMG is Apple Silicon (arm64), with no Intel build.
- Ad-hoc signed and not notarized; right-click Open or strip the quarantine attribute on first launch.
- In English mode, the UI, dialogs, menus and system prompts are translated; raw backend process logs, third-party tool output (Maven / npm / git) and system-level error text remain as produced.
- The Git window provides commit details and a changed-files list, but does not include a built-in file-level diff viewer yet (use your IDE or `git show`).
- No auto-update, notarization, or universal binary yet — PRs welcome.
- The internal codename `launchpad` is kept in package names, bundle identifier and some env vars.

## Contributing

Issues and pull requests are welcome! Before submitting, please run the smoke test above or at least make sure `bash build.sh` succeeds.

## License

[MIT](LICENSE) © 2026 Li Ji Hong
