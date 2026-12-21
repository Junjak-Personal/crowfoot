import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeServeJson } from './sidecars.ts'

const currentDir = dirname(fileURLToPath(import.meta.url))

export const resolveBuiltSiteDir = (): string | null => {
  const candidates = [
    // When running from bundled dist-cli/bin/cli.js
    resolve(currentDir, '../site'),
    // When running from TypeScript source src/io/staticSite.ts
    resolve(currentDir, '../../dist-cli/site'),
  ]
  for (const candidate of candidates) {
    if (existsSync(resolve(candidate, 'index.html'))) {
      return candidate
    }
  }
  return null
}

export const copyStaticSite = (outputDir: string): boolean => {
  mkdirSync(outputDir, { recursive: true })
  const siteDir = resolveBuiltSiteDir()
  if (siteDir) {
    cpSync(siteDir, outputDir, { recursive: true, force: true })
    if (!existsSync(resolve(outputDir, 'serve.json'))) {
      writeServeJson(outputDir)
    }
    return true
  }

  writeServeJson(outputDir)
  return false
}
