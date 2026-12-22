import type { ElkNode } from 'elkjs/lib/elk-api'
import type { Point2D } from '../types.ts'
import {
  areAllTablesPinned,
  assembleFlatWorldLayout,
  buildElkGraph,
  estimateTableSizeMap,
  partitionConnectedAndOrphans,
} from './elkGraph.ts'
import { computeGroupedLayout } from './groupLayout.ts'
import type { AutoLayoutInput, AutoLayoutResult } from './types.ts'

type ElkNativeWorkerMessage = {
  readonly id: number
  readonly data?: ElkNode
  readonly error?: { readonly message?: string } | string
}

type PendingRequest = {
  readonly resolve: (value: ElkNode | undefined) => void
  readonly reject: (error: Error) => void
}

let sharedWorker: Worker | null = null
let workerInitPromise: Promise<void> | null = null
let nextRequestId = 1
const pendingRequests = new Map<number, PendingRequest>()

const postWorkerCommand = (
  worker: Worker,
  payload: Record<string, unknown>,
): Promise<ElkNode | undefined> => {
  const id = nextRequestId++
  return new Promise<ElkNode | undefined>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject })
    worker.postMessage({ ...payload, id })
  })
}

const getOrCreateLayoutWorker = async (): Promise<Worker> => {
  if (sharedWorker && workerInitPromise) {
    await workerInitPromise
    return sharedWorker
  }

  // Classic Web Worker directly backed by elkjs's prebuilt `elk-worker.min.js`:
  // works identically in Vite dev server and production builds with zero main-thread blocking.
  const worker = new Worker(
    new URL('elkjs/lib/elk-worker.min.js', import.meta.url),
  )

  worker.addEventListener(
    'message',
    (event: MessageEvent<ElkNativeWorkerMessage>) => {
      const msg = event.data
      const pending = pendingRequests.get(msg.id)
      if (!pending) return
      pendingRequests.delete(msg.id)

      if (msg.error) {
        const errText =
          typeof msg.error === 'string'
            ? msg.error
            : (msg.error.message ?? 'ELK layout worker error')
        pending.reject(new Error(errText))
      } else {
        pending.resolve(msg.data)
      }
    },
  )

  worker.addEventListener('error', (event: ErrorEvent) => {
    const error = new Error(event.message || 'ELK Web Worker error')
    for (const [id, pending] of pendingRequests) {
      pendingRequests.delete(id)
      pending.reject(error)
    }
    sharedWorker?.terminate()
    sharedWorker = null
    workerInitPromise = null
  })

  sharedWorker = worker
  workerInitPromise = postWorkerCommand(worker, {
    cmd: 'register',
    algorithms: ['layered'],
  }).then(() => undefined)

  await workerInitPromise
  return worker
}

const runElkInWorker = async (graph: ElkNode): Promise<ElkNode> => {
  const worker = await getOrCreateLayoutWorker()
  const laidOut = await postWorkerCommand(worker, {
    cmd: 'layout',
    graph,
    layoutOptions: {},
    options: { logging: false, measureExecutionTime: false },
  })
  if (!laidOut) {
    throw new Error('ELK Web Worker returned an empty graph')
  }
  return laidOut
}

const runElkInNodeFallback = async (graph: ElkNode): Promise<ElkNode> => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const elk = new ELK()
  return elk.layout(graph)
}

export const terminateLayoutWorker = (): void => {
  if (!sharedWorker) return
  for (const [id, pending] of pendingRequests) {
    pendingRequests.delete(id)
    pending.reject(new Error('ELK layout worker terminated'))
  }
  sharedWorker.terminate()
  sharedWorker = null
  workerInitPromise = null
}

/**
 * Off-thread ELK auto-layout with zero main-thread blocking.
 *
 * - Skips ELK Worker loading & execution completely when every table is already pinned
 *   in `pinnedPositions` (unless `force: true` is passed for explicit Tidy Up).
 * - Places orphan (0-relation) tables into flat world coordinates without `parentId`.
 * - Runs `settleOverlaps` to guarantee zero overlapping table cards.
 */
