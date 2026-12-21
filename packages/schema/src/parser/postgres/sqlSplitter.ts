export type SqlChunk = {
  readonly sql: string
  readonly startOffset: number
  readonly startLine: number
}

const isDollarTagChar = (ch: string): boolean =>
  (ch >= 'a' && ch <= 'z') ||
  (ch >= 'A' && ch <= 'Z') ||
  (ch >= '0' && ch <= '9') ||
  ch === '_'

const matchDollarTag = (sql: string, index: number): string | null => {
  if (sql[index] !== '$') return null
  let j = index + 1
  while (j < sql.length && isDollarTagChar(sql[j] ?? '')) {
    j += 1
  }
  if (sql[j] === '$') {
    return sql.slice(index, j + 1)
  }
  return null
}

/**
 * Replaces standalone psql meta-command lines (e.g. `\restrict`, `\unrestrict`, `\connect`)
 * outside string literals, dollar-quoted blocks, and comments with spaces of equal length
 * so byte offsets and line numbers remain intact.
 */
export const stripPsqlMetaCommands = (sql: string): string => {
  // Fast path: if no line starts with a backslash meta-command, avoid scanning multi-MB dumps.
  if (!/^[ \t]*\\/m.test(sql)) return sql
  const out: string[] = []
  let i = 0
  let atLineStart = true
  let inSingle = false
  let inDouble = false
  let blockDepth = 0
  let dollarTag: string | null = null

  while (i < sql.length) {
    const ch = sql[i] ?? ''
    const next = sql[i + 1] ?? ''

    if (inSingle) {
      out.push(ch)
      if (ch === "'" && next === "'") {
        out.push(next)
        i += 2
        continue
      }
      if (ch === "'") inSingle = false
      if (ch === '\n') atLineStart = true
      i += 1
      continue
    }

    if (inDouble) {
      out.push(ch)
      if (ch === '"' && next === '"') {
        out.push(next)
        i += 2
        continue
      }
      if (ch === '"') inDouble = false
      if (ch === '\n') atLineStart = true
      i += 1
      continue
    }

    if (dollarTag !== null) {
      if (sql.startsWith(dollarTag, i)) {
        out.push(dollarTag)
        i += dollarTag.length
        dollarTag = null
        continue
      }
      out.push(ch)
      if (ch === '\n') atLineStart = true
      i += 1
      continue
    }

    if (blockDepth > 0) {
      if (ch === '/' && next === '*') {
        blockDepth += 1
        out.push('/*')
        i += 2
        continue
      }
      if (ch === '*' && next === '/') {
        blockDepth -= 1
        out.push('*/')
        i += 2
        continue
      }
      out.push(ch)
      if (ch === '\n') atLineStart = true
      i += 1
      continue
    }

    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      if (end === -1) {
        out.push(sql.slice(i))
        break
      }
      out.push(sql.slice(i, end + 1))
      i = end + 1
      atLineStart = true
      continue
    }

    if (ch === '/' && next === '*') {
      blockDepth = 1
      out.push('/*')
      i += 2
      atLineStart = false
      continue
    }

    if (atLineStart) {
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        out.push(ch)
        i += 1
        continue
      }
      if (ch === '\n') {
        out.push(ch)
        i += 1
        atLineStart = true
        continue
      }
      if (ch === '\\') {
        const end = sql.indexOf('\n', i)
        if (end === -1) {
          out.push(' '.repeat(sql.length - i))
          break
        }
        out.push(' '.repeat(end - i), '\n')
        i = end + 1
        atLineStart = true
        continue
      }
      atLineStart = false
    }

    if (ch === "'") {
      inSingle = true
      out.push(ch)
      i += 1
      continue
    }

    if (ch === '"') {
      inDouble = true
      out.push(ch)
      i += 1
      continue
    }

    if (ch === '$') {
      const tag = matchDollarTag(sql, i)
      if (tag) {
        dollarTag = tag
        out.push(tag)
        i += tag.length
        continue
      }
    }

    out.push(ch)
    if (ch === '\n') atLineStart = true
    i += 1
  }

  return out.join('')
}

export const lineNumberAtOffset = (sql: string, offset: number): number => {
  const safe = Math.max(0, Math.min(sql.length, offset))
  let line = 1
  for (let i = 0; i < safe; i++) {
    if (sql[i] === '\n') line += 1
  }
  return line
}

