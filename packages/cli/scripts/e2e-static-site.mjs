import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'

const pkgDir = resolve(import.meta.dirname, '..')
const repoRoot = resolve(pkgDir, '../..')
const cliBin = resolve(pkgDir, 'dist/bin.js')
const demoDir = resolve(repoRoot, 'demo')
const demoSqlPath = resolve(demoDir, 'schema.sql')
const CHROME_PATH =
  process.env.CHROME_PATH ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

const getFreePort = () =>
  new Promise((resolvePort, reject) => {
    const srv = createNetServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
    srv.on('error', reject)
  })

const startStaticServer = (rootDir) =>
  new Promise((resolveSrv, reject) => {
    const notFoundPaths = []
    const server = createServer((req, res) => {
      const cleanUrl = (req.url ?? '/').split('?')[0] ?? '/'
      const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '')
      const full = resolve(rootDir, rel)
      if (!full.startsWith(rootDir) || !existsSync(full)) {
        if (cleanUrl !== '/favicon.ico') {
          notFoundPaths.push(cleanUrl)
        }
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('Not Found')
        return
      }
      const ext = extname(full).toLowerCase()
      res.writeHead(200, {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      })
      res.end(readFileSync(full))
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      resolveSrv({
        url: `http://127.0.0.1:${port}/`,
        notFoundPaths,
        close: () => new Promise((r) => server.close(() => r())),
      })
    })
    server.on('error', reject)
  })

const runCliJson = (args) => {
  const stdout = execFileSync(process.execPath, [cliBin, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

const buildSyntheticSchema300 = () => {
  const tables = {}
  const domainCount = 15
  const tablesPerDomain = 20 // 300 total

  for (let d = 0; d < domainCount; d++) {
    const hubName = `d${d}_t0`
    for (let t = 0; t < tablesPerDomain; t++) {
      const name = `d${d}_t${t}`
      const isOrphan = t >= 18 // 30 orphan tables total (2 per domain)
      const columns = {
        id: {
          name: 'id',
          type: 'bigint',
          default: null,
          check: null,
          notNull: true,
          comment: null,
        },
      }
      for (let c = 1; c <= 10; c++) {
        const colName = `col_${c}`
        columns[colName] = {
          name: colName,
          type: c % 3 === 0 ? 'timestamptz' : c % 2 === 0 ? 'integer' : 'text',
          default: null,
          check: null,
          notNull: c <= 4,
          comment: null,
        }
      }

      const constraints = {
        [`${name}_pkey`]: {
          type: 'PRIMARY KEY',
          name: `${name}_pkey`,
          columnNames: ['id'],
        },
      }

      if (!isOrphan && t > 0) {
        const refCol = 'hub_id'
        columns[refCol] = {
          name: refCol,
          type: 'bigint',
          default: null,
          check: null,
          notNull: true,
          comment: null,
        }
        constraints[`${name}_hub_fk`] = {
          type: 'FOREIGN KEY',
          name: `${name}_hub_fk`,
          columnNames: [refCol],
          targetTableName: hubName,
          targetColumnNames: ['id'],
          updateConstraint: 'NO_ACTION',
          deleteConstraint: 'CASCADE',
        }
        if (t > 1 && t % 2 === 0) {
          const prevCol = 'parent_id'
          columns[prevCol] = {
            name: prevCol,
            type: 'bigint',
            default: null,
            check: null,
            notNull: false,
            comment: null,
          }
          constraints[`${name}_parent_fk`] = {
            type: 'FOREIGN KEY',
            name: `${name}_parent_fk`,
            columnNames: [prevCol],
            targetTableName: `d${d}_t${t - 1}`,
            targetColumnNames: ['id'],
            updateConstraint: 'NO_ACTION',
            deleteConstraint: 'SET_NULL',
          }
        }
      }

      if (!isOrphan && t === 0 && d > 0) {
        columns.core_ref_id = {
          name: 'core_ref_id',
          type: 'bigint',
          default: null,
          check: null,
          notNull: false,
          comment: null,
        }
        constraints[`${name}_core_fk`] = {
          type: 'FOREIGN KEY',
          name: `${name}_core_fk`,
          columnNames: ['core_ref_id'],
          targetTableName: 'd0_t0',
          targetColumnNames: ['id'],
          updateConstraint: 'NO_ACTION',
          deleteConstraint: 'NO_ACTION',
        }
      }

      tables[name] = {
        name,
        comment: null,
        columns,
        indexes: {},
        constraints,
      }
    }
  }

  return { tables, enums: {}, extensions: {} }
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((resolveConn, reject) => {
      this.ws.addEventListener('open', () => resolveConn())
      this.ws.addEventListener('error', (err) => reject(err))
    })
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) rej(new Error(msg.error.message))
        else res(msg.result)
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method) ?? []
        for (const fn of handlers) fn(msg.params)
      }
    })
  }

  on(method, fn) {
    const arr = this.listeners.get(method) ?? []
    arr.push(fn)
    this.listeners.set(method, arr)
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolveCmd, rejectCmd) => {
      this.pending.set(id, { resolve: resolveCmd, reject: rejectCmd })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(
        `Page eval exception: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception ?? '')}`,
      )
    }
    return res.result?.value
  }

  close() {
    this.ws?.close()
  }
}

