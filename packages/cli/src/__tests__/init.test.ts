import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatInitReportHuman, runInitCommand } from '../commands/init.ts'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-v2-init-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('crowfoot init', () => {
  it('writes crowfoot.config.json non-interactively with --yes and is idempotent', async () => {
    const outDir = makeTempDir()
    const first = await runInitCommand({
      input: 'db/schema.sql',
      format: 'postgres',
      outputDir: outDir,
      yes: true,
    })

    expect(first.format).toBe('postgres')
    expect(first.createdFiles).toHaveLength(1)
    expect(existsSync(join(outDir, 'crowfoot.config.json'))).toBe(true)
    expect(first.buildCommand).toBe(
      `crowfoot erd build --input db/schema.sql --format postgres --output-dir ${outDir}`,
    )

    const cfg = JSON.parse(
      readFileSync(join(outDir, 'crowfoot.config.json'), 'utf8'),
    ) as {
      version: number
      input: string
      format: string
    }
    expect(cfg.version).toBe(2)
    expect(cfg.input).toBe('db/schema.sql')
    expect(cfg.format).toBe('postgres')
    expect(formatInitReportHuman(first)).toContain('crowfoot erd build')

    // Re-running does not overwrite existing config
    const second = await runInitCommand({
      input: 'other.sql',
      format: 'postgres',
      outputDir: outDir,
      yes: true,
    })
    expect(second.createdFiles).toHaveLength(0)
  })
})
