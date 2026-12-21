import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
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

export const copySidecars = (fromDir: string, toDir: string): string[] => {
  mkdirSync(toDir, { recursive: true })
  const copied: string[] = []
  for (const name of SIDECAR_FILES) {
    const src = join(fromDir, name)
    if (existsSync(src)) {
      copyFileSync(src, join(toDir, name))
      copied.push(name)
    }
  }
  return copied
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
