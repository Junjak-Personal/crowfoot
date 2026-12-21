import { performance } from 'node:perf_hooks'
import {
  computeFitCamera,
  getViewportWorldBounds,
  panCamera,
  zoomCameraAt,
} from '../src/camera.ts'
import {
  generateSyntheticErd,
  type SyntheticPreset,
} from '../src/fixtures/syntheticSchema.ts'
import {
  computeGroupMetrics,
  computeRelationBounds,
  computeTableMetrics,
  createCanvasTextMeasurer,
  resolveRelationEndpoints,
  unionBoxes,
} from '../src/geometry.ts'
import { SpatialIndex } from '../src/spatial.ts'

const runPresetBench = (preset: SyntheticPreset) => {
  const t0 = performance.now()
  const doc = generateSyntheticErd(preset)
  const genMs = performance.now() - t0

  const measureText = createCanvasTextMeasurer()
  const fonts = {
    header: '600 13px sans-serif',
    column: '400 12px sans-serif',
    type: '400 11px monospace',
  }

  const t1 = performance.now()
  const tablesById = new Map(doc.tables.map((t) => [t.id, t]))
  const tableMetrics = new Map(
    doc.tables.map((t) => [t.id, computeTableMetrics(t, measureText, fonts)]),
  )
  const tableIndex = new SpatialIndex<string>()
  tableIndex.bulkLoad(
    doc.tables.map((t) => ({
      id: t.id,
      box: tableMetrics.get(t.id)!.box,
      payload: t.id,
    })),
  )

  const relIndex = new SpatialIndex<string>()
  const relBoxes: {
    id: string
    box: ReturnType<typeof computeRelationBounds>
    payload: string
  }[] = []
  for (const r of doc.relations) {
    const sm = tableMetrics.get(r.sourceTable)
    const tm = tableMetrics.get(r.targetTable)
    if (!sm || !tm) continue
    relBoxes.push({
      id: r.id,
      box: computeRelationBounds(resolveRelationEndpoints(r, sm, tm, false)),
      payload: r.id,
    })
  }
  relIndex.bulkLoad(relBoxes)

  for (const g of doc.groups) {
    computeGroupMetrics(g, tableMetrics, tablesById, measureText, fonts.header)
  }
  const indexBuildMs = performance.now() - t1

  const bounds = unionBoxes(
    Array.from(tableMetrics.values()).map((m) => m.box),
  )!
  let cam = computeFitCamera(bounds, 1440, 900, 48, 1)

  // 1,000 simulated pan/zoom viewport culling frames
  const t2 = performance.now()
  let totalVisibleTables = 0
  let totalVisibleRels = 0
  for (let i = 0; i < 1000; i++) {
    cam =
      i % 2 === 0
        ? zoomCameraAt(cam, cam.zoom * (i < 500 ? 1.003 : 0.997), {
            x: 720,
            y: 450,
          })
        : panCamera(cam, 4, -2)
    const view = getViewportWorldBounds(1440, 900, cam, 120)
    totalVisibleTables += tableIndex.queryRect(view).length
    totalVisibleRels += relIndex.queryRect(view).length
  }
  const cullPerFrameMs = (performance.now() - t2) / 1000

  // 10,000 pointer hit-test queries
  const t3 = performance.now()
  let hits = 0
  for (let i = 0; i < 10_000; i++) {
    const target = tableMetrics.get(doc.tables[i % doc.tables.length]!.id)!.box
    hits += tableIndex.queryPoint({
      x: target.x + target.width * 0.5,
      y: target.y + target.height * 0.5,
    }).length
  }
  const hitTestUs = ((performance.now() - t3) * 1000) / 10_000

  const colCount = doc.tables.reduce((acc, t) => acc + t.columns.length, 0)
  return {
    preset,
    tables: doc.tables.length,
    columns: colCount,
    relations: doc.relations.length,
    groups: doc.groups.length,
    genMs: Number(genMs.toFixed(2)),
    geometryAndRTreeBuildMs: Number(indexBuildMs.toFixed(2)),
    cullPerFrameMs: Number(cullPerFrameMs.toFixed(4)),
    avgVisibleTables: Math.round(totalVisibleTables / 1000),
    avgVisibleRels: Math.round(totalVisibleRels / 1000),
    hitTestUs: Number(hitTestUs.toFixed(2)),
    hitsVerified: hits,
  }
}

const results = [runPresetBench('150'), runPresetBench('300')]
console.log(JSON.stringify(results, null, 2))
