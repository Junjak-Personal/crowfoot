import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean)

const chromeBin = CHROME_CANDIDATES.find((p) => p && existsSync(p))
if (!chromeBin) {
  console.error(
    'No headless Chrome binary found. Set CHROME_PATH to run smoke verification.',
  )
  process.exit(1)
}

const PORT = 5192
const CDP_PORT = 9252

const waitForUrl = async (url, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return res
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

const createCdpClient = async (wsUrl) => {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const eventListeners = new Map()

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    } else if (msg.method) {
      const handlers = eventListeners.get(msg.method)
      if (handlers) {
        for (const h of handlers) h(msg.params)
      }
    }
  })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })

  const on = (method, handler) => {
    let set = eventListeners.get(method)
    if (!set) {
      set = new Set()
      eventListeners.set(method, set)
    }
    set.add(handler)
  }

  return { send, on, close: () => ws.close() }
}

const vite = spawn(
  'pnpm',
  [
    'exec',
    'vite',
    '--host',
    '127.0.0.1',
    '--port',
    String(PORT),
    '--strictPort',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)
vite.stderr.on('data', (chunk) => process.stderr.write(`[vite] ${chunk}`))

const chrome = spawn(
  chromeBin,
  [
    '--headless=new',
    '--disable-gpu-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1440,900',
    `--remote-debugging-port=${CDP_PORT}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)

const cleanup = () => {
  chrome.kill('SIGTERM')
  vite.kill('SIGTERM')
}

process.on('exit', cleanup)

try {
  await waitForUrl(`http://127.0.0.1:${PORT}/`)
  const listRes = await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/list`)
  const targets = await listRes.json()
  const pageTarget = targets.find((t) => t.type === 'page')
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('Could not find CDP page target')
  }

  const cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl)
  const consoleErrors = []
  const pageExceptions = []

  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      const msg = params.args
        .map((a) => a.value ?? a.description ?? '')
        .join(' ')
      consoleErrors.push(msg)
      console.error('[browser console.error]', msg)
    }
  })
  cdp.on('Runtime.exceptionThrown', (params) => {
    const msg =
      params.exceptionDetails?.exception?.description ||
      params.exceptionDetails?.text ||
      'Uncaught exception'
    pageExceptions.push(msg)
    console.error('[browser exception]', msg)
  })

  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  })
  await cdp.send('Page.navigate', {
    url: `http://127.0.0.1:${PORT}/?preset=300`,
  })
  await new Promise((r) => setTimeout(r, 1400))

  const evalJson = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime evaluation error',
      )
    }
    return res.result.value
  }

  const report = await evalJson(`
    (async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitFor = async (fn, label, timeoutMs = 6000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const val = fn();
          if (val) return val;
          await sleep(40);
        }
        throw new Error('Timed out waiting for: ' + label);
      };

      const setInputValue = (input, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };

      const api = await waitFor(() => window.__crowfootV2Viewer, 'window.__crowfootV2Viewer');
      const engine = await waitFor(() => api.getEngine(), 'engine');
      await waitFor(() => api.getLayoutResults().length >= 1, 'initial pin-skip layout result');

      const initialLayout = api.getLayoutResults()[0];
      const initialTableCount = engine.getDocument().tables.length;
      if (initialTableCount !== 300) throw new Error('Expected 300 tables, got ' + initialTableCount);
      if (!initialLayout.skippedElk) throw new Error('Expected ELK pin-skip on 300 pinned tables');

      // 1. LeftPane open -> virtualized DOM check -> search -> collapse unmount check
      if (document.querySelector('[data-testid="cf-left-pane"]')) {
        throw new Error('Expected LeftPane initially unmounted');
      }
      document.querySelector('[data-testid="cf-toggle-left-pane"]').click();
      await waitFor(() => document.querySelector('[data-testid="cf-left-pane"]'), 'LeftPane mount');
      await sleep(120);
      const renderedRowsBeforeSearch = document.querySelectorAll('[data-testid^="cf-table-row-"]').length;
      if (renderedRowsBeforeSearch === 0 || renderedRowsBeforeSearch >= 120) {
        throw new Error('Expected virtualized row count (<120 for 300 tables), got ' + renderedRowsBeforeSearch);
      }

      const leftSearch = document.querySelector('[data-testid="cf-left-pane-search"]');
      setInputValue(leftSearch, 'auth_hub_1');
      await waitFor(() => document.querySelector('[data-testid="cf-left-pane-count"]')?.textContent === '1 / 300', 'LeftPane search filter');

      document.querySelector('[data-testid="cf-left-pane-close"]').click();
      await waitFor(() => !document.querySelector('[data-testid="cf-left-pane"]'), 'LeftPane unmount');
      const leftPaneDomAfterCollapse = document.querySelectorAll('[data-testid="cf-left-pane"]').length;

      // 2. Cmd+K CommandPalette -> search -> Enter -> jump & open TableDetailDrawer
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
      const paletteInput = await waitFor(() => document.querySelector('[data-testid="cf-command-palette-input"]'), 'CommandPalette open');
      setInputValue(paletteInput, 'auth_hub_1');
      await sleep(60);
      paletteInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      await waitFor(() => !document.querySelector('[data-testid="cf-command-palette"]'), 'CommandPalette close');
      const drawerName = await waitFor(() => document.querySelector('[data-testid="cf-drawer-table-name"]')?.textContent, 'TableDetailDrawer open');
      const drawerCols = document.querySelectorAll('[data-testid="cf-drawer-columns"] > *').length;
      const drawerIndexes = document.querySelectorAll('[data-testid="cf-drawer-indexes"] > *').length;
      const drawerConstraints = document.querySelectorAll('[data-testid="cf-drawer-constraints"] > *').length;
      const drawerRelations = document.querySelectorAll('[data-testid="cf-drawer-relations"] > *').length;
      const hasDrawerDiffSummary = Boolean(document.querySelector('[data-testid="cf-drawer-diff-summary"]'));

      // 3. Diff 3-mode toggle (Off -> Changed Only -> Overlay)
      document.querySelector('[data-testid="cf-diff-off"]').click();
      await waitFor(() => engine.getSnapshot().diffMode === 'off', 'diff off');
      const offCount = engine.getSnapshot().stats.totalTables;

      document.querySelector('[data-testid="cf-diff-only"]').click();
      await waitFor(() => engine.getSnapshot().diffMode === 'only', 'diff changed only');
      const changedOnlyCount = engine.getSnapshot().stats.totalTables;
      await sleep(260);
      const urlDuringChangedOnly = window.location.search;

      document.querySelector('[data-testid="cf-diff-overlay"]').click();
      await waitFor(() => engine.getSnapshot().diffMode === 'overlay', 'diff overlay');
      const overlayCount = engine.getSnapshot().stats.totalTables;

      // 4. Focus Mode 1-hop -> verify chip, subset, URL -> clear Focus Mode
      document.querySelector('[data-testid="cf-drawer-focus-1"]').click();
      await waitFor(() => engine.getSnapshot().focusState?.depth === 1, 'focus 1-hop');
      const focusChipText = await waitFor(() => document.querySelector('[data-testid="cf-focus-chip"]')?.textContent, 'focus chip');
      const focusTableCount = engine.getSnapshot().stats.totalTables;
      await sleep(260);
      const urlDuringFocus = window.location.search;

      document.querySelector('[data-testid="cf-focus-clear"]').click();
      await waitFor(() => engine.getSnapshot().focusState === null, 'focus clear');
      const afterFocusClearCount = engine.getSnapshot().stats.totalTables;

      // 5. Native PNG Export (Current Viewport & Whole Diagram)
      document.querySelector('[data-testid="cf-export-menu-btn"]').click();
      (await waitFor(() => document.querySelector('[data-testid="cf-export-viewport"]'), 'export viewport btn')).click();
      await waitFor(() => api.getExportResults().length >= 1 && !document.querySelector('[data-testid="cf-export-menu-btn"]').disabled, 'viewport png export');

      document.querySelector('[data-testid="cf-export-menu-btn"]').click();
      (await waitFor(() => document.querySelector('[data-testid="cf-export-whole"]'), 'export whole btn')).click();
      await waitFor(() => api.getExportResults().length >= 2 && !document.querySelector('[data-testid="cf-export-menu-btn"]').disabled, 'whole png export', 10000);
      const exports = api.getExportResults();

      // 6. 300-table Zoom/Pan frame time + 0 unnecessary React shell re-renders check
      api.resetShellRenderCount();
      const baseCam = engine.getCamera();
      const panZoomFrames = [];
      for (let i = 0; i < 60; i++) {
        const t = i < 30 ? i / 30 : (60 - i) / 30;
        engine.setCamera({
          x: baseCam.x - Math.sin(i * 0.2) * 220,
          y: baseCam.y - Math.cos(i * 0.2) * 140,
          zoom: 0.16 + t * 0.85,
        });
        panZoomFrames.push(engine.renderNow());
      }
      await sleep(60);
      const shellRendersDuringZoomPan = api.getShellRenderCount();
      const sortedFrames = panZoomFrames.slice().sort((a, b) => a - b);
      const avgFrameMs = panZoomFrames.reduce((a, b) => a + b, 0) / panZoomFrames.length;
      const p95FrameMs = sortedFrames[Math.floor(sortedFrames.length * 0.95)] ?? 0;

      // 7. Verify real ELK Web Worker execution via unpinned 30-auto preset + Tidy Up
      const prevLayoutCount = api.getLayoutResults().length;
      api.setPreset('30-auto');
      await waitFor(() => api.getLayoutResults().length > prevLayoutCount, '30-auto ELK Worker layout', 10000);
      const workerLayout = api.getLayoutResults()[api.getLayoutResults().length - 1];

      return {
        initialTableCount,
        initialPinSkippedElk: initialLayout.skippedElk,
        leftPaneVirtualizedDomRows: renderedRowsBeforeSearch,
        leftPaneDomAfterCollapse,
        drawer: {
          tableName: drawerName,
          columns: drawerCols,
          indexes: drawerIndexes,
          constraints: drawerConstraints,
          relations: drawerRelations,
          hasDiffSummary: hasDrawerDiffSummary,
        },
        diffModes: {
          offCount,
          changedOnlyCount,
          overlayCount,
          urlDuringChangedOnly,
        },
        focusMode: {
          chipText: focusChipText,
          focusTableCount,
          afterFocusClearCount,
          urlDuringFocus,
        },
        exports,
        performance300: {
          avgFrameMs: Number(avgFrameMs.toFixed(2)),
          p95FrameMs: Number(p95FrameMs.toFixed(2)),
          estimatedFps: Math.min(120, Math.round(1000 / Math.max(0.1, avgFrameMs))),
          shellRendersDuringZoomPan,
        },
        elkWorkerRun: {
          skippedElk: workerLayout.skippedElk,
          workerUsed: workerLayout.workerUsed,
          elapsedMs: Number(workerLayout.elapsedMs.toFixed(1)),
          connectedCount: workerLayout.connectedCount,
          orphanCount: workerLayout.orphanCount,
          overlapsResolved: workerLayout.overlapsResolved,
        },
      };
    })()
  `)

  const finalResult = {
    ...report,
    consoleErrors,
    pageExceptions,
  }

  console.log(JSON.stringify(finalResult, null, 2))

  if (consoleErrors.length > 0 || pageExceptions.length > 0) {
    throw new Error(
      `Browser errors detected: console=${consoleErrors.length}, exceptions=${pageExceptions.length}`,
    )
  }
  if (report.leftPaneDomAfterCollapse !== 0) {
    throw new Error('LeftPane did not unmount completely on collapse')
  }
  if (report.performance300.shellRendersDuringZoomPan !== 0) {
    throw new Error(
      `Expected 0 ErdViewer shell re-renders during zoom/pan, got ${report.performance300.shellRendersDuringZoomPan}`,
    )
  }
  if (!report.elkWorkerRun.workerUsed || report.elkWorkerRun.skippedElk) {
    throw new Error('Expected ELK Web Worker execution on unpinned preset')
  }

  cdp.close()
} finally {
  cleanup()
}