const waitForTargetWs = async (debugPort) => {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json`)
      if (res.ok) {
        const list = await res.json()
        const page = list.find(
          (t) => t.type === 'page' && t.webSocketDebuggerUrl,
        )
        if (page) return page.webSocketDebuggerUrl
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 120))
  }
  throw new Error('Timed out waiting for Chrome DevTools target')
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
}

const main = async () => {
  assert(existsSync(cliBin), `CLI binary not built: ${cliBin}`)
  assert(existsSync(demoSqlPath), `demo/schema.sql not found: ${demoSqlPath}`)
  assert(existsSync(CHROME_PATH), `Chrome not found: ${CHROME_PATH}`)

  const workDir = mkdtempSync(join(tmpdir(), 'cf-v2-e2e-'))
  let chromeProc = null
  let cdp = null
  let srvDemo = null
  let srv300 = null

  try {
    // -----------------------------------------------------------------------
    // Scenario 1: Real demo/schema.sql + modified v2.sql with --baseline Diff
    // -----------------------------------------------------------------------
    const v1Sql = readFileSync(demoSqlPath, 'utf8')
    const v1Path = join(workDir, 'v1.sql')
    const v2Path = join(workDir, 'v2.sql')
    const demoSiteDir = join(workDir, 'site-demo')

    writeFileSync(v1Path, v1Sql, 'utf8')
    writeFileSync(
      v2Path,
      `${v1Sql}
ALTER TABLE public.words ADD COLUMN jlpt_rank smallint;
CREATE TABLE public.word_tags (
  id bigint PRIMARY KEY,
  word_id bigint NOT NULL REFERENCES public.words(id),
  label text NOT NULL
);
DROP TABLE public.feedback_survey;
`,
      'utf8',
    )

    const tDemoBuildStart = performance.now()
    const demoBuild = runCliJson([
      'erd',
      'build',
      '--input',
      v2Path,
      '--baseline',
      v1Path,
      '--layout-dir',
      demoDir,
      '--output-dir',
      demoSiteDir,
      '--json',
    ])
    const demoBuildMs = Math.round(performance.now() - tDemoBuildStart)

    assert(
      demoBuild.exitCode === 0,
      `demo build exitCode=${demoBuild.exitCode}`,
    )
    assert(demoBuild.siteCopied === true, 'demo siteCopied must be true')
    assert(
      demoBuild.diffSummary?.tablesAdded === 1,
      `expected +1 added table, got ${demoBuild.diffSummary?.tablesAdded}`,
    )
    assert(
      demoBuild.diffSummary?.tablesRemoved === 1,
      `expected -1 removed table, got ${demoBuild.diffSummary?.tablesRemoved}`,
    )
    assert(
      demoBuild.diffSummary?.tablesModified === 1,
      `expected ~1 modified table, got ${demoBuild.diffSummary?.tablesModified}`,
    )
    assert(
      demoBuild.diffSummary?.relationsAdded === 1,
      `expected +1 added relation, got ${demoBuild.diffSummary?.relationsAdded}`,
    )
    for (const f of [
      'index.html',
      'schema.json',
      'diff.json',
      'layout.json',
      'groups.json',
      'memos.json',
      'serve.json',
    ]) {
      assert(existsSync(join(demoSiteDir, f)), `missing built file ${f}`)
    }

    // -----------------------------------------------------------------------
    // Scenario 2: 300-table arrange + arrange --check + build
    // -----------------------------------------------------------------------
    const dir300 = join(workDir, 'scale-300')
    const site300Dir = join(workDir, 'site-300')
    const schema300Path = join(workDir, 'schema300.json')
    writeFileSync(
      schema300Path,
      JSON.stringify(buildSyntheticSchema300()),
      'utf8',
    )

    const arrange300 = runCliJson([
      'erd',
      'arrange',
      '--input',
      schema300Path,
      '--layout-dir',
      dir300,
      '--json',
    ])
    assert(
      arrange300.exitCode === 0,
      `300-table arrange failed: ${JSON.stringify(arrange300)}`,
    )
    assert(
      arrange300.overlaps.length === 0,
      `300-table arrange left ${arrange300.overlaps.length} overlaps`,
    )
    assert(
      arrange300.unplaced.length === 0,
      `300-table arrange left ${arrange300.unplaced.length} unplaced`,
    )

    const check300 = runCliJson([
      'erd',
      'arrange',
      '--input',
      schema300Path,
      '--layout-dir',
      dir300,
      '--check',
      '--json',
    ])
    assert(check300.exitCode === 0, `300-table arrange --check failed`)
    assert(check300.overlaps.length === 0, `300-table check found overlaps`)

    const tBuild300Start = performance.now()
    const build300 = runCliJson([
      'erd',
      'build',
      '--input',
      schema300Path,
      '--layout-dir',
      dir300,
      '--output-dir',
      site300Dir,
      '--json',
    ])
    const build300Ms = Math.round(performance.now() - tBuild300Start)
    assert(build300.exitCode === 0, '300-table build failed')
    assert(
      build300.counts.tables === 300,
      `expected 300 tables, got ${build300.counts.tables}`,
    )

    // -----------------------------------------------------------------------
    // Launch Headless Chrome & verify BOTH static sites
    // -----------------------------------------------------------------------
    srvDemo = await startStaticServer(demoSiteDir)
    srv300 = await startStaticServer(site300Dir)

    const debugPort = await getFreePort()
    const userDataDir = join(workDir, 'chrome-profile')
    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
        'about:blank',
      ],
      { stdio: 'ignore' },
    )

    const wsUrl = await waitForTargetWs(debugPort)
    cdp = new CdpClient(wsUrl)
    await cdp.connect()
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    })

    const consoleErrors = []
    const pageExceptions = []
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        consoleErrors.push(
          params.args.map((a) => a.value ?? a.description ?? '').join(' '),
        )
      }
    })
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageExceptions.push(params.exceptionDetails?.text ?? 'exception')
    })

    const waitReady = async () => {
      const start = performance.now()
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        const ready = await cdp.evaluate(`(() => {
          const s = window.__crowfootSite;
          const eng = s?.getEngine?.();
          return Boolean(
            s &&
            s.getStatus() === 'ready' &&
            eng !== null &&
            eng.getSnapshot().stats.totalTables > 0 &&
            (!s.hasDiff() || Boolean(document.querySelector('[data-testid="cf-diff-controls"]')))
          );
        })()`)
        if (ready) return Math.round(performance.now() - start)
        await new Promise((r) => setTimeout(r, 40))
      }
      const diag = await cdp.evaluate(`(() => {
        const s = window.__crowfootSite;
        const eng = s?.getEngine?.();
        return {
          status: s?.getStatus?.(),
          hasDiff: s?.hasDiff?.(),
          engineSnap: eng?.getSnapshot?.() ?? null,
          hasControls: Boolean(document.querySelector('[data-testid="cf-diff-controls"]')),
        };
      })()`)
      throw new Error(
        `Timed out waiting for static site ready: ${JSON.stringify(diag)}`,
      )
    }

    // --- Verify Scenario 1 in Chrome ---
    await cdp.send('Page.navigate', { url: srvDemo.url })
    const demoLoadMs = await waitReady()

    const demoCheck = await cdp.evaluate(`(async () => {
      const site = window.__crowfootSite;
      const engine = site.getEngine();
      const hasControls = Boolean(document.querySelector('[data-testid="cf-diff-controls"]'));
      const badgeText = document.querySelector('[data-testid="cf-diff-summary-badge"]')?.textContent ?? '';
      const modes = [];
      for (const [testid, expected] of [
        ['cf-diff-overlay', 'overlay'],
        ['cf-diff-only', 'only'],
        ['cf-diff-off', 'off'],
        ['cf-diff-overlay', 'overlay'],
      ]) {
        const btn = document.querySelector('[data-testid="' + testid + '"]');
        btn?.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        modes.push({
          expected,
          actual: engine.getSnapshot().diffMode,
          visibleTables: engine.getSnapshot().stats.visibleTables,
        });
      }

      // Edit Mode E2E: toggle Edit Mode -> move table -> Undo -> Redo -> add Memo -> Copy Share Link
      document.querySelector('[data-testid="cf-toggle-edit-mode"]')?.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const editModeOn = engine.getSnapshot().editMode;

      const beforeDoc = engine.getDocument();
      const targetTable = beforeDoc.tables.find((t) => t.id === 'words') ?? beforeDoc.tables[0];
      const origX = Math.round(targetTable.x);
      const origY = Math.round(targetTable.y);
      const movedX = origX + 180;
      const movedY = origY + 95;
      engine.applyTablePositions({ [targetTable.id]: { x: movedX, y: movedY } }, { fit: false, recordHistory: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const canUndoAfterMove = engine.getSnapshot().canUndo;
      document.querySelector('[data-testid="cf-undo"]')?.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const afterUndo = engine.getDocument().tables.find((t) => t.id === targetTable.id);
      const undoRestored = Math.round(afterUndo.x) === origX && Math.round(afterUndo.y) === origY;

      document.querySelector('[data-testid="cf-redo"]')?.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const afterRedo = engine.getDocument().tables.find((t) => t.id === targetTable.id);
      const redoReapplied = Math.round(afterRedo.x) === movedX && Math.round(afterRedo.y) === movedY;

      const memosBefore = engine.getDocument().memos.length;
      document.querySelector('[data-testid="cf-add-memo-btn"]')?.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const memosAfter = engine.getDocument().memos.length;

      document.querySelector('[data-testid="cf-copy-share-link"]')?.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const shareUrl = window.location.href;

      return {
        tableCount: site.getTableCount(),
        hasDiff: site.hasDiff(),
        hasControls,
        badgeText,
        modes,
        edit: {
          editModeOn,
          movedTableId: targetTable.id,
          movedX,
          movedY,
          canUndoAfterMove,
          undoRestored,
          redoReapplied,
          memosBefore,
          memosAfter,
          shareUrl,
        },
      };
    })()`)

    assert(
      demoCheck.hasDiff === true,
      'Chrome demo site must report hasDiff=true',
    )
    assert(
      demoCheck.hasControls === true,
      'Diff controls must be visible in toolbar',
    )
    assert(
      demoCheck.tableCount === 23,
      `expected 23 tables in demo v2, got ${demoCheck.tableCount}`,
    )
    for (const m of demoCheck.modes) {
      assert(
        m.actual === m.expected,
        `Diff mode toggle mismatch: expected ${m.expected}, got ${m.actual}`,
      )
    }
    assert(
      demoCheck.edit.editModeOn === true,
      'Edit mode toggle did not activate',
    )
    assert(
      demoCheck.edit.canUndoAfterMove === true,
      'canUndo should be true after moving table',
    )
    assert(
      demoCheck.edit.undoRestored === true,
      'Undo did not restore table position',
    )
    assert(
      demoCheck.edit.redoReapplied === true,
      'Redo did not reapply table position',
    )
    assert(
      demoCheck.edit.memosAfter === demoCheck.edit.memosBefore + 1,
      'Add memo did not increment memo count',
    )
    assert(
      demoCheck.edit.shareUrl.includes('positions='),
      `Share URL missing positions param: ${demoCheck.edit.shareUrl}`,
    )

    // Cross-package E2E round-trip: Chrome Copy Share Link -> CLI `erd from-link`
    const extractedDir = join(workDir, 'from-link-extracted')
    const fromLinkReport = runCliJson([
      'erd',
      'from-link',
      demoCheck.edit.shareUrl,
      '--output-dir',
      extractedDir,
      '--json',
    ])
    assert(
      fromLinkReport.positionsUpdated >= 1,
      `from-link did not update positions: ${JSON.stringify(fromLinkReport)}`,
    )
    assert(
      fromLinkReport.memosCount === demoCheck.edit.memosAfter,
      `from-link memosCount mismatch: expected ${demoCheck.edit.memosAfter}, got ${fromLinkReport.memosCount}`,
    )
    const extractedLayout = JSON.parse(
      readFileSync(join(extractedDir, 'layout.json'), 'utf8'),
    )
    assert(
      extractedLayout[demoCheck.edit.movedTableId]?.x ===
        demoCheck.edit.movedX &&
        extractedLayout[demoCheck.edit.movedTableId]?.y ===
          demoCheck.edit.movedY,
      `from-link extracted position mismatch for ${demoCheck.edit.movedTableId}`,
    )

    assert(
      consoleErrors.length === 0,
      `Demo site console errors: ${consoleErrors.join('; ')}`,
    )
    assert(
      pageExceptions.length === 0,
      `Demo site page exceptions: ${pageExceptions.join('; ')}`,
    )

    // --- Verify Scenario 2 (300 tables: pan/zoom + Edit Mode live drag) in Chrome ---
    await cdp.send('Page.navigate', { url: srv300.url })
    const load300Ms = await waitReady()

    const perf300 = await cdp.evaluate(`(async () => {
      const site = window.__crowfootSite;
      const engine = site.getEngine();
      engine.fitView(0);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const drawSamples = [];
      const rafSamples = [];
      let prev = performance.now();
      for (let i = 0; i < 60; i++) {
        const cam = engine.getCamera();
        engine.setCamera({
          x: cam.x + (i % 2 === 0 ? 18 : -14),
          y: cam.y + (i % 3 === 0 ? 10 : -8),
          zoom: cam.zoom * (i % 2 === 0 ? 1.005 : 0.995),
        });
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        rafSamples.push(now - prev);
        drawSamples.push(engine.getStats().lastFrameMs);
        prev = now;
      }

      // Edit Mode live drag benchmark on 300 tables
      engine.setEditMode(true);
      const t0 = engine.getDocument().tables[0];
      const dragDrawSamples = [];
      for (let i = 0; i < 30; i++) {
        engine.applyTablePositions(
          { [t0.id]: { x: t0.x + i * 6, y: t0.y + i * 4 } },
          { fit: false, recordHistory: false },
        );
        await new Promise((r) => requestAnimationFrame(r));
        dragDrawSamples.push(engine.getStats().lastFrameMs);
      }

      const sortedDraw = [...drawSamples].sort((a, b) => a - b);
      const avgDraw = drawSamples.reduce((a, b) => a + b, 0) / drawSamples.length;
      const p95Draw = sortedDraw[Math.min(sortedDraw.length - 1, Math.floor(sortedDraw.length * 0.95))];
      const avgRaf = rafSamples.reduce((a, b) => a + b, 0) / rafSamples.length;

      const sortedDrag = [...dragDrawSamples].sort((a, b) => a - b);
      const avgDrag = dragDrawSamples.reduce((a, b) => a + b, 0) / dragDrawSamples.length;
      const p95Drag = sortedDrag[Math.min(sortedDrag.length - 1, Math.floor(sortedDrag.length * 0.95))];

      return {
        tableCount: site.getTableCount(),
        hasDiff: site.hasDiff(),
        avgDrawMs: Number(avgDraw.toFixed(2)),
        p95DrawMs: Number(p95Draw.toFixed(2)),
        avgRafMs: Number(avgRaf.toFixed(2)),
        dragAvgDrawMs: Number(avgDrag.toFixed(2)),
        dragP95DrawMs: Number(p95Drag.toFixed(2)),
      };
    })()`)

    assert(
      perf300.tableCount === 300,
      `expected 300 tables loaded, got ${perf300.tableCount}`,
    )
    assert(
      perf300.hasDiff === false,
      '300-table site without diff.json must report hasDiff=false',
    )
    assert(
      srv300.notFoundPaths.length === 0,
      `300-table site requested missing files (404): ${srv300.notFoundPaths.join(', ')}`,
    )
    assert(
      consoleErrors.length === 0,
      `300-table site console errors: ${consoleErrors.join('; ')}`,
    )
    assert(
      pageExceptions.length === 0,
      `300-table site page exceptions: ${pageExceptions.join('; ')}`,
    )

    // --- Scenario 3: Post-build arrange, post-build sidecar copy, and baseline-to-no-baseline rebuild ---
    const postBuildSql = join(workDir, 'post-build.sql')
    const postBuildBaseSql = join(workDir, 'post-build-base.sql')
    const postBuildOut = join(workDir, 'site-post-build')
    writeFileSync(
      postBuildBaseSql,
      `
CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE orders (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
`,
      'utf8',
    )
    writeFileSync(
      postBuildSql,
      `
CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE orders (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE items (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id));
`,
      'utf8',
    )

    // 3a. Clean build without sidecars or --baseline -> 0 404s
    runCliJson([
      'erd',
      'build',
      '--input',
      postBuildSql,
      '--output-dir',
      postBuildOut,
      '--json',
    ])
    const srvPost = await startStaticServer(postBuildOut)
    try {
      await cdp.send('Page.navigate', { url: srvPost.url })
      await waitReady()
      assert(
        srvPost.notFoundPaths.length === 0,
        `Post-build clean site requested missing files (404): ${srvPost.notFoundPaths.join(', ')}`,
      )

      // 3b. Run `erd arrange` AFTER `erd build` -> viewer must read the newly written layout.json
      runCliJson([
        'erd',
        'arrange',
        '--input',
        postBuildSql,
        '--layout-dir',
        postBuildOut,
        '--json',
      ])
      const arrangedLayout = JSON.parse(
        readFileSync(join(postBuildOut, 'layout.json'), 'utf8'),
      )
      await cdp.send('Page.navigate', { url: `${srvPost.url}?step=arranged` })
      await waitReady()
      const afterArrange = await cdp.evaluate(`(() => {
        const eng = window.__crowfootSite.getEngine();
        const doc = eng.getDocument();
        return Object.fromEntries(doc.tables.map((t) => [t.id, { x: Math.round(t.x), y: Math.round(t.y) }]));
      })()`)
      for (const [name, pos] of Object.entries(arrangedLayout)) {
        assert(
          afterArrange[name]?.x === pos.x && afterArrange[name]?.y === pos.y,
          `Viewer ignored post-build erd arrange layout for ${name}: expected (${pos.x},${pos.y}), got (${afterArrange[name]?.x},${afterArrange[name]?.y})`,
        )
      }

      // 3c. Copy custom sidecars into dist AFTER `erd build` -> viewer must read all three
      const copiedLayout = {
        users: { x: 111, y: 222 },
        orders: { x: 555, y: 222 },
        items: { x: 999, y: 222 },
      }
      const copiedGroups = [
        { id: 'g-copy', name: 'Copied Group', tableNames: ['users', 'orders'] },
      ]
      const copiedMemos = [
        {
          id: 'm-copy',
          text: 'Copied Memo',
          x: 50,
          y: 500,
          width: 220,
          height: 110,
        },
      ]
      writeFileSync(
        join(postBuildOut, 'layout.json'),
        JSON.stringify(copiedLayout, null, 2),
      )
      writeFileSync(
        join(postBuildOut, 'groups.json'),
        JSON.stringify(copiedGroups, null, 2),
      )
      writeFileSync(
        join(postBuildOut, 'memos.json'),
        JSON.stringify(copiedMemos, null, 2),
      )
      await cdp.send('Page.navigate', { url: `${srvPost.url}?step=copied` })
      await waitReady()
      const afterCopy = await cdp.evaluate(`(() => {
        const eng = window.__crowfootSite.getEngine();
        const doc = eng.getDocument();
        return {
          users: doc.tables.find((t) => t.id === 'users'),
          groupIds: doc.groups.map((g) => g.id),
          memoIds: doc.memos.map((m) => m.id),
        };
      })()`)
      assert(
        Math.round(afterCopy.users?.x ?? -1) === 111 &&
          Math.round(afterCopy.users?.y ?? -1) === 222,
        `Viewer ignored post-build copied layout.json: got (${afterCopy.users?.x},${afterCopy.users?.y})`,
      )
      assert(
        afterCopy.groupIds.includes('g-copy'),
        `Viewer ignored post-build copied groups.json: got ${JSON.stringify(afterCopy.groupIds)}`,
      )
      assert(
        afterCopy.memoIds.includes('m-copy'),
        `Viewer ignored post-build copied memos.json: got ${JSON.stringify(afterCopy.memoIds)}`,
      )

      // 3d. Build with --baseline, then rebuild WITHOUT --baseline -> stale diff must not show, sidecars must stay intact, 0 404s
      runCliJson([
        'erd',
        'build',
        '--input',
        postBuildSql,
        '--baseline',
        postBuildBaseSql,
        '--output-dir',
        postBuildOut,
        '--json',
      ])
      runCliJson([
        'erd',
        'build',
        '--input',
        postBuildSql,
        '--output-dir',
        postBuildOut,
        '--json',
      ])
      await cdp.send('Page.navigate', { url: `${srvPost.url}?step=rebuilt` })
      await waitReady()
      const afterRebuild = await cdp.evaluate(`(() => {
        const site = window.__crowfootSite;
        const doc = site.getEngine().getDocument();
        return {
          hasDiff: site.hasDiff(),
          groupIds: doc.groups.map((g) => g.id),
          memoIds: doc.memos.map((m) => m.id),
        };
      })()`)
      assert(
        afterRebuild.hasDiff === false,
        'Rebuild without --baseline must not show stale diff.json',
      )
      assert(
        afterRebuild.groupIds.includes('g-copy') &&
          afterRebuild.memoIds.includes('m-copy'),
        'Rebuild without --layout-dir must preserve existing sidecars in output-dir',
      )
      assert(
        srvPost.notFoundPaths.length === 0,
        `Post-build flows had 404s: ${srvPost.notFoundPaths.join(', ')}`,
      )
    } finally {
      await srvPost.close()
    }

    const summary = {
      scenario1_demo_diff_and_edit: {
        cliBuildMs: demoBuildMs,
        chromeLoadMs: demoLoadMs,
        tables: demoCheck.tableCount,
        diffSummary: demoBuild.diffSummary,
        diffBadgeText: demoCheck.badgeText,
        diffModesVerified: demoCheck.modes,
        editVerified: {
          editModeOn: demoCheck.edit.editModeOn,
          undoRestored: demoCheck.edit.undoRestored,
          redoReapplied: demoCheck.edit.redoReapplied,
          memosDelta: `${demoCheck.edit.memosBefore}->${demoCheck.edit.memosAfter}`,
          shareLinkRoundTrip: {
            positionsUpdated: fromLinkReport.positionsUpdated,
            memosCount: fromLinkReport.memosCount,
            movedTableMatches: true,
          },
        },
        consoleErrors: consoleErrors.length,
        pageExceptions: pageExceptions.length,
      },
      scenario2_scale_300: {
        arrangeMs: arrange300.elapsedMs,
        arrangeCheckMs: check300.elapsedMs,
        arrangeOverlaps: check300.overlaps.length,
        cliBuildMs: build300Ms,
        chromeLoadMs: load300Ms,
        tables: perf300.tableCount,
        avgDrawMs: perf300.avgDrawMs,
        p95DrawMs: perf300.p95DrawMs,
        avgRafMs: perf300.avgRafMs,
        dragAvgDrawMs: perf300.dragAvgDrawMs,
        dragP95DrawMs: perf300.dragP95DrawMs,
        consoleErrors: consoleErrors.length,
        pageExceptions: pageExceptions.length,
      },
    }

    console.log(JSON.stringify(summary, null, 2))
  } finally {
    cdp?.close()
    if (chromeProc) {
      await new Promise((done) => {
        chromeProc.once('exit', () => done())
        chromeProc.kill('SIGKILL')
        setTimeout(done, 1000)
      })
    }
    if (srvDemo) await srvDemo.close()
    if (srv300) await srv300.close()
    rmSync(workDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    })
  }
}

await main()