/**
 * Splits PostgreSQL source into top-level semicolon-terminated statements while
 * respecting quotes, dollar-quoted strings (`$$...$$`, `$tag$...$tag$`), and nested comments.
 */
export const splitSqlStatements = (sql: string): SqlChunk[] => {
  const chunks: SqlChunk[] = []
  let start = 0
  let startLineAtStart = 1
  let line = 1
  let i = 0
  let inSingle = false
  let inDouble = false
  let blockDepth = 0
  let dollarTag: string | null = null

  const pushSlice = (end: number): void => {
    const raw = sql.slice(start, end)
    const trimmed = raw.trim()
    if (trimmed.length > 0 && !isOnlyComments(trimmed)) {
      const leadingWs = raw.length - raw.trimStart().length
      let leadingNewlines = 0
      for (let k = 0; k < leadingWs; k++) {
        if (raw.charCodeAt(k) === 10) leadingNewlines += 1
      }
      chunks.push({
        sql: trimmed,
        startOffset: start + leadingWs,
        startLine: startLineAtStart + leadingNewlines,
      })
    }
    start = end
    startLineAtStart = line
  }

  while (i < sql.length) {
    const ch = sql[i] ?? ''
    const next = sql[i + 1] ?? ''

    if (inSingle) {
      if (ch === "'" && next === "'") {
        i += 2
        continue
      }
      if (ch === "'") inSingle = false
      if (ch === '\n') line += 1
      i += 1
      continue
    }

    if (inDouble) {
      if (ch === '"' && next === '"') {
        i += 2
        continue
      }
      if (ch === '"') inDouble = false
      if (ch === '\n') line += 1
      i += 1
      continue
    }

    if (dollarTag !== null) {
      if (sql.startsWith(dollarTag, i)) {
        i += dollarTag.length
        dollarTag = null
        continue
      }
      if (ch === '\n') line += 1
      i += 1
      continue
    }

    if (blockDepth > 0) {
      if (ch === '/' && next === '*') {
        blockDepth += 1
        i += 2
        continue
      }
      if (ch === '*' && next === '/') {
        blockDepth -= 1
        i += 2
        continue
      }
      if (ch === '\n') line += 1
      i += 1
      continue
    }

    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      if (end === -1) {
        i = sql.length
      } else {
        line += 1
        i = end + 1
      }
      continue
    }

    if (ch === '/' && next === '*') {
      blockDepth = 1
      i += 2
      continue
    }

    if (ch === "'") {
      inSingle = true
      i += 1
      continue
    }

    if (ch === '"') {
      inDouble = true
      i += 1
      continue
    }

    if (ch === '$') {
      const tag = matchDollarTag(sql, i)
      if (tag) {
        dollarTag = tag
        i += tag.length
        continue
      }
    }

    if (ch === ';') {
      pushSlice(i + 1)
      i += 1
      continue
    }

    if (ch === '\n') line += 1
    i += 1
  }

  if (start < sql.length) {
    pushSlice(sql.length)
  }

  return chunks
}

/**
 * Returns the uppercase leading SQL keyword of a statement chunk after skipping
 * leading whitespace, `-- ...` line comments, and nested `/* ... * /` block comments.
 * Runs in O(leading comment length) with zero regex backtracking on multi-MB chunks.
 */
export const leadingSqlKeyword = (sql: string): string => {
  let i = 0
  const len = sql.length
  while (i < len) {
    const ch = sql[i] ?? ''
    const next = sql[i + 1] ?? ''
    if (
      ch === ' ' ||
      ch === '\t' ||
      ch === '\n' ||
      ch === '\r' ||
      ch === '\f'
    ) {
      i += 1
      continue
    }
    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i + 2)
      if (nl === -1) return ''
      i = nl + 1
      continue
    }
    if (ch === '/' && next === '*') {
      let depth = 1
      i += 2
      while (i < len && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth += 1
          i += 2
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth -= 1
          i += 2
        } else {
          i += 1
        }
      }
      continue
    }
    break
  }

  const start = i
  while (i < len) {
    const c = sql.charCodeAt(i)
    const isAlpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95
    if (!isAlpha) break
    i += 1
  }
  return i > start ? sql.slice(start, i).toUpperCase() : ''
}

const isOnlyComments = (trimmed: string): boolean =>
  leadingSqlKeyword(trimmed).length === 0 &&
  !trimmed
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '')
    .trim()
