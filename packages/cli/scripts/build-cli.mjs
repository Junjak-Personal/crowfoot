import { chmodSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'

const pkgDir = resolve(import.meta.dirname, '..')
const repoRoot = resolve(pkgDir, '../..')
const entry = resolve(pkgDir, 'bin/crowfoot.ts')
const outfile = resolve(pkgDir, 'dist/bin.js')
const siteDir = resolve(pkgDir, 'dist/site')

mkdirSync(dirname(outfile), { recursive: true })

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node26',
  format: 'esm',
  banner: {
    js: '#!/usr/bin/env node',
  },
  external: ['commander', 'elkjs', 'elkjs/*', 'pg-query-emscripten'],
})

chmodSync(outfile, 0o755)

const rootLicense = resolve(repoRoot, 'LICENSE')
if (existsSync(rootLicense) && existsSync(siteDir)) {
  copyFileSync(rootLicense, resolve(siteDir, 'LICENSE'))
}

console.log(`Built CLI binary: ${outfile}`)
