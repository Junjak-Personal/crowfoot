import { Command } from 'commander'
import {
  formatArrangeReportHuman,
  runArrangeCommand,
} from './commands/arrange.ts'
import { formatBuildReportHuman, runBuildCommand } from './commands/build.ts'
import {
  formatFromLinkReportHuman,
  runFromLinkCommand,
} from './commands/fromLink.ts'
import { formatInitReportHuman, runInitCommand } from './commands/init.ts'
import { formatPlanReportHuman, runPlanCommand } from './commands/plan.ts'
import { CLI_VERSION } from './io/inputLoader.ts'

export * from './arrange/geometry.ts'
export * from './arrange/layoutRunner.ts'
export * from './commands/arrange.ts'
export * from './commands/build.ts'
export * from './commands/fromLink.ts'
export * from './commands/init.ts'
export * from './commands/plan.ts'
export * from './io/inputLoader.ts'
export * from './io/sidecars.ts'
export * from './io/staticSite.ts'

export const createProgram = (): Command => {
  const program = new Command()

  program
    .name('crowfoot')
    .description(
      'crowfoot v2 — Clean-room Canvas2D ER diagram builder with first-class schema Diff',
    )
    .version(CLI_VERSION)
    .showHelpAfterError('(run with --help for usage)')

  const erd = new Command('erd')
    .description('Build, diff, plan, arrange, and extract ERD sidecars')
    .showHelpAfterError('(run with --help for usage)')

  erd
    .command('build')
    .description(
      'Parse schema (and optional --baseline diff) and emit static ERD site',
    )
    .requiredOption(
      '--input <path>',
      'Path to schema file or SQL migrations directory',
    )
    .option('--format <format>', 'Input format: postgres | tbls | json')
    .option(
      '--baseline <path>',
      'Baseline schema file or migrations directory for Diff',
    )
    .option(
      '--baseline-format <format>',
      'Baseline input format (defaults to --format)',
    )
    .option(
      '--output-dir <dir>',
      'Output directory for static site and JSON',
      'dist',
    )
    .option(
      '--layout-dir <dir>',
      'Directory containing layout.json/groups.json/memos.json to copy',
    )
    .option('--json', 'Emit machine-readable JSON report on stdout')
    .option(
      '--strict',
      'Exit with code 1 if any unparsed statements that may change tables/schema are encountered',
    )
    .action(async (opts) => {
      const report = await runBuildCommand({
        input: opts.input,
        format: opts.format,
        baseline: opts.baseline,
        baselineFormat: opts.baselineFormat,
        outputDir: opts.outputDir,
        layoutDir: opts.layoutDir,
        json: Boolean(opts.json),
        strict: Boolean(opts.strict),
      })
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
      } else {
        process.stdout.write(`${formatBuildReportHuman(report)}\n`)
      }
      if (report.exitCode !== 0) process.exitCode = report.exitCode
    })

  erd
    .command('plan')
    .description(
      'Compare schema against existing sidecars and report drift or clean stale keys',
    )
    .requiredOption(
      '--input <path>',
      'Path to schema file or SQL migrations directory',
    )
    .option('--format <format>', 'Input format: postgres | tbls | json')
    .option(
      '--layout-dir <dir>',
      'Directory containing existing schema/layout/groups/memos',
      'dist',
    )
    .option(
      '--check',
      'Verify groups.json has no stale, ungrouped, or duplicate tables (exit 1 on failure)',
    )
    .option(
      '--update',
      'Update schema.json and prune removed tables from layout.json/groups.json',
    )
    .option('--json', 'Emit JSON report on stdout')
    .action(async (opts) => {
      const report = await runPlanCommand({
        input: opts.input,
        format: opts.format,
        layoutDir: opts.layoutDir,
        check: Boolean(opts.check),
        update: Boolean(opts.update),
        json: Boolean(opts.json),
      })
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
        for (const err of report.errors) {
          process.stderr.write(`Error: ${err}\n`)
        }
      } else if (report.errors.length > 0) {
        process.stderr.write(`${formatPlanReportHuman(report)}\n`)
      } else {
        process.stdout.write(`${formatPlanReportHuman(report)}\n`)
      }
      if (report.exitCode !== 0) process.exitCode = report.exitCode
    })

  erd
    .command('arrange')
    .description(
      'Arrange tables (respecting groups.json if present) or --check for table/group overlaps using SSOT metrics',
    )
    .requiredOption(
      '--input <path>',
      'Path to schema file or SQL migrations directory',
    )
    .option('--format <format>', 'Input format: postgres | tbls | json')
    .option(
      '--layout-dir <dir>',
      'Directory containing groups.json and receiving layout.json',
      'dist',
    )
    .option(
      '--check',
      'Verify layout.json has 0 table/group overlaps, 0 intrusions, and 0 unplaced tables (exit 1 on failure)',
    )
    .option('--json', 'Emit JSON report on stdout')
    .action(async (opts) => {
      const report = await runArrangeCommand({
        input: opts.input,
        format: opts.format,
        layoutDir: opts.layoutDir,
        check: Boolean(opts.check),
        json: Boolean(opts.json),
      })
      for (const w of report.warnings) {
        process.stderr.write(`${w}\n`)
      }
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
      } else {
        process.stdout.write(`${formatArrangeReportHuman(report)}\n`)
      }
      if (report.exitCode !== 0) process.exitCode = report.exitCode
    })

  erd
    .command('from-link [url]')
    .description(
      'Extract layout.json, groups.json, and memos.json from a shared viewer URL',
    )
    .option(
      '--input <url>',
      'Shared viewer URL (alternative to positional argument)',
    )
    .option(
      '--output-dir <dir>',
      'Output directory for sidecar JSON files',
      'dist',
    )
    .option('--json', 'Emit JSON report on stdout')
    .action((urlArg: string | undefined, opts) => {
      const url = urlArg ?? opts.input
      if (!url) {
        process.stderr.write(
          'Error: URL argument or --input <url> is required.\n',
        )
        process.exitCode = 1
        return
      }
      const report = runFromLinkCommand({
        url,
        outputDir: opts.outputDir,
        json: Boolean(opts.json),
      })
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
      } else {
        process.stdout.write(`${formatFromLinkReportHuman(report)}\n`)
      }
    })

  program.addCommand(erd)

  program
    .command('init')
    .description('Prepare a crowfoot v2 workspace and print the build command')
    .option('--input <path>', 'Schema input path', 'schema.sql')
    .option(
      '--format <format>',
      'Input format: postgres | tbls | json',
      'postgres',
    )
    .option('--output-dir <dir>', 'Output directory', 'dist')
    .option('-y, --yes', 'Accept defaults without prompting')
    .action(async (opts) => {
      const report = await runInitCommand({
        input: opts.input,
        format: opts.format,
        outputDir: opts.outputDir,
        yes: Boolean(opts.yes),
      })
      process.stdout.write(`${formatInitReportHuman(report)}\n`)
    })

  return program
}
