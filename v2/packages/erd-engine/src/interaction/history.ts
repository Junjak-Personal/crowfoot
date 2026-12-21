export const DEFAULT_MAX_HISTORY = 100

/**
 * In-memory Undo/Redo stack with bounded depth (default 100 steps).
 * Never mutates `window.history`, avoiding browser back-stack pollution.
 */
export class CommandHistory<TState> {
  private readonly maxSteps: number
  private undoStack: TState[] = []
  private redoStack: TState[] = []

  constructor(maxSteps: number = DEFAULT_MAX_HISTORY) {
    this.maxSteps = Math.max(1, maxSteps)
  }

  push(beforeState: TState): void {
    this.undoStack.push(beforeState)
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.shift()
    }
    this.redoStack = []
  }

  undo(currentState: TState): TState | null {
    const previous = this.undoStack.pop()
    if (previous === undefined) return null
    this.redoStack.push(currentState)
    if (this.redoStack.length > this.maxSteps) {
      this.redoStack.shift()
    }
    return previous
  }

  redo(currentState: TState): TState | null {
    const next = this.redoStack.pop()
    if (next === undefined) return null
    this.undoStack.push(currentState)
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.shift()
    }
    return next
  }

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  getUndoCount(): number {
    return this.undoStack.length
  }

  getRedoCount(): number {
    return this.redoStack.length
  }

  clear(): void {
    this.undoStack = []
    this.redoStack = []
  }
}
