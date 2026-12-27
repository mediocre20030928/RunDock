/** Boot the Launchpad desktop shell (Tauri / WKWebView). */
;(function () {
  const THEMES = ['darcula', 'light', 'midnight', 'solarized', 'nord', 'monokai']
  const resolveTheme = (mode) => {
    if (mode === 'system') {
      try {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'darcula' : 'light'
      } catch {
        return 'darcula'
      }
    }
    if (!mode || mode === 'dark') return 'darcula'
    return THEMES.includes(mode) ? mode : 'darcula'
  }
  try {
    document.documentElement.dataset.theme = resolveTheme(window.localStorage.getItem('launchpad-theme') || 'darcula')
  } catch {
    document.documentElement.dataset.theme = 'darcula'
  }
  const root = document.getElementById('root')
  if (!root) return
  try {
    if (!window.LaunchpadShell || typeof window.LaunchpadShell.mount !== 'function') {
      throw new Error('shell.js 没有加载')
    }
    window.LaunchpadShell.mount(root)
    const tauri = window.__TAURI__
    if (tauri && tauri.core && typeof tauri.core.invoke === 'function') {
      tauri.core
        .invoke('smoke_config')
        .then((cfg) => {
          if (cfg && cfg.enabled && window.LaunchpadSmoke) window.LaunchpadSmoke.run(cfg)
        })
        .catch(() => {})
    }
  } catch (error) {
    console.error('[launchpad] boot failed', error)
    root.textContent = ''
    const box = document.createElement('div')
    box.style.cssText =
      'height:100%;display:flex;align-items:center;justify-content:center;padding:32px;font-size:13px;color:#f75464;text-align:center'
    const tr = (window.RunDockI18n && window.RunDockI18n.t) || ((value) => value)
    box.textContent = tr('RunDock 界面加载失败：') + String((error && error.message) || error)
    root.appendChild(box)
  }
})()