export const computeAutoLayoutWorker = async (
  input: AutoLayoutInput,
): Promise<AutoLayoutResult> => {
  const start = performance.now()
  const force = input.force ?? false
  const { connected, orphans } = partitionConnectedAndOrphans(
    input.tables,
    input.relations,
  )

  if (input.tables.length === 0) {
    return {
      positions: {},
      skippedElk: true,
      workerUsed: false,
      elapsedMs: performance.now() - start,
      connectedCount: 0,
      orphanCount: 0,
      overlapsResolved: 0,
    }
  }

  if (!force && areAllTablesPinned(input.tables, input.pinnedPositions)) {
    const positions: Record<string, Point2D> = {}
    for (const table of input.tables) {
      const pinned = input.pinnedPositions?.[table.id]
      if (pinned) {
        positions[table.id] = { x: pinned.x, y: pinned.y }
      }
    }
    return {
      positions,
      skippedElk: true,
      workerUsed: false,
      elapsedMs: performance.now() - start,
      connectedCount: connected.length,
      orphanCount: orphans.length,
      overlapsResolved: 0,
    }
  }

  const sizeMap = estimateTableSizeMap(input.tables, input.tableSizes)

  const tableIdSet = new Set(input.tables.map((t) => t.id))
  const hasActiveGroups = (input.groups ?? []).some((g) =>
    g.tableNames.some((n) => tableIdSet.has(n)),
  )
  const hasAnyPinned =
    !force &&
    input.pinnedPositions !== undefined &&
    input.tables.some((t) => {
      const p = input.pinnedPositions?.[t.id]
      return p !== undefined && Number.isFinite(p.x) && Number.isFinite(p.y)
    })

  if (hasActiveGroups && !hasAnyPinned) {
    let workerUsed = false
    const runElk = async (graph: ElkNode): Promise<ElkNode> => {
      if (input.elkRunner) return input.elkRunner(graph)
      if (typeof Worker !== 'undefined') {
        workerUsed = true
        return runElkInWorker(graph)
      }
      return runElkInNodeFallback(graph)
    }

    const grouped = await computeGroupedLayout({
      tables: input.tables.map((t) => {
        const size = sizeMap.get(t.id) ?? { width: 320, height: 150 }
        return { id: t.id, width: size.width, height: size.height }
      }),
      edges: input.relations.map((r) => ({
        source: r.sourceTable,
        target: r.targetTable,
      })),
      groups: input.groups ?? [],
      runElk,
      tableGap: input.spacing?.nodeNode,
    })

    return {
      positions: grouped.positions,
      skippedElk: false,
      workerUsed,
      elapsedMs: performance.now() - start,
      connectedCount: connected.length,
      orphanCount: orphans.length,
      overlapsResolved: grouped.overlapsResolved,
    }
  }

  // All tables are orphans: place them directly in flat world coordinates, skip ELK
  if (connected.length === 0) {
    const assembled = assembleFlatWorldLayout({
      connectedTables: [],
      orphanTables: orphans,
      elkResult: null,
      sizeMap,
      pinnedPositions: input.pinnedPositions,
      force,
      orphanGap: input.spacing?.orphanGap,
    })
    return {
      positions: assembled.positions,
      skippedElk: true,
      workerUsed: false,
      elapsedMs: performance.now() - start,
      connectedCount: 0,
      orphanCount: orphans.length,
      overlapsResolved: assembled.overlapsResolved,
    }
  }

  const elkGraph = buildElkGraph(
    connected,
    input.relations,
    sizeMap,
    input.spacing,
  )
  let elkResult: ElkNode
  let workerUsed = false

  if (input.elkRunner) {
    elkResult = await input.elkRunner(elkGraph)
  } else if (typeof Worker !== 'undefined') {
    elkResult = await runElkInWorker(elkGraph)
    workerUsed = true
  } else {
    elkResult = await runElkInNodeFallback(elkGraph)
  }

  const assembled = assembleFlatWorldLayout({
    connectedTables: connected,
    orphanTables: orphans,
    elkResult,
    sizeMap,
    pinnedPositions: input.pinnedPositions,
    force,
    orphanGap: input.spacing?.orphanGap,
  })

  return {
    positions: assembled.positions,
    skippedElk: false,
    workerUsed,
    elapsedMs: performance.now() - start,
    connectedCount: connected.length,
    orphanCount: orphans.length,
    overlapsResolved: assembled.overlapsResolved,
  }
}
