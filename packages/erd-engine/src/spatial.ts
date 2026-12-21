import type { Box2D, Point2D } from './types.ts'

export type SpatialEntry<T> = {
  readonly id: string
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  readonly payload: T
}

type RTreeNode<T> = {
  minX: number
  minY: number
  maxX: number
  maxY: number
  readonly leaf: boolean
  readonly items: SpatialEntry<T>[]
  readonly children: RTreeNode<T>[]
}

const DEFAULT_MAX_ENTRIES = 12

const toEntry = <T>(id: string, box: Box2D, payload: T): SpatialEntry<T> => ({
  id,
  minX: box.x,
  minY: box.y,
  maxX: box.x + box.width,
  maxY: box.y + box.height,
  payload,
})

const calcNodeBounds = <T>(node: RTreeNode<T>): void => {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  if (node.leaf) {
    for (const item of node.items) {
      if (item.minX < minX) minX = item.minX
      if (item.minY < minY) minY = item.minY
      if (item.maxX > maxX) maxX = item.maxX
      if (item.maxY > maxY) maxY = item.maxY
    }
  } else {
    for (const child of node.children) {
      if (child.minX < minX) minX = child.minX
      if (child.minY < minY) minY = child.minY
      if (child.maxX > maxX) maxX = child.maxX
      if (child.maxY > maxY) maxY = child.maxY
    }
  }

  node.minX = minX
  node.minY = minY
  node.maxX = maxX
  node.maxY = maxY
}

const createLeaf = <T>(items: SpatialEntry<T>[]): RTreeNode<T> => {
  const node: RTreeNode<T> = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    leaf: true,
    items,
    children: [],
  }
  calcNodeBounds(node)
  return node
}

const createBranch = <T>(children: RTreeNode<T>[]): RTreeNode<T> => {
  const node: RTreeNode<T> = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    leaf: false,
    items: [],
    children,
  }
  calcNodeBounds(node)
  return node
}

/**
 * Clean-room Sort-Tile-Recursive (STR) R-tree for viewport culling,
 * O(log N) pointer hit-testing, and Partial marquee range queries.
 */
export class SpatialIndex<T> {
  private readonly maxEntries: number
  private root: RTreeNode<T> | null = null
  private entriesById = new Map<string, SpatialEntry<T>>()

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(4, maxEntries)
  }

  get size(): number {
    return this.entriesById.size
  }

  clear(): void {
    this.root = null
    this.entriesById.clear()
  }

  bulkLoad(
    items: readonly {
      readonly id: string
      readonly box: Box2D
      readonly payload: T
    }[],
  ): void {
    this.entriesById.clear()
    if (items.length === 0) {
      this.root = null
      return
    }

    const entries: SpatialEntry<T>[] = []
    for (const item of items) {
      const entry = toEntry(item.id, item.box, item.payload)
      this.entriesById.set(item.id, entry)
      entries.push(entry)
    }

    this.root = this.buildStrTree(entries)
  }

  upsert(id: string, box: Box2D, payload: T): void {
    this.entriesById.set(id, toEntry(id, box, payload))
    this.root = this.buildStrTree(Array.from(this.entriesById.values()))
  }

  remove(id: string): boolean {
    if (!this.entriesById.delete(id)) return false
    const all = Array.from(this.entriesById.values())
    this.root = all.length === 0 ? null : this.buildStrTree(all)
    return true
  }

  queryRect(rect: Box2D): T[] {
    const root = this.root
    if (!root) return []

    const qMinX = rect.x
    const qMinY = rect.y
    const qMaxX = rect.x + rect.width
    const qMaxY = rect.y + rect.height

    const results: T[] = []
    const stack: RTreeNode<T>[] = [root]

    while (stack.length > 0) {
      const node = stack.pop()
      if (!node) continue
      if (
        node.maxX < qMinX ||
        node.minX > qMaxX ||
        node.maxY < qMinY ||
        node.minY > qMaxY
      ) {
        continue
      }

      if (node.leaf) {
        for (const item of node.items) {
          if (
            item.maxX >= qMinX &&
            item.minX <= qMaxX &&
            item.maxY >= qMinY &&
            item.minY <= qMaxY
          ) {
            results.push(item.payload)
          }
        }
      } else {
        for (const child of node.children) {
          stack.push(child)
        }
      }
    }

    return results
  }

  queryPoint(point: Point2D): T[] {
    return this.queryRect({ x: point.x, y: point.y, width: 0, height: 0 })
  }

  private buildStrTree(entries: SpatialEntry<T>[]): RTreeNode<T> {
    const M = this.maxEntries
    if (entries.length <= M) {
      return createLeaf(entries)
    }

    const leafCount = Math.ceil(entries.length / M)
    const sliceCount = Math.ceil(Math.sqrt(leafCount))
    const sliceCapacity = sliceCount * M

    const sortedX = entries
      .slice()
      .sort((a, b) => a.minX + a.maxX - (b.minX + b.maxX))

    const leaves: RTreeNode<T>[] = []
    for (let i = 0; i < sortedX.length; i += sliceCapacity) {
      const slice = sortedX.slice(i, i + sliceCapacity)
      slice.sort((a, b) => a.minY + a.maxY - (b.minY + b.maxY))
      for (let j = 0; j < slice.length; j += M) {
        leaves.push(createLeaf(slice.slice(j, j + M)))
      }
    }

    return this.packLevels(leaves)
  }

  private packLevels(nodes: RTreeNode<T>[]): RTreeNode<T> {
    const M = this.maxEntries
    let level = nodes

    while (level.length > 1) {
      const parentCount = Math.ceil(level.length / M)
      const sliceCount = Math.ceil(Math.sqrt(parentCount))
      const sliceCapacity = sliceCount * M

      level.sort((a, b) => a.minX + a.maxX - (b.minX + b.maxX))
      const parents: RTreeNode<T>[] = []

      for (let i = 0; i < level.length; i += sliceCapacity) {
        const slice = level.slice(i, i + sliceCapacity)
        slice.sort((a, b) => a.minY + a.maxY - (b.minY + b.maxY))
        for (let j = 0; j < slice.length; j += M) {
          parents.push(createBranch(slice.slice(j, j + M)))
        }
      }

      level = parents
    }

    const top = level[0]
    if (!top) {
      return createLeaf([])
    }
    return top
  }
}
