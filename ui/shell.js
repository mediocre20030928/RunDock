/**
 * Launchpad desktop shell UI.
 *
 * Three columns:
 *   left   — scanned modules grouped by kind, with start/stop/restart/build/settings actions
 *   center — the selected project's output console (run / build logs, artifacts)
 *   right  — a compact Git commit tree (lanes + refs + subject), no file browser or commit box
 */
;(function () {
  const h = React.createElement
  const { useState, useEffect, useRef, useMemo, useCallback } = React
  const { t, getLanguage, setLanguage } = window.RunDockI18n

  const LINE_H = 18
  const ROW_H = 26
  const LANE_GAP = 12
  const GRAPH_PAD = 7
  const VIEW_PREFIX = 'launchpad-shell:v3:'
  const LANE_COLORS = [
    'var(--idea-lane-0)',
    'var(--idea-lane-1)',
    'var(--idea-lane-2)',
    'var(--idea-lane-3)',
    'var(--idea-lane-4)',
    'var(--idea-lane-5)',
    'var(--idea-lane-6)',
    'var(--idea-lane-7)',
  ]

  const STATUS_TEXT = {
    idle: '未启动',
    starting: '启动中',
    running: '运行中',
    stopping: '停止中',
    paused: '已暂停',
    stopped: '已停止',
    exited: '已退出',
    crashed: '启动失败',
  }
  const ALIVE = ['starting', 'running', 'paused', 'stopping']

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */

  function emptyLogs() {
    return { gen: 0, seq: 0, total: 0, more: false, lines: [] }
  }

  function invoke(command, args) {
    const tauri = window.__TAURI__
    if (!tauri || !tauri.core || typeof tauri.core.invoke !== 'function') {
      return Promise.reject(new Error(t('Tauri 运行时不可用')))
    }
    return tauri.core.invoke(command, args || {})
  }

  function errorText(error) {
    if (!error) return t('请求失败')
    if (typeof error === 'string') return error
    return error.message || error.error || JSON.stringify(error)
  }

  async function api(method, params) {
    try {
      return await invoke('launchpad_call', { method, params: params || {} })
    } catch (error) {
      const wrapped = new Error(errorText(error))
      if (error && typeof error === 'object' && error.code) wrapped.code = error.code
      throw wrapped
    }
  }

  function openExternal(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) return
    invoke('open_external', { url }).catch(() => {})
  }

  async function pickDirectory() {
    const picked = await invoke('pick_directory')
    return typeof picked === 'string' && picked ? picked : null
  }

  function readView(root) {
    if (!root) return null
    try {
      const raw = window.localStorage.getItem(VIEW_PREFIX + root)
      if (!raw) return null
      const value = JSON.parse(raw)
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null
    } catch {
      return null
    }
  }

  function writeView(root, view) {
    if (!root) return
    try {
      window.localStorage.setItem(VIEW_PREFIX + root, JSON.stringify(view))
    } catch {
      // Remembering the view is best-effort.
    }
  }

  const PANEL_STATE_KEY = 'launchpad-panels:v1'

  function readPanelState() {
    try {
      const raw = window.localStorage.getItem(PANEL_STATE_KEY)
      const value = JSON.parse(raw || '{}')
      return {
        left: Boolean(value && value.left),
        right: Boolean(value && value.right),
        leftPinned: Boolean(value && value.leftPinned),
        rightPinned: Boolean(value && value.rightPinned),
      }
    } catch {
      return { left: false, right: false, leftPinned: false, rightPinned: false }
    }
  }

  const TOOL_STATE_KEY = 'launchpad-toolwindows:v1'
  const TOOL_SPLITS_KEY = 'launchpad-toolwindow-splits:v1'
  const BOTTOM_HEIGHT_KEY = 'launchpad-bottom-height:v1'

  function defaultToolState() {
    return { project: true, overview: true, todo: true, build: true, git: false, projectPinned: false, gitPinned: false }
  }

  function normalizeToolState(value) {
    const base = defaultToolState()
    if (!value || typeof value !== 'object') return base
    const state = {
      project: value.project !== false,
      overview: value.overview !== false,
      todo: value.todo !== false,
      build: value.build !== false,
      git: Boolean(value.git),
      projectPinned: Boolean(value.projectPinned),
      gitPinned: Boolean(value.gitPinned),
    }
    if (state.projectPinned) state.project = true
    if (state.gitPinned) state.git = true
    return state
  }

  function readToolState() {
    try {
      const raw = window.localStorage.getItem(TOOL_STATE_KEY)
      if (raw) return normalizeToolState(JSON.parse(raw))
    } catch {
      // ignore
    }
    try {
      const raw = window.localStorage.getItem(PANEL_STATE_KEY)
      if (raw) {
        const old = JSON.parse(raw)
        return normalizeToolState({
          project: old && old.leftPinned ? true : !(old && old.left),
          overview: !(old && old.left),
          todo: true,
          build: true,
          git: false,
          projectPinned: Boolean(old && old.leftPinned),
          gitPinned: Boolean(old && old.rightPinned),
        })
      }
    } catch {
      // ignore
    }
    return defaultToolState()
  }

  function formatUptime(ms) {
    if (!ms || ms < 1000) return '0s'
    const total = Math.floor(ms / 1000)
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    const seconds = total % 60
    if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`
    if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`
    return `${seconds}s`
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB']
    let value = bytes
    let unit = 0
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024
      unit += 1
    }
    return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
  }

  function formatDateShort(value) {
    const text = String(value || '')
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text)
    return match ? `${match[2]}-${match[3]} ${match[4]}:${match[5]}` : text
  }

  function formatDateFull(value) {
    const text = String(value || '')
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text)
    return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}` : text
  }

  function repoName(path) {
    const parts = String(path || '').split(/[\\/]/).filter(Boolean)
    return parts.length > 0 ? parts[parts.length - 1] : ''
  }

  function statusKey(value) {
    return value && typeof value === 'string' ? value : 'idle'
  }

  function statusLabel(value) {
    const key = statusKey(value)
    return t(STATUS_TEXT[key] || key)
  }

  function localizeGroupName(value, fallback) {
    if (!value || value === fallback) return t(fallback)
    return value
  }

  function isAlive(value) {
    return ALIVE.includes(statusKey(value))
  }

  function isBuilding(buildStatus) {
    return Boolean(buildStatus && (buildStatus.status === 'building' || buildStatus.status === 'cancelling'))
  }

  function kindLabel(project) {
    if (!project) return ''
    if (project.kind === 'springboot') return 'Spring Boot'
    const framework = project.framework || 'node'
    if (framework === 'vue-cli') return 'Vue CLI'
    if (framework === 'vite') return 'Vite'
    if (framework === 'next') return 'Next'
    if (framework === 'nuxt') return 'Nuxt'
    return 'Node'
  }

  function moduleStateText(status, buildStatus) {
    const key = statusKey(status && status.status)
    if (isBuilding(buildStatus) && !isAlive(key)) return t('打包中')
    if (key === 'running' && status && status.port) return t(`运行中 :${status.port}`)
    return statusLabel(key)
  }

  function lineClass(text) {
    if (
      /(^|\s)(ERROR|FATAL|SEVERE)\b|Traceback|Caused by:|BUILD FAILURE|COMPILATION ERROR|Compilation failure|Exception\b|Module (parse failed|not found)|compiled with \d+ error|^\s*at\s+\S+\(/.test(
        text,
      )
    ) {
      return 'error'
    }
    if (/(^|\s)(WARN|WARNING)\b|Compiled with \d+ warning|警告/.test(text)) return 'warn'
    if (/(^|\s)(DEBUG|TRACE)\b|^\s*\.\.\. \d+ more/.test(text)) return 'muted'
    if (/\bStarted .+ in [\d.]+ seconds\b|Tomcat started on port|Compiled successfully|ready in \d+/i.test(text)) {
      return 'success'
    }
    return ''
  }

  function splitHighlight(text, query) {
    if (!query) return [text]
    const lower = text.toLowerCase()
    const needle = query.toLowerCase()
    if (!needle) return [text]
    const parts = []
    let index = 0
    while (index < text.length) {
      const at = lower.indexOf(needle, index)
      if (at === -1) {
        parts.push(text.slice(index))
        break
      }
      if (at > index) parts.push(text.slice(index, at))
      parts.push({ hit: text.slice(at, at + needle.length) })
      index = at + needle.length
    }
    return parts
  }

  function toneOfLevel(token) {
    const upper = token.toUpperCase()
    if (upper === 'ERROR' || upper === 'FATAL' || upper === 'SEVERE') return 'error'
    if (upper === 'WARN' || upper === 'WARNING' || upper === 'WAIT') return 'warn'
    if (upper === 'DEBUG' || upper === 'TRACE') return 'debug'
    return 'info'
  }

  function tokenizeLine(text) {
    const pattern =
      /(https?:\/\/[^\s'"<>]+)|(\[(?:INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL|SEVERE|WAIT)\])|\b(INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL|SEVERE|WAIT)\b|(\b\d{2}:\d{2}:\d{2}(?:[.,]\d{1,3})?\b)/gi
    const segments = []
    let last = 0
    let match
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) segments.push({ k: 'text', text: text.slice(last, match.index) })
      if (match[1]) {
        let url = match[1]
        const trailing = /[.,;:)\]}'"]+$/.exec(url)
        const tail = trailing ? trailing[0] : ''
        if (tail) url = url.slice(0, -tail.length)
        segments.push({ k: 'url', text: url })
        if (tail) segments.push({ k: 'text', text: tail })
      } else if (match[2]) {
        const token = match[2].slice(1, -1)
        segments.push({ k: 'level', text: token, tone: toneOfLevel(token) })
      } else if (match[3]) {
        segments.push({ k: 'level', text: match[3], tone: toneOfLevel(match[3]) })
      } else if (match[4]) {
        segments.push({ k: 'time', text: match[4] })
      }
      last = pattern.lastIndex
    }
    if (last < text.length) segments.push({ k: 'text', text: text.slice(last) })
    return segments
  }

  function renderTokens(segments, query) {
    const output = []
    segments.forEach((segment, index) => {
      if (segment.k === 'text') {
        splitHighlight(segment.text, query).forEach((part, at) => {
          output.push(typeof part === 'string' ? part : h('mark', { key: `m${index}-${at}` }, part.hit))
        })
        return
      }
      if (segment.k === 'url') {
        output.push(
          h(
            'a',
            {
              key: `u${index}`,
              className: 'la-tok-url',
              href: segment.text,
              target: '_blank',
              rel: 'noreferrer',
              title: segment.text,
              onClick: (event) => {
                event.preventDefault()
                openExternal(segment.text)
              },
            },
            segment.text,
          ),
        )
        return
      }
      if (segment.k === 'level') {
        output.push(h('span', { key: `l${index}`, className: `la-tok-level ${segment.tone}` }, segment.text))
        return
      }
      output.push(h('span', { key: `t${index}`, className: 'la-tok-time' }, segment.text))
    })
    return output
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text)
    }
    return new Promise((resolve, reject) => {
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
        resolve()
      } catch (error) {
        reject(error)
      }
    })
  }

  /* ------------------------------------------------------------------ */
  /* icons                                                               */
  /* ------------------------------------------------------------------ */

  function icon(paths, strokeWidth = 1.6, fillMode = false) {
    return function Icon(props) {
      const size = (props && props.size) || 14
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: fillMode ? 'currentColor' : 'none',
          stroke: fillMode ? 'none' : 'currentColor',
          strokeWidth,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          style: { display: 'block', flex: 'none' },
        },
        paths.map((d, index) => h('path', { key: index, d })),
      )
    }
  }

  const IconPlay = icon(['M5 3.3v9.4l7.6-4.7z'], 0, true)
  const IconPause = icon(['M5.4 3.5v9', 'M10.6 3.5v9'], 2.2)
  const IconStop = icon(['M4.4 4.4h7.2v7.2H4.4z'], 0, true)
  const IconRestart = icon(['M13 8a5 5 0 1 1-1.6-3.7', 'M13 2.7v2.8h-2.8'])
  const IconPackage = icon(['M8 1.9l5.1 2.6v7L8 14.1 2.9 11.5v-7z', 'M2.9 4.5L8 7.1l5.1-2.6', 'M8 7.1v7'])
  const IconSliders = icon(['M2.5 4.5h11', 'M2.5 8h11', 'M2.5 11.5h11'])
  const IconRefresh = icon(['M13 6a5 5 0 0 0-8.7-2L3 5.4', 'M3 2.7v2.7h2.7', 'M3 10a5 5 0 0 0 8.7 2L13 10.6', 'M13 13.3v-2.7h-2.7'])
  const IconFolder = icon(['M2 4.6A1.6 1.6 0 0 1 3.6 3h2.5l1.5 1.6h4.8A1.6 1.6 0 0 1 14 6.2v5.2a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.4z'])
  const IconSearch = icon(['M7 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M10 10l3.4 3.4'])
  const IconTrash = icon(['M2.8 4.4h10.4', 'M6 4.4V3h4v1.4', 'M4.4 4.4l.6 8.5h6l.6-8.5'])
  const IconClose = icon(['M3.6 3.6l8.8 8.8', 'M12.4 3.6l-8.8 8.8'])
  const IconCopy = icon(['M5.6 5.6h7v8h-7z', 'M3.4 10.4V2.4h7'])
  const IconDownload = icon(['M8 2.4v8.2', 'M4.4 7.2L8 10.8l3.6-3.6', 'M2.8 13.6h10.4'])
  const IconArchive = icon(['M2.6 4.6L3.6 2.8h8.8l1 1.8v8.2H2.6z', 'M2.6 4.6h10.8', 'M6.2 7.5h3.6'])
  const IconTerminal = icon(['M2.4 3.4h11.2v9.2H2.4z', 'M5 6.3l2 1.8-2 1.8', 'M8.5 10h2.6'])
  const IconSun = icon(['M8 11.1a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2z', 'M8 1.8v1.4', 'M8 12.8v1.4', 'M1.8 8h1.4', 'M12.8 8h1.4', 'M3.6 3.6l1 1', 'M11.4 11.4l1 1', 'M12.4 3.6l-1 1', 'M4.6 11.4l-1 1'])
  const IconMoon = icon(['M13.2 9.4A5.5 5.5 0 0 1 6.6 2.8 5.5 5.5 0 1 0 13.2 9.4z'])
  const IconBranch = icon([
    'M4 2.2v8',
    'M12 6.2a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M4 14.2a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M12 6.4c0 3.4-8 2-8 4.2',
  ])
  const IconCollapseLeft = icon(['M9.8 3.4L5.2 8l4.6 4.6'])
  const IconCollapseRight = icon(['M6.2 3.4L10.8 8l-4.6 4.6'])

  /* ------------------------------------------------------------------ */
  /* modal primitives                                                    */
  /* ------------------------------------------------------------------ */

  const IconPin = icon(['M10 2.4l3.6 3.6-2 .8-2.7 3.3-.8-.9-3 3-.9-.9 3-3-.9-.8 3.3-2.7z'])
  const IconMini = icon(['M3 8h10'])
  const IconMonitor = icon(['M2.5 3.5h11v7h-11z', 'M5.5 13h5', 'M8 10.5V13'])
  const IconList = icon(['M3 4h10', 'M3 8h10', 'M3 12h7'])
  const IconPlus = icon(['M8 3v10', 'M3.5 8h9'])
  const IconCheck = icon(['M3.2 8.4l3 3 6.6-7'])
  const IconChevronDown = icon(['M3.5 5.8L8 10.2l4.5-4.4'])
  const IconEdit = icon(['M9.4 3l3.6 3.6', 'M2.8 13.2l1-3.6L10.9 2.6l2.5 2.5-7 7z'])
  const IconSplit = icon(['M2.5 3.5h11v9h-11z', 'M8 3.5v9'])
  const IconArrowUpRight = icon(['M4.6 11.4l6.8-6.8', 'M6.3 4.6h5.1v5.1'])

  const PREF = {
    theme: 'launchpad-theme',
    zoom: 'launchpad-font-size',
    pin: 'launchpad-pin',
    mini: 'launchpad-mini',
    roots: 'launchpad-roots:v1',
    groups: 'launchpad-group-names:v1',
    presets: 'launchpad-presets:v1',
    history: 'launchpad-build-history:v1',
    tree: 'launchpad-tree-prefs:v1',
    lastRunning: 'launchpad-last-running:v1:',
  }
  const ZOOM_MAP = { small: 0.9, normal: 1, large: 1.1 }
  const THEME_OPTIONS = [
    { id: 'system', label: '跟随系统', hint: '随 macOS 外观切换', swatch: ['#3c3f41', '#2b2b2b', '#e6e6e6', '#f4f4f4'] },
    { id: 'darcula', label: 'Darcula 经典', hint: '老版 IDEA 灰', swatch: ['#3c3f41', '#2b2b2b', '#7eacf9'] },
    { id: 'light', label: '亮色', hint: '白底经典', swatch: ['#ffffff', '#eef0f3', '#3572b8'] },
    { id: 'midnight', label: '午夜 New UI', hint: '近黑深蓝', swatch: ['#1e1f22', '#2b2d30', '#3574f0'] },
    { id: 'solarized', label: 'Solarized Dark', hint: '深青暖字', swatch: ['#073642', '#002b36', '#2aa198'] },
    { id: 'nord', label: 'Nord', hint: '蓝灰极光', swatch: ['#3b4252', '#2e3440', '#88c0d0'] },
    { id: 'monokai', label: 'Monokai', hint: '暖灰高饱和', swatch: ['#2f3029', '#272822', '#a6e22e'] },
  ]
  const THEME_IDS = ['system', 'darcula', 'light', 'midnight', 'solarized', 'nord', 'monokai']
  function normalizeThemeMode(mode) {
    if (!mode || mode === 'dark') return 'darcula'
    return THEME_IDS.includes(mode) ? mode : 'darcula'
  }
  function themeLabelOf(mode) {
    const found = THEME_OPTIONS.find((item) => item.id === mode)
    return found ? t(found.label) : t('Darcula 经典')
  }

  function readJson(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key)
      return raw ? JSON.parse(raw) : fallback
    } catch {
      return fallback
    }
  }

  function writeJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // best-effort persistence
    }
  }

  function readString(key, fallback) {
    try {
      return window.localStorage.getItem(key) || fallback
    } catch {
      return fallback
    }
  }

  function writeString(key, value) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // best-effort persistence
    }
  }

  function lineLevel(text) {
    const value = String(text || '')
    if (/(^|[\s\[(])(ERROR|FATAL|SEVERE)([\s\]:]|$)/i.test(value) || /Exception|Caused by|错误|失败/.test(value)) return 'error'
    if (/(^|[\s\[(])(WARN|WARNING)([\s\]:]|$)/i.test(value)) return 'warn'
    if (/(^|[\s\[(])(DEBUG|TRACE)([\s\]:]|$)/i.test(value)) return 'debug'
    return 'info'
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000))
    if (total < 60) return `${total}s`
    const minutes = Math.floor(total / 60)
    const seconds = total % 60
    if (minutes < 60) return `${minutes}m ${seconds}s`
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  }

  function pad2(value) {
    return String(value).padStart(2, '0')
  }

  function timeShort(ts) {
    try {
      const d = new Date(ts)
      return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    } catch {
      return ''
    }
  }

  function Modal(props) {
    const { title, onClose, children, footer, width } = props
    const boxRef = useRef(null)
    const closeRef = useRef(onClose)
    closeRef.current = onClose
    useEffect(() => {
      const previous = document.activeElement
      if (boxRef.current && boxRef.current.focus) boxRef.current.focus()
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeRef.current()
        }
      }
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('keydown', onKey)
        if (previous && previous.focus) previous.focus()
      }
    }, [])
    return h(
      'div',
      {
        className: 'la-overlay',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) onClose()
        },
      },
      h(
        'div',
        { className: 'la-modal', ref: boxRef, tabIndex: -1, style: width ? { width } : undefined },
        h(
          'div',
          { className: 'la-modal-head' },
          h('div', { className: 'la-modal-title' }, title),
          h(
            'button',
            { type: 'button', className: 'la-iconbtn', onClick: onClose, title: t('关闭'), 'aria-label': t('关闭'), style: { marginLeft: 'auto' } },
            h(IconClose, { size: 14 }),
          ),
        ),
        h('div', { className: 'la-modal-body' }, children),
        footer ? h('div', { className: 'la-modal-foot' }, footer) : null,
      ),
    )
  }

  function Field(props) {
    const Tag = props.plain ? 'div' : 'label'
    return h(
      Tag,
      { className: 'la-field' },
      h('span', { className: 'la-field-label' }, props.label),
      props.children,
      props.hint ? h('div', { className: 'la-field-hint' }, props.hint) : null,
    )
  }

  function TextInput(props) {
    return h('input', {
      className: 'la-input',
      type: props.type || 'text',
      value: props.value == null ? '' : props.value,
      placeholder: props.placeholder,
      spellCheck: false,
      autoFocus: props.autoFocus,
      'aria-label': props.ariaLabel,
      onChange: (event) => props.onChange(event.currentTarget.value),
    })
  }

  function TextArea(props) {
    return h('textarea', {
      className: 'la-area',
      value: props.value == null ? '' : props.value,
      placeholder: props.placeholder,
      spellCheck: false,
      'aria-label': props.ariaLabel,
      onChange: (event) => props.onChange(event.currentTarget.value),
    })
  }

  function Select(props) {
    return h(
      'select',
      {
        className: 'la-select',
        value: props.value,
        onChange: (event) => props.onChange(event.currentTarget.value),
      },
      props.options.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
    )
  }

  /* ------------------------------------------------------------------ */
  /* settings modal                                                      */
  /* ------------------------------------------------------------------ */

  function SettingsModal(props) {
    const {
      boot,
      root,
      onClose,
      onSaved,
      uiZoom,
      onUiZoom,
      uiFont,
      monoFont,
      onUiFont,
      onMonoFont,
      lang,
      onLanguage,
      groupNames,
      onGroupName,
      onExportConfig,
      onImportConfig,
      onExportDiagnostics,
    } = props
    const [draft, setDraft] = useState(() => ({
      ...boot.settings,
      root: root || boot.root || '',
      excludeText: Array.isArray(boot.settings.exclude) ? boot.settings.exclude.join(', ') : '',
    }))
    const [saving, setSaving] = useState(false)
    const [detecting, setDetecting] = useState(false)
    const [error, setError] = useState('')
    const [versions, setVersions] = useState(null)
    const [versionLoading, setVersionLoading] = useState(false)
    const [fonts, setFonts] = useState([])
    useEffect(() => {
      invoke('list_fonts')
        .then((list) => {
          if (Array.isArray(list)) setFonts(list)
        })
        .catch(() => {})
    }, [])
    const set = (key) => (value) => setDraft((previous) => ({ ...previous, [key]: value }))
    const names = groupNames || { springboot: t('后端'), frontend: t('前端') }

    const detect = async () => {
      setDetecting(true)
      setError('')
      try {
        const result = await api('detectTools', {})
        const tools = (result && result.tools) || {}
        setDraft((previous) => ({
          ...previous,
          javaPath: tools.JAVA_HOME || tools.java || previous.javaPath,
          mvnPath: tools.mvn || previous.mvnPath,
          npmPath: tools.npm || previous.npmPath,
          pnpmPath: tools.pnpm || previous.pnpmPath,
          yarnPath: tools.yarn || previous.yarnPath,
          shell: tools.SHELL || previous.shell,
        }))
        if (!tools.java && !tools.mvn) setError(t('没有检测到路径，请手动填写。'))
      } catch (cause) {
        setError(cause.message || t('检测失败'))
      } finally {
        setDetecting(false)
      }
    }

    const checkVersions = async () => {
      setVersionLoading(true)
      try {
        const result = await api('toolVersions', {})
        setVersions(result)
      } catch (cause) {
        setVersions({ error: cause.message || t('检查失败') })
      } finally {
        setVersionLoading(false)
      }
    }

    const save = async () => {
      setSaving(true)
      setError('')
      try {
        const patch = {
          javaPath: draft.javaPath,
          mvnPath: draft.mvnPath,
          npmPath: draft.npmPath,
          pnpmPath: draft.pnpmPath,
          yarnPath: draft.yarnPath,
          shell: draft.shell,
          logLines: Number(draft.logLines) || 5000,
          scanDepth: Number(draft.scanDepth) || 6,
          exclude: String(draft.excludeText || '')
            .split(/[,\n]/)
            .map((item) => item.trim())
            .filter(Boolean),
          envText: draft.envText || '',
        }
        const result = await api('saveSettings', { patch, root: String(draft.root || '').trim() })
        onSaved(result.settings, result.root)
      } catch (cause) {
        setError(cause.message || t('保存失败'))
      } finally {
        setSaving(false)
      }
    }

    const choose = async () => {
      try {
        const picked = await pickDirectory()
        if (picked) setDraft((previous) => ({ ...previous, root: picked }))
      } catch (cause) {
        setError(cause.message || t('选择目录失败'))
      }
    }

    const versionRows = versions && versions.tools
      ? versions.tools.map((tool) =>
          h(
            'div',
            { key: tool.name, className: `la-version-row${tool.ok ? '' : ' bad'}` },
            h('span', { className: 'la-version-name' }, tool.name),
            h('span', { className: 'la-version-value', title: tool.version || tool.error || '' }, tool.ok ? tool.version || t('已安装') : tool.error || t('未找到')),
            h('span', { className: 'la-version-path', title: tool.path || '' }, tool.path || ''),
          ),
        )
      : null

    return h(
      Modal,
      {
        title: t('RunDock 设置'),
        onClose,
        width: 640,
        footer: [
          error ? h('span', { key: 'e', className: 'la-danger' }, error) : null,
          h('div', { key: 's', style: { flex: 1 } }),
          h(
            'button',
            { key: 'detect', type: 'button', className: 'la-btn', onClick: detect, disabled: detecting },
            detecting ? t('检测中…') : t('自动检测路径'),
          ),
          h('button', { key: 'cancel', type: 'button', className: 'la-btn', onClick: onClose }, t('取消')),
          h(
            'button',
            { key: 'save', type: 'button', className: 'la-btn primary', onClick: save, disabled: saving },
            saving ? t('保存中…') : t('保存'),
          ),
        ],
      },
      h(
        Field,
        { key: 'language', label: t('界面语言') },
        h(
          'div',
          { className: 'la-btn-row' },
          [
            ['zh', '中文'],
            ['en', 'English'],
          ].map(([value, label]) =>
            h(
              'button',
              {
                key: value,
                type: 'button',
                className: `la-btn${lang === value ? ' primary' : ''}`,
                'data-language': value,
                'aria-pressed': lang === value ? 'true' : 'false',
                onClick: () => onLanguage && onLanguage(value),
              },
              label,
            ),
          ),
        ),
      ),
      h(
        Field,
        { key: 'ui', label: t('界面字号'), hint: t('立即生效并记住；主题跟随系统可在顶栏主题按钮切换到「跟随系统」。') },
        h(
          'div',
          { className: 'la-btn-row' },
          [
            ['small', t('小')],
            ['normal', t('中')],
            ['large', t('大')],
          ].map(([value, label]) =>
            h(
              'button',
              { key: value, type: 'button', className: `la-btn${uiZoom === value ? ' primary' : ''}`, onClick: () => onUiZoom(value) },
              label,
            ),
          ),
        ),
      ),
      h(
        Field,
        { key: 'fonts', label: t('字体（读取系统字体）'), hint: t('字体来自 macOS 字体库；等宽字体用于日志、命令与端口。修改后立即生效并记住。') },
        h(
          'div',
          { className: 'la-grid2' },
          h(
            Field,
            { label: t('界面字体') },
            h(
              'select',
              {
                className: 'la-select',
                value: uiFont || '',
                onChange: (event) => onUiFont && onUiFont(event.currentTarget.value),
              },
              h('option', { value: '' }, t('系统默认（San Francisco / 苹方）')),
              fonts.map((name) => h('option', { key: name, value: name }, name)),
            ),
          ),
          h(
            Field,
            { label: t('等宽字体') },
            h(
              'select',
              {
                className: 'la-select',
                value: monoFont || '',
                onChange: (event) => onMonoFont && onMonoFont(event.currentTarget.value),
              },
              h('option', { value: '' }, t('系统默认（SF Mono / Menlo）')),
              fonts.map((name) => h('option', { key: name, value: name }, name)),
            ),
          ),
        ),
        h(
          'div',
          { className: 'la-font-preview', style: { fontFamily: uiFont ? `"${String(uiFont).replace(/"/g, '')}", sans-serif` : undefined } },
          t('字体预览：RunDock · 0123456789'),
        ),
      ),
      h(
        'div',
        { key: 'groups', className: 'la-grid2' },
        h(Field, { label: t('后端分组名称') }, h(TextInput, { value: names.springboot, onChange: (value) => onGroupName('springboot', value || '后端'), placeholder: t('后端') })),
        h(Field, { label: t('前端分组名称') }, h(TextInput, { value: names.frontend, onChange: (value) => onGroupName('frontend', value || '前端'), placeholder: t('前端') })),
      ),
      h(
        Field,
        { key: 'root', label: t('扫描根目录'), plain: true },
        h(
          'div',
          { className: 'la-field-row' },
          h(TextInput, { value: draft.root || '', onChange: set('root'), placeholder: boot.root || '' }),
          h('button', { type: 'button', className: 'la-btn', onClick: choose }, t('选择目录')),
        ),
        h('div', { className: 'la-field-hint' }, boot.root || t('跟随最近使用的工作区')),
      ),
      h(
        'div',
        { key: 'paths1', className: 'la-grid2' },
        h(Field, { label: t('Java 路径'), hint: t('JDK 安装目录或 java 可执行文件；留空用 PATH。') }, h(TextInput, { value: draft.javaPath || '', onChange: set('javaPath') })),
        h(Field, { label: t('Maven 路径'), hint: t('留空用 PATH 里的 mvn。') }, h(TextInput, { value: draft.mvnPath || '', onChange: set('mvnPath') })),
      ),
      h(
        'div',
        { key: 'paths2', className: 'la-grid2' },
        h(Field, { label: t('npm 路径') }, h(TextInput, { value: draft.npmPath || '', onChange: set('npmPath') })),
        h(Field, { label: t('pnpm 路径') }, h(TextInput, { value: draft.pnpmPath || '', onChange: set('pnpmPath') })),
      ),
      h(
        'div',
        { key: 'paths3', className: 'la-grid2' },
        h(Field, { label: t('yarn 路径') }, h(TextInput, { value: draft.yarnPath || '', onChange: set('yarnPath') })),
        h(Field, { label: t('登录 Shell'), hint: t('用于解析 PATH，例如 /bin/zsh。') }, h(TextInput, { value: draft.shell || '', onChange: set('shell'), placeholder: '/bin/zsh' })),
      ),
      h(
        'div',
        { key: 'scan', className: 'la-grid2' },
        h(Field, { label: t('扫描深度') }, h(TextInput, { type: 'number', value: String(draft.scanDepth || 6), onChange: set('scanDepth') })),
        h(Field, { label: t('每个项目保留行数') }, h(TextInput, { type: 'number', value: String(draft.logLines || 5000), onChange: set('logLines') })),
      ),
      h(
        Field,
        { key: 'exclude', label: t('额外排除目录'), hint: t('逗号或换行分隔；node_modules、target、dist、.git 等默认已排除。') },
        h(TextInput, { value: draft.excludeText || '', onChange: set('excludeText') }),
      ),
      h(
        Field,
        { key: 'env', label: t('额外环境变量'), hint: t('每行一个 KEY=VALUE，会注入到启动的进程。') },
        h(TextArea, { value: draft.envText || '', onChange: set('envText'), placeholder: 'JAVA_TOOL_OPTIONS=-Dfile.encoding=UTF-8' }),
      ),
      h(
        Field,
        { key: 'tools', label: t('工具链体检'), hint: t('检查 Java / Maven / Node / npm / pnpm / yarn 的路径与版本。') },
        h(
          'div',
          { className: 'la-tool-check' },
          h('button', { type: 'button', className: 'la-btn', disabled: versionLoading, onClick: checkVersions }, versionLoading ? t('检查中…') : t('检查环境版本')),
          versions && versions.error ? h('div', { className: 'la-danger' }, versions.error) : null,
          versionRows && versionRows.length > 0 ? h('div', { className: 'la-version-list' }, versionRows) : null,
        ),
      ),
      h(
        Field,
        { key: 'config', label: t('配置与诊断'), hint: t('设置 JSON 可导出备份/换机导入；诊断包包含版本、工具链、项目状态，便于排查问题。') },
        h(
          'div',
          { className: 'la-btn-row' },
          h('button', { type: 'button', className: 'la-btn', onClick: onExportConfig }, h(IconDownload, { size: 12 }), t('导出设置')),
          h('button', { type: 'button', className: 'la-btn', onClick: onImportConfig }, h(IconFolder, { size: 12 }), t('导入设置')),
          h('button', { type: 'button', className: 'la-btn', onClick: onExportDiagnostics }, h(IconDownload, { size: 12 }), t('导出诊断包')),
        ),
      ),
    )
  }

  /* ------------------------------------------------------------------ */
  /* project settings modal                                              */
  /* ------------------------------------------------------------------ */

  function projectDraftOf(project) {
    const overrides = project.overrides || {}
    return {
      mode: overrides.mode || project.mode,
      jarPath: overrides.jarPath || (project.jar ? project.jar.path : ''),
      profiles: overrides.profiles || '',
      jvmArgs: overrides.jvmArgs || '',
      programArgs: overrides.programArgs || '',
      cwd: overrides.cwd || '',
      envText: overrides.envText || '',
      script: overrides.script || project.script || '',
      packageManager: overrides.packageManager || project.packageManager || 'npm',
      command: overrides.command || '',
      buildCommand: overrides.buildCommand || '',
      autoRestart: overrides.autoRestart != null ? String(overrides.autoRestart) : '0',
    }
  }

  function ProjectModal(props) {
    const { project, onClose, onSaved } = props
    const [draft, setDraft] = useState(() => projectDraftOf(project))
    const [preview, setPreview] = useState({
      preview: project.command ? project.command.preview : '',
      cwd: project.command ? project.command.cwd : '',
      error: project.command ? project.command.error : null,
      warnings: (project.command && project.command.warnings) || [],
      buildPreview: project.build ? project.build.preview : '',
      buildCwd: project.build ? project.build.cwd : '',
      buildError: project.build ? project.build.error : null,
    })
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const timer = useRef(null)
    const set = (key) => (value) => setDraft((previous) => ({ ...previous, [key]: value }))

    const patchOf = (state) => ({
      mode: state.mode,
      jarPath: state.jarPath,
      profiles: state.profiles,
      jvmArgs: state.jvmArgs,
      programArgs: state.programArgs,
      cwd: state.cwd,
      envText: state.envText,
      script: state.script,
      packageManager: state.packageManager,
      command: state.command,
      buildCommand: state.buildCommand,
      autoRestart: Number(state.autoRestart) > 0 ? Number(state.autoRestart) : 0,
    })

    useEffect(() => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(async () => {
        try {
          const result = await api('previewProject', { id: project.id, patch: patchOf(draft) })
          setPreview(result)
        } catch {
          // keep the last preview
        }
      }, 220)
      return () => {
        if (timer.current) clearTimeout(timer.current)
      }
    }, [project.id, draft])

    const save = async () => {
      setSaving(true)
      setError('')
      try {
        const result = await api('saveProject', { id: project.id, patch: patchOf(draft) })
        onSaved(result.project)
      } catch (cause) {
        setError(cause.message || t('保存失败'))
      } finally {
        setSaving(false)
      }
    }

    const reset = async () => {
      setSaving(true)
      setError('')
      try {
        const cleared = {
          mode: '',
          jarPath: '',
          profiles: '',
          jvmArgs: '',
          programArgs: '',
          cwd: '',
          envText: '',
          script: '',
          packageManager: '',
          command: '',
          buildCommand: '',
        }
        const result = await api('saveProject', { id: project.id, patch: cleared })
        onSaved(result.project)
      } catch (cause) {
        setError(cause.message || t('保存失败'))
      } finally {
        setSaving(false)
      }
    }

    const isSpring = project.kind === 'springboot'
    const mode = draft.mode || (isSpring ? 'jar' : 'script')
    const modeOptions = isSpring
      ? [
          { value: 'auto', label: t('启动前自动编译（Maven 打包 → java -jar）') },
          { value: 'jar', label: 'java -jar' },
          { value: 'mvn', label: 'mvn spring-boot:run' },
          { value: 'custom', label: t('自定义命令') },
        ]
      : [
          { value: 'script', label: t('包管理器脚本') },
          { value: 'custom', label: t('自定义命令') },
        ]

    return h(
      Modal,
      {
        title: t(`项目设置 · ${project.name}`),
        onClose,
        width: 620,
        footer: [
          error ? h('span', { key: 'e', className: 'la-danger' }, error) : null,
          h('div', { key: 's', style: { flex: 1 } }),
          h('button', { key: 'reset', type: 'button', className: 'la-btn', onClick: reset, disabled: saving }, t('恢复自动')),
          h('button', { key: 'cancel', type: 'button', className: 'la-btn', onClick: onClose }, t('取消')),
          h(
            'button',
            { key: 'save', type: 'button', className: 'la-btn primary', onClick: save, disabled: saving },
            saving ? t('保存中…') : t('保存'),
          ),
        ],
      },
      h(
        'div',
        { className: 'la-field-hint', style: { wordBreak: 'break-all' } },
        `${project.dir} · ${project.kind === 'springboot' ? 'Spring Boot' : project.framework || 'Node'}`,
      ),
      h(Field, { label: t('启动方式') }, h(Select, { value: mode, onChange: set('mode'), options: modeOptions })),
      mode === 'custom'
        ? h(
            Field,
            { label: t('命令'), hint: t('这条命令会通过登录 Shell 在项目目录里执行。') },
            h(TextArea, { value: draft.command, onChange: set('command'), placeholder: 'mvn -DskipTests spring-boot:run' }),
          )
        : null,
      h(
        Field,
        {
          label: t('打包命令'),
          hint: project.build && project.build.preview ? t(`留空自动：${t(project.build.label || project.build.preview)}`) : undefined,
        },
        h(TextInput, {
          value: draft.buildCommand,
          onChange: set('buildCommand'),
          placeholder: project.build ? project.build.preview : '',
          ariaLabel: t('打包命令'),
        }),
      ),
      mode === 'jar'
        ? h(
            Field,
            { label: t('jar 路径') },
            h(TextInput, { value: draft.jarPath, onChange: set('jarPath'), placeholder: project.jar ? project.jar.path : 'target/app.jar' }),
          )
        : null,
      mode === 'script'
        ? h(
            'div',
            { className: 'la-grid2' },
            h(
              Field,
              { label: t('运行脚本') },
              h(Select, {
                value: draft.script,
                onChange: set('script'),
                options: (project.scripts && project.scripts.length > 0 ? project.scripts : ['dev', 'serve', 'start']).map((name) => ({
                  value: name,
                  label: name,
                })),
              }),
            ),
            h(
              Field,
              { label: t('包管理器') },
              h(Select, {
                value: draft.packageManager,
                onChange: set('packageManager'),
                options: [
                  { value: 'npm', label: 'npm' },
                  { value: 'pnpm', label: 'pnpm' },
                  { value: 'yarn', label: 'yarn' },
                ],
              }),
            ),
          )
        : null,
      isSpring && mode !== 'custom'
        ? h(
            Field,
            {
              label: 'Spring Profile',
              hint: project.declaredProfile
                ? t(`application.yml 里检测到 ${project.declaredProfile}；留空则不传 --spring.profiles.active，由它自己决定。`)
                : t('例如 test、staging，多个用逗号分隔；留空则不传这个参数。'),
            },
            h(TextInput, {
              value: draft.profiles,
              onChange: set('profiles'),
              placeholder: project.declaredProfile || 'test',
              ariaLabel: 'Spring Profile',
            }),
          )
        : null,
      isSpring && mode !== 'custom'
        ? h(
            'div',
            { className: 'la-grid2' },
            h(Field, { label: t('JVM 参数'), hint: t('例如 -Xmx2g -Dfile.encoding=UTF-8') }, h(TextInput, { value: draft.jvmArgs, onChange: set('jvmArgs') })),
            h(Field, { label: t('程序参数'), hint: t('附加在 java -jar 之后，或作为 spring-boot:run 的 arguments。') }, h(TextInput, { value: draft.programArgs, onChange: set('programArgs') })),
          )
        : null,
      !isSpring && mode === 'script'
        ? h(
            Field,
            { label: t('程序参数'), hint: t('附加在脚本命令之后。') },
            h(TextInput, { value: draft.programArgs, onChange: set('programArgs') }),
          )
        : null,
      h(
        Field,
        { label: t('异常退出自动重启'), hint: t('进程崩溃或非 0 退出码时自动重启指定次数；稳定运行 60 秒后重新计数。') },
        h(Select, {
          value: String(draft.autoRestart || '0'),
          onChange: set('autoRestart'),
          options: [
            { value: '0', label: t('关闭') },
            { value: '1', label: t('1 次') },
            { value: '2', label: t('2 次') },
            { value: '3', label: t('3 次') },
            { value: '5', label: t('5 次') },
          ],
        }),
      ),
      h(Field, { label: t('工作目录') }, h(TextInput, { value: draft.cwd, onChange: set('cwd'), placeholder: project.dir })),
      h(
        Field,
        { label: t('额外环境变量'), hint: t('每行一个 KEY=VALUE。') },
        h(TextArea, { value: draft.envText, onChange: set('envText'), placeholder: 'SPRING_PROFILES_ACTIVE=test' }),
      ),
      h(
        'div',
        { className: 'la-field' },
        h('div', { className: 'la-field-label' }, t('将执行')),
        h(
          'div',
          { className: 'la-preview' },
          preview.error ? h('span', { className: 'la-danger' }, preview.error) : h('b', null, preview.preview || '—'),
          preview.cwd ? `\n${preview.cwd}` : '',
        ),
        (preview.warnings || []).map((warning) => h('div', { key: warning, className: 'la-warn-text' }, warning)),
      ),
      h(
        'div',
        { className: 'la-field' },
        h('div', { className: 'la-field-label' }, t('打包将执行')),
        h(
          'div',
          { className: 'la-preview' },
          preview.buildError ? h('span', { className: 'la-danger' }, preview.buildError) : h('b', null, preview.buildPreview || '—'),
          preview.buildCwd ? `\n${preview.buildCwd}` : '',
        ),
      ),
    )
  }

  /* ------------------------------------------------------------------ */
  /* log view + artifacts                                                */
  /* ------------------------------------------------------------------ */

  function LogView(props) {
    const { lines, query, autoScroll, emptyText, emptyNode, jumpIndex, jumpNonce } = props
    const ref = useRef(null)
    const [range, setRange] = useState({ start: 0, end: 80 })

    const clamp = useCallback(() => {
      const node = ref.current
      const total = lines.length
      if (!node) {
        setRange((previous) => (previous.start === 0 && previous.end === total ? previous : { start: 0, end: total }))
        return
      }
      const overscan = 12
      const start = Math.min(Math.max(0, total - 1), Math.max(0, Math.floor(node.scrollTop / LINE_H) - overscan))
      const count = Math.ceil(node.clientHeight / LINE_H) + overscan * 2
      const end = Math.min(total, start + count)
      setRange((previous) => (previous.start === start && previous.end === end ? previous : { start, end }))
    }, [lines.length])

    useEffect(() => {
      clamp()
    }, [clamp, query])

    useEffect(() => {
      const node = ref.current
      if (!node || typeof ResizeObserver === 'undefined') return undefined
      const observer = new ResizeObserver(() => clamp())
      observer.observe(node)
      return () => observer.disconnect()
    }, [clamp])

    useEffect(() => {
      if (!autoScroll) return
      const node = ref.current
      if (node) node.scrollTop = node.scrollHeight
    }, [autoScroll, lines.length, query])

    useEffect(() => {
      if (jumpIndex == null || !jumpNonce) return
      const node = ref.current
      const total = lines.length
      if (!node || total === 0) return
      const index = Math.max(0, Math.min(total - 1, jumpIndex))
      const start = Math.max(0, index - 24)
      const end = Math.min(total, start + 110)
      setRange({ start, end })
      node.scrollTop = Math.max(0, index * LINE_H - node.clientHeight / 2)
    }, [jumpNonce, jumpIndex])

    const visible = lines.slice(range.start, range.end)
    return h(
      'div',
      { className: `la-console${lines.length === 0 ? ' is-empty' : ''}`, ref, role: 'log', 'aria-live': 'off', onScroll: clamp },
      lines.length === 0 ? emptyNode || h('div', { className: 'la-console-empty' }, emptyText) : null,
      lines.length > 0 ? h('div', { style: { height: range.start * LINE_H } }) : null,
      visible.map((line) =>
        h(
          'div',
          {
            className: `la-log-line ${lineClass(line.t)}`,
            key: line.s,
            title: line.t.length > 100 ? line.t : undefined,
          },
          h('span', { className: 'la-log-no', 'aria-hidden': 'true' }, String(line.s)),
          h('span', { className: 'la-log-text' }, renderTokens(tokenizeLine(line.t), query)),
        ),
      ),
      lines.length > 0 ? h('div', { style: { height: Math.max(0, (lines.length - range.end) * LINE_H) } }) : null,
    )
  }

  function ArtifactBar(props) {
    const { artifacts, onReveal, onCopy, onDownload, onZip, zipBusy, onOpen } = props
    if (!artifacts || artifacts.length === 0) return null
    return h(
      'div',
      { className: 'la-artifacts' },
      h('span', { className: 'la-artifacts-title' }, t(`产物（${artifacts.length}）`)),
      artifacts.map((artifact) => {
        const isFile = artifact.kind === 'file'
        const meta = isFile ? formatBytes(artifact.size) : t(`${artifact.files || 0} 个文件`)
        const zipping = Boolean(zipBusy[artifact.path])
        return h(
          'div',
          { className: 'la-artifact', key: artifact.path, title: artifact.path },
          h(
            'button',
            { type: 'button', className: 'la-artifact-open', title: t('用默认应用打开'), onClick: () => onOpen && onOpen(artifact.path) },
            h(IconPackage, { size: 13 }),
            h('span', { className: 'la-artifact-name' }, artifact.name),
            h('span', { className: 'la-artifact-meta' }, meta),
          ),
          h(
            'div',
            { className: 'la-artifact-actions' },
            h(
              'button',
              { type: 'button', className: 'la-iconbtn', title: isFile ? t('在 Finder 中显示') : t('打开文件夹'), onClick: () => onReveal(artifact) },
              h(IconFolder, { size: 13 }),
            ),
            h(
              'button',
              { type: 'button', className: 'la-iconbtn', title: t('复制路径'), onClick: () => onCopy(artifact.path) },
              h(IconCopy, { size: 12 }),
            ),
            isFile
              ? h(
                  'button',
                  { type: 'button', className: 'la-iconbtn', title: t('另存为…'), onClick: () => onDownload(artifact) },
                  h(IconDownload, { size: 13 }),
                )
              : h(
                  'button',
                  { type: 'button', className: 'la-iconbtn', title: t('压缩为 zip'), disabled: zipping, onClick: () => onZip(artifact) },
                  h(IconArchive, { size: 13 }),
                ),
          ),
        )
      }),
    )
  }

  const LEVEL_OPTIONS = [
    ['all', '全部'],
    ['info', 'INFO'],
    ['warn', 'WARN'],
    ['error', 'ERROR'],
    ['debug', 'DEBUG'],
  ]

  function ConsoleEmpty(props) {
    const { project, status, buildStatus, tab, lastBuild, onStart, onBuild, onOpenDir, onCopyCommand, compact } = props
    const safeProject = project || { name: t('当前项目') }
    const state = statusKey(status && status.status)
    const building = isBuilding(buildStatus)
    const command = safeProject.command || {}
    const port = (status && status.port) || safeProject.suggestedPort || null
    const modeText = command.label ? t(command.label) : safeProject.mode === 'auto' ? t('启动前自动编译') : safeProject.mode === 'jar' ? 'java -jar' : ''
    const metaChips = [h('span', { key: 'kind', className: 'la-console-idle-chip' }, kindLabel(safeProject))]
    if (port) metaChips.push(h('span', { key: 'port', className: 'la-console-idle-chip mono' }, t(`端口 ${port}`)))
    if (modeText) metaChips.push(h('span', { key: 'mode', className: 'la-console-idle-chip' }, modeText))
    const compactClass = compact ? ' is-compact' : ''

    if (tab === 'build') {
      let buildTitle = t('还没有打包输出')
      let buildSub = t(`点下方「开始打包」为 ${safeProject.name} 生成产物，构建日志会实时显示在这里。`)
      if (building) {
        buildTitle = t(`正在打包 ${safeProject.name}…`)
        buildSub = t('构建输出会实时出现在这里；完成后产物会列在上方产物条。')
      } else if (lastBuild) {
        buildTitle = t('这次打包还没有输出')
        buildSub = t('重新打包会生成新的构建输出；上一次的结果可以先参考下面。')
      }
      return h(
        'div',
        { className: `la-console-idle${building ? ' is-building' : ''}${compactClass}` },
        h('div', { className: 'la-console-idle-watermark', 'aria-hidden': 'true' }, '>_'),
        h(
          'div',
          { className: 'la-console-idle-hero' },
          h(
            'div',
            { className: 'la-console-idle-mark build' },
            building ? h('span', { className: 'la-console-idle-spin' }, h(IconPackage, { size: 21 })) : h(IconPackage, { size: 22 }),
          ),
          h(
            'div',
            { className: 'la-console-idle-copy' },
            h('div', { className: 'la-console-idle-title' }, buildTitle),
            h('div', { className: 'la-console-idle-sub' }, buildSub),
          ),
        ),
        building ? h('div', { className: 'la-console-idle-progress' }, h('div', { className: 'la-progress-bar' })) : null,
        lastBuild
          ? h(
              'div',
              {
                className: `la-console-idle-last ${
                  lastBuild.status === 'success' ? 'ok' : lastBuild.status === 'cancelled' ? 'cancel' : 'bad'
                }`,
              },
              h('span', { className: 'la-console-idle-last-dot' }),
              h(
                'span',
                null,
                t(`上次打包${lastBuild.status === 'success' ? t('成功') : lastBuild.status === 'cancelled' ? t('已取消') : t('失败')}`),
                lastBuild.at ? ` · ${timeShort(lastBuild.at)}` : '',
                lastBuild.duration ? ` · ${formatDuration(lastBuild.duration)}` : '',
                t(` · ${lastBuild.artifacts || 0} 个产物`),
              ),
            )
          : null,
        h(
          'div',
          { className: 'la-console-idle-actions' },
          h(
            'button',
            { type: 'button', className: 'la-btn primary', title: t('打包当前项目'), disabled: Boolean(building), onClick: onBuild },
            h(IconPackage, { size: 13 }),
            building ? t('打包中…') : lastBuild ? t('重新打包') : t('开始打包'),
          ),
          h(
            'button',
            { type: 'button', className: 'la-btn', title: t('打开项目目录…'), onClick: onOpenDir },
            h(IconFolder, { size: 13 }),
            t('打开目录'),
          ),
        ),
        compact
          ? null
          : h(
              'div',
              { className: 'la-console-idle-foot' },
              h(
                'div',
                { className: 'la-console-idle-keys' },
                [
                  ['⌘B', t('开始/重新打包')],
                  [t('右键'), t('清理产物')],
                  ['⌘F', t('搜索日志')],
                ].map(([key, label]) => h('span', { key, className: 'la-console-idle-key' }, h('kbd', { className: 'la-kbd' }, key), label)),
              ),
              h('div', { className: 'la-console-idle-hint' }, t('打包产物会出现在上方产物条，可打开、下载或压缩为 zip；构建日志支持搜索、级别过滤、复制与导出。')),
            ),
      )
    }

    let runTitle = t(`启动 ${safeProject.name} 后在这里看实时日志`)
    let runSub = t('点下方「启动项目」或按 ⌘↩；运行输出会实时流式显示在这里。')
    let tone = ''
    if (state === 'starting') {
      runTitle = t(`正在启动 ${safeProject.name}…`)
      runSub = t('进程就绪后，控制台会立刻开始输出日志。')
      tone = ' is-active'
    } else if (state === 'crashed' || state === 'failed') {
      runTitle = t(`${safeProject.name} 启动失败`)
      runSub = (status && ((status.hint && status.hint.message) || status.error)) || t('请修正配置后重新启动，或查看运行输出排查原因。')
      tone = ' tone-error'
    } else if (state === 'stopped' || state === 'exited') {
      runTitle = t(`${safeProject.name} 已停止`)
      runSub = t('重新启动后，新的运行日志会从第一行开始显示。')
    } else if (state === 'paused') {
      runTitle = t(`${safeProject.name} 已暂停`)
      runSub = t('继续或重启后，输出会重新出现。')
    } else if (state === 'running') {
      runTitle = t(`${safeProject.name} 正在运行`)
      runSub = t('暂时还没有新的输出；服务打印日志后会实时显示在这里。')
    }
    const aliveNow = isAlive(state)
    const keys = [
      ['⌘↩', t('启动')],
      ['⌘B', t('打包')],
      ['⌘F', t('搜索日志')],
      [t('右键'), t('更多操作')],
    ]
    return h(
      'div',
      { className: `la-console-idle${tone}${compactClass}` },
      h('div', { className: 'la-console-idle-watermark', 'aria-hidden': 'true' }, '>_'),
      h(
        'div',
        { className: 'la-console-idle-hero' },
        h(
          'div',
          { className: 'la-console-idle-mark' },
          state === 'starting' ? h('span', { className: 'la-console-idle-spin' }, h(IconTerminal, { size: 21 })) : h(IconTerminal, { size: 22 }),
        ),
        h(
          'div',
          { className: 'la-console-idle-copy' },
          h('div', { className: 'la-console-idle-title' }, runTitle),
          h('div', { className: 'la-console-idle-sub' }, runSub),
        ),
      ),
      h('div', { className: 'la-console-idle-meta' }, metaChips),
      command.preview
        ? h(
            'div',
            { className: 'la-console-idle-cmd' },
            h('span', { className: 'la-console-idle-cmd-label' }, t('启动命令')),
            h('code', { title: command.preview }, command.preview),
            onCopyCommand
              ? h(
                  'button',
                  { type: 'button', className: 'la-console-idle-copybtn', title: t('复制启动命令'), 'aria-label': t('复制启动命令'), onClick: onCopyCommand },
                  h(IconCopy, { size: 11 }),
                )
              : null,
          )
        : null,
      h(
        'div',
        { className: 'la-console-idle-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'la-btn primary',
            title: state === 'paused' ? t('继续运行') : t('启动当前项目'),
            disabled: state === 'starting' || state === 'stopping' || (aliveNow && state !== 'paused'),
            onClick: onStart,
          },
          h(IconPlay, { size: 12 }),
          state === 'starting' ? t('启动中…') : state === 'paused' ? t('继续运行') : aliveNow ? t('已在运行') : t('启动项目'),
        ),
        h(
          'button',
          { type: 'button', className: 'la-btn', title: t('打包当前项目'), disabled: Boolean(building), onClick: onBuild },
          h(IconPackage, { size: 13 }),
          building ? t('打包中…') : t('打包'),
        ),
        h('button', { type: 'button', className: 'la-btn', title: t('打开项目目录…'), onClick: onOpenDir }, h(IconFolder, { size: 13 }), t('打开目录')),
      ),
      compact
        ? null
        : h(
            'div',
            { className: 'la-console-idle-foot' },
            h(
              'div',
              { className: 'la-console-idle-keys' },
              keys.map(([key, label]) => h('span', { key, className: 'la-console-idle-key' }, h('kbd', { className: 'la-kbd' }, key), label)),
            ),
            h('div', { className: 'la-console-idle-hint' }, t('日志支持搜索（⌘F）、级别过滤、复制与导出；选中的行号不会被拖选复制带上。')),
          ),
    )
  }

  function OutputPanel(props) {
    const {
      status,
      buildStatus,
      logs,
      buildLogs,
      tab,
      onTab,
      filter,
      onFilter,
      autoScroll,
      onAutoScroll,
      onClear,
      onReveal,
      onCopy,
      onDownload,
      onZip,
      zipBusy,
      onOpenArtifact,
      onCopyLogs,
      onExportLogs,
      levelFilter,
      onLevelFilter,
      project,
      lastBuild,
      onStart,
      onBuild,
      onOpenDir,
      onCopyCommand,
      emptyCompact,
    } = props

    const raw = tab === 'build' ? buildLogs.lines : logs.lines
    const rawTotal = tab === 'build' ? buildLogs.total : logs.total
    const needle = filter.trim().toLowerCase()
    const [jump, setJump] = useState({ index: 0, nonce: 0 })
    const level = levelFilter || 'all'

    const byLevel = useMemo(() => {
      if (level === 'all') return raw
      return raw.filter((line) => lineLevel(line.t) === level)
    }, [raw, level])

    const filtered = useMemo(() => {
      if (!needle) return byLevel
      return byLevel.filter((line) => line.t.toLowerCase().includes(needle))
    }, [byLevel, needle])

    useEffect(() => {
      setJump({ index: 0, nonce: 0 })
    }, [filter, level, tab])

    const onSearchKeyDown = (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      if (filtered.length === 0) return
      const delta = event.shiftKey ? -1 : 1
      setJump((previous) => ({
        index: ((previous.index + delta) % filtered.length + filtered.length) % filtered.length,
        nonce: previous.nonce + 1,
      }))
    }

    const artifacts = (buildStatus && buildStatus.artifacts) || []
    const buildActive = buildStatus && (buildStatus.status === 'building' || buildStatus.status === 'cancelling')
    const emptyRun = t('还没有输出。点「启动项目」后，运行输出会实时显示在这里。')
    const emptyBuild = buildActive ? t('正在打包，输出马上出现在这里…') : t('还没有打包记录，点「打包」生成产物。')
    let emptyText = ''
    let emptyNode = null
    if (raw.length === 0) {
      emptyNode = project
        ? h(ConsoleEmpty, {
            project,
            status,
            buildStatus,
            tab,
            lastBuild,
            onStart,
            onBuild,
            onOpenDir,
            onCopyCommand,
            compact: emptyCompact,
          })
        : h('div', { className: 'la-console-empty' }, tab === 'build' ? emptyBuild : emptyRun)
    } else if (filtered.length === 0) {
      emptyText = needle ? t('没有匹配的日志行') : t(`没有 ${String(level).toUpperCase()} 级别的日志`)
    }

    return h(
      'section',
      { className: 'la-output' },
      h(
        'div',
        { className: 'la-output-bar' },
        h(
          'div',
          { className: 'la-output-tabs', role: 'tablist' },
          h(
            'button',
            { type: 'button', className: `la-output-tab${tab === 'run' ? ' on' : ''}`, onClick: () => onTab('run') },
            h(IconTerminal, { size: 13 }),
            t('运行输出'),
            h('span', { className: 'la-tab-count' }, String(logs.lines.length || '')),
          ),
          h(
            'button',
            { type: 'button', className: `la-output-tab${tab === 'build' ? ' on' : ''}`, onClick: () => onTab('build') },
            h(IconPackage, { size: 13 }),
            t('打包输出'),
            buildActive ? h('span', { className: 'la-tab-dot' }) : h('span', { className: 'la-tab-count' }, String(buildLogs.lines.length || '')),
          ),
        ),
        h(
          'label',
          { className: 'la-output-search' },
          h(IconSearch, { size: 12 }),
          h('input', {
            value: filter,
            placeholder: t('搜索日志… Enter 下一个'),
            spellCheck: false,
            'aria-label': t('搜索日志'),
            onChange: (event) => onFilter(event.currentTarget.value),
            onKeyDown: onSearchKeyDown,
          }),
        ),
        h(
          'label',
          { className: 'la-toggle', title: t('自动滚动到底部') },
          h('input', { type: 'checkbox', checked: autoScroll, onChange: (event) => onAutoScroll(event.currentTarget.checked) }),
          t('自动滚动'),
        ),
        h(
          'span',
          { className: 'la-output-count' },
          needle || level !== 'all'
            ? t(`显示 ${filtered.length} / 共 ${raw.length} 行`)
            : t(`${raw.length} 行${rawTotal > raw.length ? t(`（总 ${rawTotal}）`) : ''}`),
        ),
      ),
      buildActive
        ? h('div', { className: 'la-progress' }, h('div', { className: 'la-progress-bar' }))
        : null,
      h(
        'div',
        { className: 'la-log-tools' },
        h('span', { className: 'la-log-tools-label' }, t('级别')),
        LEVEL_OPTIONS.map(([value, label]) =>
          h(
            'button',
            {
              key: value,
              type: 'button',
              className: `la-level-chip${level === value ? ' on' : ''}${value === 'error' ? ' danger' : ''}`,
              'aria-pressed': level === value,
              title: value === 'all' ? t('显示全部级别') : t(`只显示 ${label} 级别`),
              onClick: () => onLevelFilter(value),
            },
            t(label),
          ),
        ),
        h('span', { className: 'la-log-tools-spacer' }),
        h(
          'button',
          { type: 'button', className: 'la-btn ghost tiny', title: t('复制当前页签日志'), disabled: raw.length === 0, onClick: () => onCopyLogs && onCopyLogs(raw, tab) },
          h(IconCopy, { size: 11 }),
          t('复制'),
        ),
        h(
          'button',
          { type: 'button', className: 'la-btn ghost tiny', title: t('导出当前页签日志到文件'), disabled: raw.length === 0, onClick: () => onExportLogs && onExportLogs(raw, tab) },
          h(IconDownload, { size: 11 }),
          t('导出'),
        ),
        tab === 'run'
          ? h(
              'button',
              { type: 'button', className: 'la-btn ghost tiny', title: t('清空运行日志'), disabled: raw.length === 0, onClick: onClear },
              h(IconTrash, { size: 11 }),
              t('清空'),
            )
          : null,
      ),
      h(ArtifactBar, { artifacts, onReveal, onCopy, onDownload, onZip, zipBusy, onOpen: onOpenArtifact }),
      h(LogView, {
        lines: filtered,
        query: filter.trim(),
        autoScroll,
        emptyText,
        emptyNode,
        jumpIndex: jump.index,
        jumpNonce: jump.nonce,
      }),
    )
  }


  /* ------------------------------------------------------------------ */
  /* project strip (center header)                                       */
  /* ------------------------------------------------------------------ */

  function SplitStrip(props) {
    const { paneLabel, project, status, buildStatus, busyAction, onAct, onBuild, onConfigure, onClose, projects, splitId, onPickSplit } = props
    const state = statusKey(status && status.status)
    const building = isBuilding(buildStatus)
    const chipState = building && !isAlive(state) ? 'starting' : state
    const chipText = building && !isAlive(state) ? t('打包中') : statusLabel(state)
    const urls = status && Array.isArray(status.urls) ? status.urls : []
    return h(
      'header',
      { className: 'la-split-strip' },
      h(
        'div',
        { className: 'la-split-line' },
        h('span', { className: 'la-split-pane-tag' }, paneLabel),
        h('span', { className: 'la-proj-name', title: project.dir }, project.name),
        h('span', { className: `la-chip ${chipState}` }, chipText),
        status && status.pid ? h('span', { className: 'la-split-meta' }, `PID ${status.pid}`) : null,
        status && status.port ? h('span', { className: 'la-split-meta' }, t(`端口 ${status.port}`)) : null,
        urls[0]
          ? h('button', { type: 'button', className: 'la-link', title: urls[0], onClick: () => openExternal(urls[0]) }, urls[0])
          : null,
        onPickSplit && projects
          ? h(
              'select',
              {
                className: 'la-split-select',
                value: splitId || (project && project.id) || '',
                title: t('更换分屏显示的项目'),
                'aria-label': t('选择分屏项目'),
                onChange: (event) => onPickSplit(event.currentTarget.value),
              },
              projects.map((item) => h('option', { key: item.id, value: item.id }, item.name)),
            )
          : null,
        onClose
          ? h(
              'button',
              { type: 'button', className: 'la-iconbtn la-split-close', title: t('退出分屏'), 'aria-label': t('退出分屏'), onClick: onClose },
              h(IconClose, { size: 12 }),
            )
          : null,
      ),
      h('div', { className: 'la-proj-actions' }, moduleActions(project, status, buildStatus, busyAction || '', onAct, onBuild, onConfigure)),
      status && status.hint ? h('div', { className: 'la-banner warn' }, t(`启动诊断：${status.hint.message || status.hint.code || ''}`)) : null,
      status && status.error ? h('div', { className: 'la-banner error' }, t(`运行错误：${status.error}`)) : null,
    )
  }

  function ProjectStrip(props) {
    const {
      project,
      status,
      buildStatus,
      portText,
      onPortText,
      portInfo,
      onRefreshPort,
      onKillPort,
      busyAction,
      onAct,
      onBuild,
      onConfigure,
      onOpenDir,
      onCopyCommand,
      profileValue,
      onProfileChange,
      lastBuild,
      onCleanOutputs,
    } = props
    const state = statusKey(status && status.status)
    const building = isBuilding(buildStatus)
    const chipState = building && !isAlive(state) ? 'starting' : state
    const chipText = building && !isAlive(state) ? t('打包中') : statusLabel(state)
    const command = project.command || {}
    const urls = status && Array.isArray(status.urls) ? status.urls : []
    const listeners = (portInfo && portInfo.listeners) || []
    const isOwn = Boolean(status && status.status === 'running' && status.port && Number(portText) === status.port)
    const portValue = String(portText == null ? '' : portText)
    const currentProfile = String(profileValue == null ? '' : profileValue)
    const profileChoices = Array.from(
      new Set(['', 'dev', 'test', 'prod', project.declaredProfile || '', currentProfile].filter((value) => value !== undefined && value !== null)),
    )
    if (currentProfile && !profileChoices.includes(currentProfile)) profileChoices.push(currentProfile)

    return h(
      'header',
      { className: 'la-proj-strip' },
      h(
        'div',
        { className: 'la-proj-actions' },
        moduleActions(project, status, buildStatus, busyAction || '', onAct, onBuild, onConfigure),
        h(
          'div',
          { className: 'la-action-group la-proj-extra' },
          h(
            'button',
            { type: 'button', className: 'la-mini-btn', title: t(`在 Finder 中打开：${project.dir}`), onClick: onOpenDir },
            h(IconFolder, { size: 12 }),
            t('打开目录'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'la-mini-btn',
              title: command.preview ? t(`复制启动命令：${command.preview}`) : t('当前没有可复制的启动命令'),
              disabled: !command.preview,
              onClick: onCopyCommand,
            },
            h(IconCopy, { size: 12 }),
            t('复制命令'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'la-mini-btn',
              title: t('清理 dist / target / build 输出目录（不可恢复）'),
              onClick: onCleanOutputs,
            },
            h(IconTrash, { size: 12 }),
            t('清理产物'),
          ),
        ),
        lastBuild
          ? h(
              'span',
              {
                className: `la-build-last ${lastBuild.status === 'success' ? 'ok' : 'bad'}`,
                title: t(`${timeShort(lastBuild.at)} · ${lastBuild.artifacts || 0} 个产物`),
              },
              t(`上次打包${lastBuild.status === 'success' ? t('成功') : lastBuild.status === 'cancelled' ? t('已取消') : t('失败')}${lastBuild.duration ? ' · ' + formatDuration(lastBuild.duration) : ''}`),
            )
          : null,
      ),
      h(
        'div',
        { className: 'la-proj-line' },
        h('span', { className: 'la-proj-name', title: project.dir }, project.name),
        h('span', { className: `la-chip ${chipState}` }, chipText),
        h('span', { className: 'la-kind' }, kindLabel(project)),
        command.label ? h('span', { className: 'la-proj-mode', title: t(`启动方式：${t(command.label)}`) }, t(command.label)) : null,
        project.kind === 'springboot'
          ? h(
              'label',
              { className: 'la-profile', title: t('Spring Profile（写入项目覆盖配置，重启后生效）') },
              h('span', { className: 'la-profile-label' }, 'Profile'),
              h(
                'select',
                {
                  className: 'la-profile-select',
                  value: currentProfile,
                  'aria-label': 'Spring Profile',
                  onChange: (event) => onProfileChange && onProfileChange(event.currentTarget.value),
                },
                profileChoices.map((name) => h('option', { key: name || 'none', value: name }, name || t('默认'))),
              ),
            )
          : null,
        project.orphan ? h('span', { className: 'la-kind' }, t('已不在扫描结果')) : null,
      ),
      status && (status.pid || status.port || urls.length > 0)
        ? h(
            'div',
            { className: 'la-strip-meta' },
            status.pid ? h('span', { className: 'la-meta-pid' }, `PID ${status.pid}`) : null,
            status.port ? h('span', { className: 'la-meta-port' }, t(`端口 ${status.port}`)) : null,
            state === 'running' || state === 'paused'
              ? h('span', { className: 'la-meta-uptime' }, t(`已运行 ${formatUptime(status.uptime)}`))
              : null,
            urls.map((url) =>
              h(
                'button',
                { key: url, type: 'button', className: 'la-link', title: url, onClick: () => openExternal(url) },
                url,
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'la-proj-cmd' },
        h('span', { className: 'la-cmd-rel' }, project.rel),
        h('span', { className: 'la-cmd-text', title: command.preview || '' }, command.preview || '—'),
      ),
      h(
        'div',
        { className: 'la-port-row' },
        h('span', { className: 'la-port-label' }, t('端口')),
        h('input', {
          className: 'la-port-input',
          value: portValue,
          placeholder: t('自动 / 输入'),
          inputMode: 'numeric',
          spellCheck: false,
          'aria-label': t('端口'),
          onChange: (event) => onPortText(event.currentTarget.value.replace(/[^0-9]/g, '').slice(0, 5)),
        }),
        h(
          'button',
          { type: 'button', className: 'la-iconbtn', title: t('重新检测端口'), 'aria-label': t('重新检测端口'), disabled: !portValue.trim(), onClick: onRefreshPort },
          h(IconRefresh, { size: 12 }),
        ),
        !portValue.trim()
          ? h('span', { className: 'la-port-hint' }, t('运行后自动识别，或输入端口号检测'))
          : !portInfo
            ? h('span', { className: 'la-port-pill' }, t('检测中…'))
            : portInfo.inUse
              ? h('span', { className: 'la-port-pill busy' }, t('被占用'))
              : h('span', { className: 'la-port-pill free' }, t('空闲')),
        portInfo && portInfo.inUse
          ? h(
              'span',
              { className: 'la-port-owner', title: listeners.map((l) => `PID ${l.pid} ${l.command}`).join(' · ') },
              listeners.length > 0 ? listeners.map((l) => `PID ${l.pid} ${l.command}`).join(' · ') : t('未定位到进程'),
            )
          : null,
        isOwn ? h('span', { className: 'la-port-self' }, t('本服务')) : null,
        portInfo && portInfo.inUse
          ? h('button', { type: 'button', className: 'la-btn danger tiny', onClick: onKillPort }, t('结束占用'))
          : null,
      ),
      command.error ? h('div', { className: 'la-banner error' }, command.error) : null,
      command.warnings && command.warnings.length > 0 ? h('div', { className: 'la-banner warn' }, command.warnings.join(t('；'))) : null,
      status && status.hint ? h('div', { className: 'la-banner warn' }, t(`启动诊断：${status.hint.message || status.hint.code || ''}`)) : null,
      status && status.error ? h('div', { className: 'la-banner error' }, t(`运行错误：${status.error}`)) : null,
    )
  }


  /* ------------------------------------------------------------------ */
  /* module actions (left list)                                          */
  /* ------------------------------------------------------------------ */

  function moduleActions(project, status, buildStatus, busyAction, act, buildNow, configure) {
    const state = statusKey(status && status.status)
    const orphan = project.orphan === true
    const building = isBuilding(buildStatus)
    const alive = isAlive(state)
    const busy = Boolean(busyAction)
    const commandError = project.command && project.command.error
    const paused = state === 'paused'

    // 运行控制：四个按钮始终显示，不可用时置灰禁用（而不是藏起来）。
    const startLabel = paused ? (busyAction === 'resume' ? t('继续中') : t('继续')) : busyAction === 'start' ? t('启动中') : t('启动')
    const startDisabled = busy || Boolean(commandError) || (alive && !paused)
    const startTitle = commandError
      ? commandError
      : paused
        ? t('继续运行')
        : alive
          ? t(`已在运行（${statusLabel(state)}），可暂停 / 重启 / 停止`)
          : project.mode === 'auto'
            ? t('启动前自动编译，然后启动')
            : t('启动')
    const pauseDisabled = busy || state !== 'running'
    const restartDisabled = busy || !alive || building || orphan || state === 'stopping'
    const stopDisabled = busy || !alive || state === 'stopping'

    const runButtons = [
      h(
        'button',
        {
          key: 'start',
          type: 'button',
          className: 'la-mini-btn primary',
          disabled: startDisabled,
          title: startTitle,
          onClick: () => act(paused ? 'resume' : 'start', project.id),
        },
        h(IconPlay, { size: 11 }),
        startLabel,
      ),
      h(
        'button',
        {
          key: 'pause',
          type: 'button',
          className: 'la-mini-btn pause',
          disabled: pauseDisabled,
          title: pauseDisabled ? t('仅运行中的服务可以暂停') : t('暂停（挂起进程）'),
          onClick: () => act('pause', project.id),
        },
        h(IconPause, { size: 11 }),
        busyAction === 'pause' ? t('暂停中') : t('暂停'),
      ),
      h(
        'button',
        {
          key: 'restart',
          type: 'button',
          className: 'la-mini-btn restart',
          disabled: restartDisabled,
          title: orphan ? t('项目已不在扫描结果中') : restartDisabled ? t('运行中的服务可以重启') : t('重启'),
          onClick: () => act('restart', project.id),
        },
        h(IconRestart, { size: 12 }),
        busyAction === 'restart' ? t('重启中') : t('重启'),
      ),
      h(
        'button',
        {
          key: 'stop',
          type: 'button',
          className: 'la-mini-btn danger',
          disabled: stopDisabled,
          title: stopDisabled ? t('运行中的服务可以停止') : t('停止进程组（先 SIGTERM，再 SIGKILL）'),
          onClick: () => act('stop', project.id),
        },
        h(IconStop, { size: 11 }),
        state === 'stopping' || busyAction === 'stop' ? t('停止中') : t('停止'),
      ),
    ]

    // 打包与设置：同样直接展示。
    const buildButtons = []
    if (!orphan) {
      buildButtons.push(
        h(
          'button',
          {
            key: 'build',
            type: 'button',
            className: 'la-mini-btn',
            disabled: building || busy || Boolean(project.build && project.build.error),
            title: building
              ? t('正在打包…')
              : (project.build && project.build.error) || (project.build && project.build.preview) || t('打包'),
            onClick: () => buildNow(project.id),
          },
          h(IconPackage, { size: 12 }),
          building || busyAction === 'build' ? t('打包中') : t('打包'),
        ),
      )
      if (building) {
        buildButtons.push(
          h(
            'button',
            {
              key: 'cancel-build',
              type: 'button',
              className: 'la-mini-btn danger',
              title: t('取消打包'),
              onClick: () => act('cancelBuild', project.id),
            },
            h(IconClose, { size: 11 }),
            t('取消'),
          ),
        )
      }
      buildButtons.push(
        h(
          'button',
          {
            key: 'cfg',
            type: 'button',
            className: 'la-mini-btn icon',
            title: t('项目设置'),
            'aria-label': t('项目设置'),
            onClick: () => configure(project.id),
          },
          h(IconSliders, { size: 12 }),
          t('设置'),
        ),
      )
    }

    return [
      h('div', { key: 'run', className: 'la-action-group' }, runButtons),
      buildButtons.length > 0 ? h('div', { key: 'build', className: 'la-action-group' }, buildButtons) : null,
    ]
  }

  /* ------------------------------------------------------------------ */
  /* Git tree panel (right)                                              */
  /* ------------------------------------------------------------------ */

  function laneColor(lane) {
    return LANE_COLORS[((lane % LANE_COLORS.length) + LANE_COLORS.length) % LANE_COLORS.length]
  }

  /**
   * Walk commits newest-first and lay out lanes with their incoming/outgoing
   * geometry. Each row carries the lines crossing it from the previous row
   * (top) and the parent edges leaving its dot, so every line joins end to end
   * across row boundaries.
   */
  function computeGitGraph(commits) {
    const MAX_LANES = 8
    const lanes = []
    const rows = []
    for (const commit of commits) {
      const sha = commit.sha
      const parents = Array.isArray(commit.parents) ? commit.parents : []
      const top = lanes.slice()
      let lane = top.indexOf(sha)
      const incoming = lane !== -1
      if (lane === -1) {
        lane = top.indexOf(null)
        if (lane === -1) {
          if (top.length < MAX_LANES) {
            lane = top.length
            top.push(null)
          } else {
            lane = MAX_LANES - 1
          }
        }
      }
      const next = top.slice()
      next[lane] = null
      const edges = []
      for (let index = 0; index < parents.length; index += 1) {
        const parent = parents[index]
        let target = next.indexOf(parent)
        if (target === -1) {
          if (index === 0) {
            next[lane] = parent
            target = lane
          } else {
            target = next.indexOf(null)
            if (target === -1) {
              if (next.length < MAX_LANES) {
                target = next.length
                next.push(parent)
              } else {
                target = lane
              }
            } else {
              next[target] = parent
            }
          }
        }
        edges.push({ to: target, same: target === lane })
      }
      rows.push({ top, lane, incoming, edges, laneCount: Math.max(top.length, next.length, lane + 1) })
      lanes.length = 0
      for (const item of next) lanes.push(item)
    }
    let laneCount = 1
    for (const row of rows) laneCount = Math.max(laneCount, row.laneCount)
    return { rows, laneCount: Math.min(MAX_LANES, laneCount) }
  }

  function GitGraphRow(props) {
    const { commit, row, selected, onSelect } = props
    const cy = ROW_H / 2
    const x = (lane) => GRAPH_PAD + lane * LANE_GAP + LANE_GAP / 2
    const dotColor = laneColor(row.lane)
    const isMerge = (commit.parents || []).length > 1
    let maxLane = row.lane
    row.top.forEach((pending, lane) => {
      if (pending !== null && lane < 8) maxLane = Math.max(maxLane, lane)
    })
    row.edges.forEach((edge) => {
      maxLane = Math.max(maxLane, edge.to)
    })
    const width = GRAPH_PAD + (Math.min(7, maxLane) + 1) * LANE_GAP + 2
    const lines = []
    row.top.forEach((pending, lane) => {
      if (pending !== null && lane !== row.lane && lane < 8) {
        lines.push(
          h('line', { key: 'v' + lane, x1: x(lane), y1: 0, x2: x(lane), y2: ROW_H, stroke: laneColor(lane), strokeWidth: 1.4 }),
        )
      }
    })
    if (row.incoming) {
      lines.push(h('line', { key: 'in', x1: x(row.lane), y1: 0, x2: x(row.lane), y2: cy, stroke: dotColor, strokeWidth: 1.4 }))
    }
    row.edges.forEach((edge, index) => {
      const color = laneColor(edge.to)
      if (edge.same) {
        lines.push(
          h('line', { key: 'e' + index, x1: x(row.lane), y1: cy + 3.5, x2: x(edge.to), y2: ROW_H, stroke: color, strokeWidth: 1.4 }),
        )
      } else {
        const x1 = x(row.lane)
        const x2 = x(edge.to)
        const y1 = cy + 3.5
        const d = `M ${x1} ${y1} C ${x1} ${y1 + 6}, ${x2} ${y1 + 6}, ${x2} ${ROW_H}`
        lines.push(h('path', { key: 'e' + index, d, fill: 'none', stroke: color, strokeWidth: 1.4, strokeLinecap: 'round' }))
      }
    })
    const refs = (Array.isArray(commit.refs) ? commit.refs : []).filter((ref) => !(ref.kind === 'remote' && /\/HEAD$/.test(ref.name)))
    const shownRefs = refs.slice(0, 2)
    const extraRefs = refs.length - shownRefs.length
    const shortSha = String(commit.sha || '').slice(0, 7)
    const author = commit.author || '—'
    return h(
      'div',
      {
        className: `la-commit-row${selected ? ' is-selected' : ''}`,
        onClick: onSelect,
        role: 'option',
        'aria-selected': selected ? 'true' : 'false',
      },
      h(
        'svg',
        { className: 'la-commit-graph', width, height: ROW_H, 'aria-hidden': 'true', focusable: 'false' },
        lines,
        h('circle', {
          cx: x(row.lane),
          cy,
          r: isMerge ? 3.5 : 3.9,
          fill: isMerge ? 'none' : dotColor,
          stroke: dotColor,
          strokeWidth: isMerge ? 1.7 : 1.2,
        }),
      ),
      h(
        'div',
        { className: 'la-commit-main' },
        shownRefs.map((ref, index) =>
          h('span', { key: `${ref.kind}:${ref.name}:${index}`, className: `la-ref ${ref.kind}`, title: ref.name }, ref.name),
        ),
        extraRefs > 0 ? h('span', { className: 'la-ref more', title: refs.slice(2).map((ref) => ref.name).join('\n') }, `+${extraRefs}`) : null,
        h('span', { className: 'la-commit-subject' }, commit.subject || t('（无提交信息）')),
      ),
      h('span', { className: 'la-commit-author', title: author }, author),
      h('span', { className: 'la-commit-date', title: formatDateFull(commit.date) }, formatDateShort(commit.date)),
      h('span', { className: 'la-commit-sha', title: commit.sha || '' }, shortSha),
    )
  }

  const GitPanel = React.memo(function GitPanel(props) {
    const {
      gitRepo,
      gitReady,
      gitStatus,
      gitCommits,
      gitHasMore,
      gitLoading,
      gitError,
      gitScope,
      onScope,
      onRefresh,
      gitLimit,
      onLoadMore,
      gitBranches,
      gitUser,
      gitChanges,
      onCheckout,
      onGitAction,
      onShowChanges,
      gitOp,
      pinned,
      onTogglePin,
      dockedBottom,
      onClose,
    } = props
    const [commitQuery, setCommitQuery] = useState('')
    const [onlyMine, setOnlyMine] = useState(false)
    const [selectedSha, setSelectedSha] = useState('')
    const [detail, setDetail] = useState(null)
    const [copiedSha, setCopiedSha] = useState('')

    const branch = gitStatus && gitStatus.ok ? gitStatus.branch : ''
    const ahead = gitStatus && gitStatus.ok ? gitStatus.ahead || 0 : 0
    const behind = gitStatus && gitStatus.ok ? gitStatus.behind || 0 : 0
    const mineName = (gitUser && gitUser.name) || ''
    const mineEmail = (gitUser && gitUser.email) || ''
    const needle = commitQuery.trim().toLowerCase()

    const visibleCommits = useMemo(() => {
      return (gitCommits || []).filter((commit) => {
        if (onlyMine && (mineName || mineEmail)) {
          const mine = (mineName && commit.author === mineName) || (mineEmail && commit.authorEmail === mineEmail)
          if (!mine) return false
        }
        if (!needle) return true
        return `${commit.subject || ''} ${commit.author || ''} ${commit.sha || ''}`.toLowerCase().includes(needle)
      })
    }, [gitCommits, needle, onlyMine, mineName, mineEmail])
    const graph = useMemo(() => computeGitGraph(visibleCommits), [visibleCommits])

    // Keep the selected commit valid as the list / filters / repo change.
    useEffect(() => {
      if (!Array.isArray(gitCommits) || gitCommits.length === 0) {
        setSelectedSha('')
        return
      }
      if (selectedSha && gitCommits.some((commit) => commit.sha === selectedSha)) {
        if (visibleCommits.length > 0 && !visibleCommits.some((commit) => commit.sha === selectedSha)) {
          setSelectedSha(visibleCommits[0].sha)
        }
        return
      }
      const first = visibleCommits[0] || gitCommits[0]
      setSelectedSha(first ? first.sha : '')
    }, [gitCommits, visibleCommits, selectedSha])

    // Load changed files for the selected commit into the inline details pane.
    useEffect(() => {
      if (!selectedSha || !gitRepo) {
        setDetail(null)
        return undefined
      }
      let cancelled = false
      setDetail({ sha: selectedSha, loading: true, files: [], error: '' })
      invoke('git_show', { cwd: gitRepo, sha: selectedSha })
        .then((result) => {
          if (cancelled) return
          if (result && result.ok) {
            setDetail({ sha: selectedSha, loading: false, files: result.files || [], error: '' })
          } else {
            setDetail({ sha: selectedSha, loading: false, files: [], error: (result && result.error) || t('读取变更文件失败') })
          }
        })
        .catch((cause) => {
          if (cancelled) return
          setDetail({ sha: selectedSha, loading: false, files: [], error: (cause && cause.message) || t('读取变更文件失败') })
        })
      return () => {
        cancelled = true
      }
    }, [selectedSha, gitRepo])

    const branchOptions = []
    for (const item of gitBranches || []) if (item && item.name && !branchOptions.includes(item.name)) branchOptions.push(item.name)
    if (branch && !branchOptions.includes(branch)) branchOptions.unshift(branch)

    const copySha = (sha) => {
      if (!sha) return
      copyText(sha)
        .then(() => {
          setCopiedSha(sha)
          setTimeout(() => setCopiedSha((current) => (current === sha ? '' : current)), 1200)
        })
        .catch(() => {})
    }

    const selectedCommit = selectedSha ? (gitCommits || []).find((commit) => commit.sha === selectedSha) || null : null
    const hasList = Boolean(
      gitRepo &&
        gitReady &&
        !(gitError && gitCommits.length === 0) &&
        !(gitLoading && gitCommits.length === 0) &&
        gitCommits.length > 0 &&
        visibleCommits.length > 0,
    )

    let listBody
    if (!gitReady) {
      listBody = h('div', { className: 'la-git-state' }, t('正在定位 Git 仓库…'))
    } else if (!gitRepo) {
      listBody = h('div', { className: 'la-git-state' }, t('当前模块不在 Git 仓库里'))
    } else if (gitError && gitCommits.length === 0) {
      listBody = h('div', { className: 'la-git-state error' }, gitError)
    } else if (gitLoading && gitCommits.length === 0) {
      listBody = h('div', { className: 'la-git-state' }, t('正在读取 Git 树…'))
    } else if (gitCommits.length === 0) {
      listBody = h('div', { className: 'la-git-state' }, t('这个仓库还没有提交'))
    } else if (visibleCommits.length === 0) {
      listBody = h('div', { className: 'la-git-state' }, needle || onlyMine ? t('没有匹配的提交') : t('这个仓库还没有提交'))
    } else {
      listBody = h(
        'div',
        { className: 'la-commit-list', role: 'listbox', 'aria-label': t('Git 提交列表') },
        visibleCommits.map((commit, index) =>
          h(GitGraphRow, {
            key: commit.sha,
            commit,
            row: graph.rows[index],
            selected: commit.sha === selectedSha,
            onSelect: () => setSelectedSha(commit.sha),
          }),
        ),
        gitError ? h('div', { className: 'la-git-error' }, gitError) : null,
        h(
          'div',
          { className: 'la-git-foot' },
          h(
            'span',
            { className: 'la-git-foot-text' },
            needle || onlyMine
              ? t(`匹配 ${visibleCommits.length} / 共 ${gitCommits.length} 条提交`)
              : gitHasMore
                ? t(`已显示最近 ${gitCommits.length} 条提交`)
                : t(`共显示 ${gitCommits.length} 条提交`),
          ),
          gitHasMore && gitLimit < 500
            ? h(
                'button',
                { type: 'button', className: 'la-btn', onClick: onLoadMore, disabled: gitLoading },
                h(IconRefresh, { size: 11 }),
                gitLoading ? t('加载中…') : t('加载更多'),
              )
            : null,
        ),
      )
    }

    let detailBody = null
    if (hasList && selectedCommit) {
      const activeDetail = detail && detail.sha === selectedSha ? detail : null
      const files = activeDetail ? activeDetail.files || [] : []
      const detailLoading = !activeDetail || Boolean(activeDetail.loading)
      const detailError = activeDetail && activeDetail.error ? activeDetail.error : ''
      const refs = (Array.isArray(selectedCommit.refs) ? selectedCommit.refs : []).filter(
        (ref) => !(ref.kind === 'remote' && /\/HEAD$/.test(ref.name)),
      )
      detailBody = h(
        'div',
        { className: 'la-git-detail-pane', 'aria-label': t('提交详情') },
        h(
          'div',
          { className: 'la-git-detail-scroll' },
          h(
            'div',
            { className: 'la-git-detail-head' },
            h('div', { className: 'la-git-detail-subject' }, selectedCommit.subject || t('（无提交信息）')),
            refs.length > 0
              ? h(
                  'div',
                  { className: 'la-git-detail-refs' },
                  refs.map((ref, index) =>
                    h('span', { key: `${ref.kind}:${ref.name}:${index}`, className: `la-ref ${ref.kind}`, title: ref.name }, ref.name),
                  ),
                )
              : null,
          ),
          h(
            'div',
            { className: 'la-git-detail-meta' },
            h(
              'div',
              { className: 'la-git-detail-line' },
              h('span', { className: 'la-git-detail-key' }, t('作者')),
              h(
                'span',
                { className: 'la-git-detail-val' },
                `${selectedCommit.author || '—'}${selectedCommit.authorEmail ? ` <${selectedCommit.authorEmail}>` : ''}`,
              ),
            ),
            h(
              'div',
              { className: 'la-git-detail-line' },
              h('span', { className: 'la-git-detail-key' }, t('时间')),
              h('span', { className: 'la-git-detail-val' }, formatDateFull(selectedCommit.date)),
            ),
            h(
              'div',
              { className: 'la-git-detail-line' },
              h('span', { className: 'la-git-detail-key' }, t('提交')),
              h(
                'span',
                { className: 'la-git-detail-sha' },
                h('code', { title: selectedCommit.sha || '' }, selectedCommit.sha || ''),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'la-git-detail-copy',
                    title: t('复制完整 SHA'),
                    'aria-label': t('复制完整 SHA'),
                    onClick: () => copySha(selectedCommit.sha || ''),
                  },
                  h(copiedSha === selectedCommit.sha ? IconCheck : IconCopy, { size: 11 }),
                ),
              ),
              copiedSha === selectedCommit.sha ? h('span', { className: 'la-git-detail-copied' }, t('已复制')) : null,
            ),
            selectedCommit.parents && selectedCommit.parents.length > 0
              ? h(
                  'div',
                  { className: 'la-git-detail-line' },
                  h('span', { className: 'la-git-detail-key' }, t('父提交')),
                  h('span', { className: 'la-git-detail-val la-git-detail-mono' }, selectedCommit.parents.map((parent) => String(parent).slice(0, 7)).join('  ')),
                )
              : null,
          ),
          h('div', { className: 'la-git-detail-divider' }),
          h(
            'div',
            { className: 'la-git-detail-files-head' },
            h('span', { className: 'la-git-detail-files-title' }, t('变更文件')),
            h('span', { className: 'la-git-detail-files-count' }, detailLoading ? '…' : String(files.length)),
          ),
          detailError ? h('div', { className: 'la-git-detail-error' }, detailError) : null,
          detailLoading
            ? h('div', { className: 'la-git-detail-loading' }, t('正在读取变更文件…'))
            : files.length === 0
              ? h('div', { className: 'la-git-detail-note' }, t('没有文件变更信息'))
              : h(
                  'div',
                  { className: 'la-git-detail-files' },
                  files.map((file, index) =>
                    h(
                      'div',
                      { key: `${file.path}:${index}`, className: 'la-git-detail-file', title: file.path },
                      h('span', { className: `la-git-file-badge st-${file.status}` }, file.status),
                      h('span', { className: 'la-git-detail-file-path' }, file.path),
                    ),
                  ),
                ),
        ),
      )
    }

    const changeCount = (gitChanges && gitChanges.count) || 0
    return h(
      'aside',
      { className: `la-gitpane${dockedBottom ? ' is-bottom' : ''}` },
      h(
        'div',
        { className: 'la-git-toolbar' },
        h(
          'span',
          { className: 'la-git-title' },
          h(IconBranch, { size: 13 }),
          t('Git 树'),
          gitCommits.length > 0 ? h('span', { className: 'la-git-title-count' }, String(gitCommits.length)) : null,
        ),
        gitRepo ? h('span', { className: 'la-git-toolbar-sep', 'aria-hidden': 'true' }) : null,
        gitRepo && branch
          ? h(
              'select',
              {
                className: 'la-git-branch-select',
                value: branch,
                title: t('切换本地分支'),
                'aria-label': t('切换本地分支'),
                disabled: Boolean(gitOp) || branchOptions.length <= 1,
                onChange: (event) => {
                  const value = event.currentTarget.value
                  if (value !== branch) onCheckout && onCheckout(value)
                },
              },
              branchOptions.map((name) => h('option', { key: name, value: name }, name)),
            )
          : null,
        ahead > 0 ? h('span', { className: 'la-git-sync ahead', title: t('领先远端提交数') }, `↑${ahead}`) : null,
        behind > 0 ? h('span', { className: 'la-git-sync behind', title: t('落后远端提交数') }, `↓${behind}`) : null,
        gitRepo
          ? h(
              'button',
              {
                type: 'button',
                className: `la-git-changes${changeCount > 0 ? ' has-changes' : ''}`,
                title: changeCount > 0 ? t('查看工作区未提交改动') : t('工作区干净'),
                onClick: onShowChanges,
              },
              changeCount > 0 ? t(`${changeCount} 处改动`) : t('工作区干净'),
            )
          : null,
        gitRepo
          ? h(
              'div',
              { className: 'la-seg la-git-seg', role: 'tablist', 'aria-label': t('Git 范围') },
              h('button', { type: 'button', className: gitScope === 'all' ? 'on' : '', onClick: () => onScope('all'), title: t('显示所有分支') }, t('全部')),
              h('button', { type: 'button', className: gitScope === 'current' ? 'on' : '', onClick: () => onScope('current'), title: t('只显示当前分支') }, t('当前分支')),
            )
          : null,
        h('span', { className: 'la-git-toolbar-spacer' }),
        gitRepo ? h('span', { className: 'la-git-repo', title: gitRepo }, repoName(gitRepo)) : null,
        gitRepo
          ? h(
              'label',
              { className: 'la-git-search' },
              h(IconSearch, { size: 11 }),
              h('input', {
                value: commitQuery,
                placeholder: t('搜索提交 / 作者…'),
                spellCheck: false,
                'aria-label': t('搜索提交'),
                onChange: (event) => setCommitQuery(event.currentTarget.value),
              }),
            )
          : null,
        gitRepo && mineName
          ? h(
              'label',
              { className: 'la-git-mine', title: t(`仅显示 ${mineName} 的提交`) },
              h('input', { type: 'checkbox', checked: onlyMine, onChange: (event) => setOnlyMine(event.currentTarget.checked) }),
              t('我的'),
            )
          : null,
        gitRepo
          ? h(
              'div',
              { className: 'la-git-ops' },
              h('button', { type: 'button', className: 'la-git-op', title: 'git fetch --prune', disabled: Boolean(gitOp), onClick: () => onGitAction && onGitAction('fetch') }, gitOp === 'fetch' ? t('获取…') : t('获取')),
              h('button', { type: 'button', className: 'la-git-op', title: 'git pull --ff-only', disabled: Boolean(gitOp), onClick: () => onGitAction && onGitAction('pull') }, gitOp === 'pull' ? t('拉取…') : t('拉取')),
              h('button', { type: 'button', className: 'la-git-op', title: 'git push', disabled: Boolean(gitOp), onClick: () => onGitAction && onGitAction('push') }, gitOp === 'push' ? t('推送…') : t('推送')),
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'la-iconbtn',
            title: t('刷新 Git 树'),
            'aria-label': t('刷新 Git 树'),
            'data-busy': gitLoading ? 'true' : undefined,
            disabled: !gitRepo || gitLoading,
            onClick: onRefresh,
          },
          h(IconRefresh, { size: 14 }),
        ),
        h(
          'button',
          {
            type: 'button',
            className: `la-iconbtn la-panel-pin${pinned ? ' is-on' : ''}`,
            title: pinned ? t('取消固定 Git 窗口') : t('固定 Git 窗口（固定后不可关闭）'),
            'aria-label': t('固定 Git 窗口'),
            'aria-pressed': pinned ? 'true' : 'false',
            onClick: onTogglePin,
          },
          h(IconPin, { size: 14 }),
        ),
        dockedBottom
          ? h(
              'button',
              {
                type: 'button',
                className: 'la-iconbtn la-pane-close',
                title: pinned ? t('Git 窗口已固定，取消固定后可关闭') : t('关闭底部 Git 窗口 (⌘9)'),
                'aria-label': t('关闭 Git 窗口'),
                disabled: Boolean(pinned),
                onClick: onClose,
              },
              h(IconClose, { size: 14 }),
            )
          : null,
      ),
      h(
        'div',
        { className: 'la-git-content' },
        h('div', { className: 'la-git-list-pane' }, listBody),
        detailBody,
      ),
    )
  })

  /* ------------------------------------------------------------------ */
  /* project tree (left) — IDEA tree-style project list, not a file tree  */
  /* ------------------------------------------------------------------ */

  const TREE_GROUPS_KEY = 'launchpad-groups:v1:'

  function cleanPath(value) {
    return String(value || '').replace(/\/+$/, '') || '/'
  }

  function FolderGlyph(props) {
    const open = Boolean(props && props.open)
    return h(
      'svg',
      { className: 'la-folder-glyph', width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      h('path', {
        d: 'M1.7 4.1c0-.8.6-1.4 1.4-1.4h2.9l1.3 1.5h5.5c.8 0 1.4.6 1.4 1.4v5.9c0 .8-.6 1.4-1.4 1.4H3.1c-.8 0-1.4-.6-1.4-1.4z',
        fill: open ? '#4f7daf' : '#5a86b8',
      }),
      open
        ? h('path', { d: 'M1.7 6.5h12.7l-.9 4.9c-.1.7-.7 1.2-1.4 1.2H2.6c-.7 0-1.2-.6-1-1.3z', fill: '#7ba5d6' })
        : null,
    )
  }

  function TreeChevron(props) {
    return h(
      'svg',
      { className: `la-tree-chevron${props && props.open ? ' is-open' : ''}`, width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': 'true' },
      h('path', { d: 'M4.3 2.5L8.1 6l-3.8 3.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    )
  }

  function PaneHeader(props) {
    const { icon, title, count, meta, pinned, onTogglePin, pinTitle, unpinTitle, onClose, closeTitle, closeDisabled } = props
    return h(
      'header',
      { className: 'la-pane-head' },
      h(
        'span',
        { className: 'la-pane-title' },
        icon || null,
        h('span', { className: 'la-pane-title-text' }, title),
        count != null && count !== '' ? h('span', { className: 'la-pane-count' }, String(count)) : null,
      ),
      meta ? h('span', { className: 'la-pane-meta', title: meta }, meta) : null,
      h(
        'div',
        { className: 'la-pane-actions' },
        onTogglePin
          ? h(
              'button',
              {
                type: 'button',
                className: `la-iconbtn la-pane-pin${pinned ? ' is-on' : ''}`,
                title: pinned ? unpinTitle || t('取消固定') : pinTitle || t('固定'),
                'aria-label': pinned ? unpinTitle || t('取消固定') : pinTitle || t('固定'),
                'aria-pressed': pinned ? 'true' : 'false',
                onClick: onTogglePin,
              },
              h(IconPin, { size: 13 }),
            )
          : null,
        onClose
          ? h(
              'button',
              {
                type: 'button',
                className: 'la-iconbtn la-pane-close',
                title: closeDisabled ? t('已固定，取消固定后可关闭') : closeTitle || t('关闭'),
                'aria-label': closeTitle || t('关闭'),
                disabled: Boolean(closeDisabled),
                onClick: onClose,
              },
              h(IconClose, { size: 13 }),
            )
          : null,
      ),
    )
  }

  function TodoPanel(props) {
    const { todos, projects, onAdd, onToggle, onRemove, onSelectProject } = props
    const [text, setText] = useState('')
    const [projectId, setProjectId] = useState('')
    const [filter, setFilter] = useState('all')
    const list = todos || []
    const openCount = list.filter((item) => !item.done).length
    const doneCount = list.length - openCount
    const visible = list.filter((item) => (filter === 'all' ? true : filter === 'open' ? !item.done : item.done))
    const submit = () => {
      const value = text.trim()
      if (!value) return
      onAdd(value, projectId)
      setText('')
    }
    return h(
      'div',
      { className: 'la-todo-panel' },
      h(
        'div',
        { className: 'la-todo-add' },
        h('input', {
          className: 'la-todo-input',
          value: text,
          placeholder: t('添加待办，按 Enter 保存…'),
          spellCheck: false,
          'aria-label': t('添加待办'),
          maxLength: 300,
          onChange: (event) => setText(event.currentTarget.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          },
        }),
        projects && projects.length > 0
          ? h(
              'select',
              {
                className: 'la-todo-project',
                value: projectId,
                title: t('关联项目（可选）'),
                'aria-label': t('关联项目'),
                onChange: (event) => setProjectId(event.currentTarget.value),
              },
              h('option', { value: '' }, t('不关联')),
              projects.map((project) => h('option', { key: project.id, value: project.id }, project.name)),
            )
          : null,
        h(
          'button',
          { type: 'button', className: 'la-btn primary la-todo-addbtn', title: t('添加待办'), 'aria-label': t('添加待办'), disabled: !text.trim(), onClick: submit },
          h(IconPlus, { size: 13 }),
        ),
      ),
      h(
        'div',
        { className: 'la-todo-filters', role: 'tablist', 'aria-label': t('待办筛选') },
        [
          ['all', t(`全部 ${list.length}`)],
          ['open', t(`未完成 ${openCount}`)],
          ['done', t(`已完成 ${doneCount}`)],
        ].map(([value, label]) =>
          h('button', { key: value, type: 'button', className: `la-todo-filter${filter === value ? ' on' : ''}`, onClick: () => setFilter(value) }, label),
        ),
      ),
      visible.length > 0
        ? h(
            'div',
            { className: 'la-todo-list' },
            visible.map((todo) => {
              const project = todo.projectId ? (projects || []).find((item) => item.id === todo.projectId) : null
              const projectChip = todo.projectId
                ? project
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'la-todo-proj',
                        title: t(`选中项目：${project.name}`),
                        onClick: () => onSelectProject(project.id),
                      },
                      h(IconFolder, { size: 10 }),
                      project.name,
                    )
                  : h('span', { className: 'la-todo-proj static', title: t('关联的项目已不在当前工作区') }, h(IconFolder, { size: 10 }), t('已移除项目'))
                : null
              return h(
                'div',
                { key: todo.id, className: `la-todo-row${todo.done ? ' done' : ''}` },
                h(
                  'button',
                  {
                    type: 'button',
                    className: `la-todo-check${todo.done ? ' on' : ''}`,
                    title: todo.done ? t('标记为未完成') : t('标记为已完成'),
                    'aria-label': todo.done ? t('标记为未完成') : t('标记为已完成'),
                    'aria-pressed': todo.done ? 'true' : 'false',
                    onClick: () => onToggle(todo.id),
                  },
                  todo.done ? h(IconCheck, { size: 11 }) : null,
                ),
                h(
                  'div',
                  { className: 'la-todo-main' },
                  h('div', { className: 'la-todo-text', title: todo.text }, todo.text),
                  h(
                    'div',
                    { className: 'la-todo-meta' },
                    projectChip,
                    todo.at ? h('span', { className: 'la-todo-time' }, timeShort(todo.at)) : null,
                  ),
                ),
                h(
                  'button',
                  { type: 'button', className: 'la-iconbtn la-todo-del', title: t('删除待办'), 'aria-label': t('删除待办'), onClick: () => onRemove(todo.id) },
                  h(IconTrash, { size: 12 }),
                ),
              )
            }),
          )
        : h(
            'div',
            { className: 'la-pane-empty' },
            h('div', { className: 'la-pane-empty-title' }, filter === 'done' ? t('还没有已完成的待办') : filter === 'open' ? t('没有未完成的待办') : t('还没有待办')),
            h('div', { className: 'la-pane-empty-hint' }, t('输入任务后按 Enter 添加；可以关联到项目，点击项目标签即可选中它。待办按工作区保存在本机。')),
          ),
    )
  }

  function BuildHistoryPanel(props) {
    const { projects, buildStatuses, buildHistory, selectedId, onOpenBuild } = props
    const list = projects || []
    const active = []
    const history = []
    for (const project of list) {
      const current = buildStatuses && buildStatuses[project.id]
      if (isBuilding(current)) {
        active.push({
          key: `active-${project.id}`,
          project,
          active: true,
          status: 'building',
          at: (current && current.startedAt) || Date.now(),
          duration: (current && current.uptime) || 0,
          artifacts: ((current && current.artifacts) || []).length,
        })
      }
      const entries = (buildHistory && buildHistory[project.id]) || []
      entries.forEach((entry, index) => {
        history.push({
          key: `${project.id}-${entry.at || 0}-${index}`,
          project,
          active: false,
          status: entry.status,
          at: entry.at,
          duration: entry.duration,
          artifacts: entry.artifacts,
        })
      })
    }
    history.sort((a, b) => (b.at || 0) - (a.at || 0))
    const items = active.concat(history).slice(0, 80)
    if (items.length === 0) {
      return h(
        'div',
        { className: 'la-build-panel' },
        h(
          'div',
          { className: 'la-pane-empty' },
          h('div', { className: 'la-pane-empty-title' }, t('还没有构建记录')),
          h('div', { className: 'la-pane-empty-hint' }, t('在项目上点「打包」或按 ⌘B；完成后这里会出现每条记录，点击可跳到打包输出。')),
        ),
      )
    }
    return h(
      'div',
      { className: 'la-build-panel' },
      items.map((item) => {
        const ok = item.status === 'success'
        const cancelled = item.status === 'cancelled'
        const tag = item.active ? 'building' : ok ? 'ok' : cancelled ? 'cancel' : 'bad'
        const tagText = item.active ? t('构建中') : ok ? t('成功') : cancelled ? t('取消') : t('失败')
        let meta = ''
        if (item.active) meta = t('打包中…')
        else {
          const parts = []
          if (item.at) parts.push(timeShort(item.at))
          if (item.duration) parts.push(formatDuration(item.duration))
          parts.push(t(`${item.artifacts || 0} 个产物`))
          meta = parts.join(' · ')
        }
        return h(
          'div',
          { key: item.key, className: `la-dock-row la-dock-build${item.project.id === selectedId ? ' on' : ''}` },
          h('span', { className: `la-dock-dot ${item.active ? 'building' : ok ? 'success' : cancelled ? 'paused' : 'failed'}`, 'aria-hidden': 'true' }),
          h(
            'button',
            {
              type: 'button',
              className: 'la-dock-row-main',
              title: t(`${item.project.name}\n${tagText}${item.active ? '' : ' · ' + meta}\n点击选中项目并查看打包输出`),
              onClick: () => onOpenBuild(item.project.id),
            },
            h('span', { className: 'la-dock-row-name' }, item.project.name),
            h('span', { className: 'la-dock-row-meta' }, meta),
          ),
          h('span', { className: `la-dock-build-tag ${tag}` }, tagText),
        )
      }),
    )
  }

  function SideDock(props) {
    const {
      projects,
      statuses,
      buildStatuses,
      buildHistory,
      selectedId,
      backendCount,
      frontendCount,
      onSelect,
      onStop,
      onStopAll,
      onOpenUrl,
      onOpenBuildTab,
      onStartBackend,
      idleBackendCount,
      onOpenPresets,
      embedded,
    } = props
    const list = projects || []
    const running = []
    for (const project of list) {
      const status = (statuses && statuses[project.id]) || { status: 'idle' }
      const state = statusKey(status.status)
      if (isAlive(state)) running.push({ project, status, state })
    }
    running.sort((a, b) => ALIVE.indexOf(a.state) - ALIVE.indexOf(b.state))
    const activeBuilds = []
    const historyRows = []
    for (const project of list) {
      const current = buildStatuses && buildStatuses[project.id]
      if (isBuilding(current)) {
        activeBuilds.push({
          key: `active-${project.id}`,
          project,
          active: true,
          status: 'building',
          at: (current && current.startedAt) || Date.now(),
          duration: (current && current.uptime) || 0,
          artifacts: ((current && current.artifacts) || []).length,
        })
      }
      const entries = (buildHistory && buildHistory[project.id]) || []
      entries.forEach((entry, index) => {
        historyRows.push({
          key: `${project.id}-${entry.at || 0}-${index}`,
          project,
          active: false,
          status: entry.status,
          at: entry.at,
          duration: entry.duration,
          artifacts: entry.artifacts,
        })
      })
    }
    historyRows.sort((a, b) => (b.at || 0) - (a.at || 0))
    const recent = activeBuilds.concat(historyRows).slice(0, 3)
    const tips = [
      ['⌘K', t('快速切换')],
      ['⌘F', t('搜索日志')],
      ['⌘B', t('打包')],
      ['⌘↩', t('启动')],
      ['⌘.', t('停止')],
      ['⌘1-4', t('切换工具窗')],
      ['⌘9', t('底部 Git')],
    ]
    return h(
      'section',
      { className: `la-side-dock${embedded ? ' is-embedded' : ''}`, 'aria-label': t('工作区概览') },
      embedded
        ? null
        : h(
            'div',
            { className: 'la-dock-head' },
            h('span', { className: 'la-dock-title' }, h(IconList, { size: 12 }), t('工作区概览')),
            h('span', { className: 'la-dock-head-meta' }, t(`${backendCount} 后端 · ${frontendCount} 前端`)),
          ),
      h(
        'div',
        { className: 'la-dock-body' },
        h(
          'div',
          { className: 'la-dock-section' },
          h(
            'div',
            { className: 'la-dock-sec-head' },
            h('span', { className: 'la-dock-sec-title' }, t('运行中'), running.length > 0 ? h('span', { className: 'la-dock-sec-count' }, String(running.length)) : null),
            running.length > 0
              ? h('button', { type: 'button', className: 'la-dock-link', title: t('停止所有正在运行的项目'), onClick: onStopAll }, t('全部停止'))
              : null,
          ),
          running.length > 0
            ? h(
                'div',
                { className: 'la-dock-list' },
                running.map(({ project, status, state }) => {
                  const urls = (status && Array.isArray(status.urls) ? status.urls : []).filter(Boolean)
                  const metaBits = []
                  if (status && status.port) metaBits.push(`:${status.port}`)
                  else if (status && status.pid) metaBits.push(`PID ${status.pid}`)
                  if (state === 'paused') metaBits.push(t('已暂停'))
                  else if (state === 'starting') metaBits.push(t('启动中…'))
                  else if (state === 'stopping') metaBits.push(t('停止中…'))
                  else metaBits.push(t(`已运行 ${formatUptime(status && status.uptime)}`))
                  return h(
                    'div',
                    { key: project.id, className: `la-dock-row is-running${project.id === selectedId ? ' on' : ''}` },
                    h('span', { className: `la-dock-dot ${state}`, 'aria-hidden': 'true' }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'la-dock-row-main',
                        title: t(`${project.name}${project.dir ? '\n' + project.dir : ''}\n点击选中项目`),
                        onClick: () => onSelect(project.id),
                      },
                      h('span', { className: 'la-dock-row-name' }, project.name),
                      h('span', { className: 'la-dock-row-meta' }, metaBits.join(' · ')),
                    ),
                    h(
                      'div',
                      { className: 'la-dock-row-actions' },
                      urls[0]
                        ? h(
                            'button',
                            { type: 'button', className: 'la-dock-icon', title: t(`在浏览器打开 ${urls[0]}`), 'aria-label': t(`在浏览器打开 ${project.name}`), onClick: () => onOpenUrl(urls[0]) },
                            h(IconArrowUpRight, { size: 12 }),
                          )
                        : null,
                      h(
                        'button',
                        { type: 'button', className: 'la-dock-icon danger', title: t(`停止 ${project.name}`), 'aria-label': t(`停止 ${project.name}`), onClick: () => onStop(project.id) },
                        h(IconStop, { size: 11 }),
                      ),
                    ),
                  )
                }),
              )
            : h(
                'div',
                { className: 'la-dock-empty' },
                h('div', { className: 'la-dock-empty-title' }, list.length === 0 ? t('还没有项目') : t('没有运行中的项目')),
                h('div', { className: 'la-dock-empty-hint' }, list.length === 0 ? t('先选工作区并扫描，再启动项目') : t('在项目上点 ▶ 或按 ⌘↩ 启动')),
                list.length > 0
                  ? h(
                      'div',
                      { className: 'la-dock-empty-actions' },
                      idleBackendCount > 0
                        ? h(
                            'button',
                            { type: 'button', className: 'la-dock-pillbtn', title: t('启动所有未运行的后端项目'), onClick: onStartBackend },
                            h(IconPlay, { size: 10 }),
                            t(`启动后端 (${idleBackendCount})`),
                          )
                        : null,
                      h('button', { type: 'button', className: 'la-dock-pillbtn', title: t('打开启动方案'), onClick: onOpenPresets }, h(IconList, { size: 10 }), t('启动方案')),
                    )
                  : null,
              ),
        ),
        h(
          'div',
          { className: 'la-dock-section' },
          h('div', { className: 'la-dock-sec-head' }, h('span', { className: 'la-dock-sec-title' }, t('最近构建'), recent.length > 0 ? h('span', { className: 'la-dock-sec-count' }, String(recent.length)) : null)),
          recent.length > 0
            ? h(
                'div',
                { className: 'la-dock-list' },
                recent.map((item) => {
                  const ok = item.status === 'success'
                  const cancelled = item.status === 'cancelled'
                  const tag = item.active ? 'building' : ok ? 'ok' : cancelled ? 'cancel' : 'bad'
                  const tagText = item.active ? t('构建中') : ok ? t('成功') : cancelled ? t('取消') : t('失败')
                  let meta = ''
                  if (item.active) meta = t('打包中…')
                  else {
                    const parts = []
                    if (item.at) parts.push(timeShort(item.at))
                    if (item.duration) parts.push(formatDuration(item.duration))
                    parts.push(t(`${item.artifacts || 0} 个产物`))
                    meta = parts.join(' · ')
                  }
                  return h(
                    'div',
                    { key: item.key, className: `la-dock-row la-dock-build${item.project.id === selectedId ? ' on' : ''}` },
                    h('span', { className: `la-dock-dot ${item.active ? 'building' : ok ? 'success' : cancelled ? 'paused' : 'failed'}`, 'aria-hidden': 'true' }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'la-dock-row-main',
                        title: t(`${item.project.name}\n${tagText}${item.active ? '' : ' · ' + meta}\n点击选中项目并查看打包输出`),
                        onClick: () => onOpenBuildTab(item.project.id),
                      },
                      h('span', { className: 'la-dock-row-name' }, item.project.name),
                      h('span', { className: 'la-dock-row-meta' }, meta),
                    ),
                    h('span', { className: `la-dock-build-tag ${tag}` }, tagText),
                  )
                }),
              )
            : h(
                'div',
                { className: 'la-dock-empty compact' },
                h('div', { className: 'la-dock-empty-title' }, t('还没有打包记录')),
                h('div', { className: 'la-dock-empty-hint' }, t('在项目上点「打包」或按 ⌘B')),
              ),
        ),
        h(
          'div',
          { className: 'la-dock-tips' },
          h('div', { className: 'la-dock-sec-head' }, h('span', { className: 'la-dock-sec-title' }, t('快捷键'))),
          h(
            'div',
            { className: 'la-dock-keys' },
            tips.map(([keys, label]) =>
              h('div', { key: keys, className: 'la-dock-keyrow' }, h('kbd', { className: 'la-kbd' }, keys), h('span', null, label)),
            ),
          ),
          h('div', { className: 'la-dock-hint' }, t('右键项目可查看更多操作 · 鼠标悬停按钮会显示名称与说明')),
        ),
      ),
    )
  }

  function ProjectTree(props) {
    const { root, projects, statuses, buildStatuses, selectedId, onSelect, groupNames, onContextMenu } = props
    const storageKey = TREE_GROUPS_KEY + cleanPath(root)
    const [collapsed, setCollapsed] = useState(() => {
      try {
        const raw = window.localStorage.getItem(storageKey)
        const value = JSON.parse(raw || '[]')
        return new Set(Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])
      } catch {
        return new Set()
      }
    })
    const [query, setQuery] = useState('')
    const [pinRunning, setPinRunning] = useState(() => {
      const saved = readJson(PREF.tree, {})
      return !(saved && saved.pinRunning === false)
    })
    const names = groupNames || { springboot: t('后端'), frontend: t('前端') }

    useEffect(() => {
      writeJson(PREF.tree, { pinRunning })
    }, [pinRunning])

    useEffect(() => {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(Array.from(collapsed)))
      } catch {
        // best-effort persistence
      }
    }, [collapsed, storageKey])

    const groups = useMemo(() => {
      const backend = { key: 'springboot', label: names.springboot || t('后端'), items: [] }
      const frontend = { key: 'frontend', label: names.frontend || t('前端'), items: [] }
      const needle = query.trim().toLowerCase()
      for (const project of projects || []) {
        if (needle && !`${project.name} ${project.rel || ''} ${project.id}`.toLowerCase().includes(needle)) continue
        ;(project.kind === 'springboot' ? backend : frontend).items.push(project)
      }
      const rankOf = (project) => {
        const status = (statuses && statuses[project.id]) || { status: 'idle' }
        const state = isBuilding(buildStatuses && buildStatuses[project.id]) && !isAlive(status.status) ? 'starting' : statusKey(status.status)
        if (state === 'running') return 0
        if (state === 'starting' || state === 'paused' || state === 'stopping') return 1
        return 2
      }
      if (pinRunning) {
        backend.items = backend.items.slice().sort((a, b) => rankOf(a) - rankOf(b))
        frontend.items = frontend.items.slice().sort((a, b) => rankOf(a) - rankOf(b))
      }
      return [backend, frontend].filter((group) => group.items.length > 0)
    }, [projects, statuses, buildStatuses, names.springboot, names.frontend, query, pinRunning])

    const toggle = useCallback((key) => {
      setCollapsed((previous) => {
        const next = new Set(previous)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    }, [])
    const setAll = (value) => {
      setCollapsed(value ? new Set(['springboot', 'frontend']) : new Set())
    }

    if (!root) {
      return h('div', { className: 'la-tree' }, h('div', { className: 'la-tree-note' }, t('尚未选择扫描目录')))
    }

    return h(
      'div',
      { className: 'la-tree-wrap' },
      h(
        'div',
        { className: 'la-tree-tools' },
        h(
          'label',
          { className: 'la-tree-search' },
          h(IconSearch, { size: 12 }),
          h('input', {
            value: query,
            placeholder: t('筛选项目…'),
            spellCheck: false,
            'aria-label': t('筛选项目'),
            onChange: (event) => setQuery(event.currentTarget.value),
          }),
          query ? h('button', { type: 'button', className: 'la-tree-search-clear', title: t('清除筛选'), onClick: () => setQuery('') }, h(IconClose, { size: 10 })) : null,
        ),
        h(
          'div',
          { className: 'la-tree-toolrow' },
          h(
            'button',
            { type: 'button', className: `la-tree-tool-btn${pinRunning ? ' on' : ''}`, title: t('运行中的项目置顶'), 'aria-pressed': pinRunning, onClick: () => setPinRunning((value) => !value) },
            t('运行中置顶'),
          ),
          h('button', { type: 'button', className: 'la-tree-tool-btn', title: t('折叠全部分组'), onClick: () => setAll(true) }, t('折叠全部')),
          h('button', { type: 'button', className: 'la-tree-tool-btn', title: t('展开全部分组'), onClick: () => setAll(false) }, t('展开全部')),
        ),
      ),
      h(
        'div',
        { className: 'la-tree', role: 'tree', 'aria-label': t('项目列表') },
        groups.map((group) => {
          const open = !collapsed.has(group.key)
          const runningCount = (projects || []).filter(
            (project) =>
              (project.kind === 'springboot') === (group.key === 'springboot') &&
              statusKey((statuses[project.id] || {}).status) === 'running',
          ).length
          return h(
            'div',
            { key: group.key, className: 'la-tree-group' },
            h(
              'div',
              {
                className: 'la-tree-row is-group',
                role: 'treeitem',
                'aria-expanded': open,
                tabIndex: 0,
                title: t(`${group.label}（${group.items.length} 个项目）`),
                onClick: () => toggle(group.key),
                onKeyDown: (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    toggle(group.key)
                  } else if (event.key === 'ArrowRight' && !open) {
                    event.preventDefault()
                    toggle(group.key)
                  } else if (event.key === 'ArrowLeft' && open) {
                    event.preventDefault()
                    toggle(group.key)
                  }
                },
              },
              h('span', { className: 'la-tree-twisty' }, h(TreeChevron, { open })),
              h(FolderGlyph, { open }),
              h('span', { className: 'la-tree-group-label' }, group.label),
              h('span', { className: 'la-tree-count' }, String(group.items.length)),
              runningCount > 0
                ? h(
                    'span',
                    { className: 'la-tree-group-run', title: t(`${group.label}有 ${runningCount} 个项目正在运行`) },
                    h('span', { className: 'la-status-dot running' }),
                    t(`${runningCount} 运行中`),
                  )
                : null,
            ),
            open
              ? h(
                  'div',
                  { className: 'la-tree-children', role: 'group' },
                  group.items.map((project) => {
                    const itemStatus = (statuses && statuses[project.id]) || { status: 'idle' }
                    const itemBuild = buildStatuses && buildStatuses[project.id]
                    const dotState =
                      isBuilding(itemBuild) && !isAlive(itemStatus.status) ? 'starting' : statusKey(itemStatus.status)
                    const active = project.id === selectedId
                    return h(
                      'div',
                      {
                        key: project.id,
                        className: `la-tree-row is-project${active ? ' is-active' : ''}`,
                        role: 'treeitem',
                        'aria-selected': active ? 'true' : undefined,
                        'aria-level': 2,
                        'data-tree-project': project.id,
                        'data-tree-name': project.name,
                        tabIndex: active ? 0 : -1,
                        title: t(`${project.name} · ${project.rel || project.dir}（右键更多操作）`),
                        onClick: () => onSelect(project.id),
                        onContextMenu: (event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          if (onContextMenu) onContextMenu(event, project)
                        },
                        onKeyDown: (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onSelect(project.id)
                          }
                        },
                      },
                      h(
                        'span',
                        {
                          className: `la-module-glyph${project.kind === 'springboot' ? ' is-backend' : ' is-frontend'}`,
                          'aria-hidden': 'true',
                        },
                        project.kind === 'springboot' ? 'J' : 'FE',
                      ),
                      h('span', { className: 'la-tree-name' }, project.name),
                      h(
                        'span',
                        { className: 'la-tree-project-meta' },
                        h('span', { className: `la-dot ${dotState}` }),
                        h('span', { className: `la-tree-state st-${dotState}` }, moduleStateText(itemStatus, itemBuild)),
                      ),
                    )
                  }),
                )
              : null,
          )
        }),
        !projects.length ? h('div', { className: 'la-tree-note la-tree-hint' }, t('没有扫描到可启动的项目')) : null,
        projects.length > 0 && groups.length === 0 ? h('div', { className: 'la-tree-note la-tree-hint' }, t('没有匹配的项目')) : null,
      ),
    )
  }


  /* ------------------------------------------------------------------ */
  /* extra dialogs: quick switch / presets / commit detail / git changes  */
  /* ------------------------------------------------------------------ */

  function QuickSwitchModal(props) {
    const { projects, statuses, selectedId, onPick, onClose } = props
    const [query, setQuery] = useState('')
    const [index, setIndex] = useState(0)
    const filtered = useMemo(() => {
      const needle = query.trim().toLowerCase()
      return (projects || [])
        .filter((project) => !needle || `${project.name} ${project.rel || ''} ${project.id}`.toLowerCase().includes(needle))
        .slice(0, 14)
    }, [projects, query])

    useEffect(() => {
      setIndex(0)
    }, [query])

    const onKeyDown = (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setIndex((value) => Math.min(Math.max(0, filtered.length - 1), value + 1))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setIndex((value) => Math.max(0, value - 1))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        const project = filtered[index]
        if (project) {
          onPick(project.id)
          onClose()
        }
      }
    }

    return h(
      Modal,
      { title: t('快速切换项目'), onClose, width: 540 },
      h(
        'div',
        { className: 'la-quick' },
        h(
          'label',
          { className: 'la-quick-search' },
          h(IconSearch, { size: 13 }),
          h('input', {
            autoFocus: true,
            value: query,
            placeholder: t('输入项目名 / 路径，↑↓ 选择，Enter 打开，Esc 关闭…'),
            spellCheck: false,
            onChange: (event) => setQuery(event.currentTarget.value),
            onKeyDown,
          }),
        ),
        h(
          'div',
          { className: 'la-quick-list' },
          filtered.map((project, i) => {
            const st = (statuses && statuses[project.id]) || { status: 'idle' }
            return h(
              'button',
              {
                key: project.id,
                type: 'button',
                className: `la-quick-item${i === index ? ' on' : ''}${project.id === selectedId ? ' active' : ''}`,
                onMouseEnter: () => setIndex(i),
                onClick: () => {
                  onPick(project.id)
                  onClose()
                },
              },
              h('span', { className: `la-status-dot ${statusKey(st.status)}` }),
              h('span', { className: 'la-quick-name' }, project.name),
              h('span', { className: 'la-quick-kind' }, kindLabel(project)),
              h('span', { className: 'la-quick-state' }, moduleStateText(st, null)),
            )
          }),
          filtered.length === 0 ? h('div', { className: 'la-tree-note' }, t('没有匹配的项目')) : null,
        ),
      ),
    )
  }

  function PresetsModal(props) {
    const { projects, presets, onSavePresets, onRun, onClose } = props
    const [editing, setEditing] = useState(null)
    const [draftName, setDraftName] = useState('')
    const [draftIds, setDraftIds] = useState([])

    const startEdit = (preset) => {
      setEditing(preset ? preset.id : 'new')
      setDraftName(preset ? preset.name : '')
      setDraftIds(preset ? [...(preset.projects || [])] : [])
    }
    const toggle = (id) => setDraftIds((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]))
    const saveDraft = () => {
      const name = draftName.trim()
      if (!name || draftIds.length === 0) return
      const id = editing === 'new' ? `preset-${Date.now()}` : editing
      const next = presets.some((preset) => preset.id === id)
        ? presets.map((preset) => (preset.id === id ? { ...preset, name, projects: draftIds } : preset))
        : [...presets, { id, name, projects: draftIds }]
      onSavePresets(next)
      setEditing(null)
    }
    const remove = (id) => onSavePresets(presets.filter((preset) => preset.id !== id))

    let body
    if (editing) {
      const ordered = [...(projects || [])].sort(
        (a, b) => (draftIds.includes(a.id) ? 0 : 1) - (draftIds.includes(b.id) ? 0 : 1),
      )
      body = h(
        'div',
        { className: 'la-preset-editor' },
        h(Field, { label: t('方案名称') }, h(TextInput, { value: draftName, onChange: setDraftName, placeholder: t('例如：联调环境 / 全部后端') })),
        h('div', { className: 'la-field-label' }, t(`包含的项目（已选 ${draftIds.length}，按列表顺序依次启动）`)),
        h(
          'div',
          { className: 'la-preset-projects' },
          ordered.map((project) =>
            h(
              'label',
              { key: project.id, className: `la-preset-project${draftIds.includes(project.id) ? ' on' : ''}` },
              h('input', { type: 'checkbox', checked: draftIds.includes(project.id), onChange: () => toggle(project.id) }),
              h('span', { className: 'la-preset-project-name' }, project.name),
              h('span', { className: 'la-preset-project-kind' }, kindLabel(project)),
            ),
          ),
        ),
      )
    } else {
      body = h(
        'div',
        { className: 'la-presets' },
        presets.length === 0
          ? h('div', { className: 'la-field-hint' }, t('还没有启动方案。点「新建方案」，勾选要一起启动的项目并命名。'))
          : null,
        presets.map((preset) => {
          const names = (preset.projects || []).map((id) => {
            const project = (projects || []).find((item) => item.id === id)
            return project ? project.name : id
          })
          return h(
            'div',
            { key: preset.id, className: 'la-preset-row' },
            h(
              'div',
              { className: 'la-preset-info' },
              h('div', { className: 'la-preset-name' }, preset.name),
              h('div', { className: 'la-preset-projects-list' }, names.join(' → ')),
            ),
            h(
              'div',
              { className: 'la-preset-actions' },
              h('button', { type: 'button', className: 'la-btn primary', onClick: () => onRun(preset, 'start') }, h(IconPlay, { size: 11 }), t('启动')),
              h('button', { type: 'button', className: 'la-btn', onClick: () => onRun(preset, 'stop') }, h(IconStop, { size: 10 }), t('停止')),
              h('button', { type: 'button', className: 'la-btn', onClick: () => startEdit(preset) }, t('编辑')),
              h('button', { type: 'button', className: 'la-btn danger', onClick: () => remove(preset.id) }, t('删除')),
            ),
          )
        }),
      )
    }

    const footer = editing
      ? [
          h('button', { key: 'back', type: 'button', className: 'la-btn', onClick: () => setEditing(null) }, t('返回')),
          h('div', { key: 's', style: { flex: 1 } }),
          h(
            'button',
            { key: 'save', type: 'button', className: 'la-btn primary', disabled: !draftName.trim() || draftIds.length === 0, onClick: saveDraft },
            t('保存方案'),
          ),
        ]
      : [
          h('button', { key: 'new', type: 'button', className: 'la-btn', onClick: () => startEdit(null) }, h(IconPlus, { size: 12 }), t('新建方案')),
          h('div', { key: 's', style: { flex: 1 } }),
          h('button', { key: 'close', type: 'button', className: 'la-btn', onClick: onClose }, t('关闭')),
        ]

    return h(Modal, { title: t('启动方案'), onClose, width: 600, footer }, body)
  }

  function CommitDetailModal(props) {
    const { detail, onClose, onCopy } = props
    const commit = detail.commit || {}
    const files = detail.files || []
    return h(
      Modal,
      {
        title: t('提交详情'),
        onClose,
        width: 620,
        footer: [
          h('div', { key: 's', style: { flex: 1 } }),
          h(
            'button',
            { key: 'copy', type: 'button', className: 'la-btn', onClick: () => onCopy(commit.sha) },
            h(IconCopy, { size: 12 }),
            t('复制 SHA'),
          ),
          h('button', { key: 'close', type: 'button', className: 'la-btn primary', onClick: onClose }, t('关闭')),
        ],
      },
      h(
        'div',
        { className: 'la-commit-detail' },
        h(
          'div',
          { className: 'la-detail-row' },
          h('span', { className: 'la-detail-label' }, 'SHA'),
          h('code', { className: 'la-commit-sha-full' }, commit.sha || ''),
        ),
        h(
          'div',
          { className: 'la-detail-row' },
          h('span', { className: 'la-detail-label' }, t('作者')),
          h('span', null, `${commit.author || '—'}${commit.authorEmail ? ` <${commit.authorEmail}>` : ''}`),
        ),
        h(
          'div',
          { className: 'la-detail-row' },
          h('span', { className: 'la-detail-label' }, t('时间')),
          h('span', null, formatDateFull(commit.date)),
        ),
        h(
          'div',
          { className: 'la-detail-row' },
          h('span', { className: 'la-detail-label' }, t('主题')),
          h('span', { className: 'la-detail-subject' }, commit.subject || t('（无提交信息）')),
        ),
        commit.refs && commit.refs.length > 0
          ? h(
              'div',
              { className: 'la-detail-row' },
              h('span', { className: 'la-detail-label' }, t('引用')),
              h(
                'span',
                { className: 'la-detail-refs' },
                commit.refs.map((ref) => h('span', { key: `${ref.kind}:${ref.name}`, className: `la-ref ${ref.kind}` }, ref.name)),
              ),
            )
          : null,
        commit.parents && commit.parents.length > 0
          ? h(
              'div',
              { className: 'la-detail-row' },
              h('span', { className: 'la-detail-label' }, t('父提交')),
              h('code', null, commit.parents.map((sha) => String(sha).slice(0, 7)).join('  ')),
            )
          : null,
        h('div', { className: 'la-detail-divider' }),
        h(
          'div',
          { className: 'la-field-label' },
          t(`变更文件${detail.loading ? t('（读取中…）') : `（${files.length}）`}`),
        ),
        detail.error ? h('div', { className: 'la-danger' }, detail.error) : null,
        !detail.loading && !detail.error && files.length === 0 ? h('div', { className: 'la-field-hint' }, t('没有文件变更信息')) : null,
        h(
          'div',
          { className: 'la-detail-files' },
          files.map((file, index) =>
            h(
              'div',
              { key: `${file.path}:${index}`, className: 'la-detail-file' },
              h('span', { className: `la-file-status st-${file.status}` }, file.status),
              h('span', { className: 'la-detail-file-path' }, file.path),
            ),
          ),
        ),
      ),
    )
  }

  function ChangesModal(props) {
    const { changes, onClose } = props
    const files = (changes && changes.files) || []
    return h(
      Modal,
      {
        title: t(`工作区改动（${files.length}）`),
        onClose,
        width: 600,
        footer: [
          h('div', { key: 's', style: { flex: 1 } }),
          h('button', { key: 'close', type: 'button', className: 'la-btn primary', onClick: onClose }, t('关闭')),
        ],
      },
      h(
        'div',
        { className: 'la-detail-files' },
        files.length === 0
          ? h('div', { className: 'la-field-hint' }, t('工作区没有未提交的改动'))
          : files.map((file, index) =>
              h(
                'div',
                { key: `${file.path}:${index}`, className: 'la-detail-file' },
                h('span', { className: `la-file-status st-${file.status}` }, file.status),
                h('span', { className: 'la-detail-file-path' }, file.path),
              ),
            ),
      ),
    )
  }


  /* ------------------------------------------------------------------ */
  /* application                                                         */
  /* ------------------------------------------------------------------ */

  function App() {
    const [lang, setLangState] = useState(() => getLanguage())
    const [phase, setPhase] = useState('loading')
    const [error, setError] = useState('')
    const [boot, setBoot] = useState(null)
    const [scan, setScan] = useState(null)
    const [selectedId, setSelectedId] = useState(null)
    const [statuses, setStatuses] = useState({})
    const [buildStatuses, setBuildStatuses] = useState({})
    const [logsByProject, setLogsByProject] = useState({})
    const [buildLogsByProject, setBuildLogsByProject] = useState({})
    const [themeMode, setThemeMode] = useState(() => normalizeThemeMode(readString(PREF.theme, 'darcula')))
    const [systemDark, setSystemDark] = useState(() => Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches))
    const theme = themeMode === 'system' ? (systemDark ? 'darcula' : 'light') : themeMode
    const [uiZoom, setUiZoom] = useState(() => {
      const value = readString(PREF.zoom, 'normal')
      return value === 'small' || value === 'large' ? value : 'normal'
    })
    const [alwaysOnTop, setAlwaysOnTop] = useState(() => readString(PREF.pin, '0') === '1')
    const [miniMode, setMiniMode] = useState(() => readString(PREF.mini, '0') === '1')
    const [recentRoots, setRecentRoots] = useState(() => {
      const list = readJson(PREF.roots, [])
      return Array.isArray(list)
        ? list.filter((item) => typeof item === 'string' && !/^(\/tmp|\/private\/tmp)(\/|$)/.test(item))
        : []
    })
    const [groupNames, setGroupNames] = useState(() => {
      const saved = readJson(PREF.groups, {}) || {}
      return { springboot: saved.springboot || '后端', frontend: saved.frontend || '前端' }
    })
    const [presets, setPresets] = useState(() => {
      const saved = readJson(PREF.presets, [])
      return Array.isArray(saved) ? saved : []
    })
    const [buildHistory, setBuildHistory] = useState(() => {
      const saved = readJson(PREF.history, {})
      return saved && typeof saved === 'object' ? saved : {}
    })
    const [portText, setPortText] = useState('')
    const [portInfo, setPortInfo] = useState(null)
    const [killTarget, setKillTarget] = useState(null)
    const [portBusy, setPortBusy] = useState(false)
    const [consoleTab, setConsoleTab] = useState('run')
    const [filter, setFilter] = useState('')
    const [autoScroll, setAutoScroll] = useState(true)
    const [scanning, setScanning] = useState(false)
    const [busy, setBusy] = useState({})
    const [modal, setModal] = useState(null)
    const [toast, setToast] = useState(null)
    const [gitNonce, setGitNonce] = useState(0)
    const [zipBusy, setZipBusy] = useState({})
    const [gitScope, setGitScope] = useState('all')
    const [gitLimit, setGitLimit] = useState(200)
    const [gitRefresh, setGitRefresh] = useState(0)
    const [gitStatus, setGitStatus] = useState(null)
    const [gitCommits, setGitCommits] = useState([])
    const [gitHasMore, setGitHasMore] = useState(false)
    const [gitLoading, setGitLoading] = useState(false)
    const [gitError, setGitError] = useState('')
    const initialTools = useRef(null)
    if (initialTools.current === null) initialTools.current = readToolState()
    const [tools, setTools] = useState(initialTools.current)
    const [leftWidth, setLeftWidth] = useState(() => {
      const saved = readJson('launchpad-widths:v1', {})
      const value = Number(saved && saved.left)
      return Number.isFinite(value) ? Math.min(600, Math.max(260, value)) : 340
    })
    const [rightWidth, setRightWidth] = useState(() => {
      const saved = readJson('launchpad-widths:v1', {})
      const value = Number(saved && saved.right)
      return Number.isFinite(value) ? Math.min(760, Math.max(300, value)) : 360
    })
    const [leftSplit, setLeftSplit] = useState(() => {
      const saved = readJson(TOOL_SPLITS_KEY, {})
      const value = Number(saved && saved.left)
      return Number.isFinite(value) ? Math.min(0.75, Math.max(0.25, value)) : 0.5
    })
    const [rightSplit, setRightSplit] = useState(() => {
      const saved = readJson(TOOL_SPLITS_KEY, {})
      const value = Number(saved && saved.right)
      return Number.isFinite(value) ? Math.min(0.75, Math.max(0.25, value)) : 0.5
    })
    const [bottomHeight, setBottomHeight] = useState(() => {
      const saved = readString(BOTTOM_HEIGHT_KEY, '')
      const value = Number(saved)
      return saved !== '' && Number.isFinite(value) && value >= 140 ? Math.round(value) : 300
    })
    const [todos, setTodos] = useState([])
    const [rootMenuOpen, setRootMenuOpen] = useState(false)
    const [ctxMenu, setCtxMenu] = useState(null)
    const [portConflict, setPortConflict] = useState(null)
    const [stopAllOpen, setStopAllOpen] = useState(false)
    const [restoreIds, setRestoreIds] = useState(null)
    const [logLevel, setLogLevel] = useState('all')
    const [gitBranches, setGitBranches] = useState([])
    const [gitUser, setGitUser] = useState({ name: '', email: '' })
    const [gitChanges, setGitChanges] = useState({ count: 0, files: [] })
    const [gitOp, setGitOp] = useState('')
    const [gitConfirm, setGitConfirm] = useState(null)
    const [gitOutput, setGitOutput] = useState(null)
    const [commitDetail, setCommitDetail] = useState(null)
    const [changesModal, setChangesModal] = useState(false)
    const [splitId, setSplitId] = useState(null)
    const [splitTab, setSplitTab] = useState('run')
    const [splitFilter, setSplitFilter] = useState('')
    const [splitAutoScroll, setSplitAutoScroll] = useState(true)
    const [splitLevel, setSplitLevel] = useState('all')
    const [themeMenuOpen, setThemeMenuOpen] = useState(false)
    const [uiFont, setUiFont] = useState(() => readString('launchpad-font-ui', ''))
    const [monoFont, setMonoFont] = useState(() => readString('launchpad-font-mono', ''))

    const toastTimer = useRef(null)
    const connRef = useRef({ gen: 0, since: 0 })
    const buildCursor = useRef({ gen: 0, since: 0 })
    const splitConnRef = useRef({ gen: 0, since: 0 })
    const splitBuildCursor = useRef({ gen: 0, since: 0 })
    const viewRootRef = useRef('')
    const projectsRef = useRef([])
    const portSeq = useRef(0)
    const prevStatusRef = useRef(null)
    const prevBuildRef = useRef(null)
    const restartCountsRef = useRef({})
    const restartTimersRef = useRef({})
    const stableTimersRef = useRef({})
    const statusesRef = useRef({})
    const cliHandledRef = useRef(false)
    const restoreCheckedRef = useRef('')

    const notify = useCallback((kind, text) => {
      setToast({ kind, text })
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToast(null), 3600)
    }, [])

    const toggleTool = useCallback((name) => {
      setTools((previous) => {
        if (name === 'project' && previous.projectPinned) return previous
        if (name === 'git' && previous.gitPinned) return previous
        return { ...previous, [name]: !previous[name] }
      })
    }, [])

    const changeLanguage = (next) => {
      if (next !== 'zh' && next !== 'en') return
      setLanguage(next)
      setLangState(next)
    }

    useEffect(() => {
      setLanguage(lang)
      try {
        document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
      } catch {
        // ignore
      }
      try {
        void invoke('set_language', { lang }).catch(() => {})
      } catch {
        // ignore
      }
    }, [lang])

    useEffect(
      () => () => {
        if (toastTimer.current) clearTimeout(toastTimer.current)
      },
      [],
    )

    useEffect(() => {
      const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
      if (!media) return undefined
      const onChange = (event) => setSystemDark(Boolean(event.matches))
      setSystemDark(Boolean(media.matches))
      if (media.addEventListener) media.addEventListener('change', onChange)
      else if (media.addListener) media.addListener(onChange)
      return () => {
        if (media.removeEventListener) media.removeEventListener('change', onChange)
        else if (media.removeListener) media.removeListener(onChange)
      }
    }, [])

    useEffect(() => {
      document.documentElement.dataset.theme = theme
      writeString(PREF.theme, themeMode)
    }, [theme, themeMode])

    useEffect(() => {
      writeString(PREF.zoom, uiZoom)
      invoke('set_zoom', { scale: ZOOM_MAP[uiZoom] || 1 }).catch(() => {})
    }, [uiZoom])

    useEffect(() => {
      writeString(PREF.pin, alwaysOnTop ? '1' : '0')
      invoke('set_always_on_top', { flag: alwaysOnTop }).catch(() => {})
    }, [alwaysOnTop])

    useEffect(() => {
      writeString(PREF.mini, miniMode ? '1' : '0')
    }, [miniMode])

    useEffect(() => {
      writeJson(PREF.presets, presets)
    }, [presets])

    useEffect(() => {
      writeJson(PREF.groups, groupNames)
    }, [groupNames])

    useEffect(() => {
      writeJson(PREF.history, buildHistory)
    }, [buildHistory])

    useEffect(
      () => () => {
        Object.values(restartTimersRef.current).forEach((timer) => clearTimeout(timer))
        Object.values(stableTimersRef.current).forEach((timer) => clearTimeout(timer))
      },
      [],
    )

    useEffect(() => {
      if (!rootMenuOpen) return undefined
      const close = () => setRootMenuOpen(false)
      window.addEventListener('pointerdown', close)
      return () => window.removeEventListener('pointerdown', close)
    }, [rootMenuOpen])

    useEffect(() => {
      if (!ctxMenu) return undefined
      const close = () => setCtxMenu(null)
      window.addEventListener('pointerdown', close)
      window.addEventListener('blur', close)
      const onKey = (event) => {
        if (event.key === 'Escape') close()
      }
      window.addEventListener('keydown', onKey)
      return () => {
        window.removeEventListener('pointerdown', close)
        window.removeEventListener('blur', close)
        window.removeEventListener('keydown', onKey)
      }
    }, [ctxMenu])

    useEffect(() => {
      writeJson(TOOL_STATE_KEY, tools)
    }, [tools])

    useEffect(() => {
      writeJson('launchpad-widths:v1', { left: leftWidth, right: rightWidth })
    }, [leftWidth, rightWidth])

    useEffect(() => {
      writeJson(TOOL_SPLITS_KEY, { left: leftSplit, right: rightSplit })
    }, [leftSplit, rightSplit])

    useEffect(() => {
      try {
        writeString(BOTTOM_HEIGHT_KEY, String(bottomHeight))
      } catch {
        // storage may be unavailable
      }
    }, [bottomHeight])

    useEffect(() => {
      const root = scan && scan.root
      if (!root) return
      writeJson('launchpad-todos:v1:' + root, todos)
    }, [todos, scan && scan.root])

    useEffect(() => {
      if (!themeMenuOpen) return undefined
      const close = () => setThemeMenuOpen(false)
      window.addEventListener('pointerdown', close)
      return () => window.removeEventListener('pointerdown', close)
    }, [themeMenuOpen])

    useEffect(() => {
      writeString('launchpad-font-ui', uiFont)
      const style = document.documentElement.style
      if (uiFont) {
        style.setProperty(
          '--idea-ui',
          `"${uiFont.replace(/"/g, '')}", -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Helvetica Neue', Arial, sans-serif`,
        )
      } else {
        style.removeProperty('--idea-ui')
      }
    }, [uiFont])

    useEffect(() => {
      writeString('launchpad-font-mono', monoFont)
      const style = document.documentElement.style
      if (monoFont) {
        style.setProperty('--idea-mono', `"${monoFont.replace(/"/g, '')}", 'SFMono-Regular', 'SF Mono', Menlo, Consolas, monospace`)
      } else {
        style.removeProperty('--idea-mono')
      }
    }, [monoFont])

    useEffect(() => {
      const onToolKey = (event) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
        const keyMap = { '1': 'project', '2': 'overview', '3': 'todo', '4': 'build', '9': 'git' }
        const tool = keyMap[event.key]
        if (!tool) return
        event.preventDefault()
        toggleTool(tool)
      }
      window.addEventListener('keydown', onToolKey)
      return () => window.removeEventListener('keydown', onToolKey)
    }, [toggleTool])

    const applyScan = useCallback(async (result) => {
      setScan(result)
      const projects = result.projects || []
      if (result.root && !/^(\/tmp|\/private\/tmp)(\/|$)/.test(result.root)) {
        setRecentRoots((previous) => {
          const next = [result.root, ...previous.filter((item) => item !== result.root)].slice(0, 8)
          writeJson(PREF.roots, next)
          return next
        })
      }
      setRootMenuOpen(false)
      setCtxMenu(null)
      let selected = null
      let nextSplit
      if (viewRootRef.current !== result.root) {
        viewRootRef.current = result.root
        nextSplit = null
        const savedTodos = readJson('launchpad-todos:v1:' + result.root, [])
        setTodos(
          Array.isArray(savedTodos)
            ? savedTodos.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string')
            : [],
        )
        const saved = readView(result.root)
        if (saved) {
          if (saved.consoleTab === 'run' || saved.consoleTab === 'build') setConsoleTab(saved.consoleTab)
          if (typeof saved.filter === 'string') setFilter(saved.filter)
          if (typeof saved.autoScroll === 'boolean') setAutoScroll(saved.autoScroll)
          if (saved.gitScope === 'all' || saved.gitScope === 'current') setGitScope(saved.gitScope)
          if (typeof saved.selectedId === 'string' && projects.some((project) => project.id === saved.selectedId)) {
            selected = saved.selectedId
          }
          if (typeof saved.splitId === 'string' && projects.some((project) => project.id === saved.splitId)) {
            nextSplit = saved.splitId
          }
        }
      } else {
        selected = selectedId
      }
      if (!selected || !projects.some((project) => project.id === selected)) {
        selected = projects.length > 0 ? projects[0].id : null
      }
      if (nextSplit !== undefined) setSplitId(nextSplit && nextSplit !== selected ? nextSplit : null)
      setSelectedId(selected)
      setGitNonce((value) => value + 1)
    }, [selectedId])

    const doScan = useCallback(
      async (root) => {
        setScanning(true)
        try {
          const result = await api('scan', root ? { root } : {})
          await applyScan(result)
          setError('')
          setPhase('ready')
        } catch (cause) {
          if (phase === 'ready') notify('error', cause.message || t('扫描失败'))
          else {
            setError(cause.message || t('扫描失败'))
            setPhase('error')
          }
        } finally {
          setScanning(false)
        }
      },
      [applyScan, notify, phase],
    )

    useEffect(() => {
      let cancelled = false
      ;(async () => {
        try {
          const info = await api('bootstrap', {})
          if (cancelled) return
          setBoot(info)
          const result = await api('scan', {})
          if (cancelled) return
          await applyScan(result)
          setPhase('ready')
        } catch (cause) {
          if (cancelled) return
          setError(cause.message || t('读取失败'))
          setPhase('error')
        }
      })()
      return () => {
        cancelled = true
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Poll selected project state + logs（窗口在后台也持续更新状态）；分屏时同时拉取第二个项目的日志。
    useEffect(() => {
      if (!selectedId || phase !== 'ready') return undefined
      let cancelled = false
      let timer = null
      const currentId = selectedId
      const currentSplit = splitId && splitId !== selectedId ? splitId : ''
      connRef.current = { gen: 0, since: 0 }
      buildCursor.current = { gen: 0, since: 0 }
      splitConnRef.current = { gen: 0, since: 0 }
      splitBuildCursor.current = { gen: 0, since: 0 }

      let running = false
      const schedule = (ms) => {
        if (cancelled) return
        if (timer) clearTimeout(timer)
        timer = setTimeout(tick, ms)
      }
      const tick = async () => {
        if (cancelled || running) return
        running = true
        timer = null
        try {
          const state = await api('state', {
            selectedId: currentId,
            since: connRef.current.since,
            gen: connRef.current.gen,
            buildSince: buildCursor.current.since,
            buildGen: buildCursor.current.gen,
            splitId: currentSplit,
            splitSince: splitConnRef.current.since,
            splitGen: splitConnRef.current.gen,
            splitBuildSince: splitBuildCursor.current.since,
            splitBuildGen: splitBuildCursor.current.gen,
          })
          if (cancelled) return
          const nextStatuses = state.statuses || {}
          const nextBuilds = state.buildStatuses || {}
          setStatuses((previous) => (JSON.stringify(previous) === JSON.stringify(nextStatuses) ? previous : nextStatuses))
          setBuildStatuses((previous) => (JSON.stringify(previous) === JSON.stringify(nextBuilds) ? previous : nextBuilds))
          if (state.logs) {
            setLogsByProject((previous) => {
              const current = previous[currentId] || emptyLogs()
              const next = mergeLogsInto(current, state.logs, connRef)
              return next === current ? previous : { ...previous, [currentId]: next }
            })
          }
          if (state.buildLogs) {
            setBuildLogsByProject((previous) => {
              const current = previous[currentId] || emptyLogs()
              const next = mergeLogsInto(current, state.buildLogs, buildCursor)
              return next === current ? previous : { ...previous, [currentId]: next }
            })
          }
          if (currentSplit && state.splitLogs) {
            setLogsByProject((previous) => {
              const current = previous[currentSplit] || emptyLogs()
              const next = mergeLogsInto(current, state.splitLogs, splitConnRef)
              return next === current ? previous : { ...previous, [currentSplit]: next }
            })
          }
          if (currentSplit && state.splitBuildLogs) {
            setBuildLogsByProject((previous) => {
              const current = previous[currentSplit] || emptyLogs()
              const next = mergeLogsInto(current, state.splitBuildLogs, splitBuildCursor)
              return next === current ? previous : { ...previous, [currentSplit]: next }
            })
          }
        } catch {
          // transient: retry next tick
        } finally {
          running = false
          schedule(900)
        }
      }
      const wake = () => {
        if (cancelled) return
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        void tick()
      }
      window.addEventListener('focus', wake)
      document.addEventListener('visibilitychange', wake)
      tick()
      return () => {
        cancelled = true
        if (timer) clearTimeout(timer)
        window.removeEventListener('focus', wake)
        document.removeEventListener('visibilitychange', wake)
      }
    }, [selectedId, splitId, phase])

    // Persist the per-root view (selection, output tab/search, git scope).
    useEffect(() => {
      if (!scan || !scan.root) return
      writeView(scan.root, {
        selectedId,
        splitId,
        consoleTab,
        filter,
        autoScroll,
        gitScope,
      })
    }, [scan, selectedId, splitId, consoleTab, filter, autoScroll, gitScope])

    const act = useCallback(
      async (method, id, options = {}) => {
        if (!id) return false
        const project = projectsRef.current.find((item) => item.id === id)
        const overrides = (project && project.overrides) || {}
        const mode = overrides.mode || (project && project.mode)
        const autoBuild =
          Boolean(project) && project.kind === 'springboot' && mode === 'auto' && (method === 'start' || method === 'restart')
        const currentStatus = statusesRef.current[id] || {}
        const aliveNow = isAlive(currentStatus.status)
        if (!options.internal && ['start', 'stop', 'restart', 'resume', 'pause'].includes(method)) {
          restartCountsRef.current[id] = 0
        }
        // 启动前端口预检查：被占用时先弹窗，让用户决定结束占用还是继续。
        if ((method === 'start' || method === 'restart') && !options.skipPortCheck && !(method === 'restart' && aliveNow)) {
          const knownPort = project && project.suggestedPort
          if (knownPort) {
            try {
              const info = await invoke('port_info', { port: knownPort })
              if (info && info.inUse && !aliveNow) {
                setPortConflict({ id, method, port: knownPort, listeners: info.listeners || [] })
                return false
              }
            } catch {
              // 检查失败时直接交给启动流程
            }
          }
        }
        setBusy((previous) => ({ ...previous, [id]: method }))
        try {
          if (autoBuild) {
            if (method === 'restart') {
              const stopped = await api('stop', { id })
              if (stopped && stopped.state) {
                setStatuses((previous) => ({ ...previous, [id]: { ...(previous[id] || {}), ...stopped.state } }))
              }
            }
            buildCursor.current = { gen: 0, since: 0 }
            setBuildLogsByProject((previous) => ({ ...previous, [id]: emptyLogs() }))
            setConsoleTab('build')
            const built = await api('buildAndWait', { id })
            const build = built && built.build ? built.build : null
            if (build) setBuildStatuses((previous) => ({ ...previous, [id]: build }))
            if (!build || build.status !== 'success') {
              const reason = build && build.hint && build.hint.message ? t('：') + build.hint.message : ''
              notify('error', t('打包失败') + reason)
              return false
            }
            setConsoleTab('run')
            const started = await api('start', { id })
            if (started && started.state) {
              setStatuses((previous) => ({ ...previous, [id]: { ...(previous[id] || {}), ...started.state } }))
            }
            return true
          }
          const result = await api(method, { id })
          if (result && result.state) {
            setStatuses((previous) => ({ ...previous, [id]: { ...(previous[id] || {}), ...result.state } }))
          }
          if (method === 'clearLogs' && result && result.logs) {
            const payload = result.logs
            connRef.current = { gen: payload.gen, since: payload.seq || 0 }
            setLogsByProject((previous) => ({
              ...previous,
              [id]: {
                gen: payload.gen,
                seq: payload.seq || 0,
                total: payload.total || 0,
                more: payload.more === true,
                lines: payload.lines || [],
              },
            }))
          }
          return true
        } catch (cause) {
          notify('error', cause.message || t('操作失败'))
          return false
        } finally {
          setBusy((previous) => {
            const next = { ...previous }
            delete next[id]
            return next
          })
        }
      },
      [notify],
    )

    const buildNow = useCallback(
      async (id) => {
        if (!id) return
        setBusy((previous) => ({ ...previous, [id]: 'build' }))
        try {
          await api('build', { id })
        } catch (cause) {
          notify('error', cause.message || t('打包失败'))
        } finally {
          setBusy((previous) => {
            const next = { ...previous }
            delete next[id]
            return next
          })
        }
      },
      [notify],
    )

    const openDirectory = useCallback(async () => {
      try {
        const picked = await pickDirectory()
        if (picked) await doScan(picked)
      } catch (cause) {
        notify('error', errorText(cause) || t('打开目录失败'))
      }
    }, [doScan, notify])

    const onGitScope = useCallback((scope) => {
      setGitScope(scope)
      setGitLimit(200)
    }, [])
    const onGitRefresh = useCallback(() => {
      setGitRefresh((value) => value + 1)
    }, [])
    const onGitLoadMore = useCallback(() => {
      setGitLimit((value) => Math.min(500, value + 200))
    }, [])

    const projects = (scan && scan.projects) || []
    projectsRef.current = projects
    const selected = projects.find((project) => project.id === selectedId) || null
    statusesRef.current = statuses
    const runningIds = projects.filter((project) => isAlive((statuses[project.id] || {}).status)).map((project) => project.id)
    const backendProjects = projects.filter((project) => project.kind === 'springboot')
    const idleBackendIds = backendProjects.filter((project) => !isAlive((statuses[project.id] || {}).status)).map((project) => project.id)
    const status = (selectedId && statuses[selectedId]) || { status: 'idle', urls: [], lines: 0 }
    const buildStatus = (selectedId && buildStatuses[selectedId]) || { status: 'idle', artifacts: [], hint: null }
    const logs = (selectedId && logsByProject[selectedId]) || emptyLogs()
    const buildLogs = (selectedId && buildLogsByProject[selectedId]) || emptyLogs()

    const gitRepo = selected && selected.gitRepo ? selected.gitRepo : null
    const splitProject = (splitId && projects.find((project) => project.id === splitId)) || null
    const splitStatus = (splitId && statuses[splitId]) || { status: 'idle', urls: [], lines: 0 }
    const splitBuildStatus = (splitId && buildStatuses[splitId]) || { status: 'idle', artifacts: [], hint: null }
    const splitEnabled = Boolean(!miniMode && splitProject && splitId !== selectedId)
    const splitLogs = (splitId && logsByProject[splitId]) || emptyLogs()
    const splitBuildLogs = (splitId && buildLogsByProject[splitId]) || emptyLogs()

    useEffect(() => {
      const project = projects.find((item) => item.id === selectedId)
      if (status.port) setPortText(String(status.port))
      else setPortText(project && project.suggestedPort ? String(project.suggestedPort) : '')
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedId])

    useEffect(() => {
      if (status.port) setPortText(String(status.port))
    }, [status.port])

    const checkPort = useCallback(async () => {
      const port = Number.parseInt(portText, 10)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        setPortInfo(null)
        return
      }
      const seq = ++portSeq.current
      try {
        const info = await invoke('port_info', { port })
        if (seq === portSeq.current) {
          setPortInfo((previous) => (JSON.stringify(previous) === JSON.stringify(info) ? previous : info))
        }
      } catch {
        if (seq === portSeq.current) setPortInfo(null)
      }
    }, [portText])

    useEffect(() => {
      portSeq.current += 1
      if (!portText.trim()) {
        setPortInfo(null)
        return undefined
      }
      setPortInfo(null)
      void checkPort()
      const timer = setInterval(() => {
        void checkPort()
      }, 2500)
      return () => clearInterval(timer)
    }, [portText, checkPort])

    const requestKillPort = () => {
      const port = Number.parseInt(portText, 10)
      if (!Number.isInteger(port) || port < 1 || port > 65535) return
      setKillTarget({ port, listeners: (portInfo && portInfo.listeners) || [] })
    }

    const confirmKillPort = async () => {
      if (!killTarget) return
      setPortBusy(true)
      try {
        const result = await invoke('kill_port', { port: killTarget.port })
        const remaining = (result && result.remaining) || []
        const killed = (result && result.killed) || []
        if (remaining.length > 0) {
          notify('error', t(`已结束 ${killed.length} 个进程，仍有 ${remaining.length} 个占用`))
        } else if (result && result.note) {
          notify('ok', result.note)
        } else {
          notify('ok', t(`已结束占用端口的 ${killed.length} 个进程`))
        }
        setKillTarget(null)
        await checkPort()
      } catch (cause) {
        notify('error', errorText(cause))
      } finally {
        setPortBusy(false)
      }
    }

    // Load the compact Git tree (history graph + branch state) for the repo.
    useEffect(() => {
      if (!gitRepo) {
        setGitStatus(null)
        setGitCommits([])
        setGitHasMore(false)
        setGitLoading(false)
        setGitError('')
        setGitBranches([])
        setGitUser({ name: '', email: '' })
        setGitChanges({ count: 0, files: [] })
        return undefined
      }
      let cancelled = false
      let timer = null
      setGitLoading(true)
      setGitError('')
      setGitCommits([])
      setGitHasMore(false)
      setGitStatus(null)

      const load = async (initial) => {
        try {
          const scope = gitScope === 'current' ? 'current' : 'all'
          const [statusPayload, historyPayload, branchesPayload, changesPayload] = await Promise.all([
            invoke('git_status', { cwd: gitRepo }).catch(() => null),
            invoke('git_history', { cwd: gitRepo, scope, limit: gitLimit }).catch((error) => ({ ok: false, error: errorText(error) })),
            invoke('git_branches', { cwd: gitRepo }).catch(() => null),
            invoke('git_changes', { cwd: gitRepo }).catch(() => null),
          ])
          if (cancelled) return
          if (statusPayload && statusPayload.ok) setGitStatus(statusPayload)
          if (branchesPayload && branchesPayload.ok) {
            setGitBranches(branchesPayload.branches || [])
            setGitUser(branchesPayload.user || { name: '', email: '' })
          }
          if (changesPayload && changesPayload.ok) {
            setGitChanges({ count: changesPayload.count || 0, files: changesPayload.files || [] })
          }
          if (historyPayload && historyPayload.ok) {
            setGitCommits(historyPayload.commits || [])
            setGitHasMore(historyPayload.hasMore === true)
            setGitError('')
          } else if (initial) {
            setGitError((historyPayload && historyPayload.error) || t('读取 Git 历史失败'))
            setGitCommits([])
            setGitHasMore(false)
          }
        } catch (cause) {
          if (!cancelled && initial) {
            setGitError(errorText(cause))
            setGitCommits([])
          }
        } finally {
          if (!cancelled && initial) setGitLoading(false)
        }
      }

      void load(true)
      timer = setInterval(() => {
        void load(false)
      }, 10000)
      return () => {
        cancelled = true
        if (timer) clearInterval(timer)
      }
    }, [gitRepo, gitScope, gitLimit, gitNonce, gitRefresh])

    const revealArtifactOf = async (id, artifact) => {
      try {
        await api('reveal', { id, path: artifact.path })
      } catch (cause) {
        notify('error', cause.message || t('打开失败'))
      }
    }
    const revealArtifact = (artifact) => revealArtifactOf(selectedId, artifact)
    const copyArtifactPath = async (text) => {
      try {
        await copyText(text)
        notify('ok', t('已复制路径'))
      } catch {
        notify('error', t('复制失败'))
      }
    }
    const openPath = async (path) => {
      if (!path) return
      try {
        await invoke('open_path', { path })
      } catch (cause) {
        notify('error', errorText(cause) || t('打开失败'))
      }
    }
    const openProjectDir = async (project) => {
      if (!project || !project.dir) return
      await openPath(project.dir)
    }
    const copyProjectCommand = async (project) => {
      const text = (project && project.command && project.command.preview) || ''
      if (!text) {
        notify('error', t('没有可复制的启动命令'))
        return
      }
      try {
        await copyText(text)
        notify('ok', t('已复制启动命令'))
      } catch {
        notify('error', t('复制失败'))
      }
    }
    const copyCommitSha = useCallback(
      async (sha) => {
        const value = String(sha || '')
        if (!value) return
        try {
          await copyText(value)
          notify('ok', t(`已复制提交 ${value.slice(0, 7)}`))
        } catch {
          notify('error', t('复制失败'))
        }
      },
      [notify],
    )
    const downloadArtifactOf = async (id, artifact) => {
      try {
        const result = await api('saveArtifact', { id, path: artifact.path })
        if (result && result.saved) notify('ok', t(`已保存到 ${result.path}`))
        else notify('ok', t('已取消保存'))
      } catch (cause) {
        notify('error', cause.message || t('保存失败'))
      }
    }
    const downloadArtifact = (artifact) => downloadArtifactOf(selectedId, artifact)
    const zipArtifactOf = async (id, artifact) => {
      setZipBusy((previous) => ({ ...previous, [artifact.path]: true }))
      try {
        const result = await api('zipArtifact', { id, path: artifact.path })
        if (result && result.build) {
          setBuildStatuses((previous) => ({ ...previous, [id]: result.build }))
        }
        notify('ok', t('已生成 zip'))
      } catch (cause) {
        notify('error', cause.message || t('压缩失败'))
      } finally {
        setZipBusy((previous) => {
          const next = { ...previous }
          delete next[artifact.path]
          return next
        })
      }
    }
    const zipArtifactDir = (artifact) => zipArtifactOf(selectedId, artifact)

    const resolvePortConflict = async (kill) => {
      if (!portConflict) return
      const target = portConflict
      setPortConflict(null)
      if (kill) {
        try {
          await invoke('kill_port', { port: target.port })
          notify('ok', t(`已结束端口 ${target.port} 的占用进程`))
        } catch (cause) {
          notify('error', errorText(cause) || t('结束占用失败'))
          return
        }
      }
      void act(target.method, target.id, { skipPortCheck: true })
    }

    const changeProfile = async (project, value) => {
      if (!project) return
      const current = (project.overrides && project.overrides.profiles) || ''
      if (String(value) === String(current)) return
      try {
        const result = await api('saveProject', { id: project.id, patch: { profiles: value } })
        if (result && result.project) {
          setScan((previous) =>
            previous
              ? {
                  ...previous,
                  projects: previous.projects.map((item) => (item.id === project.id ? { ...item, ...result.project } : item)),
                }
              : previous,
          )
        }
        const running = isAlive((statusesRef.current[project.id] || {}).status)
        notify('ok', value ? t(`Profile 已切换为 ${value}${running ? t('，重启后生效') : t('，下次启动生效')}`) : t('已清除 Profile 覆盖'))
      } catch (cause) {
        notify('error', cause.message || t('Profile 保存失败'))
      }
    }

    const startProjects = async (ids, label) => {
      const targets = (ids || []).filter((id) => {
        const project = projectsRef.current.find((item) => item.id === id)
        return project && !isAlive((statusesRef.current[id] || {}).status)
      })
      if (!targets.length) {
        notify('ok', t('没有需要启动的项目'))
        return
      }
      for (const id of targets) {
        setSelectedId(id)
        await act('start', id, { skipPortCheck: true })
      }
      if (label) notify('ok', t(`已启动：${label}`))
    }

    const stopProjects = async (ids) => {
      const targets = (ids || []).filter((id) => isAlive((statusesRef.current[id] || {}).status))
      if (!targets.length) {
        notify('ok', t('没有运行中的项目'))
        return
      }
      await Promise.all(targets.map((id) => act('stop', id)))
    }

    const doCleanOutputs = async (id) => {
      if (!id) return
      setModal(null)
      try {
        const result = await api('cleanOutputs', { id })
        const removed = (result && result.removed) || []
        setBuildStatuses((previous) => ({
          ...previous,
          [id]: { ...(previous[id] || {}), status: 'idle', artifacts: [] },
        }))
        if (removed.length > 0) notify('ok', t(`已清理：${removed.join(t('、'))}`))
        else notify('ok', t('没有可清理的输出目录（dist / target / build）'))
      } catch (cause) {
        notify('error', cause.message || t('清理失败'))
      }
    }

    const copyLogsPayload = async (lines, tab, name) => {
      if (!lines || !lines.length) {
        notify('error', t('当前没有可复制的日志'))
        return
      }
      try {
        await copyText(lines.map((line) => line.t).join('\n'))
        notify('ok', t('已复制当前日志'))
      } catch {
        notify('error', t('复制失败'))
      }
    }
    const exportLogsPayload = async (lines, tab, name) => {
      if (!lines || !lines.length) {
        notify('error', t('当前没有可导出的日志'))
        return
      }
      const tabName = tab === 'build' ? 'build' : 'run'
      try {
        const saved = await invoke('save_text_file', {
          defaultName: `${name || 'launchpad'}-${tabName}.log`,
          content: lines.map((line) => line.t).join('\n'),
        })
        if (saved) notify('ok', t(`日志已导出：${saved}`))
      } catch (cause) {
        notify('error', errorText(cause) || t('导出失败'))
      }
    }

    const exportSettings = async () => {
      try {
        const response = await api('exportConfig', {})
        const saved = await invoke('save_text_file', {
          defaultName: 'launchpad-settings.json',
          content: JSON.stringify((response && response.config) || response, null, 2),
        })
        if (saved) notify('ok', t(`设置已导出：${saved}`))
      } catch (cause) {
        notify('error', errorText(cause) || t('导出失败'))
      }
    }
    const importSettings = async () => {
      try {
        const picked = await invoke('pick_file', { title: t('选择 RunDock 设置文件（JSON）') })
        if (!picked) return
        const text = await invoke('read_text_file', { path: picked })
        const config = JSON.parse(text)
        const result = await api('importConfig', { config })
        notify('ok', t('设置已导入，正在重新扫描'))
        setModal(null)
        const info = await api('bootstrap', {})
        setBoot(info)
        await doScan((result && result.root) || undefined)
      } catch (cause) {
        notify('error', errorText(cause) || t('导入失败'))
      }
    }
    const exportDiagnostics = async () => {
      try {
        const diag = await api('diagnostics', {})
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
        const saved = await invoke('save_text_file', {
          defaultName: `launchpad-diagnostics-${stamp}.json`,
          content: JSON.stringify(diag, null, 2),
        })
        if (saved) notify('ok', t(`诊断包已导出：${saved}`))
      } catch (cause) {
        notify('error', errorText(cause) || t('导出失败'))
      }
    }

    const runGitOp = async (action) => {
      if (!gitRepo) return
      setGitConfirm(null)
      setGitOp(action)
      try {
        const result = await invoke('git_run', { cwd: gitRepo, action })
        const ok = Boolean(result && result.ok)
        setGitOutput({
          title: t(`${action === 'fetch' ? t('获取') : action === 'pull' ? t('拉取') : t('推送')}结果`),
          ok,
          text: (result && result.output) || (ok ? t('完成') : (result && result.error) || t('失败')),
        })
      } catch (cause) {
        setGitOutput({ title: t('Git 操作结果'), ok: false, text: errorText(cause) })
      } finally {
        setGitOp('')
        setGitRefresh((value) => value + 1)
      }
    }
    const performCheckout = async (branch) => {
      if (!gitRepo || !branch) return
      setGitConfirm(null)
      setGitOp('checkout')
      try {
        const result = await invoke('git_checkout', { cwd: gitRepo, branch })
        if (result && result.ok) notify('ok', t(`已切换到分支 ${branch}`))
        else notify('error', (result && result.error) || t('切换分支失败'))
      } catch (cause) {
        notify('error', errorText(cause) || t('切换分支失败'))
      } finally {
        setGitOp('')
        setGitRefresh((value) => value + 1)
      }
    }
    const requestCheckout = (branch) => {
      const current = gitStatus && gitStatus.ok ? gitStatus.branch : ''
      if (!branch || branch === current) return
      if (gitChanges && gitChanges.count > 0) setGitConfirm({ action: 'checkout', branch })
      else void performCheckout(branch)
    }
    const requestGitAction = (action) => {
      if (!gitRepo) return
      if (action === 'fetch') {
        void runGitOp('fetch')
        return
      }
      setGitConfirm({ action })
    }
    const showCommitDetail = async (commit) => {
      if (!gitRepo || !commit) return
      setCommitDetail({ commit, loading: true, files: [], error: '' })
      try {
        const result = await invoke('git_show', { cwd: gitRepo, sha: commit.sha })
        if (result && result.ok) setCommitDetail({ commit, loading: false, files: result.files || [], error: '' })
        else setCommitDetail({ commit, loading: false, files: [], error: (result && result.error) || t('读取提交详情失败') })
      } catch (cause) {
        setCommitDetail({ commit, loading: false, files: [], error: errorText(cause) || t('读取提交详情失败') })
      }
    }

    const findProject = (query) => {
      const needle = String(query || '').trim().toLowerCase()
      if (!needle) return null
      const list = projectsRef.current || []
      return (
        list.find((project) => String(project.id).toLowerCase() === needle) ||
        list.find((project) => String(project.name || '').toLowerCase() === needle) ||
        list.find((project) => String(project.name || '').toLowerCase().includes(needle)) ||
        null
      )
    }

    const runNamedAction = useCallback(
      async (action, query) => {
        const key = String(action || '').toLowerCase()
        if (key === 'mini') {
          setMiniMode((value) => !value)
          return true
        }
        if (key === 'show' || key === 'open') {
          if (!query) return true
          const project = findProject(query)
          if (project) {
            setSelectedId(project.id)
            return true
          }
          notify('error', t(`找不到项目：${query}`))
          return false
        }
        const project = findProject(query)
        if (!project) {
          notify('error', t(`找不到项目：${query}`))
          return false
        }
        setSelectedId(project.id)
        if (['start', 'stop', 'restart', 'resume', 'pause'].includes(key)) {
          await act(key, project.id, { skipPortCheck: true })
          return true
        }
        if (key === 'build') {
          await buildNow(project.id)
          return true
        }
        notify('error', t(`不支持的操作：${action}`))
        return false
      },
      [act, buildNow, notify],
    )

    // 全局快捷键（⌘K 快速切换、⌘F 日志搜索、⌘, 设置、⌘↩ 启动、⌘. 停止、⌘B 打包）
    useEffect(() => {
      const onKey = (event) => {
        const mod = event.metaKey || event.ctrlKey
        if (!mod) return
        const target = event.target
        const tag = target && target.tagName
        const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target && target.isContentEditable)
        if (event.key === 'k') {
          event.preventDefault()
          setModal({ type: 'quick' })
          return
        }
        if (event.key === 'f') {
          const input = document.querySelector('.la-output-search input')
          if (input) {
            event.preventDefault()
            input.focus()
            if (input.select) input.select()
          }
          return
        }
        if (event.key === ',') {
          event.preventDefault()
          setModal({ type: 'settings' })
          return
        }
        if (!selectedId) return
        if (editing && ['Enter', '.', 'b', 'B'].includes(event.key)) return
        if (event.key === 'Enter') {
          event.preventDefault()
          void act('start', selectedId)
        } else if (event.key === '.') {
          event.preventDefault()
          void act('stop', selectedId)
        } else if (event.key.toLowerCase() === 'b') {
          event.preventDefault()
          void buildNow(selectedId)
        }
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [selectedId, act, buildNow])

    // 状态变化 -> 系统通知 / 崩溃自动重启 / 构建历史
    useEffect(() => {
      const prevStatuses = prevStatusRef.current
      const prevBuilds = prevBuildRef.current
      prevStatusRef.current = statuses
      prevBuildRef.current = buildStatuses
      if (!prevStatuses) return
      const list = projectsRef.current || []
      const projectOf = (id) => list.find((project) => project.id === id)
      const notifyNative = (title, body) => {
        invoke('notify', { title, body }).catch(() => {})
      }
      for (const [id, current] of Object.entries(statuses)) {
        if (!current) continue
        const previous = prevStatuses[id]
        const curState = statusKey(current.status)
        const prevState = statusKey(previous && previous.status)
        if (curState === prevState) continue
        const project = projectOf(id)
        const name = (project && project.name) || id
        if (curState === 'running' && prevState !== 'running') {
          notifyNative(t('启动成功'), t(`${name}${current.port ? t(` · 端口 ${current.port}`) : ''}`))
          if (stableTimersRef.current[id]) clearTimeout(stableTimersRef.current[id])
          stableTimersRef.current[id] = setTimeout(() => {
            restartCountsRef.current[id] = 0
          }, 60000)
        } else if (curState === 'crashed' || (curState === 'exited' && current.exitCode && current.exitCode !== 0)) {
          const detail = current.exitCode != null ? t(`退出码 ${current.exitCode}`) : current.error || t('进程异常退出')
          notifyNative(curState === 'crashed' ? t('启动失败') : t('进程退出'), `${name} · ${detail}`)
          const limit = Number(project && project.overrides && project.overrides.autoRestart) || 0
          const used = restartCountsRef.current[id] || 0
          if (limit > 0 && used < limit && !restartTimersRef.current[id]) {
            restartCountsRef.current[id] = used + 1
            notifyNative(t('自动重启'), t(`${name} 将在 3 秒后自动重启（${used + 1}/${limit}）`))
            restartTimersRef.current[id] = setTimeout(() => {
              delete restartTimersRef.current[id]
              void act('start', id, { internal: true, skipPortCheck: true })
            }, 3000)
          }
        }
      }
      for (const [id, current] of Object.entries(buildStatuses)) {
        if (!current) continue
        const previous = prevBuilds && prevBuilds[id]
        const curState = statusKey(current.status)
        const prevState = statusKey(previous && previous.status)
        if (curState === prevState) continue
        const wasBuilding = prevState === 'building' || prevState === 'cancelling'
        if (wasBuilding && (curState === 'success' || curState === 'failed' || curState === 'cancelled')) {
          const project = projectOf(id)
          const name = (project && project.name) || id
          const duration =
            current.uptime || (current.startedAt && current.finishedAt ? current.finishedAt - current.startedAt : 0)
          setBuildHistory((previousHistory) => ({
            ...previousHistory,
            [id]: [
              { status: curState, at: Date.now(), duration, artifacts: (current.artifacts || []).length },
              ...((previousHistory && previousHistory[id]) || []),
            ].slice(0, 10),
          }))
          if (curState === 'success') notifyNative(t('打包成功'), `${name}${duration ? ' · ' + formatDuration(duration) : ''}`)
          else if (curState === 'failed') notifyNative(t('打包失败'), `${name}${current.hint && current.hint.message ? ' · ' + current.hint.message : ''}`)
        }
      }
    }, [statuses, buildStatuses, act])

    // 上次退出时仍在运行的项目 -> 询问恢复
    useEffect(() => {
      if (phase !== 'ready' || !scan || !scan.root) return
      if (restoreCheckedRef.current === scan.root) return
      restoreCheckedRef.current = scan.root
      const saved = readJson(PREF.lastRunning + scan.root, [])
      if (!Array.isArray(saved) || saved.length === 0) return
      const valid = saved.filter((id) => (projectsRef.current || []).some((project) => project.id === id))
      if (valid.length > 0) setRestoreIds(valid)
    }, [phase, scan && scan.root])

    // 记录当前运行中的项目，供下次启动恢复
    useEffect(() => {
      if (phase !== 'ready' || !scan || !scan.root) return
      const ids = Object.keys(statuses).filter(
        (id) => isAlive((statuses[id] || {}).status) && (projectsRef.current || []).some((project) => project.id === id),
      )
      writeJson(PREF.lastRunning + scan.root, ids)
    }, [statuses, phase, scan && scan.root])

    // CLI 参数（open -a RunDock --args --start <项目>）
    useEffect(() => {
      if (phase !== 'ready' || !scan || cliHandledRef.current) return
      cliHandledRef.current = true
      ;(async () => {
        try {
          const args = await invoke('cli_args')
          if (!Array.isArray(args) || args.length === 0) return
          let index = 0
          let pendingRoot = ''
          while (index < args.length) {
            const raw = String(args[index] || '')
            if (!raw) {
              index += 1
              continue
            }
            if (raw === '--mini' || raw === 'mini') {
              setMiniMode(true)
              index += 1
              continue
            }
            if (raw === '--root' && args[index + 1]) {
              pendingRoot = String(args[index + 1])
              index += 2
              continue
            }
            let action = ''
            let name = ''
            if (raw.startsWith('rundock://') || raw.startsWith('launchpad://')) {
              try {
                const url = new URL(raw)
                action = url.hostname.toLowerCase()
                name = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
              } catch {
                action = ''
              }
              index += 1
            } else if (raw.startsWith('--')) {
              action = raw.slice(2).toLowerCase()
              const next = String(args[index + 1] || '')
              name = next && !next.startsWith('--') ? next : ''
              index += name ? 2 : 1
            } else {
              action = raw.toLowerCase()
              const next = String(args[index + 1] || '')
              name = next && !next.startsWith('--') ? next : ''
              index += name ? 2 : 1
            }
            if (action === 'root' && name) {
              pendingRoot = name
              continue
            }
            if (action) await runNamedAction(action, name)
          }
          if (pendingRoot) await doScan(pendingRoot)
        } catch {
          // ignore CLI errors
        }
      })()
    }, [phase, scan && scan.root])

    // launchpad:// deep link（由 Rust RunEvent::Opened 写入，轮询取出）
    useEffect(() => {
      if (phase !== 'ready') return undefined
      let cancelled = false
      const check = async () => {
        try {
          const url = await invoke('take_launch_url')
          if (cancelled || !url) return
          try {
            const parsed = new URL(url)
            const action = parsed.hostname.toLowerCase()
            const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
            await runNamedAction(action, name)
          } catch {
            // ignore malformed url
          }
        } catch {
          // ignore
        }
      }
      const timer = setInterval(check, 1200)
      check()
      return () => {
        cancelled = true
        clearInterval(timer)
      }
    }, [phase, runNamedAction])


    const startResize = (side, event) => {
      if (!event || (event.button != null && event.button !== 0)) return
      event.preventDefault()
      const startX = event.clientX
      const startWidth = side === 'left' ? leftWidth : rightWidth
      const move = (moveEvent) => {
        const delta = moveEvent.clientX - startX
        if (side === 'left') {
          const other = tools.todo || tools.build ? rightWidth : 0
          const max = Math.max(260, Math.min(600, window.innerWidth - 360 - other - 54))
          setLeftWidth(Math.max(240, Math.min(max, startWidth + delta)))
        } else {
          const other = tools.project || tools.overview ? leftWidth : 0
          const max = Math.max(300, Math.min(760, window.innerWidth - 360 - other - 54))
          setRightWidth(Math.max(300, Math.min(max, startWidth - delta)))
        }
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        document.body.classList.remove('is-resizing')
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      document.body.classList.add('is-resizing')
    }
    const resetWidth = (side) => {
      if (side === 'left') setLeftWidth(340)
      else setRightWidth(360)
    }

    const clampSplit = (value) => Math.min(0.75, Math.max(0.25, Math.round(value * 100) / 100))
    const startColumnResize = (side, event) => {
      if (!event || (event.button != null && event.button !== 0)) return
      event.preventDefault()
      const column = event.currentTarget && event.currentTarget.closest ? event.currentTarget.closest('.la-col') : null
      if (!column) return
      const rect = column.getBoundingClientRect()
      const setter = side === 'left' ? setLeftSplit : setRightSplit
      const move = (moveEvent) => {
        if (!rect.height) return
        setter(clampSplit((moveEvent.clientY - rect.top) / rect.height))
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        document.body.classList.remove('is-resizing-rows')
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      document.body.classList.add('is-resizing-rows')
    }
    const nudgeColumn = (side, event) => {
      const key = event.key
      if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Home') return
      event.preventDefault()
      const setter = side === 'left' ? setLeftSplit : setRightSplit
      if (key === 'Home') {
        setter(0.5)
        return
      }
      const current = side === 'left' ? leftSplit : rightSplit
      setter(clampSplit(current + (key === 'ArrowDown' ? 0.04 : -0.04)))
    }
    const startBottomResize = (event) => {
      if (!event || (event.button != null && event.button !== 0)) return
      event.preventDefault()
      const dock = document.querySelector('.la-bottom-dock')
      const startY = event.clientY
      const startHeight = dock ? dock.getBoundingClientRect().height : bottomHeight
      const maxHeight = Math.max(180, window.innerHeight - 320)
      const move = (moveEvent) => {
        const next = startHeight - (moveEvent.clientY - startY)
        setBottomHeight(Math.round(Math.max(140, Math.min(maxHeight, next))))
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        document.body.classList.remove('is-resizing-rows')
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      document.body.classList.add('is-resizing-rows')
    }
    const nudgeBottom = (event) => {
      const key = event.key
      if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Home') return
      event.preventDefault()
      if (key === 'Home') {
        setBottomHeight(300)
        return
      }
      const maxHeight = Math.max(180, window.innerHeight - 320)
      setBottomHeight((value) => Math.round(Math.max(140, Math.min(maxHeight, value + (key === 'ArrowUp' ? 24 : -24)))))
    }
    const selectPrimary = (id) => {
      if (!id) return
      if (splitId && splitId !== selectedId && id === splitId) {
        const previous = selectedId
        setSelectedId(id)
        setSplitId(previous)
      } else {
        setSelectedId(id)
      }
    }
    const chooseSplitProject = (id) => {
      if (!id) return
      if (id === selectedId && splitId && splitId !== selectedId) {
        const previous = splitId
        setSelectedId(previous)
        setSplitId(id)
      } else {
        setSplitId(id)
      }
    }
    const toggleSplit = () => {
      if (splitId) {
        setSplitId(null)
        return
      }
      const others = (projectsRef.current || []).filter((project) => project.id !== selectedId)
      if (!others.length) {
        notify('error', t('至少需要两个项目才能分屏'))
        return
      }
      const current = (projectsRef.current || []).find((project) => project.id === selectedId)
      const counterpart = others.find((project) => project.kind !== (current && current.kind)) || others[0]
      setSplitId(counterpart.id)
    }

    useEffect(() => {
      if (!splitId) return
      const list = projectsRef.current || []
      if (!list.some((project) => project.id === splitId)) {
        setSplitId(null)
        return
      }
      if (splitId === selectedId) {
        const others = list.filter((project) => project.id !== selectedId)
        if (!others.length) {
          setSplitId(null)
          return
        }
        const current = list.find((project) => project.id === selectedId)
        const counterpart = others.find((project) => project.kind !== (current && current.kind)) || others[0]
        setSplitId(counterpart.id)
      }
    }, [projects, selectedId, splitId])

    const modalProject = modal && modal.type === 'project' ? projects.find((project) => project.id === modal.id) : null

    if (phase === 'loading') {
      return h(
        'div',
        { className: 'la-app' },
        h('div', { className: 'la-center' }, h('div', { className: 'la-skel' }, h(IconTerminal, { size: 18 }), t('正在读取项目模块…'))),
      )
    }

    if (phase === 'error') {
      return h(
        'div',
        { className: 'la-app' },
        h(
          'div',
          { className: 'la-center' },
          h(
            'div',
            { className: 'la-empty' },
            h('div', { className: 'la-empty-mark' }, h(IconTerminal, { size: 24 })),
            h('div', { className: 'la-empty-title' }, t(`读取失败：${error}`)),
            h('button', { type: 'button', className: 'la-btn primary', onClick: () => void doScan() }, t('重试')),
          ),
        ),
      )
    }

    let center
    if (projects.length === 0) {
      center = h(
        'main',
        { className: 'la-center' },
        h(
          'div',
          { className: 'la-empty' },
          h('div', { className: 'la-empty-mark' }, h(IconTerminal, { size: 24 })),
          h('div', { className: 'la-empty-title' }, t('没有扫描到可启动的项目')),
          h(
            'p',
            null,
            t('RunDock 会扫描目录里的 Spring Boot 启动类（@SpringBootApplication）和带 dev / serve 脚本的前端项目。项目在别的目录时，换个目录再扫。'),
          ),
          h(
            'div',
            { className: 'la-empty-actions' },
            h('button', { type: 'button', className: 'la-btn primary', onClick: openDirectory }, h(IconFolder, { size: 13 }), t('打开项目目录')),
            h('button', { type: 'button', className: 'la-btn', onClick: () => void doScan() }, h(IconRefresh, { size: 13 }), t('重新扫描')),
            h('button', { type: 'button', className: 'la-btn', onClick: () => setModal({ type: 'settings' }) }, t('设置扫描目录')),
          ),
          scan && scan.root ? h('div', { className: 'la-empty-path' }, scan.root) : null,
        ),
      )
    } else if (splitEnabled && selected && splitProject) {
      const primaryPane = h(
        'div',
        { className: 'la-split-pane' },
        h(SplitStrip, {
          paneLabel: t('主屏'),
          project: selected,
          status,
          buildStatus,
          busyAction: busy[selected.id] || '',
          onAct: act,
          onBuild: buildNow,
          onConfigure: (id) => setModal({ type: 'project', id }),
          onClose: toggleSplit,
        }),
        h(OutputPanel, {
          status,
          buildStatus,
          logs,
          buildLogs,
          tab: consoleTab,
          onTab: setConsoleTab,
          filter,
          onFilter: setFilter,
          autoScroll,
          onAutoScroll: setAutoScroll,
          onClear: () => void act('clearLogs', selected.id),
          onReveal: revealArtifact,
          onCopy: copyArtifactPath,
          onDownload: downloadArtifact,
          onZip: zipArtifactDir,
          zipBusy,
          onOpenArtifact: (path) => void openPath(path),
          onCopyLogs: (lines, tab) => void copyLogsPayload(lines, tab, selected.name),
          onExportLogs: (lines, tab) => void exportLogsPayload(lines, tab, selected.name),
          project: selected,
          lastBuild: (buildHistory[selected.id] && buildHistory[selected.id][0]) || null,
          onStart: () => {
            setConsoleTab('run')
            void act('start', selected.id)
          },
          onBuild: () => {
            setConsoleTab('build')
            void buildNow(selected.id)
          },
          onOpenDir: () => void openProjectDir(selected),
          onCopyCommand: () => void copyProjectCommand(selected),
          emptyCompact: true,
          levelFilter: logLevel,
          onLevelFilter: setLogLevel,
        }),
      )
      const secondaryPane = h(
        'div',
        { className: 'la-split-pane' },
        h(SplitStrip, {
          paneLabel: t('分屏'),
          project: splitProject,
          status: splitStatus,
          buildStatus: splitBuildStatus,
          busyAction: busy[splitProject.id] || '',
          onAct: act,
          onBuild: buildNow,
          onConfigure: (id) => setModal({ type: 'project', id }),
          onClose: toggleSplit,
          projects,
          splitId,
          onPickSplit: chooseSplitProject,
        }),
        h(OutputPanel, {
          status: splitStatus,
          buildStatus: splitBuildStatus,
          logs: splitLogs,
          buildLogs: splitBuildLogs,
          tab: splitTab,
          onTab: setSplitTab,
          filter: splitFilter,
          onFilter: setSplitFilter,
          autoScroll: splitAutoScroll,
          onAutoScroll: setSplitAutoScroll,
          onClear: () => void act('clearLogs', splitProject.id),
          onReveal: (artifact) => void revealArtifactOf(splitProject.id, artifact),
          onCopy: copyArtifactPath,
          onDownload: (artifact) => void downloadArtifactOf(splitProject.id, artifact),
          onZip: (artifact) => void zipArtifactOf(splitProject.id, artifact),
          zipBusy,
          onOpenArtifact: (path) => void openPath(path),
          onCopyLogs: (lines, tab) => void copyLogsPayload(lines, tab, splitProject.name),
          onExportLogs: (lines, tab) => void exportLogsPayload(lines, tab, splitProject.name),
          project: splitProject,
          lastBuild: (buildHistory[splitProject.id] && buildHistory[splitProject.id][0]) || null,
          onStart: () => {
            setSplitTab('run')
            void act('start', splitProject.id)
          },
          onBuild: () => {
            setSplitTab('build')
            void buildNow(splitProject.id)
          },
          onOpenDir: () => void openProjectDir(splitProject),
          onCopyCommand: () => void copyProjectCommand(splitProject),
          emptyCompact: true,
          levelFilter: splitLevel,
          onLevelFilter: setSplitLevel,
        }),
      )
      center = h('main', { className: 'la-center la-split-main' }, h('div', { className: 'la-split' }, primaryPane, secondaryPane))
    } else {
      center = h(
        'main',
        { className: 'la-center' },
        selected
          ? h(ProjectStrip, {
              project: selected,
              status,
              buildStatus,
              portText,
              onPortText: setPortText,
              portInfo,
              onRefreshPort: () => void checkPort(),
              onKillPort: requestKillPort,
              busyAction: busy[selected.id] || '',
              onAct: act,
              onBuild: buildNow,
              onConfigure: (id) => setModal({ type: 'project', id }),
              onOpenDir: () => void openProjectDir(selected),
              onCopyCommand: () => void copyProjectCommand(selected),
              profileValue: (selected.overrides && selected.overrides.profiles) || '',
              onProfileChange: (value) => void changeProfile(selected, value),
              lastBuild: (buildHistory[selected.id] && buildHistory[selected.id][0]) || null,
              onCleanOutputs: () => setModal({ type: 'clean', id: selected.id }),
            })
          : null,
        selected
          ? h(OutputPanel, {
              status,
              buildStatus,
              logs,
              buildLogs,
              tab: consoleTab,
              onTab: setConsoleTab,
              filter,
              onFilter: setFilter,
              autoScroll,
              onAutoScroll: setAutoScroll,
              onClear: () => void act('clearLogs', selected.id),
              onReveal: revealArtifact,
              onCopy: copyArtifactPath,
              onDownload: downloadArtifact,
              onZip: zipArtifactDir,
              zipBusy,
              onOpenArtifact: (path) => void openPath(path),
              onCopyLogs: (lines, tab) => void copyLogsPayload(lines, tab, selected.name),
              onExportLogs: (lines, tab) => void exportLogsPayload(lines, tab, selected.name),
              project: selected,
              lastBuild: (buildHistory[selected.id] && buildHistory[selected.id][0]) || null,
              onStart: () => {
                setConsoleTab('run')
                void act('start', selected.id)
              },
              onBuild: () => {
                setConsoleTab('build')
                void buildNow(selected.id)
              },
              onOpenDir: () => void openProjectDir(selected),
              onCopyCommand: () => void copyProjectCommand(selected),
              levelFilter: logLevel,
              onLevelFilter: setLogLevel,
            })
          : null,
      )
    }

    const runningCount = projects.filter((project) => isAlive((statuses[project.id] || {}).status)).length
    const anyRunning = runningCount > 0
    const gitBranch = gitStatus && gitStatus.ok ? gitStatus.branch : ''
    const statusNow = statusKey(status.status)
    const statusBar = h(
      'footer',
      { className: 'la-statusbar' },
      h(
        'span',
        { className: 'la-status-left', title: (scan && scan.root) || '' },
        h(IconFolder, { size: 12 }),
        t('根目录 '),
        (scan && scan.root) || '—',
      ),
      h('span', { className: 'la-status-spacer' }),
      projects.length > 0
        ? h('span', { className: 'la-status-item' }, h(IconTerminal, { size: 12 }), t(`${projects.length} 个项目`))
        : null,
      selected
        ? h(
            'span',
            { className: 'la-status-item' },
            h('span', { className: `la-status-dot ${statusNow}` }),
            `${selected.name} ${statusLabel(statusNow)}`,
          )
        : null,
      gitRepo
        ? h('span', { className: 'la-status-item' }, h(IconBranch, { size: 12 }), `Git ${gitBranch || repoName(gitRepo)}`)
        : null,
    )

    const backendCount = projects.filter((project) => project.kind === 'springboot').length
    const frontendCount = projects.length - backendCount
    const openTodoCount = todos.filter((item) => !item.done).length
    const totalBuilds = Object.values(buildHistory || {}).reduce(
      (count, list) => count + (Array.isArray(list) ? list.length : 0),
      0,
    )
    const displayGroupNames = {
      springboot: localizeGroupName(groupNames.springboot, '后端'),
      frontend: localizeGroupName(groupNames.frontend, '前端'),
    }
    const toggleProjectPin = () => setTools((previous) => ({ ...previous, projectPinned: !previous.projectPinned }))
    const toggleGitPin = () => setTools((previous) => ({ ...previous, gitPinned: !previous.gitPinned }))
    const addTodo = (text, projectId) => {
      const value = String(text || '').trim()
      if (!value) return
      setTodos((previous) =>
        [
          {
            id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            text: value,
            done: false,
            at: Date.now(),
            projectId: projectId || '',
          },
          ...previous,
        ].slice(0, 400),
      )
    }
    const toggleTodo = (id) =>
      setTodos((previous) => previous.map((item) => (item.id === id ? { ...item, done: !item.done } : item)))
    const removeTodo = (id) => setTodos((previous) => previous.filter((item) => item.id !== id))

    const railBtn = (tool, label, iconNode, count, extraDot) => {
      const open = Boolean(tools[tool])
      const pinned = tool === 'project' ? tools.projectPinned : tool === 'git' ? tools.gitPinned : false
      const titles = {
        project: [t('关闭项目窗口 (⌘1)'), t('打开项目窗口 (⌘1)')],
        overview: [t('关闭工作区概览窗口 (⌘2)'), t('打开工作区概览窗口 (⌘2)')],
        todo: [t('关闭 TODO 窗口 (⌘3)'), t('打开 TODO 窗口 (⌘3)')],
        build: [t('关闭构建窗口 (⌘4)'), t('打开构建窗口 (⌘4)')],
      }
      const pair = titles[tool] || [t('关闭工具窗口'), t('打开工具窗口')]
      return h(
        'button',
        {
          type: 'button',
          className: `la-rail-btn${open ? ' is-open' : ''}`,
          'data-tool': tool,
          title: pinned ? t(`${label} 窗口已固定（点击图钉解锁）`) : open ? pair[0] : pair[1],
          'aria-label': open ? t(`关闭${label}窗口`) : t(`打开${label}窗口`),
          'aria-expanded': open ? 'true' : 'false',
          'aria-pressed': pinned ? 'true' : 'false',
          onClick: () => toggleTool(tool),
        },
        iconNode,
        h('span', { className: 'la-rail-label' }, label),
        count > 0 ? h('span', { className: 'la-rail-count' }, String(count)) : null,
        extraDot ? h('span', { className: 'la-rail-dot', title: t('有项目正在运行') }) : null,
      )
    }

    const leftCol =
      tools.project || tools.overview
        ? h(
            'div',
            { className: 'la-col la-left-col' },
            [
              tools.project
                ? h(
                    'section',
                    {
                      key: 'project',
                      className: 'la-tool-pane la-pane-project',
                      style: { flexGrow: tools.overview ? leftSplit : 1 },
                    },
                    h(PaneHeader, {
                      icon: h(IconFolder, { size: 13 }),
                      title: t('项目'),
                      count: projects.length,
                      pinned: tools.projectPinned,
                      onTogglePin: toggleProjectPin,
                      pinTitle: t('固定项目窗口（固定后不可关闭）'),
                      unpinTitle: t('取消固定项目窗口'),
                      onClose: () => toggleTool('project'),
                      closeDisabled: tools.projectPinned,
                      closeTitle: t('关闭项目窗口 (⌘1)'),
                    }),
                    h(ProjectTree, {
                      root: (scan && scan.root) || '',
                      projects,
                      statuses,
                      buildStatuses,
                      selectedId,
                      onSelect: selectPrimary,
                      groupNames: displayGroupNames,
                      onContextMenu: (event, project) => {
                        selectPrimary(project.id)
                        setCtxMenu({ x: event.clientX, y: event.clientY, projectId: project.id })
                      },
                    }),
                  )
                : null,
              tools.project && tools.overview
                ? h(
                    'div',
                    {
                      key: 'left-pane-resizer',
                      className: 'la-pane-resizer',
                      role: 'separator',
                      'aria-orientation': 'horizontal',
                      'aria-label': t('调整左侧项目 / 概览的上下比例'),
                      tabIndex: 0,
                      title: t('拖动调整项目 / 概览上下比例，双击恢复默认'),
                      onPointerDown: (event) => startColumnResize('left', event),
                      onDoubleClick: () => setLeftSplit(0.5),
                      onKeyDown: (event) => nudgeColumn('left', event),
                    },
                    h('span', { className: 'la-pane-resizer-grip' }),
                  )
                : null,
              tools.overview
                ? h(
                    'section',
                    {
                      key: 'overview',
                      className: 'la-tool-pane la-pane-overview',
                      style: { flexGrow: tools.project ? 1 - leftSplit : 1 },
                    },
                    h(PaneHeader, {
                      icon: h(IconList, { size: 13 }),
                      title: t('工作区概览'),
                      meta: t(`${backendCount} 后端 · ${frontendCount} 前端`),
                      onClose: () => toggleTool('overview'),
                      closeTitle: t('关闭工作区概览窗口 (⌘2)'),
                    }),
                    h(SideDock, {
                      embedded: true,
                      projects,
                      statuses,
                      buildStatuses,
                      buildHistory,
                      selectedId,
                      backendCount,
                      frontendCount,
                      onSelect: selectPrimary,
                      onStop: (id) => void act('stop', id),
                      onStopAll: () => setStopAllOpen(true),
                      onOpenUrl: (url) => openExternal(url),
                      onOpenBuildTab: (id) => {
                        selectPrimary(id)
                        setConsoleTab('build')
                      },
                      onStartBackend: () => void startProjects(idleBackendIds, t('全部后端')),
                      idleBackendCount: idleBackendIds.length,
                      onOpenPresets: () => setModal({ type: 'presets' }),
                    }),
                  )
                : null,
            ],
          )
        : null

    const rightCol =
      tools.todo || tools.build
        ? h(
            'div',
            { className: 'la-col la-right-col' },
            [
              tools.todo
                ? h(
                    'section',
                    {
                      key: 'todo',
                      className: 'la-tool-pane la-pane-todo',
                      style: { flexGrow: tools.build ? rightSplit : 1 },
                    },
                    h(PaneHeader, {
                      icon: h(IconCheck, { size: 13 }),
                      title: 'TODO',
                      count: openTodoCount,
                      meta: t(`共 ${todos.length} 项`),
                      onClose: () => toggleTool('todo'),
                      closeTitle: t('关闭 TODO 窗口 (⌘3)'),
                    }),
                    h(TodoPanel, {
                      todos,
                      projects,
                      onAdd: addTodo,
                      onToggle: toggleTodo,
                      onRemove: removeTodo,
                      onSelectProject: (id) => selectPrimary(id),
                    }),
                  )
                : null,
              tools.todo && tools.build
                ? h(
                    'div',
                    {
                      key: 'right-pane-resizer',
                      className: 'la-pane-resizer',
                      role: 'separator',
                      'aria-orientation': 'horizontal',
                      'aria-label': t('调整右侧 TODO / 构建的上下比例'),
                      tabIndex: 0,
                      title: t('拖动调整 TODO / 构建上下比例，双击恢复默认'),
                      onPointerDown: (event) => startColumnResize('right', event),
                      onDoubleClick: () => setRightSplit(0.5),
                      onKeyDown: (event) => nudgeColumn('right', event),
                    },
                    h('span', { className: 'la-pane-resizer-grip' }),
                  )
                : null,
              tools.build
                ? h(
                    'section',
                    {
                      key: 'build',
                      className: 'la-tool-pane la-pane-build',
                      style: { flexGrow: tools.todo ? 1 - rightSplit : 1 },
                    },
                    h(PaneHeader, {
                      icon: h(IconPackage, { size: 13 }),
                      title: t('构建'),
                      count: totalBuilds,
                      onClose: () => toggleTool('build'),
                      closeTitle: t('关闭构建窗口 (⌘4)'),
                    }),
                    h(BuildHistoryPanel, {
                      projects,
                      buildStatuses,
                      buildHistory,
                      selectedId,
                      onOpenBuild: (id) => {
                        selectPrimary(id)
                        setConsoleTab('build')
                      },
                    }),
                  )
                : null,
            ],
          )
        : null

    const bodyEl = h(
      'div',
      { className: 'la-body' },
      miniMode
        ? React.cloneElement(center, { key: 'center' })
        : [
            h(
              'aside',
              { key: 'rail-left', className: 'la-rail la-rail-left' },
              h('div', { key: 'top', className: 'la-rail-top' }, railBtn('project', t('项目'), h(IconFolder, { size: 15 }), projects.length, false)),
              h('div', { key: 'spacer', className: 'la-rail-spacer' }),
              h('div', { key: 'bottom', className: 'la-rail-bottom' }, railBtn('overview', t('概览'), h(IconList, { size: 15 }), runningCount, anyRunning)),
            ),
            leftCol ? React.cloneElement(leftCol, { key: 'left-col' }) : null,
            leftCol
              ? h('div', {
                  key: 'left-resizer',
                  className: 'la-resizer',
                  title: t('拖动调整左侧工具窗口宽度，双击恢复默认'),
                  onPointerDown: (event) => startResize('left', event),
                  onDoubleClick: () => resetWidth('left'),
                })
              : null,
            React.cloneElement(center, { key: 'center' }),
            rightCol
              ? h('div', {
                  key: 'right-resizer',
                  className: 'la-resizer',
                  title: t('拖动调整右侧工具窗口宽度，双击恢复默认'),
                  onPointerDown: (event) => startResize('right', event),
                  onDoubleClick: () => resetWidth('right'),
                })
              : null,
            rightCol ? React.cloneElement(rightCol, { key: 'right-col' }) : null,
            h(
              'aside',
              { key: 'rail-right', className: 'la-rail la-rail-right' },
              h('div', { key: 'top', className: 'la-rail-top' }, railBtn('todo', 'TODO', h(IconCheck, { size: 15 }), openTodoCount, false)),
              h('div', { key: 'spacer', className: 'la-rail-spacer' }),
              h('div', { key: 'bottom', className: 'la-rail-bottom' }, railBtn('build', t('构建'), h(IconPackage, { size: 15 }), totalBuilds, false)),
            ),
          ],
    )

    const bottomArea = !miniMode
      ? h(
          'div',
          { className: 'la-bottom-area' },
          tools.git
            ? h(
                'div',
                {
                  key: 'bottom-resizer',
                  className: 'la-bottom-resizer',
                  role: 'separator',
                  'aria-orientation': 'horizontal',
                  'aria-label': t('调整底部 Git 窗口高度（拖动、方向键微调，双击恢复默认）'),
                  tabIndex: 0,
                  title: t('拖动调整 Git 窗口高度，双击恢复默认'),
                  onPointerDown: startBottomResize,
                  onDoubleClick: () => setBottomHeight(300),
                  onKeyDown: nudgeBottom,
                },
                h('span', { className: 'la-bottom-resizer-grip' }),
              )
            : null,
          tools.git
            ? h(
                'section',
                { key: 'bottom-dock', className: 'la-bottom-dock', style: { height: `${bottomHeight}px` } },
                h(GitPanel, {
                  dockedBottom: true,
                  gitRepo,
                  gitReady: true,
                  gitStatus,
                  gitCommits,
                  gitHasMore,
                  gitLoading,
                  gitError,
                  gitScope,
                  onScope: onGitScope,
                  onRefresh: onGitRefresh,
                  gitLimit,
                  onLoadMore: onGitLoadMore,
                  gitBranches,
                  gitUser,
                  gitChanges,
                  onCheckout: requestCheckout,
                  onGitAction: requestGitAction,
                  onShowChanges: () => setChangesModal(true),
                  onShowCommit: showCommitDetail,
                  gitOp,
                  pinned: tools.gitPinned,
                  onTogglePin: toggleGitPin,
                  onClose: () => toggleTool('git'),
                  lang,
                }),
              )
            : null,
          h(
            'div',
            { key: 'bottom-bar', className: 'la-bottom-bar' },
            h(
              'button',
              {
                type: 'button',
                className: `la-bottom-tool${tools.git ? ' is-active' : ''}`,
                'data-tool': 'git',
                title: tools.gitPinned
                  ? t('Git 窗口已固定（点击图钉解锁）')
                  : tools.git
                    ? t('收起底部 Git 窗口 (⌘9)')
                    : t('在底部横向打开 Git 树 (⌘9)'),
                'aria-expanded': tools.git ? 'true' : 'false',
                onClick: () => toggleTool('git'),
              },
              h(IconBranch, { size: 13 }),
              t('Git 树'),
              gitCommits.length > 0 ? h('span', { className: 'la-bottom-count' }, String(gitCommits.length)) : null,
              gitBranch ? h('span', { className: 'la-bottom-branch' }, gitBranch) : null,
            ),
            h('div', { key: 'spacer', className: 'la-bottom-spacer' }),
            h(
              'span',
              { key: 'hint', className: 'la-bottom-hint' },
              tools.git
                ? gitChanges.count > 0
                  ? t(`${gitChanges.count} 处改动`)
                  : gitRepo
                    ? repoName(gitRepo)
                    : t('Git 窗口')
                : gitRepo
                  ? t('点击「Git 树」在下方横向展开')
                  : '',
            ),
          ),
        )
      : null

    return h(
      'div',
      {
        className: `la-app${miniMode ? ' is-mini' : ''}`,
        style: { '--la-side-w': `${leftWidth}px`, '--la-git-w': `${rightWidth}px` },
      },
      h(
        'header',
        { className: 'la-topbar' },
        h('div', { className: 'la-brand', 'data-tauri-drag-region': '' }, h(IconTerminal, { size: 16 }), 'RunDock'),
        miniMode
          ? h(
              'div',
              { className: 'la-main-tools' },
              h(
                'button',
                { type: 'button', className: 'la-tool-btn', title: t('退出迷你日志模式'), onClick: () => setMiniMode(false) },
                h(IconMini, { size: 14 }),
                t('退出迷你'),
              ),
            )
          : h(
              'div',
              { className: 'la-main-tools' },
              h(
                'button',
                { type: 'button', className: 'la-tool-btn', title: t('打开项目目录…'), onClick: openDirectory },
                h(IconFolder, { size: 14 }),
                t('打开目录'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'la-tool-btn',
                  title: t('重新扫描项目'),
                  'data-busy': scanning ? 'true' : undefined,
                  disabled: scanning,
                  onClick: () => void doScan(),
                },
                h(IconRefresh, { size: 14 }),
                scanning ? t('扫描中…') : t('重新扫描'),
              ),
              h('span', { className: 'la-tool-sep', 'aria-hidden': 'true' }),
              h('span', { className: 'la-tool-sep', 'aria-hidden': 'true' }),
              h(
                'button',
                { type: 'button', className: 'la-tool-btn', title: t('启动方案：按预设顺序启动/停止一组项目'), onClick: () => setModal({ type: 'presets' }) },
                h(IconList, { size: 14 }),
                t('启动方案'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: `la-tool-btn${splitEnabled ? ' is-active' : ''}`,
                  title: t('分屏查看两个项目输出（如前后端一起）'),
                  onClick: toggleSplit,
                },
                h(IconSplit, { size: 14 }),
                splitEnabled ? t('退出分屏') : t('分屏'),
              ),
              h('span', { className: 'la-tool-sep', 'aria-hidden': 'true' }),
              backendProjects.length > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'la-tool-btn',
                      title: t('启动所有未运行的后端项目'),
                      disabled: idleBackendIds.length === 0,
                      onClick: () => void startProjects(idleBackendIds, t('全部后端')),
                    },
                    h(IconPlay, { size: 12 }),
                    idleBackendIds.length > 0 ? t(`启动后端 (${idleBackendIds.length})`) : t('后端已启动'),
                  )
                : null,
              runningIds.length > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'la-tool-btn la-stop-all-btn',
                      title: t('停止所有正在运行的项目'),
                      onClick: () => setStopAllOpen(true),
                    },
                    h(IconStop, { size: 11 }),
                    t(`全部停止 (${runningIds.length})`),
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'la-tool-btn',
                  'data-action': 'settings',
                  title: t('RunDock 设置 (⌘,)'),
                  onClick: () => setModal({ type: 'settings' }),
                },
                h(IconSliders, { size: 14 }),
                t('设置'),
              ),
            ),
        h('div', { className: 'la-topbar-drag', 'data-tauri-drag-region': '' }),
        !miniMode && scan && scan.root
          ? h(
              'div',
              { className: 'la-root-wrap', onPointerDown: (event) => event.stopPropagation() },
              h(
                'button',
                {
                  type: 'button',
                  className: 'la-topbar-root',
                  title: t(`当前扫描根目录：${scan.root}（点击切换最近工作区）`),
                  onClick: (event) => {
                    event.stopPropagation()
                    setRootMenuOpen((value) => !value)
                  },
                },
                h(IconFolder, { size: 12 }),
                scan.root || '—',
                h(IconChevronDown, { size: 11 }),
              ),
              rootMenuOpen
                ? h(
                    'div',
                    { className: 'la-root-menu', role: 'menu', onPointerDown: (event) => event.stopPropagation() },
                    h('div', { className: 'la-root-menu-head' }, t('最近工作区')),
                    recentRoots.length === 0
                      ? h('div', { className: 'la-root-empty' }, t('还没有最近工作区'))
                      : recentRoots.map((item) =>
                          h(
                            'button',
                            {
                              key: item,
                              type: 'button',
                              className: `la-root-item${item === scan.root ? ' on' : ''}`,
                              title: item,
                              onClick: () => {
                                setRootMenuOpen(false)
                                if (item !== scan.root) void doScan(item)
                              },
                            },
                            h(IconFolder, { size: 12 }),
                            h('span', { className: 'la-root-item-path' }, item),
                            item === scan.root ? h(IconCheck, { size: 12 }) : null,
                          ),
                        ),
                    h('div', { className: 'la-root-sep' }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'la-root-item',
                        onClick: () => {
                          setRootMenuOpen(false)
                          void openDirectory()
                        },
                      },
                      h(IconFolder, { size: 12 }),
                      h('span', { className: 'la-root-item-path' }, t('选择其他目录…')),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'la-root-item',
                        onClick: () => {
                          setRootMenuOpen(false)
                          void openPath(scan.root)
                        },
                      },
                      h(IconFolder, { size: 12 }),
                      h('span', { className: 'la-root-item-path' }, t('在 Finder 打开根目录')),
                    ),
                  )
                : null,
            )
          : null,
        h(
          'div',
          { className: 'la-topbar-actions' },
          h(
            'div',
            { className: 'la-lang-switch', role: 'group', 'aria-label': t('切换界面语言') },
            h(
              'button',
              {
                type: 'button',
                className: `la-lang-opt${lang === 'zh' ? ' on' : ''}`,
                'data-lang': 'zh',
                title: t('界面语言'),
                'aria-pressed': lang === 'zh' ? 'true' : 'false',
                onClick: () => changeLanguage('zh'),
              },
              '中',
            ),
            h(
              'button',
              {
                type: 'button',
                className: `la-lang-opt${lang === 'en' ? ' on' : ''}`,
                'data-lang': 'en',
                title: 'English',
                'aria-pressed': lang === 'en' ? 'true' : 'false',
                onClick: () => changeLanguage('en'),
              },
              'EN',
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              className: `la-iconbtn la-pin-btn${alwaysOnTop ? ' is-on' : ''}`,
              title: alwaysOnTop ? t('取消窗口置顶') : t('窗口置顶'),
              'aria-label': t('窗口置顶'),
              'aria-pressed': alwaysOnTop ? 'true' : 'false',
              onClick: () => setAlwaysOnTop((value) => !value),
            },
            h(IconPin, { size: 14 }),
          ),
          h(
            'button',
            {
              type: 'button',
              className: `la-iconbtn la-mini-btn${miniMode ? ' is-on' : ''}`,
              title: miniMode ? t('退出迷你日志模式') : t('迷你日志模式（只显示当前项目输出）'),
              'aria-label': t('迷你日志模式'),
              'aria-pressed': miniMode ? 'true' : 'false',
              onClick: () => setMiniMode((value) => !value),
            },
            h(IconMini, { size: 14 }),
          ),
          h(
            'div',
            { className: 'la-theme-wrap', onPointerDown: (event) => event.stopPropagation() },
            h(
              'button',
              {
                type: 'button',
                className: 'la-iconbtn la-theme-btn',
                title: t(`主题：${themeLabelOf(themeMode)}（点击选择）`),
                'aria-label': t('切换主题'),
                onClick: () => setThemeMenuOpen((value) => !value),
              },
              themeMode === 'system' ? h(IconMonitor, { size: 14 }) : theme === 'light' ? h(IconMoon, { size: 14 }) : h(IconSun, { size: 14 }),
              themeMode === 'system' ? t('跟随系统') : themeLabelOf(themeMode).split(' ')[0],
            ),
            themeMenuOpen
              ? h(
                  'div',
                  { className: 'la-theme-menu', role: 'menu' },
                  h('div', { className: 'la-theme-head' }, t('主题')),
                  THEME_OPTIONS.map((option) =>
                    h(
                      'button',
                      {
                        key: option.id,
                        type: 'button',
                        className: `la-theme-item${themeMode === option.id ? ' on' : ''}`,
                        'data-theme-id': option.id,
                        onClick: () => {
                          setThemeMode(option.id)
                          setThemeMenuOpen(false)
                        },
                      },
                      h('span', { className: 'la-theme-swatch', 'aria-hidden': 'true' }, option.swatch.map((color) => h('i', { key: color, style: { background: color } }))),
                      h('span', { className: 'la-theme-text' }, h('span', { className: 'la-theme-name' }, t(option.label)), h('span', { className: 'la-theme-hint' }, t(option.hint))),
                      themeMode === option.id ? h(IconCheck, { size: 12 }) : null,
                    ),
                  ),
                )
              : null,
          ),
        ),
      ),
      bodyEl,
      bottomArea,
      statusBar,
      killTarget
        ? h(
            Modal,
            {
              title: t(`结束端口占用 · ${killTarget.port}`),
              onClose: () => {
                if (!portBusy) setKillTarget(null)
              },
              width: 460,
              footer: [
                h('div', { key: 's', style: { flex: 1 } }),
                h(
                  'button',
                  { key: 'cancel', type: 'button', className: 'la-btn', disabled: portBusy, onClick: () => setKillTarget(null) },
                  t('取消'),
                ),
                h(
                  'button',
                  { key: 'kill', type: 'button', className: 'la-btn danger', disabled: portBusy, onClick: () => void confirmKillPort() },
                  portBusy ? t('正在结束…') : t('结束进程'),
                ),
              ],
            },
            h(
              'div',
              { className: 'la-kill-text' },
              t('端口 '),
              h('b', null, String(killTarget.port)),
              t(' 正在被以下进程监听，结束会立即中断该服务：'),
            ),
            h(
              'div',
              { className: 'la-kill-list' },
              killTarget.listeners.length === 0
                ? h('div', { className: 'la-field-hint' }, t('没有定位到监听进程，仍可尝试结束占用。'))
                : killTarget.listeners.map((listener, index) =>
                    h(
                      'div',
                      { className: 'la-kill-item', key: `${listener.pid}:${index}` },
                      h('span', { className: 'la-kill-pid' }, `PID ${listener.pid}`),
                      h('span', { className: 'la-kill-cmd' }, listener.command || t('未知进程')),
                    ),
                  ),
            ),
            h('div', { className: 'la-field-hint' }, t('会先发送 SIGTERM，等待 1.6 秒仍未退出再发送 SIGKILL。')),
          )
        : null,
      modal && modal.type === 'settings'
        ? h(SettingsModal, {
            boot: boot || { settings: {}, root: '' },
            root: (scan && scan.root) || (boot && boot.root) || '',
            uiZoom,
            onUiZoom: setUiZoom,
            uiFont,
            monoFont,
            onUiFont: setUiFont,
            onMonoFont: setMonoFont,
            groupNames: displayGroupNames,
            lang,
            onLanguage: changeLanguage,
            onGroupName: (key, value) => setGroupNames((previous) => ({ ...previous, [key]: value })),
            onExportConfig: exportSettings,
            onImportConfig: importSettings,
            onExportDiagnostics: exportDiagnostics,
            onClose: () => setModal(null),
            onSaved: (settings, root) => {
              setBoot((previous) => (previous ? { ...previous, settings, root: root || previous.root } : previous))
              setModal(null)
              void doScan(root || undefined)
            },
          })
        : null,
      modal && modal.type === 'project' && modalProject
        ? h(ProjectModal, {
            key: modalProject.id,
            project: modalProject,
            onClose: () => setModal(null),
            onSaved: (project) => {
              setScan((previous) =>
                previous
                  ? {
                      ...previous,
                      projects: previous.projects.map((item) => (item.id === project.id ? { ...item, ...project } : item)),
                    }
                  : previous,
              )
              setModal(null)
              const running = isAlive(statuses[project.id] && statuses[project.id].status)
              notify('ok', running ? t('已保存，点「重启」后生效') : t('项目设置已保存'))
            },
          })
        : null,
      stopAllOpen
        ? h(
            Modal,
            {
              title: t(`停止所有运行中的项目（${runningIds.length}）`),
              onClose: () => setStopAllOpen(false),
              width: 480,
              footer: [
                h('div', { key: 's', style: { flex: 1 } }),
                h('button', { key: 'cancel', type: 'button', className: 'la-btn', onClick: () => setStopAllOpen(false) }, t('取消')),
                h(
                  'button',
                  {
                    key: 'ok',
                    type: 'button',
                    className: 'la-btn danger',
                    onClick: () => {
                      setStopAllOpen(false)
                      void stopProjects(runningIds)
                    },
                  },
                  t('全部停止'),
                ),
              ],
            },
            h('div', { className: 'la-kill-text' }, t('将停止以下项目：')),
            h(
              'div',
              { className: 'la-kill-list' },
              runningIds.map((id) => {
                const project = projects.find((item) => item.id === id) || { name: id }
                return h('div', { key: id, className: 'la-kill-item' }, h('span', { className: 'la-kill-cmd' }, project.name))
              }),
            ),
          )
        : null,
      portConflict
        ? h(
            Modal,
            {
              title: t(`端口 ${portConflict.port} 已被占用`),
              onClose: () => setPortConflict(null),
              width: 500,
              footer: [
                h('div', { key: 's', style: { flex: 1 } }),
                h('button', { key: 'cancel', type: 'button', className: 'la-btn', onClick: () => setPortConflict(null) }, t('取消')),
                h(
                  'button',
                  {
                    key: 'force',
                    type: 'button',
                    className: 'la-btn',
                    onClick: () => {
                      const target = portConflict
                      setPortConflict(null)
                      void act(target.method, target.id, { skipPortCheck: true })
                    },
                  },
                  t('仍然启动'),
                ),
                h('button', { key: 'kill', type: 'button', className: 'la-btn primary', onClick: () => void resolvePortConflict(true) }, t('结束占用并启动')),
              ],
            },
            h('div', { className: 'la-kill-text' }, t('项目准备启动，但端口 '), h('b', null, String(portConflict.port)), t(' 已被下面的进程占用：')),
            h(
              'div',
              { className: 'la-kill-list' },
              (portConflict.listeners || []).length === 0
                ? h('div', { className: 'la-field-hint' }, t('没有定位到监听进程，仍可结束占用后启动。'))
                : portConflict.listeners.map((listener, index) =>
                    h(
                      'div',
                      { key: `${listener.pid}:${index}`, className: 'la-kill-item' },
                      h('span', { className: 'la-kill-pid' }, `PID ${listener.pid}`),
                      h('span', { className: 'la-kill-cmd' }, listener.command || t('未知进程')),
                    ),
                  ),
            ),
            h('div', { className: 'la-field-hint' }, t('结束占用会先发送 SIGTERM，1.6 秒仍未退出再发送 SIGKILL。')),
          )
        : null,
      restoreIds && restoreIds.length > 0
        ? h(
            Modal,
            {
              title: t('恢复上次运行的项目'),
              onClose: () => setRestoreIds(null),
              width: 460,
              footer: [
                h(
                  'button',
                  {
                    key: 'no',
                    type: 'button',
                    className: 'la-btn la-restore-dismiss',
                    onClick: () => {
                      setRestoreIds(null)
                      writeJson(PREF.lastRunning + ((scan && scan.root) || ''), [])
                    },
                  },
                  t('不恢复'),
                ),
                h('div', { key: 's', style: { flex: 1 } }),
                h(
                  'button',
                  {
                    key: 'yes',
                    type: 'button',
                    className: 'la-btn primary',
                    onClick: () => {
                      const ids = restoreIds
                      setRestoreIds(null)
                      void startProjects(ids, t('上次运行的项目'))
                    },
                  },
                  t('恢复启动'),
                ),
              ],
            },
            h('div', { className: 'la-kill-text' }, t('上次退出时以下项目仍在运行：')),
            h(
              'div',
              { className: 'la-kill-list' },
              restoreIds.map((id) => {
                const project = projects.find((item) => item.id === id)
                return h('div', { key: id, className: 'la-kill-item' }, h('span', { className: 'la-kill-cmd' }, (project && project.name) || id))
              }),
            ),
          )
        : null,
      modal && modal.type === 'clean'
        ? (() => {
            const project = projects.find((item) => item.id === modal.id)
            if (!project) return null
            return h(
              Modal,
              {
                title: t(`清理产物 · ${project.name}`),
                onClose: () => setModal(null),
                width: 480,
                footer: [
                  h('div', { key: 's', style: { flex: 1 } }),
                  h('button', { key: 'cancel', type: 'button', className: 'la-btn', onClick: () => setModal(null) }, t('取消')),
                  h('button', { key: 'ok', type: 'button', className: 'la-btn danger', onClick: () => void doCleanOutputs(project.id) }, t('确认清理')),
                ],
              },
              h('div', { className: 'la-kill-text' }, t(`将删除 ${project.dir} 下的 `), h('b', null, t('dist、target、build')), t(' 目录（如果存在），不可恢复。')),
              h('div', { className: 'la-field-hint' }, t('只删除项目根目录下的这三个输出目录，不会动源码。若项目或构建正在运行，请先停止。')),
            )
          })()
        : null,
      modal && modal.type === 'presets'
        ? h(PresetsModal, {
            projects,
            presets,
            onSavePresets: (next) => setPresets(next),
            onRun: (preset, mode) => {
              const ids = (preset.projects || []).filter((id) => projects.some((project) => project.id === id))
              setModal(null)
              if (mode === 'stop') void stopProjects(ids)
              else void startProjects(ids, preset.name)
            },
            onClose: () => setModal(null),
          })
        : null,
      modal && modal.type === 'quick'
        ? h(QuickSwitchModal, {
            projects,
            statuses,
            selectedId,
            onPick: (id) => selectPrimary(id),
            onClose: () => setModal(null),
          })
        : null,
      gitConfirm
        ? (() => {
            const action = gitConfirm.action
            const title = action === 'checkout' ? t('切换分支') : action === 'pull' ? t('拉取远端更新') : t('推送本地提交')
            const message =
              action === 'checkout'
                ? t(`当前工作区有 ${gitChanges.count} 处未提交改动，仍要切换到分支「${gitConfirm.branch}」吗？若改动会冲突，Git 会拒绝切换。`)
                : action === 'pull'
                  ? t(`将对当前分支执行 git pull --ff-only${gitChanges.count > 0 ? t('（工作区有未提交改动，可能会失败）') : ''}。继续？`)
                  : t('将把当前分支推送到远端（git push）。继续？')
            return h(
              Modal,
              {
                title,
                onClose: () => setGitConfirm(null),
                width: 480,
                footer: [
                  h('div', { key: 's', style: { flex: 1 } }),
                  h('button', { key: 'cancel', type: 'button', className: 'la-btn', onClick: () => setGitConfirm(null) }, t('取消')),
                  h(
                    'button',
                    {
                      key: 'ok',
                      type: 'button',
                      className: 'la-btn primary',
                      onClick: () => {
                        if (action === 'checkout') void performCheckout(gitConfirm.branch)
                        else void runGitOp(action)
                      },
                    },
                    action === 'checkout' ? t('确认切换') : action === 'pull' ? t('确认拉取') : t('确认推送'),
                  ),
                ],
              },
              h('div', { className: 'la-kill-text' }, message),
            )
          })()
        : null,
      gitOutput
        ? h(
            Modal,
            {
              title: gitOutput.title || t('Git 输出'),
              onClose: () => setGitOutput(null),
              width: 600,
              footer: [
                gitOutput.text
                  ? h(
                      'button',
                      {
                        key: 'copy',
                        type: 'button',
                        className: 'la-btn',
                        onClick: () => {
                          void copyText(gitOutput.text)
                            .then(() => notify('ok', t('已复制输出')))
                            .catch(() => {})
                        },
                      },
                      h(IconCopy, { size: 11 }),
                      t('复制输出'),
                    )
                  : null,
                h('div', { key: 's', style: { flex: 1 } }),
                h('button', { key: 'close', type: 'button', className: 'la-btn primary', onClick: () => setGitOutput(null) }, t('关闭')),
              ],
            },
            h('div', { className: `la-git-output ${gitOutput.ok ? 'ok' : 'bad'}` }, gitOutput.text || (gitOutput.ok ? t('完成') : t('失败'))),
          )
        : null,
      commitDetail
        ? h(CommitDetailModal, {
            detail: commitDetail,
            onClose: () => setCommitDetail(null),
            onCopy: (sha) => void copyCommitSha(sha),
          })
        : null,
      changesModal ? h(ChangesModal, { changes: gitChanges, onClose: () => setChangesModal(false) }) : null,
      ctxMenu
        ? (() => {
            const project = projects.find((item) => item.id === ctxMenu.projectId)
            if (!project) return null
            const st = statuses[project.id] || { status: 'idle' }
            const alive = isAlive(st.status)
            const menuWidth = 200
            const left = Math.max(4, Math.min(ctxMenu.x, (window.innerWidth || 1280) - menuWidth - 8))
            const top = Math.max(4, Math.min(ctxMenu.y, (window.innerHeight || 800) - 300))
            const run = (fn) => (event) => {
              event.stopPropagation()
              setCtxMenu(null)
              fn()
            }
            return h(
              'div',
              {
                className: 'la-context-menu',
                role: 'menu',
                style: { left, top },
                onPointerDown: (event) => event.stopPropagation(),
              },
              h('div', { className: 'la-context-title', title: project.dir }, project.name),
              !alive
                ? h('button', { type: 'button', className: 'la-context-item', onClick: run(() => void act('start', project.id)) }, h(IconPlay, { size: 11 }), t('启动'))
                : null,
              alive
                ? h('button', { type: 'button', className: 'la-context-item', onClick: run(() => void act('pause', project.id)) }, h(IconPause, { size: 11 }), t('暂停'))
                : null,
              alive
                ? h('button', { type: 'button', className: 'la-context-item', onClick: run(() => void act('restart', project.id)) }, h(IconRestart, { size: 11 }), t('重启'))
                : null,
              alive
                ? h('button', { type: 'button', className: 'la-context-item danger', onClick: run(() => void act('stop', project.id)) }, h(IconStop, { size: 10 }), t('停止'))
                : null,
              h('button', { type: 'button', className: 'la-context-item', onClick: run(() => void buildNow(project.id)) }, h(IconPackage, { size: 11 }), t('打包')),
              h('button', { type: 'button', className: 'la-context-item', onClick: run(() => setModal({ type: 'project', id: project.id })) }, h(IconSliders, { size: 11 }), t('项目设置')),
              h('div', { className: 'la-context-sep' }),
              h('button', { type: 'button', className: 'la-context-item', onClick: run(() => void openProjectDir(project)) }, h(IconFolder, { size: 11 }), t('打开目录')),
              h(
                'button',
                {
                  type: 'button',
                  className: 'la-context-item',
                  onClick: run(() => {
                    copyText(project.dir)
                      .then(() => notify('ok', t('已复制路径')))
                      .catch(() => notify('error', t('复制失败')))
                  }),
                },
                h(IconCopy, { size: 11 }),
                t('复制路径'),
              ),
              h('button', { type: 'button', className: 'la-context-item', onClick: run(() => void copyProjectCommand(project)) }, h(IconCopy, { size: 11 }), t('复制启动命令')),
            )
          })()
        : null,

      toast ? h('div', { className: `la-toast${toast.kind === 'error' ? ' error' : ''}`, role: 'status' }, toast.text) : null,
    )
  }

  function mergeLogsInto(previous, payload, cursorRef) {
    if (!payload) return previous
    if (payload.gen !== cursorRef.current.gen) {
      cursorRef.current = { gen: payload.gen, since: payload.seq || 0 }
      return {
        gen: payload.gen,
        seq: payload.seq || 0,
        total: payload.total || 0,
        more: payload.more === true,
        lines: payload.lines || [],
      }
    }
    cursorRef.current.since = payload.seq || cursorRef.current.since
    const incoming = payload.lines || []
    if (incoming.length > 0) {
      const next = previous.lines.concat(incoming)
      return {
        gen: payload.gen,
        seq: payload.seq,
        total: payload.total,
        more: payload.more === true,
        lines: next.length > 6000 ? next.slice(next.length - 6000) : next,
      }
    }
    if (payload.total !== undefined && previous.total !== payload.total) {
      return { ...previous, total: payload.total }
    }
    return previous
  }

  /* ------------------------------------------------------------------ */
  /* hover tooltip（悬浮即显示按钮/控件名称，替代慢速原生 title）          */
  /* ------------------------------------------------------------------ */

  function installHoverTooltip() {
    if (window.__launchpadTooltipInstalled) return
    window.__launchpadTooltipInstalled = true
    let tip = null
    let activeEl = null
    let pending = null
    let timer = null
    let savedTitle = null

    const ensureTip = () => {
      if (tip && document.body && document.body.contains(tip)) return tip
      tip = document.createElement('div')
      tip.className = 'la-tooltip'
      tip.setAttribute('role', 'tooltip')
      tip.setAttribute('aria-hidden', 'true')
      document.body.appendChild(tip)
      return tip
    }

    const readTipText = (el) => {
      if (!el || el.nodeType !== 1) return ''
      const explicit = el.getAttribute('data-tip')
      if (explicit) return explicit.trim()
      const title = el.getAttribute('title')
      if (title) return title.trim()
      const label = el.getAttribute('aria-label')
      if (label) {
        const visible = (el.textContent || '').replace(/\s+/g, ' ').trim()
        if (!visible) return label.trim()
      }
      return ''
    }

    const findTarget = (node) => {
      if (!node) return null
      const el = node.nodeType === 1 ? node : node.parentElement
      if (!el || !el.closest) return null
      const hit = el.closest('button, [role="button"], a, [title], [data-tip]')
      if (!hit || hit.closest('.la-tooltip')) return null
      const text = readTipText(hit)
      if (!text) return null
      return { el: hit, text }
    }

    const hide = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (activeEl && savedTitle !== null) {
        try {
          activeEl.setAttribute('title', savedTitle)
        } catch {
          // element may be detached
        }
      }
      if (tip) tip.classList.remove('on')
      activeEl = null
      pending = null
      savedTitle = null
    }

    const position = (el) => {
      const node = ensureTip()
      const rect = el.getBoundingClientRect()
      const tw = node.offsetWidth
      const th = node.offsetHeight
      const margin = 8
      let left = rect.left + rect.width / 2 - tw / 2
      left = Math.max(margin, Math.min(window.innerWidth - tw - margin, left))
      let top = rect.bottom + margin
      if (top + th > window.innerHeight - margin) {
        top = rect.top - th - margin
        if (top < margin) top = Math.min(window.innerHeight - th - margin, rect.bottom + margin)
      }
      node.style.left = `${Math.round(left)}px`
      node.style.top = `${Math.round(top)}px`
    }

    const show = (el, text) => {
      const node = ensureTip()
      node.textContent = text
      node.classList.add('on')
      if (el.hasAttribute('title')) {
        savedTitle = el.getAttribute('title')
        el.removeAttribute('title')
      } else {
        savedTitle = null
      }
      activeEl = el
      position(el)
      requestAnimationFrame(() => {
        if (activeEl === el) position(el)
      })
    }

    const schedule = (info) => {
      if (!info) {
        hide()
        return
      }
      if (activeEl === info.el) return
      if (pending && pending.el === info.el) return
      if (activeEl) hide()
      else if (timer) {
        clearTimeout(timer)
        timer = null
        pending = null
      }
      pending = info
      timer = setTimeout(() => {
        timer = null
        if (pending === info) {
          pending = null
          show(info.el, info.text)
        }
      }, 80)
    }

    const onPointerMove = (event) => {
      if (event.pointerType === 'touch') return
      if (activeEl && event.target && activeEl.contains(event.target)) return
      let info = findTarget(event.target)
      if (!info) {
        const under = document.elementFromPoint(event.clientX, event.clientY)
        if (under && under !== event.target) info = findTarget(under)
      }
      schedule(info)
    }
    const onPointerDown = () => hide()
    const onScroll = () => hide()
    const onFocusIn = (event) => {
      const info = findTarget(event.target)
      if (info && info.el.matches && info.el.matches(':focus-visible')) {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        if (activeEl) hide()
        pending = null
        show(info.el, info.text)
      }
    }
    const onFocusOut = () => hide()

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll, { passive: true })
    window.addEventListener('blur', onPointerDown)
    document.documentElement.addEventListener('pointerleave', onPointerDown)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
  }

  window.LaunchpadShell = {
    mount(root) {
      installHoverTooltip()
      const container = root || document.getElementById('root')
      if (ReactDOM.createRoot) {
        ReactDOM.createRoot(container).render(h(App))
      } else {
        ReactDOM.render(h(App), container)
      }
    },
  }
})()
