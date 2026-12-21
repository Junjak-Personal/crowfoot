import type {
  GroupsDocument,
  LayoutDocument,
  MemosDocument,
} from '@crowfoot-v2/schema'

export type ConsoleHelperAdapter<T> = {
  readonly get: () => T
  readonly export: () => string
  readonly set: (next: T) => void
}

export type CrowfootConsoleTarget = {
  crowfootLayout?: ConsoleHelperAdapter<LayoutDocument>
  crowfootGroups?: ConsoleHelperAdapter<GroupsDocument>
  crowfootMemos?: ConsoleHelperAdapter<MemosDocument>
}

export type ConsoleHelperEnginePort = {
  readonly exportLayoutDocument: () => LayoutDocument
  readonly exportGroupsDocument: () => GroupsDocument
  readonly exportMemosDocument: () => MemosDocument
  readonly applyLayoutDocument: (layout: LayoutDocument) => void
  readonly applyGroupsDocument: (groups: GroupsDocument) => void
  readonly applyMemosDocument: (memos: MemosDocument) => void
}

/**
 * Attaches `window.crowfootLayout`, `window.crowfootGroups`, and `window.crowfootMemos`
 * console export/import helpers for compatibility with existing user workflows.
 */
export const attachCrowfootConsoleHelpers = (
  engine: ConsoleHelperEnginePort,
  target: CrowfootConsoleTarget = globalThis as unknown as CrowfootConsoleTarget,
): (() => void) => {
  target.crowfootLayout = {
    get: () => engine.exportLayoutDocument(),
    export: () => JSON.stringify(engine.exportLayoutDocument(), null, 2),
    set: (layout) => engine.applyLayoutDocument(layout),
  }

  target.crowfootGroups = {
    get: () => engine.exportGroupsDocument(),
    export: () => JSON.stringify(engine.exportGroupsDocument(), null, 2),
    set: (groups) => engine.applyGroupsDocument(groups),
  }

  target.crowfootMemos = {
    get: () => engine.exportMemosDocument(),
    export: () => JSON.stringify(engine.exportMemosDocument(), null, 2),
    set: (memos) => engine.applyMemosDocument(memos),
  }

  return () => {
    delete target.crowfootLayout
    delete target.crowfootGroups
    delete target.crowfootMemos
  }
}
