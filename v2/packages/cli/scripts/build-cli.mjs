import { chmodSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'

const pkgDir = resolve(import.meta.dirname, '..')
const entry = resolve(pkgDir, 'bin/crowfoot.ts')
const outfile = resolve(pkgDir, 'dist-cli/bin/cli.js')

mkdirSync(dirname(outfile), { recursive: true })

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  banner: {
    js: '#!/usr/bin/env node',
  },
  external: [
    'commander',
    'elkjs',
    'elkjs/*',
    'pg-query-emscripten',
  ],
})

chmodSync(outfile, 0o755)
console.log(`Built CLI binary: ${outfile}`)
