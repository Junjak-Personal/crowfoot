import { createProgram } from '../src/index.ts'

const program = createProgram()

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`crowfoot error: ${message}\n`)
  process.exit(1)
})
