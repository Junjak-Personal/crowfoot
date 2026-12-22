import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import {
  type GroupsDocument,
  type LayoutDocument,
  type MemosDocument,
  parseGroupsDocument,
  parseLayoutDocument,
  parseMemosDocument,
  type Schema,
  validateSchema,
} from '@crowfoot/schema'

export const SIDECAR_FILES = [
  'layout.json',
  'groups.json',
  'memos.json',
] as const

export const writeJsonFile = (filePath: string, data: unknown): void => {
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

export const readOptionalJsonFile = (filePath: string): unknown | null => {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

export const readOptionalSchema = (dir: string): Schema | null => {
  const raw = readOptionalJsonFile(join(dir, 'schema.json'))
  if (raw === null) return null
  const res = validateSchema(raw)
  return res.ok ? res.value : null
}

export const readOptionalLayout = (dir: string): LayoutDocument | null => {
  const raw = readOptionalJsonFile(join(dir, 'layout.json'))
  if (raw === null) return null
  const res = parseLayoutDocument(raw)
  return res.ok ? res.value : null
}

export const readOptionalGroups = (dir: string): GroupsDocument | null => {
  const raw = readOptionalJsonFile(join(dir, 'groups.json'))
  if (raw === null) return null
  const res = parseGroupsDocument(raw)
  return res.ok ? res.value : null
}

export const readOptionalMemos = (dir: string): MemosDocument | null => {
  const raw = readOptionalJsonFile(join(dir, 'memos.json'))
  if (raw === null) return null
  const res = parseMemosDocument(raw)
  return res.ok ? res.value : null
}

const readStrictJsonFile = (
  filePath: string,
  fileName: string,
): unknown | null => {
  if (!existsSync(filePath)) return null
  const text = readFileSync(filePath, 'utf8')
  try {
    return JSON.parse(text)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`Failed to parse ${fileName}: ${detail}`)
  }
}

export const readStrictLayout = (dir: string): LayoutDocument | null => {
  const raw = readStrictJsonFile(join(dir, 'layout.json'), 'layout.json')
  if (raw === null) return null
  const res = parseLayoutDocument(raw)
  if (!res.ok) {
    throw new Error(`Invalid layout.json: ${res.issues.join('; ')}`)
  }
  return res.value
}

export const readStrictGroups = (dir: string): GroupsDocument | null => {
  const raw = readStrictJsonFile(join(dir, 'groups.json'), 'groups.json')
  if (raw === null) return null
  const res = parseGroupsDocument(raw)
  if (!res.ok) {
    throw new Error(`Invalid groups.json: ${res.issues.join('; ')}`)
  }
  return res.value
}

export const readStrictMemos = (dir: string): MemosDocument | null => {
  const raw = readStrictJsonFile(join(dir, 'memos.json'), 'memos.json')
  if (raw === null) return null
  const res = parseMemosDocument(raw)
  if (!res.ok) {
    throw new Error(`Invalid memos.json: ${res.issues.join('; ')}`)
  }
  return res.value
}

export const copySidecars = (fromDir: string, toDir: string): string[] => {
  mkdirSync(toDir, { recursive: true })
  const sameDir = resolve(fromDir) === resolve(toDir)
  const copied: string[] = []
  for (const name of SIDECAR_FILES) {
    const src = join(fromDir, name)
    if (existsSync(src)) {
      if (!sameDir) {
        copyFileSync(src, join(toDir, name))
      }
      copied.push(name)
    }
  }
  return copied
}

const DEFAULT_SIDECAR_CONTENTS: Readonly<
  Record<(typeof SIDECAR_FILES)[number], unknown>
> = {
  'layout.json': {},
  'groups.json': [],
  'memos.json': [],
}

/**
 * Writes empty sidecar JSON documents for any sidecar not already present in
 * `outputDir` so the static viewer can always fetch sidecars without 404s
 * while still reading sidecars added or updated after `erd build`.
 * Existing sidecars in `outputDir` are never overwritten.
 */
export const ensureDefaultSidecars = (outputDir: string): void => {
  mkdirSync(outputDir, { recursive: true })
  for (const name of SIDECAR_FILES) {
    const dst = join(outputDir, name)
    if (!existsSync(dst)) {
      writeJsonFile(dst, DEFAULT_SIDECAR_CONTENTS[name])
    }
  }
}

export const writeServeJson = (outputDir: string): void => {
  writeJsonFile(join(outputDir, 'serve.json'), {
    headers: [
      {
        source: '**/*.@(html|json)',
        headers: [{ key: 'Cache-Control', value: 'no-cache' }],
      },
    ],
  })
}
