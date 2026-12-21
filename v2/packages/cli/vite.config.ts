import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const siteRoot = resolve(import.meta.dirname, 'site')
const outDir = resolve(import.meta.dirname, 'dist-cli/site')

export default defineConfig({
  root: siteRoot,
  base: './',
  plugins: [
    react(),
    {
      name: 'emit-serve-json',
      closeBundle() {
        const serveConfig = {
          headers: [
            {
              source: '**/*.@(html|json)',
              headers: [{ key: 'Cache-Control', value: 'no-cache' }],
            },
          ],
        }
        writeFileSync(
          join(outDir, 'serve.json'),
          `${JSON.stringify(serveConfig, null, 2)}\n`,
        )
      },
    },
  ],
  build: {
    outDir,
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
  },
})
