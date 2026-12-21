import {
  type DiffDisplayMode,
  type EngineStats,
  ErdEngine,
  generateSyntheticErd,
  type SyntheticPreset,
} from '../src/index.ts'

declare global {
  interface Window {
    __crowfootV2?: {
      engine: ErdEngine
      loadPreset: (preset: SyntheticPreset) => {
        tableCount: number
        columnCount: number
        relationCount: number
        groupCount: number
        loadMs: number
      }
      setDiffMode: (mode: DiffDisplayMode) => void
    }
  }
}

const host = document.getElementById('canvas-host')
if (!host) throw new Error('Missing #canvas-host element')

const elFps = document.getElementById('hud-fps')
const elFrame = document.getElementById('hud-frame')
const elLod = document.getElementById('hud-lod')
const elZoom = document.getElementById('hud-zoom')
const elTables = document.getElementById('hud-tables')
const elRels = document.getElementById('hud-rels')
const elHover = document.getElementById('hud-hover')
const elDiff = document.getElementById('hud-diff')
const elToast = document.getElementById('toast')

const showToast = (message: string): void => {
  if (!elToast) return
  elToast.textContent = message
  elToast.hidden = false
  setTimeout(() => {
    elToast.hidden = true
  }, 2600)
}

const updateHud = (stats: EngineStats): void => {
  if (elFps) elFps.textContent = String(stats.fps)
  if (elFrame) elFrame.textContent = `${stats.lastFrameMs.toFixed(2)} ms`
  if (elLod) elLod.textContent = stats.lodTier
  if (elZoom) elZoom.textContent = `${Math.round(stats.zoom * 100)}%`
  if (elTables)
    elTables.textContent = `${stats.visibleTables} / ${stats.totalTables}`
  if (elRels)
    elRels.textContent = `${stats.visibleRelations} / ${stats.totalRelations}`
  if (elHover) elHover.textContent = stats.hoveredTableId ?? '—'
}

const engine = new ErdEngine(host, {
  onStats: updateHud,
})

const btn150 = document.getElementById('btn-150')
const btn300 = document.getElementById('btn-300')
const diffOff = document.getElementById('diff-off')
const diffOverlay = document.getElementById('diff-overlay')
const diffOnly = document.getElementById('diff-only')

const syncDiffButtons = (mode: DiffDisplayMode): void => {
  diffOff?.classList.toggle('active', mode === 'off')
  diffOverlay?.classList.toggle('active', mode === 'overlay')
  diffOnly?.classList.toggle('active', mode === 'only')
}

const loadPreset = (preset: SyntheticPreset) => {
  const start = performance.now()
  const doc = generateSyntheticErd(preset)
  engine.setDocument(doc)
  const renderMs = engine.renderNow()
  const loadMs = performance.now() - start

  btn150?.classList.toggle('active', preset === '150')
  btn300?.classList.toggle('active', preset === '300')
  syncDiffButtons(doc.diff.mode)

  const columnCount = doc.tables.reduce((acc, t) => acc + t.columns.length, 0)
  const s = doc.diff.summary
  if (elDiff) {
    elDiff.textContent = `+${s.tablesAdded} / −${s.tablesRemoved} / ~${s.tablesModified} tables`
  }
  updateHud(engine.getStats())
  showToast(
    `Loaded ${doc.tables.length} tables (${columnCount} cols, ${doc.relations.length} FKs) in ${loadMs.toFixed(1)} ms (first draw ${renderMs.toFixed(1)} ms)`,
  )

  return {
    tableCount: doc.tables.length,
    columnCount,
    relationCount: doc.relations.length,
    groupCount: doc.groups.length,
    loadMs,
  }
}

btn150?.addEventListener('click', () => loadPreset('150'))
btn300?.addEventListener('click', () => loadPreset('300'))

const setDiff = (mode: DiffDisplayMode): void => {
  engine.setDiffMode(mode)
  syncDiffButtons(mode)
  updateHud(engine.getStats())
}

diffOff?.addEventListener('click', () => setDiff('off'))
diffOverlay?.addEventListener('click', () => setDiff('overlay'))
diffOnly?.addEventListener('click', () => setDiff('only'))

document
  .getElementById('btn-fit')
  ?.addEventListener('click', () => engine.fitView(260))
document
  .getElementById('btn-zoom-in')
  ?.addEventListener('click', () => engine.zoomBy(1.3))
document
  .getElementById('btn-zoom-out')
  ?.addEventListener('click', () => engine.zoomBy(1 / 1.3))

const triggerExport = async (scope: 'whole' | 'viewport'): Promise<void> => {
  const start = performance.now()
  const blob = await engine.exportPng({ scope })
  const elapsed = performance.now() - start
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `crowfoot-v2-${scope}.png`
  link.click()
  URL.revokeObjectURL(url)
  showToast(
    `Exported ${scope} PNG (${(blob.size / 1024).toFixed(0)} KB) in ${elapsed.toFixed(1)} ms`,
  )
}

document.getElementById('btn-export-view')?.addEventListener('click', () => {
  void triggerExport('viewport')
})
document.getElementById('btn-export-whole')?.addEventListener('click', () => {
  void triggerExport('whole')
})

window.__crowfootV2 = {
  engine,
  loadPreset,
  setDiffMode: setDiff,
}

loadPreset('150')
