import { copyFileSync, existsSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const pkgDir = resolve(import.meta.dirname, '..')
const repoRoot = resolve(pkgDir, '../..')
const action = process.argv[2]

const files = ['LICENSE', 'README.md']

if (action === 'stage') {
  for (const name of files) {
    const src = resolve(repoRoot, name)
    if (existsSync(src)) {
      copyFileSync(src, resolve(pkgDir, name))
    }
  }
} else if (action === 'clean') {
  for (const name of files) {
    rmSync(resolve(pkgDir, name), { force: true })
  }
} else {
  console.error('Usage: node scripts/pack-stage.mjs <stage|clean>')
  process.exit(1)
}
