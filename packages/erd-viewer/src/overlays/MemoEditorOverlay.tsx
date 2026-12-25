import type { ErdEngine, ErdMemo } from '@crowfoot/erd-engine'
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { useI18n } from '../i18n/index.ts'
import { useEngineSlice } from '../state/useEngineSlice.ts'
import styles from './MemoEditorOverlay.module.css'

export type MemoEditorOverlayProps = {
  readonly engine: ErdEngine | null
}

const ActiveMemoTextarea = ({
  engine,
  memo,
}: {
  readonly engine: ErdEngine
  readonly memo: ErdMemo
}) => {
  const { t } = useI18n()
  const [draft, setDraft] = useState(memo.text)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const isComposingRef = useRef(false)
  const committedRef = useRef(false)

  const syncTransform = useCallback(() => {
    const el = wrapperRef.current
    if (!el) return
    const cam = engine.getCamera()
    const screenX = memo.x * cam.zoom + cam.x
    const screenY = memo.y * cam.zoom + cam.y
    el.style.width = `${memo.width}px`
    el.style.height = `${memo.height}px`
    el.style.transform = `translate(${screenX}px, ${screenY}px) scale(${cam.zoom})`
  }, [engine, memo.x, memo.y, memo.width, memo.height])

  useEffect(() => {
    syncTransform()
    return engine.subscribeCamera(() => {
      syncTransform()
    })
  }, [engine, syncTransform])

  useEffect(() => {
    const input = textareaRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }, [])

  const handleCommit = useCallback(
    (nextText: string) => {
      if (committedRef.current) return
      committedRef.current = true
      engine.updateMemo(memo.id, { text: nextText }, { recordHistory: true })
      engine.setEditingMemo(null)
    },
    [engine, memo.id],
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Allow IME composition (Korean/Japanese/Chinese) to complete safely before handling Escape
    if (isComposingRef.current || event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      handleCommit(draft)
    }
  }

  return (
    <div
      ref={wrapperRef}
      className={styles.overlay}
      data-testid="cf-memo-editor-overlay"
    >
      <textarea
        ref={textareaRef}
        className={styles.textarea}
        style={{ fontSize: memo.fontSize }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onCompositionStart={() => {
          isComposingRef.current = true
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false
          setDraft(e.currentTarget.value)
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => handleCommit(draft)}
        placeholder={t.memo.placeholder}
        aria-label={t.memo.ariaLabel}
        data-testid="cf-memo-editor-textarea"
      />
    </div>
  )
}

/**
 * Single DOM `<textarea>` overlay mounted ONLY while one memo is actively being edited.
 * Tracks camera zoom/pan directly via `engine.subscribeCamera` with 0 shell re-renders.
 */
export const MemoEditorOverlay = ({ engine }: MemoEditorOverlayProps) => {
  const editingMemoId = useEngineSlice(engine, (s) => s.editingMemoId, null)
  const docVersion = useEngineSlice(engine, (s) => s.documentVersion, 0)

  if (!engine || !editingMemoId) return null
  void docVersion
  const memo = engine.getDocument().memos.find((m) => m.id === editingMemoId)
  if (!memo) return null

  return <ActiveMemoTextarea key={memo.id} engine={engine} memo={memo} />
}
