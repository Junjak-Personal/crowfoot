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
    'No headless Chrome binary found. Set CHROME_PATH or run `pnpm dev` and inspect HUD.',
  )
  process.exit(1)
}

const PORT = 5189
const CDP_PORT = 9249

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

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })

  return {
    send,
    close: () => ws.close(),
  }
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
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  })
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` })
  await new Promise((r) => setTimeout(r, 1200))

  const evalJson = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Runtime evaluation error')
    }
    return res.result.value
  }

  const benchExpr = (preset) => `
    (async () => {
      const api = window.__crowfootV2;
      const loaded = api.loadPreset('${preset}');
      const eng = api.engine;

      // 1. Fit-to-View overview pan + zoom sweep across all 3 LOD tiers (90 frames)
      const baseCam = eng.getCamera();
      const overviewFrames = [];
      for (let i = 0; i < 90; i++) {
        const t = i < 45 ? i / 45 : (90 - i) / 45;
        const zoom = 0.14 + t * 0.96; // 0.14 (group-only) -> 0.35 (table-name) -> 1.10 (full)
        eng.setCamera({
          x: baseCam.x - Math.sin(i * 0.15) * 240,
          y: baseCam.y - Math.cos(i * 0.15) * 160,
          zoom,
        });
        overviewFrames.push(eng.renderNow());
      }
      const overviewSorted = overviewFrames.slice().sort((a, b) => a - b);
      const overviewAvgMs = overviewFrames.reduce((a, b) => a + b, 0) / overviewFrames.length;
      const overviewP95Ms = overviewSorted[Math.floor(overviewSorted.length * 0.95)] ?? 0;
      const overviewBudgetFps = Math.min(120, Math.round(1000 / Math.max(0.1, overviewAvgMs)));

      // 2. Full-detail LOD (zoom = 0.65) continuous pan (60 frames, includes OffscreenCanvas cache warmup)
      const fullFrames = [];
      for (let i = 0; i < 60; i++) {
        eng.setCamera({
          x: -i * 42,
          y: -Math.sin(i * 0.2) * 180,
          zoom: 0.65,
        });
        fullFrames.push(eng.renderNow());
      }
      const fullSorted = fullFrames.slice().sort((a, b) => a - b);
      const fullAvgMs = fullFrames.reduce((a, b) => a + b, 0) / fullFrames.length;
      const fullP95Ms = fullSorted[Math.floor(fullSorted.length * 0.95)] ?? 0;
      const fullBudgetFps = Math.min(120, Math.round(1000 / Math.max(0.1, fullAvgMs)));

      // 3. Hub table hover frame time (overlay-only redraw, 40 transitions)
      eng.setCamera({ x: 60, y: 60, zoom: 0.75 });
      eng.renderNow();
      const hoverTimes = [];
      const hubs = ['auth_hub_1', 'org_hub_2', 'billing_hub_3', null];
      for (let i = 0; i < 40; i++) {
        eng.hoverTable(hubs[i % hubs.length]);
        await new Promise((r) => requestAnimationFrame(r));
        hoverTimes.push(eng.getStats().lastFrameMs);
      }
      eng.hoverTable(null);
      const avgHoverMs = hoverTimes.reduce((a, b) => a + b, 0) / hoverTimes.length;
      const maxHoverMs = Math.max(...hoverTimes);

      // 4. Native OffscreenCanvas PNG export (viewport & whole diagram)
      const tPngView = performance.now();
      const viewBlob = await eng.exportPng({ scope: 'viewport' });
      const pngViewMs = performance.now() - tPngView;

      const tPngWhole = performance.now();
      const wholeBlob = await eng.exportPng({ scope: 'whole' });
      const pngWholeMs = performance.now() - tPngWhole;

      return {
        preset: '${preset}',
        tables: loaded.tableCount,
        columns: loaded.columnCount,
        relations: loaded.relationCount,
        groups: loaded.groupCount,
        loadAndFirstDrawMs: Number(loaded.loadMs.toFixed(2)),
        overviewZoomPanAvgMs: Number(overviewAvgMs.toFixed(2)),
        overviewZoomPanP95Ms: Number(overviewP95Ms.toFixed(2)),
        overviewBudgetFps,
        fullLodPanAvgMs: Number(fullAvgMs.toFixed(2)),
        fullLodPanP95Ms: Number(fullP95Ms.toFixed(2)),
        fullLodBudgetFps: fullBudgetFps,
        hoverOverlayAvgMs: Number(avgHoverMs.toFixed(2)),
        hoverOverlayMaxMs: Number(maxHoverMs.toFixed(2)),
        pngViewportMs: Number(pngViewMs.toFixed(1)),
        pngViewportKb: Math.round(viewBlob.size / 1024),
        pngWholeMs: Number(pngWholeMs.toFixed(1)),
        pngWholeKb: Math.round(wholeBlob.size / 1024),
      };
    })()
  `

  const r150 = await evalJson(benchExpr('150'))
  const r300 = await evalJson(benchExpr('300'))
  console.log(JSON.stringify([r150, r300], null, 2))
  cdp.close()
} finally {
  cleanup()
}
