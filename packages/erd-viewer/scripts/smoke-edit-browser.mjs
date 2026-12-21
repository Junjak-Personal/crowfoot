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
    'No headless Chrome binary found. Set CHROME_PATH to run edit smoke verification.',
  )
  process.exit(1)
}

const PORT = 5194
const CDP_PORT = 9254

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
          await sleep(35);
        }
        throw new Error('Timed out waiting for: ' + label);
      };
      const setInputValue = (el, value) => {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        setter?.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };

      const api = await waitFor(() => window.__crowfootV2Viewer, 'viewer handle');
      const engine = await waitFor(() => api.getEngine(), 'engine');
      await waitFor(() => engine.getDocument().tables.length === 300, '300 tables loaded');

      // Console helper presence check
      const consoleHelpersReady =
        typeof window.crowfootLayout?.export === 'function' &&
        typeof window.crowfootGroups?.export === 'function' &&
        typeof window.crowfootMemos?.export === 'function';

      const historyLenBefore = window.history.length;

      // 1. Enable Edit Mode
      document.querySelector('[data-testid="cf-toggle-edit-mode"]').click();
      await waitFor(() => engine.getSnapshot().editMode === true, 'edit mode on');

      // Zoom onto auth_hub_1 at zoom=1 so screen coordinates are crisp & predictable
      const hub = engine.getDocument().tables.find((t) => t.id === 'auth_hub_1');
      engine.setCamera({ x: 240 - hub.x, y: 180 - hub.y, zoom: 1 });
      engine.renderNow();

      const canvas = document.querySelector('[data-testid="cf-canvas-host"] canvas');
      const rect = canvas.getBoundingClientRect();

      // 2. Drag table auth_hub_1 across 20 pointermove frames and measure per-frame drag time
      const hubRect = engine.getTableScreenRect('auth_hub_1');
      const startX = rect.left + hubRect.x + 30;
      const startY = rect.top + hubRect.y + 18;
      const origX = hub.x;
      const origY = hub.y;

      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: startX, clientY: startY, button: 0, bubbles: true, pointerId: 1 }));
      const dragFrameMs = [];
      for (let step = 1; step <= 20; step++) {
        const t0 = performance.now();
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: startX + step * 6, clientY: startY + step * 3, bubbles: true, pointerId: 1 }));
        engine.renderNow();
        dragFrameMs.push(performance.now() - t0);
      }
      canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: startX + 120, clientY: startY + 60, bubbles: true, pointerId: 1 }));

      const afterDrag = engine.getDocument().tables.find((t) => t.id === 'auth_hub_1');
      if (afterDrag.x !== origX + 120 || afterDrag.y !== origY + 60) {
        throw new Error('Table drag position mismatch: ' + afterDrag.x + ',' + afterDrag.y);
      }
      const avgDragMs = dragFrameMs.reduce((a, b) => a + b, 0) / dragFrameMs.length;

      // 3. Undo & Redo check via Toolbar buttons (and confirm window.history untouched)
      await waitFor(() => !document.querySelector('[data-testid="cf-undo"]').disabled, 'undo enabled');
      document.querySelector('[data-testid="cf-undo"]').click();
      await waitFor(() => engine.getDocument().tables.find((t) => t.id === 'auth_hub_1').x === origX, 'undo drag');
      await waitFor(() => !document.querySelector('[data-testid="cf-redo"]').disabled, 'redo enabled');
      document.querySelector('[data-testid="cf-redo"]').click();
      await waitFor(() => engine.getDocument().tables.find((t) => t.id === 'auth_hub_1').x === origX + 120, 'redo drag');

      // 4. Multi-select 2 tables -> create group via SelectionHud -> drag group header
      const secondTable = engine.getDocument().tables.find((t) => t.id !== 'auth_hub_1');
      engine.setSelection({ kind: 'nodes', ids: new Set(['auth_hub_1', secondTable.id]) });
      await waitFor(() => document.querySelector('[data-testid="cf-selection-hud"]'), 'SelectionHud open');

      document.querySelector('[data-testid="cf-hud-new-group"]').click();
      const groupInput = await waitFor(() => document.querySelector('[data-testid="cf-hud-new-group-input"]'), 'new group input');
      setInputValue(groupInput, 'Smoke Group');
      document.querySelector('[data-testid="cf-hud-new-group-confirm"]').click();
      const createdGroup = await waitFor(
        () => engine.getDocument().groups.find((g) => g.name === 'Smoke Group'),
        'created group',
      );

      // Drag group header
      const headerScreen = engine.getGroupHeaderScreenPoint(createdGroup.id);
      const beforeGroupDragX = engine.getDocument().tables.find((t) => t.id === 'auth_hub_1').x;
      const beforeSecondX = engine.getDocument().tables.find((t) => t.id === secondTable.id).x;
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: rect.left + headerScreen.x, clientY: rect.top + headerScreen.y, button: 0, bubbles: true, pointerId: 2 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: rect.left + headerScreen.x + 50, clientY: rect.top + headerScreen.y + 30, bubbles: true, pointerId: 2 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: rect.left + headerScreen.x + 50, clientY: rect.top + headerScreen.y + 30, bubbles: true, pointerId: 2 }));

      const afterGroupDragX = engine.getDocument().tables.find((t) => t.id === 'auth_hub_1').x;
      const afterSecondX = engine.getDocument().tables.find((t) => t.id === secondTable.id).x;
      if (afterGroupDragX !== beforeGroupDragX + 50 || afterSecondX !== beforeSecondX + 50) {
        throw new Error('Group header drag did not move both member tables');
      }

      // 5. Add Memo -> type text in MemoEditorOverlay -> commit with Escape -> resize via SE handle
      document.querySelector('[data-testid="cf-add-memo-btn"]').click();
      const memoTextarea = await waitFor(() => document.querySelector('[data-testid="cf-memo-editor-textarea"]'), 'MemoEditorOverlay mount');
      setInputValue(memoTextarea, '스모크 메모 v2');
      memoTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await waitFor(() => !document.querySelector('[data-testid="cf-memo-editor-overlay"]'), 'MemoEditorOverlay unmount');

      const createdMemo = engine.getDocument().memos[engine.getDocument().memos.length - 1];
      if (createdMemo.text !== '스모크 메모 v2') {
        throw new Error('Memo text not saved: ' + createdMemo.text);
      }

      // Resize createdMemo via southeast corner handle
      engine.setSelection({ kind: 'nodes', ids: new Set([createdMemo.id]) });
      engine.renderNow();
      const memoScreen = engine.getMemoScreenRect(createdMemo.id);
      const seX = rect.left + memoScreen.x + memoScreen.width;
      const seY = rect.top + memoScreen.y + memoScreen.height;
      const beforeMemoW = createdMemo.width;
      const beforeMemoH = createdMemo.height;

      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: seX, clientY: seY, button: 0, bubbles: true, pointerId: 3 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: seX + 80, clientY: seY + 40, bubbles: true, pointerId: 3 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: seX + 80, clientY: seY + 40, bubbles: true, pointerId: 3 }));

      const resizedMemo = engine.getDocument().memos.find((m) => m.id === createdMemo.id);
      if (resizedMemo.width <= beforeMemoW || resizedMemo.height <= beforeMemoH) {
        throw new Error('Memo resize failed: ' + resizedMemo.width + 'x' + resizedMemo.height);
      }

      // 6. TableEditor: open auth_hub_1 drawer -> Edit Schema tab -> add column
      engine.selectTable('auth_hub_1', { reveal: false });
      const editTab = await waitFor(() => document.querySelector('[data-testid="cf-drawer-tab-edit"]'), 'Edit Schema tab');
      editTab.click();
      const colNameInput = await waitFor(() => document.querySelector('[data-testid="cf-add-col-name"]'), 'TableEditor add column input');
      setInputValue(colNameInput, 'v2_custom_tag');
      document.querySelector('[data-testid="cf-add-col-submit"]').click();
      await waitFor(
        () => engine.getDocument().tables.find((t) => t.id === 'auth_hub_1').columns.some((c) => c.name === 'v2_custom_tag'),
        'TableEditor column added',
      );

      // 7. Copy Share Link -> verify URL query keys
      document.querySelector('[data-testid="cf-copy-share-link"]').click();
      const shareUrl = await waitFor(() => api.getLastShareUrl(), 'share link url');
      const shareParams = new URL(shareUrl).searchParams;

      return {
        tableCount: engine.getDocument().tables.length,
        consoleHelpersReady,
        historyUnpolluted: window.history.length === historyLenBefore,
        drag300AvgFrameMs: Number(avgDragMs.toFixed(2)),
        undoRedoVerified: true,
        groupCreatedAndDragged: {
          name: createdGroup.name,
          deltaX: afterGroupDragX - beforeGroupDragX,
        },
        memoEditedAndResized: {
          text: resizedMemo.text,
          beforeSize: beforeMemoW + 'x' + beforeMemoH,
          afterSize: resizedMemo.width + 'x' + resizedMemo.height,
        },
        tableEditorColumnAdded: true,
        shareUrlKeys: {
          edit: shareParams.get('edit'),
          hasPositions: Boolean(shareParams.get('positions')),
          hasGroups: Boolean(shareParams.get('groups')),
          hasMemos: Boolean(shareParams.get('memos')),
          hasSchemaEdits: Boolean(shareParams.get('schemaedits')),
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
  if (!report.historyUnpolluted) {
    throw new Error('window.history.length changed during in-memory Undo/Redo')
  }
  if (
    !report.shareUrlKeys.hasPositions ||
    !report.shareUrlKeys.hasGroups ||
    !report.shareUrlKeys.hasMemos ||
    !report.shareUrlKeys.hasSchemaEdits
  ) {
    throw new Error('Share link missing expected edit parameters')
  }

  cdp.close()
} finally {
  cleanup()
}
