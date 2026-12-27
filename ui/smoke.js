/** Headless verification hook (only runs when the app was started with LAUNCHPAD_SMOKE=1). */
;(function () {
  const h = React.createElement
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const text = (selector) => {
    const node = document.querySelector(selector)
    return node ? node.textContent || '' : ''
  }
  const invoke = (command, args) => window.__TAURI__.core.invoke(command, args || {})

  async function waitFor(check, timeout = 15000, interval = 120) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      let value
      try {
        value = check()
      } catch {
        value = false
      }
      if (value) return value
      await sleep(interval)
    }
    return null
  }

  async function api(method, params) {
    return await invoke('launchpad_call', { method, params: params || {} })
  }

  window.LaunchpadSmoke = {
    async run(cfg) {
      const report = { ok: true, phases: {} }
      let originalToolState = null
      try {
        originalToolState = window.localStorage.getItem('launchpad-toolwindows:v1')
      } catch {
        // ignore
      }
      let originalLanguageRaw = null
      try {
        originalLanguageRaw = window.localStorage.getItem('launchpad-language')
      } catch {
        // ignore
      }
      // 归一化上次遗留的折叠状态，保证测试不受当前 UI 状态影响
      await waitFor(() => Boolean(document.querySelector('.la-brand')), 15000, 100)
      await sleep(250)
      // Smoke assertions use the Chinese source strings; normalize to zh first.
      const zhLangBtn = document.querySelector('.la-lang-switch .la-lang-opt[data-lang="zh"]')
      if (zhLangBtn && !zhLangBtn.classList.contains('on')) {
        zhLangBtn.click()
        await sleep(350)
      }
      document.querySelector('.la-restore-dismiss')?.click()
      for (const tool of ['project', 'overview', 'todo', 'build']) {
        const paneClass = tool === 'project' ? 'la-pane-project' : tool === 'overview' ? 'la-pane-overview' : tool === 'todo' ? 'la-pane-todo' : 'la-pane-build'
        for (let attempt = 0; attempt < 3 && !document.querySelector(`.${paneClass}`); attempt += 1) {
          document.querySelector(`.la-rail [data-tool="${tool}"]`)?.click()
          await sleep(280)
        }
      }
      await waitFor(
        () => document.querySelector('.la-brand') && (document.querySelectorAll('.la-tree-row.is-project').length > 0 || document.querySelector('.la-empty-title')),
        30000,
        150,
      )
      await sleep(250)
      document.querySelector('.la-restore-dismiss')?.click()
      await sleep(150)

      const fail = (message) => {
        report.ok = false
        report.error = (report.error ? report.error + '; ' : '') + message
      }
      try {
        report.title = text('.la-brand')
        report.root = text('.la-topbar-root')
        report.meta = text('.la-scan-meta')
        report.modules = [...document.querySelectorAll('.la-tree-row.is-project')].map((node) => (node.querySelector('.la-tree-name') || {}).textContent || '')
        report.active = text('.la-tree-row.is-active .la-tree-name')
        report.errors = (window.__lpErrors || []).slice(0, 10)
        const app = document.querySelector('.la-app')
        report.layout = {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          appHeight: app ? Math.round(app.getBoundingClientRect().height) : 0,
          pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
          sidebar: Math.round((document.querySelector('.la-left-col') || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width),
          gitpane: Math.round((document.querySelector('.la-right-col') || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width),
          topbar: Math.round((document.querySelector('.la-topbar') || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height),
        }
        if (report.title !== 'RunDock') fail('title is not RunDock')
        if (!report.modules || report.modules.length === 0) fail('no scanned modules')
        if ((window.__lpErrors || []).length > 0) fail('console errors: ' + window.__lpErrors.join(' | '))
        if (report.layout.pageOverflow > 1) fail('page overflows vertically')

        try {
          const fonts = await invoke('list_fonts')
          const count = Array.isArray(fonts) ? fonts.length : 0
          report.phases.fonts = { count, sample: Array.isArray(fonts) ? fonts.slice(0, 3) : [] }
          if (count < 1) fail('list_fonts returned no fonts')
        } catch (error) {
          fail('list_fonts: ' + String((error && error.message) || error))
        }

        // Theme picker（多主题菜单；验证亮色、Darcula 与午夜，再恢复原主题）
        try {
          const pickTheme = async (id) => {
            document.querySelector('.la-topbar-actions .la-theme-btn')?.click()
            await sleep(90)
            document.querySelector(`.la-theme-menu .la-theme-item[data-theme-id="${id}"]`)?.click()
            await sleep(240)
            return getComputedStyle(document.body).backgroundColor
          }
          const normalizeMode = (mode) => (!mode || mode === 'dark' ? 'darcula' : mode)
          const originalMode = normalizeMode(localStorage.getItem('launchpad-theme'))
          const lightBg = await pickTheme('light')
          const darkBg = await pickTheme('darcula')
          const midnightBg = await pickTheme('midnight')
          if (originalMode !== 'midnight') await pickTheme(originalMode)
          const referenceDark = darkBg === 'rgb(43, 43, 43)' && lightBg === 'rgb(255, 255, 255)'
          const midnightOk = midnightBg === 'rgb(30, 31, 34)'
          report.phases.theme = { originalMode, lightBg, darkBg, midnightBg, referenceDark, midnightOk, mode: localStorage.getItem('launchpad-theme'), ok: referenceDark && midnightOk }
          if (!referenceDark || !midnightOk) fail('theme picker / palettes failed')
        } catch (error) {
          fail('theme picker: ' + String((error && error.message) || error))
        }

        if (cfg.git) {
          if (!document.querySelector('.la-bottom-dock .la-gitpane')) {
            document.querySelector('.la-bottom-bar [data-tool="git"]')?.click()
            await sleep(380)
          }
          await waitFor(() => document.querySelector('.la-commit-row'), 15000)
          const rows = document.querySelectorAll('.la-commit-row')
          const primitives = document.querySelectorAll('.la-commit-graph line, .la-commit-graph path')
          const firstLines = document.querySelectorAll('.la-commit-row:first-child .la-commit-graph line, .la-commit-row:first-child .la-commit-graph path').length
          const firstRow = document.querySelector('.la-commit-row')
          const graphBox = firstRow?.querySelector('.la-commit-graph')?.getBoundingClientRect()
          const mainBox = firstRow?.querySelector('.la-commit-main')?.getBoundingClientRect()
          const rowGap = graphBox && mainBox ? Math.round(mainBox.left - graphBox.right) : null
          const rowHeight = firstRow ? Math.round(firstRow.getBoundingClientRect().height) : 0
          const widths = [...document.querySelectorAll('.la-commit-row')]
            .slice(0, 60)
            .map((row) => Math.round((row.querySelector('.la-commit-graph') || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width))
          const varied = new Set(widths).size > 1
          const compact = rowHeight <= 32 && rowGap !== null && rowGap <= 14
          const gitInfo = {
            pane: Boolean(document.querySelector('.la-gitpane')),
            rows: rows.length,
            primitives: primitives.length,
            firstRowLines: firstLines,
            repo: text('.la-git-repo'),
            branch: text('.la-git-branch'),
            firstSubject: text('.la-commit-subject'),
            state: text('.la-git-state'),
            rowGap,
            rowHeight,
            variedGraphWidths: varied,
            compact,
          }
          report.phases.git = gitInfo
          if (!gitInfo.pane || gitInfo.rows === 0 || gitInfo.primitives < gitInfo.rows) fail('git tree did not render connected graph')
          if (!gitInfo.compact) fail('git commit row is not single-line / text not hugging graph')
          const branchSelect = document.querySelector('.la-git-branch-select')
          const changesChip = document.querySelector('.la-git-changes')
          const detailPane = await waitFor(() => document.querySelector('.la-git-detail-pane'), 5000)
          const detailLoaded = await waitFor(() => {
            const count = document.querySelectorAll('.la-git-detail-file').length
            const loading = document.querySelector('.la-git-detail-loading')
            const note = document.querySelector('.la-git-detail-note')
            return !loading && (count > 0 || note) ? Math.max(count, 1) : 0
          }, 6000)
          const firstDetailSubject = text('.la-git-detail-subject')
          let secondSubject = ''
          const commitRows = [...document.querySelectorAll('.la-commit-row')]
          if (commitRows[1]) {
            commitRows[1].click()
            await waitFor(() => {
              const subject = text('.la-git-detail-subject')
              return subject && subject !== firstDetailSubject
            }, 4000)
            await waitFor(
              () =>
                !document.querySelector('.la-git-detail-loading') &&
                (document.querySelectorAll('.la-git-detail-file').length > 0 || Boolean(document.querySelector('.la-git-detail-note'))),
              5000,
            )
            secondSubject = text('.la-git-detail-subject')
          }
          const selectedIndex = [...document.querySelectorAll('.la-commit-row')].findIndex((row) => row.classList.contains('is-selected'))
          const detailModal = Boolean(document.querySelector('.la-commit-detail'))
          report.phases.gitExtra = {
            branchOptions: branchSelect ? branchSelect.options.length : 0,
            changesLabel: changesChip ? (changesChip.textContent || '').trim() : '',
            detailPane: Boolean(detailPane),
            detailFiles: document.querySelectorAll('.la-git-detail-file').length,
            detailSubjects: [firstDetailSubject, secondSubject],
            selectedIndex,
            detailModal,
          }
          if (!branchSelect || !changesChip) fail('git branch select / changes chip missing')
          if (!detailPane || !detailLoaded) fail('inline commit details missing')
          if (!secondSubject || secondSubject === firstDetailSubject) fail('commit selection did not update details')
          if (selectedIndex < 0) fail('no selected commit row')
          if (detailModal) fail('commit row should not open a modal')
        }

        const treeRows = [...document.querySelectorAll('.la-tree-row')]
        const target =
          treeRows.find(
            (node) =>
              node.getAttribute('data-tree-project') && (node.querySelector('.la-tree-name')?.textContent || '') === 'demo-web',
          ) ||
          treeRows.find((node) => node.getAttribute('data-tree-project')) ||
          treeRows[0]
        const clickBtn = (root, label) =>
          [...(root || document).querySelectorAll('.la-proj-actions button, .la-module-actions button')].find((node) =>
            (node.textContent || '').includes(label),
          )
        document.querySelector('.la-restore-dismiss')?.click()
        await sleep(120)
        if (target) {
          // 点文件树里的项目节点完成选中
          target.click()
          await sleep(350)
        }
        if (cfg.ui && target) {
          const selectedName = text('.la-proj-name')
          const activeName = text('.la-tree-row.is-active .la-tree-name')
          document.querySelector('.la-proj-actions .la-mini-btn.icon')?.click()
          await sleep(300)
          const projectModal = text('.la-modal-title')
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(250)
          const projectModalClosed = !document.querySelector('.la-modal')
          document.querySelector('.la-main-tools .la-tool-btn[data-action="settings"]')?.click()
          await sleep(300)
          const settingsModal = text('.la-modal-title')
          document.querySelector('.la-modal-head .la-iconbtn')?.click()
          await sleep(250)
          const settingsModalClosed = !document.querySelector('.la-modal')
          const emptyTitle = text('.la-console-idle .la-console-idle-title')
          const emptyActions = document.querySelectorAll('.la-console-idle .la-btn').length
          const emptyCommand = Boolean(document.querySelector('.la-console-idle .la-console-idle-cmd'))
          report.phases.ui = { selectedName, activeName, projectModal, projectModalClosed, settingsModal, settingsModalClosed, emptyTitle, emptyActions, emptyCommand }
          if (selectedName !== 'demo-web' || activeName !== 'demo-web') fail('module selection failed')
          if (!projectModalClosed || !settingsModalClosed) fail('modal did not close')
          if (!emptyTitle || emptyActions < 2 || !emptyCommand) fail('console empty panel is not rich enough')
        }

        if (cfg.start && target) {
          clickBtn(document, '启动')?.click()
          const started = await waitFor(() => text('.la-chip').includes('运行中'), 30000)
          await sleep(600)
          const portValue = document.querySelector('.la-port-input')?.value || ''
          const portBusy = await waitFor(() => text('.la-port-pill').includes('被占用'), 6000)
          const portOwner = text('.la-port-owner')
          const logLines = document.querySelectorAll('.la-console .la-log-line').length
          const urls = [...document.querySelectorAll('.la-strip-meta .la-link')].map((n) => n.textContent)
          const dockRunning = document.querySelectorAll('.la-pane-overview .la-dock-row.is-running').length
          report.phases.start = { started: Boolean(started), portValue, portBusy: Boolean(portBusy), portOwner, logLines, urls, dockRunning }
          if (!started || !portBusy || logLines === 0) fail('start / port-occupied check failed')
          if (dockRunning < 1) fail('sidebar overview did not list the running project')

          if (cfg.build) {
            // package while running, then zip the first directory artifact through the API
            clickBtn(document, '打包')?.click()
            const artifacts = await waitFor(() => document.querySelectorAll('.la-artifact').length > 0, 15000)
            await sleep(500)
            const artifactPath = document.querySelector('.la-artifact')?.getAttribute('title') || ''
            let zipped = null
            if (artifactPath) {
              try {
                const scanned = await api('scan', {})
                const project = (scanned.projects || []).find((item) => item.name === 'demo-web')
                if (project) {
                  const zip = await api('zipArtifact', { id: project.id, path: artifactPath })
                  zipped = { ok: Boolean(zip), artifactCount: (zip.artifacts || []).length }
                }
              } catch (error) {
                zipped = { error: String((error && error.message) || error) }
              }
              await sleep(1100)
            }
            let preview = null
            let awaited = null
            try {
              const scanned = await api('scan', {})
              const project = (scanned.projects || []).find((item) => item.name === 'demo-web')
              if (project) {
                const pv = await api('previewProject', { id: project.id, patch: {} })
                preview = { preview: pv.preview, buildPreview: pv.buildPreview, error: pv.error || null }
                const built = await api('buildAndWait', { id: project.id })
                awaited = {
                  status: built.build && built.build.status,
                  artifacts: ((built.build && built.build.artifacts) || []).length,
                }
              }
            } catch (error) {
              awaited = { error: String((error && error.message) || error) }
            }
            const dockBuilds = await waitFor(() => {
              const count = document.querySelectorAll('.la-pane-overview .la-dock-row.la-dock-build').length
              return count > 0 ? count : 0
            }, 3500)
            report.phases.build = {
              artifacts: Boolean(artifacts),
              artifactCount: document.querySelectorAll('.la-artifact').length,
              artifactPath,
              zipped,
              preview,
              awaited,
              dockBuilds: dockBuilds || 0,
            }
            if (!artifacts || !zipped || zipped.error || !awaited || awaited.status !== 'success') fail('build / zip failed')
            if (!dockBuilds) fail('sidebar overview did not list the recent build')
          }

          // Stop via UI, then check the port becomes free
          clickBtn(document, '停止')?.click()
          const stopped = await waitFor(() => !text('.la-chip').includes('运行中'), 12000)
          await sleep(300)
          const portFree = await waitFor(() => text('.la-port-pill').includes('空闲'), 8000)
          const dockCleared = Boolean(await waitFor(() => document.querySelectorAll('.la-pane-overview .la-dock-row.is-running').length === 0, 4000))
          report.phases.stop = { stopped: Boolean(stopped), portFree: Boolean(portFree), pill: text('.la-port-pill'), dockCleared }
          if (!stopped) fail('stop failed')
          if (!dockCleared) fail('sidebar overview did not clear the stopped project')

          // Start again and kill the listening process through the port tool
          clickBtn(document, '启动')?.click()
          await waitFor(() => text('.la-chip').includes('运行中'), 15000)
          await sleep(500)
          const port = Number.parseInt(document.querySelector('.la-port-input')?.value || '', 10)
          let killInfo = null
          if (port > 0) {
            killInfo = await invoke('kill_port', { port })
            await sleep(1500)
          }
          const afterKillState = text('.la-chip')
          const portCheck = port > 0 ? await invoke('port_info', { port }) : null
          report.phases.kill = { port, killInfo, afterKillState, stillInUse: Boolean(portCheck && portCheck.inUse) }
          if (!port || !killInfo || ((killInfo.remaining || []).length > 0)) fail('kill_port failed')
          if (afterKillState.includes('运行中')) fail('runtime still running after kill_port')
          await sleep(200)
        }

        try {
          const centerWidth = () =>
            Math.round(
              (document.querySelector('.la-center') || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width,
            )
          const paneClassOf = (tool) =>
            tool === 'project' ? 'la-pane-project' : tool === 'overview' ? 'la-pane-overview' : tool === 'todo' ? 'la-pane-todo' : 'la-pane-build'
          const paneOpen = (tool) => Boolean(document.querySelector('.' + paneClassOf(tool)))
          const setPane = async (tool, want) => {
            for (let attempt = 0; attempt < 4; attempt += 1) {
              if (paneOpen(tool) === want) return true
              if (tool === 'project' && document.querySelector('.la-pane-project .la-pane-pin.is-on')) {
                document.querySelector('.la-pane-project .la-pane-pin')?.click()
                await sleep(160)
              }
              document.querySelector(`.la-rail [data-tool="${tool}"]`)?.click()
              await sleep(280)
            }
            return paneOpen(tool) === want
          }
          if (document.querySelector('.la-pane-project .la-pane-pin.is-on')) {
            document.querySelector('.la-pane-project .la-pane-pin')?.click()
            await sleep(160)
          }
          for (const tool of ['project', 'overview', 'todo', 'build']) {
            for (let attempt = 0; attempt < 3 && !paneOpen(tool); attempt += 1) {
              document.querySelector(`.la-rail [data-tool="${tool}"]`)?.click()
              await sleep(280)
            }
          }
          await sleep(150)
          const before = centerWidth()
          const toolButtons = [...document.querySelectorAll('.la-rail .la-rail-btn')].map((b) => b.getAttribute('data-tool'))
          const bottomGitBtn = document.querySelector('.la-bottom-bar [data-tool="git"]')
          const railCount = toolButtons.length
          const panesBefore = document.querySelectorAll('.la-tool-pane').length

          // 左上关闭 → 左下填满；左右两栏都关闭 → 中间区变宽
          await setPane('project', false)
          await sleep(120)
          const projectClosed = !paneOpen('project') && paneOpen('overview')
          await setPane('overview', false)
          await sleep(120)
          const leftClosed = !document.querySelector('.la-left-col')
          const afterLeftClosed = centerWidth()
          await setPane('project', true)
          await setPane('overview', true)
          await sleep(150)
          const leftRestored = Boolean(
            document.querySelector('.la-left-col .la-pane-project') && document.querySelector('.la-left-col .la-pane-overview'),
          )

          await setPane('todo', false)
          await setPane('build', false)
          await sleep(150)
          const rightClosed = !document.querySelector('.la-right-col')
          const afterRightClosed = centerWidth()
          await setPane('todo', true)
          await setPane('build', true)
          await sleep(150)
          const rightRestored = Boolean(
            document.querySelector('.la-right-col .la-pane-todo') && document.querySelector('.la-right-col .la-pane-build'),
          )
          const paneResizers = document.querySelectorAll('.la-pane-resizer').length

          // 底部横向 Git：确保打开、验证提交树与关闭/重开
          if (!document.querySelector('.la-bottom-dock .la-gitpane')) {
            for (let attempt = 0; attempt < 3 && !document.querySelector('.la-bottom-dock .la-gitpane'); attempt += 1) {
              bottomGitBtn?.click()
              await sleep(380)
            }
          }
          if (document.querySelector('.la-bottom-dock .la-gitpane .la-panel-pin.is-on')) {
            document.querySelector('.la-bottom-dock .la-gitpane .la-panel-pin')?.click()
            await sleep(140)
          }
          const gitOpenDock = Boolean(document.querySelector('.la-bottom-dock .la-gitpane')) && Boolean(document.querySelector('.la-bottom-dock .la-commit-row'))
          const bottomResizer = document.querySelector('.la-bottom-resizer')
          for (let attempt = 0; attempt < 3 && document.querySelector('.la-bottom-dock'); attempt += 1) {
            bottomGitBtn?.click()
            await sleep(320)
          }
          const gitClosed = !document.querySelector('.la-bottom-dock')
          for (let attempt = 0; attempt < 3 && !document.querySelector('.la-bottom-dock .la-gitpane'); attempt += 1) {
            bottomGitBtn?.click()
            await sleep(380)
          }
          const gitReopened = Boolean(document.querySelector('.la-bottom-dock .la-gitpane'))
          await sleep(200)

          report.phases.panels = {
            before,
            afterLeftClosed,
            afterRightClosed,
            railCount,
            toolButtons,
            panesBefore,
            projectClosed,
            leftClosed,
            leftRestored,
            rightClosed,
            rightRestored,
            paneResizers,
            gitOpenDock,
            bottomResizer: Boolean(bottomResizer),
            gitClosed,
            gitReopened,
          }
          if (railCount !== 4 || panesBefore !== 4) fail('tool window rails/panes missing')
          if (!projectClosed || !leftClosed || !leftRestored || !rightClosed || !rightRestored) fail('tool window toggle failed')
          if (!(afterLeftClosed > before + 100) || !(afterRightClosed > before + 100)) fail('center did not expand after closing tool windows')
          if (paneResizers < 2) fail('pane resizers missing')
          if (!gitOpenDock || !gitClosed || !gitReopened) fail('bottom git tool window toggle failed')

          // 工具窗口 / 底部 Git 拖拽手柄与无障碍属性（拖拽细节在 headless 预览中回归验证，避免冒烟干扰真实用户设置）
          try {
            const paneHandle = document.querySelector('.la-pane-resizer')
            const bottomHandle = document.querySelector('.la-bottom-resizer')
            const readHandle = (el) => ({
              handle: Boolean(el),
              aria: el ? el.getAttribute('aria-label') || '' : '',
              title: el ? el.getAttribute('title') || '' : '',
              orientation: el ? el.getAttribute('aria-orientation') || '' : '',
              focusable: el ? el.tabIndex === 0 : false,
            })
            const paneInfo = readHandle(paneHandle)
            const bottomInfo = {
              ...readHandle(bottomHandle),
              dockHeight: Math.round(
                (document.querySelector('.la-bottom-dock') || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height,
              ),
            }
            report.phases.dockResize = { pane: paneInfo, bottom: bottomInfo }
            if (!paneInfo.handle || paneInfo.orientation !== 'horizontal' || !paneInfo.focusable || !paneInfo.title) {
              fail('pane resizer handle missing/not accessible')
            }
            if (!bottomInfo.handle || bottomInfo.orientation !== 'horizontal' || !bottomInfo.focusable || !bottomInfo.title) {
              fail('bottom git resizer handle missing/not accessible')
            }
            if (bottomInfo.dockHeight < 140) fail('bottom git dock height looks collapsed')
          } catch (error) {
            fail('dock resize: ' + String((error && error.message) || error))
          }
        } catch (error) {
          fail('tool windows: ' + String((error && error.message) || error))
        }

        try {
          const splitBtn = [...document.querySelectorAll('.la-main-tools .la-tool-btn')].find((b) => (b.textContent || '').includes('分屏'))
          splitBtn?.click()
          await sleep(450)
          const opened = document.querySelectorAll('.la-split-pane').length === 2
          const outputs = document.querySelectorAll('.la-split-pane .la-output').length
          const selects = document.querySelectorAll('.la-split-select').length
          const exitBtn = [...document.querySelectorAll('.la-main-tools .la-tool-btn')].find((b) => (b.textContent || '').includes('退出分屏'))
          exitBtn?.click()
          await sleep(350)
          const closed = !document.querySelector('.la-split')
          report.phases.split = { opened, outputs, selects, closed }
          if (!opened || outputs !== 2 || !closed) fail('split view failed')
        } catch (error) {
          fail('split view: ' + String((error && error.message) || error))
        }

        try {
          const zhBtn = document.querySelector('.la-lang-switch .la-lang-opt[data-lang="zh"]')
          const enBtn = document.querySelector('.la-lang-switch .la-lang-opt[data-lang="en"]')
          enBtn?.click()
          await sleep(420)
          const toolbar = [...document.querySelectorAll('.la-main-tools .la-tool-btn')].map((b) => (b.textContent || '').trim())
          const rails = [...document.querySelectorAll('.la-rail .la-rail-btn')].map((b) => b.getAttribute('title') || '')
          const settingsBtn = toolbar.find((label) => /Settings|设置/.test(label)) || ''
          const englishCheck = {
            active: (document.querySelector('.la-lang-switch .la-lang-opt.on') || {}).textContent || '',
            htmlLang: document.documentElement.lang,
            stored: window.localStorage.getItem('launchpad-language'),
            toolbar,
            rails,
            settingsBtn,
            brandOK: text('.la-brand') === 'RunDock',
          }
          if (englishCheck.active !== 'EN' || englishCheck.htmlLang !== 'en' || !toolbar.includes('Settings') || !toolbar.includes('Open Folder')) {
            fail('English UI toggle failed')
          }
          if (!rails.some((title) => title === 'Close Project window (⌘1)')) fail('English tool window labels failed')
          zhBtn?.click()
          await sleep(380)
          const backZh = [...document.querySelectorAll('.la-main-tools .la-tool-btn')].some((b) => (b.textContent || '').includes('打开目录'))
          report.phases.i18n = { ...englishCheck, zhOK: backZh }
          if (!backZh) fail('Chinese UI restore failed')
        } catch (error) {
          fail('i18n: ' + String((error && error.message) || error))
        }
      } catch (error) {
        fail(String((error && error.stack) || error))
      }
      try {
        if (originalLanguageRaw === 'en') {
          const enBtn = document.querySelector('.la-lang-switch .la-lang-opt[data-lang="en"]')
          if (enBtn && !enBtn.classList.contains('on')) {
            enBtn.click()
            await sleep(320)
          }
        }
      } catch {
        // ignore
      }
      try {
        if (originalLanguageRaw == null) window.localStorage.removeItem('launchpad-language')
        else window.localStorage.setItem('launchpad-language', originalLanguageRaw)
      } catch {
        // ignore
      }
      try {
        if (originalToolState == null) window.localStorage.removeItem('launchpad-toolwindows:v1')
        else window.localStorage.setItem('launchpad-toolwindows:v1', originalToolState)
      } catch {
        // ignore
      }
      try {
        await invoke('smoke_report', { payload: JSON.stringify(report) })
      } catch (error) {
        console.error('smoke report failed', error)
      }
    },
  }
})()
