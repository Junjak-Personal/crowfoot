import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import type { InputFormat } from '@crowfoot-v2/schema'
import { normalizeFormatFlag } from '../io/inputLoader.ts'
import { writeJsonFile } from '../io/sidecars.ts'

export type InitCommandOptions = {
  readonly input?: string
  readonly format?: string
  readonly outputDir?: string
  readonly yes?: boolean
}

export type InitReport = {
  readonly input: string
  readonly format: InputFormat
  readonly outputDir: string
  readonly createdFiles: readonly string[]
  readonly buildCommand: string
}

export const runInitCommand = async (
  options: InitCommandOptions,
): Promise<InitReport> => {
  let input = options.input ?? 'schema.sql'
  let formatRaw = options.format ?? 'postgres'
  let outputDir = options.outputDir ?? 'dist'

  if (!options.yes && process.stdin.isTTY && process.stdout.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const a1 = (await rl.question(`Schema input path [${input}]: `)).trim()
      if (a1) input = a1
      const a2 = (
        await rl.question(`Format (postgres|tbls|json) [${formatRaw}]: `)
      ).trim()
      if (a2) formatRaw = a2
      const a3 = (await rl.question(`Output directory [${outputDir}]: `)).trim()
      if (a3) outputDir = a3
    } finally {
      rl.close()
    }
  }

  const normalized = normalizeFormatFlag(formatRaw)
  const format: InputFormat = normalized.format ?? 'postgres'
  const absOut = resolve(outputDir)
  mkdirSync(absOut, { recursive: true })

  const createdFiles: string[] = []
  const configPath = join(absOut, 'crowfoot.config.json')
  if (!existsSync(configPath)) {
    writeJsonFile(configPath, {
      version: 2,
      input,
      format,
      outputDir,
    })
    createdFiles.push(configPath)
  }

  const buildCommand = `crowfoot erd build --input ${input} --format ${format} --output-dir ${outputDir}`

  return {
    input,
    format,
    outputDir: absOut,
    createdFiles,
    buildCommand,
  }
}

export const formatInitReportHuman = (report: InitReport): string => {
  const lines = [
    `Initialized crowfoot v2 workspace in ${report.outputDir}`,
    `  Input: ${report.input} (${report.format})`,
  ]
  if (report.createdFiles.length > 0) {
    lines.push(`  Created: ${report.createdFiles.join(', ')}`)
  }
  lines.push('')
  lines.push('Next step:')
  lines.push(`  $ ${report.buildCommand}`)
  return lines.join('\n')
}
