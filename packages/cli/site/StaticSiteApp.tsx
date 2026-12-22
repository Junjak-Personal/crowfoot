import type { ErdEngine } from '@crowfoot/erd-engine'
import { ErdViewer } from '@crowfoot/erd-viewer'
import {
  type GroupsDocument,
  type LayoutDocument,
  type MemosDocument,
  parseDiffDocument,
  parseGroupsDocument,
  parseLayoutDocument,
  parseMemosDocument,
  type Schema,
  type SchemaDiffDocument,
  validateSchema,
} from '@crowfoot/schema'
import { useCallback, useEffect, useRef, useState } from 'react'

type LoadedSiteData = {
  readonly schema: Schema
  readonly diff?: SchemaDiffDocument
  readonly layout?: LayoutDocument
  readonly groups?: GroupsDocument
  readonly memos?: MemosDocument
}

type SiteState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly data: LoadedSiteData }

declare global {
  interface Window {
    __crowfootSite?: {
      readonly getEngine: () => ErdEngine | null
      readonly getStatus: () => SiteState['status']
      readonly hasDiff: () => boolean
      readonly getTableCount: () => number
    }
  }
}

const fetchRequiredJson = async (url: string): Promise<unknown> => {
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) {
    throw new Error(
      `Failed to load ${url}: HTTP ${res.status} ${res.statusText}`,
    )
  }
  return res.json()
}

const fetchOptionalJson = async (url: string): Promise<unknown | null> => {
  try {
    const res = await fetch(url, { cache: 'no-cache' })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

export const shouldFetchDiff = (schema: Schema): boolean =>
  schema.meta?.files === undefined || schema.meta.files.includes('diff.json')

export const StaticSiteApp = () => {
  const [state, setState] = useState<SiteState>({ status: 'loading' })
  const engineRef = useRef<ErdEngine | null>(null)

  const handleEngineReady = useCallback((engine: ErdEngine) => {
    engineRef.current = engine
  }, [])

  useEffect(() => {
    let cancelled = false

    const loadAll = async () => {
      try {
        const rawSchema = await fetchRequiredJson('./schema.json')
        const schemaResult = validateSchema(rawSchema)
        if (!schemaResult.ok) {
          throw new Error(
            `Invalid schema.json: ${schemaResult.issues.join('; ')}`,
          )
        }

        const [rawDiff, rawLayout, rawGroups, rawMemos] = await Promise.all([
          shouldFetchDiff(schemaResult.value)
            ? fetchOptionalJson('./diff.json')
            : Promise.resolve(null),
          fetchOptionalJson('./layout.json'),
          fetchOptionalJson('./groups.json'),
          fetchOptionalJson('./memos.json'),
        ])

        const diffResult = rawDiff !== null ? parseDiffDocument(rawDiff) : null
        const layoutResult =
          rawLayout !== null ? parseLayoutDocument(rawLayout) : null
        const groupsResult =
          rawGroups !== null ? parseGroupsDocument(rawGroups) : null
        const memosResult =
          rawMemos !== null ? parseMemosDocument(rawMemos) : null

        const layout =
          layoutResult?.ok && Object.keys(layoutResult.value).length > 0
            ? layoutResult.value
            : undefined
        const groups =
          groupsResult?.ok && groupsResult.value.length > 0
            ? groupsResult.value
            : undefined
        const memos =
          memosResult?.ok && memosResult.value.length > 0
            ? memosResult.value
            : undefined

        if (cancelled) return
        setState({
          status: 'ready',
          data: {
            schema: schemaResult.value,
            diff: diffResult?.ok ? diffResult.value : undefined,
            layout,
            groups,
            memos,
          },
        })
      } catch (error) {
        if (cancelled) return
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }

    void loadAll()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    window.__crowfootSite = {
      getEngine: () => engineRef.current,
      getStatus: () => state.status,
      hasDiff: () => state.status === 'ready' && state.data.diff !== undefined,
      getTableCount: () =>
        state.status === 'ready'
          ? Object.keys(state.data.schema.tables).length
          : 0,
    }
    return () => {
      delete window.__crowfootSite
    }
  }, [state])

  if (state.status === 'loading') {
    return (
      <div
        data-testid="cf-site-loading"
        style={{
          display: 'grid',
          placeItems: 'center',
          width: '100%',
          height: '100%',
          color: '#94a3b8',
          fontSize: 13,
        }}
      >
        Loading schema...
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div
        data-testid="cf-site-error"
        style={{
          display: 'grid',
          placeItems: 'center',
          width: '100%',
          height: '100%',
          padding: 24,
          color: '#f87171',
          fontSize: 13,
          textAlign: 'center',
        }}
      >
        <div>
          <strong>Unable to load ERD</strong>
          <p style={{ color: '#94a3b8', marginTop: 8 }}>{state.message}</p>
        </div>
      </div>
    )
  }

  const brandHeader = (
    <span
      style={{
        fontSize: 13,
        fontWeight: 700,
        letterSpacing: '0.02em',
        color: '#f1f5f9',
      }}
    >
      crowfoot
    </span>
  )

  return (
    <div style={{ width: '100vw', height: '100vh' }}>
      <ErdViewer
        schema={state.data.schema}
        diff={state.data.diff}
        layout={state.data.layout}
        groups={state.data.groups}
        memos={state.data.memos}
        syncUrl
        headerSlot={brandHeader}
        onEngineReady={handleEngineReady}
      />
    </div>
  )
}
