import type { EngineSnapshot, ErdEngine } from '@crowfoot-v2/erd-engine'
import { useCallback, useRef, useSyncExternalStore } from 'react'

const noopSubscribe = (): (() => void) => () => {}

export const shallowArrayEqual = <T>(
  a: readonly T[],
  b: readonly T[],
): boolean => {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false
  }
  return true
}

/**
 * Subscribes a React component to a single selected slice of `ErdEngine` state
 * via `useSyncExternalStore`. Returns the cached previous reference whenever
 * `isEqual(prev, next)` holds, guaranteeing zero unnecessary re-renders during
 * 60fps canvas pan/zoom.
 */
export const useEngineSlice = <T>(
  engine: ErdEngine | null,
  selector: (snapshot: EngineSnapshot) => T,
  fallback: T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T => {
  const selectorRef = useRef(selector)
  selectorRef.current = selector

  const isEqualRef = useRef(isEqual)
  isEqualRef.current = isEqual

  const cacheRef = useRef<{ readonly hasValue: boolean; readonly value: T }>({
    hasValue: false,
    value: fallback,
  })

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      engine ? engine.subscribe(onStoreChange) : noopSubscribe(),
    [engine],
  )

  const getSnapshot = useCallback((): T => {
    if (!engine) return fallback
    const next = selectorRef.current(engine.getSnapshot())
    if (
      cacheRef.current.hasValue &&
      isEqualRef.current(cacheRef.current.value, next)
    ) {
      return cacheRef.current.value
    }
    cacheRef.current = { hasValue: true, value: next }
    return next
  }, [engine, fallback])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
