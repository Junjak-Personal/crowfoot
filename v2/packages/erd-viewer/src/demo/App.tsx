import type {
  AutoLayoutResult,
  ErdEngine,
  ExportPngScope,
} from '@crowfoot-v2/erd-engine'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ErdViewer } from '../shell/ErdViewer.tsx'
import { createViewerFixture, type ViewerPresetId } from './syntheticSchemas.ts'

type ViewerDebugHandle = {
  readonly getEngine: () => ErdEngine | null
  readonly getPreset: () => ViewerPresetId
  readonly setPreset: (preset: ViewerPresetId) => void
  readonly getShellRenderCount: () => number
  readonly resetShellRenderCount: () => void
  readonly getLayoutResults: () => readonly AutoLayoutResult[]
  readonly getExportResults: () => readonly {
    readonly scope: ExportPngScope
    readonly size: number
    readonly type: string
    readonly elapsedMs: number
  }[]
  readonly getLastShareUrl: () => string | null
}

declare global {
  interface Window {
    __crowfootV2Viewer?: ViewerDebugHandle
  }
}

const PRESET_OPTIONS: readonly {
  readonly id: ViewerPresetId
  readonly label: string
}[] = [
  { id: '300', label: '300 tables · Diff' },
  { id: '150', label: '150 tables · Diff' },
  { id: '30-auto', label: '30 tables · ELK Auto' },
]

const resolveInitialPreset = (): ViewerPresetId => {
  if (typeof window === 'undefined') return '300'
  const param = new URLSearchParams(window.location.search).get('preset')
  if (param === '150' || param === '300' || param === '30-auto') return param
  return '300'
}

export const DemoApp = () => {
  const [presetId, setPresetId] = useState<ViewerPresetId>(resolveInitialPreset)
  const fixture = useMemo(() => createViewerFixture(presetId), [presetId])

  const engineRef = useRef<ErdEngine | null>(null)
  const shellRenderCountRef = useRef(0)
  const layoutResultsRef = useRef<AutoLayoutResult[]>([])
  const exportResultsRef = useRef<
    {
      readonly scope: ExportPngScope
      readonly size: number
      readonly type: string
      readonly elapsedMs: number
    }[]
  >([])
  const lastShareUrlRef = useRef<string | null>(null)

  const handleEngineReady = useCallback((engine: ErdEngine) => {
    engineRef.current = engine
  }, [])

  const handleLayoutComplete = useCallback((result: AutoLayoutResult) => {
    layoutResultsRef.current = [...layoutResultsRef.current, result]
  }, [])

  const handleExportComplete = useCallback(
    (info: {
      readonly scope: ExportPngScope
      readonly blob: Blob
      readonly elapsedMs: number
    }) => {
      exportResultsRef.current = [
        ...exportResultsRef.current,
        {
          scope: info.scope,
          size: info.blob.size,
          type: info.blob.type,
          elapsedMs: info.elapsedMs,
        },
      ]
    },
    [],
  )

  const handleShareLinkCopied = useCallback((url: string) => {
    lastShareUrlRef.current = url
  }, [])

  const handleShellRender = useCallback(() => {
    shellRenderCountRef.current += 1
  }, [])

  useEffect(() => {
    window.__crowfootV2Viewer = {
      getEngine: () => engineRef.current,
      getPreset: () => presetId,
      setPreset: (next) => setPresetId(next),
      getShellRenderCount: () => shellRenderCountRef.current,
      resetShellRenderCount: () => {
        shellRenderCountRef.current = 0
      },
      getLayoutResults: () => layoutResultsRef.current,
      getExportResults: () => exportResultsRef.current,
      getLastShareUrl: () => lastShareUrlRef.current,
    }
    return () => {
      delete window.__crowfootV2Viewer
    }
  }, [presetId])

  const presetSelector = (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span
        style={{
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.02em',
          color: 'var(--cf-text-primary)',
        }}
      >
        crowfoot v2
      </span>
      <select
        aria-label="Schema preset"
        data-testid="cf-preset-select"
        value={presetId}
        onChange={(e) => setPresetId(e.target.value as ViewerPresetId)}
        style={{
          height: 28,
          padding: '0 8px',
          borderRadius: 'var(--cf-radius-sm)',
          border: '1px solid var(--cf-border)',
          background: 'var(--cf-bg-canvas)',
          color: 'var(--cf-text-primary)',
          fontSize: 12,
          cursor: 'pointer',
        }}
      >
        {PRESET_OPTIONS.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  )

  return (
    <div style={{ width: '100vw', height: '100vh' }}>
      <ErdViewer
        schema={fixture.schema}
        diff={fixture.diff}
        layout={fixture.layout}
        groups={fixture.groups}
        memos={fixture.memos}
        headerSlot={presetSelector}
        onEngineReady={handleEngineReady}
        onLayoutComplete={handleLayoutComplete}
        onExportComplete={handleExportComplete}
        onShareLinkCopied={handleShareLinkCopied}
        onShellRender={handleShellRender}
      />
    </div>
  )
}
