import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  encodeCompressedQueryParam,
  formatFromLinkReportHuman,
  runFromLinkCommand,
} from '../commands/fromLink.ts'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-v2-fromlink-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('crowfoot erd from-link', () => {
  it('decodes compressed URL query parameters and merges cleanly into existing sidecars', () => {
    const outDir = makeTempDir()

    // Seed existing sidecars
    writeFileSync(
      join(outDir, 'layout.json'),
      JSON.stringify({
        users: { x: 10, y: 20, color: 'sky' },
        untouched: { x: 500, y: 600 },
      }),
    )
    writeFileSync(
      join(outDir, 'groups.json'),
      JSON.stringify([
        { id: 'g1', name: 'Core', tableNames: ['users'] },
        { id: 'g2', name: 'Old', tableNames: ['untouched'] },
      ]),
    )
    writeFileSync(
      join(outDir, 'memos.json'),
      JSON.stringify([{ id: 'm1', x: 5, y: 5, width: 200, height: 100, text: 'Keep me' }]),
    )

    const params = new URLSearchParams()
    params.set('positions', encodeCompressedQueryParam('users:120:240,orders:350:-40'))
    params.set('colors', encodeCompressedQueryParam('orders:gold'))
    params.set(
      'groups',
      encodeCompressedQueryParam(
        JSON.stringify({
          changed: {
            g3: { id: 'g3', name: 'Billing', tableNames: ['orders'], color: 'green' },
          },
          removed: ['g2'],
        }),
      ),
    )
    params.set(
      'memos',
      encodeCompressedQueryParam(
        JSON.stringify({
          changed: {
            m2: { id: 'm2', x: 200, y: 300, width: 220, height: 120, text: 'New memo', color: 'violet' },
          },
        }),
      ),
    )
    params.set('schemaedits', encodeCompressedQueryParam(JSON.stringify({ version: 1 })))

    const url = `https://example.com/erd/?${params.toString()}`
    const report = runFromLinkCommand({ url, outputDir: outDir })

    expect(report.writtenFiles).toEqual(['layout.json', 'groups.json', 'memos.json'])
    expect(report.positionsUpdated).toBe(2)
    expect(report.colorsUpdated).toBe(1)
    expect(report.groupsCount).toBe(2)
    expect(report.memosCount).toBe(2)
    expect(report.hasSchemaEdits).toBe(true)

    const layout = JSON.parse(readFileSync(join(outDir, 'layout.json'), 'utf8')) as Record<
      string,
      { x: number; y: number; color?: string }
    >
    expect(layout.users).toEqual({ x: 120, y: 240, color: 'sky' })
    expect(layout.orders).toEqual({ x: 350, y: -40, color: 'gold' })
    expect(layout.untouched).toEqual({ x: 500, y: 600 })

    const groups = JSON.parse(readFileSync(join(outDir, 'groups.json'), 'utf8')) as {
      id: string
    }[]
    expect(groups.map((g) => g.id)).toEqual(['g1', 'g3'])

    const memos = JSON.parse(readFileSync(join(outDir, 'memos.json'), 'utf8')) as {
      id: string
    }[]
    expect(memos.map((m) => m.id)).toEqual(['m1', 'm2'])

    const human = formatFromLinkReportHuman(report)
    expect(human).toContain('layout.json: 2 positions, 1 colors updated')
    expect(human).toContain('?schemaedits=')
  })

  it('rejects invalid URLs and links without recognized sidecar parameters', () => {
    const outDir = makeTempDir()
    expect(() => runFromLinkCommand({ url: 'not-a-url', outputDir: outDir })).toThrow(/Invalid URL/)
    expect(() =>
      runFromLinkCommand({ url: 'https://example.com/erd/?active=users', outputDir: outDir }),
    ).toThrow(/carries none/)
  })
})
