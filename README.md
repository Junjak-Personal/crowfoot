# crowfoot

**High-performance standalone Canvas2D ER diagram builder with first-class schema Diff, live edit mode, and persisted layouts.**

`crowfoot` parses your database schema into a static web app (HTML + JS + JSON) you can host anywhere — S3, GitHub Pages, nginx, or local disk — with no server and no database connection at view time.

Live demo: [crowfoot.jun-devlog.win](https://crowfoot.jun-devlog.win)

---

## Why crowfoot v2.0?

Version **2.0.0** is a **100% Clean-room rewrite** built around a custom **2-layer HiDPI Canvas2D ERD engine** (`@crowfoot/erd-engine`) with zero DOM-per-column overhead.

- **Locked 60fps at 150–300+ tables**: Replaces per-column DOM nodes, ResizeObservers, and per-edge SVGs with deterministic `O(1)` port geometry, spatial-index viewport culling, `OffscreenCanvas` card caching, and 3-tier LOD (`full` / `table-name` / `group-only`).
- **First-class Schema Diff (`--baseline`)**: Compare a current schema against a baseline schema or earlier migration set (`+added`, `~modified`, `-removed` tables, columns, FKs, indexes) with interactive **Off / Overlay / Changed Only** modes.
- **Live Edit Mode + Shareable Links**: Drag tables and group headers, add sticky memos, tint tables/groups, edit table definitions and relations, Undo/Redo, and extract URL edits back into committed sidecar JSONs via `crowfoot erd from-link`.
- **Single Source of Truth (SSOT) Layout Geometry**: The Canvas2D engine and `crowfoot erd arrange --check` share identical `LAYOUT_METRICS` constants from `@crowfoot/schema` so automated layout checks match the rendered diagram with 0px drift.
- **Native OffscreenCanvas PNG Export**: Export the current viewport or the entire diagram directly from Canvas2D in ~40–220ms.

### Real-World Benchmark (Headless Chrome 1440×900, DPR 2x)

| Workload | Tables / Columns / FKs | Initial Load | Overview Pan/Zoom (avg / p95) | Full-LOD Pan (avg / p95) | Hub 1-Hop Hover (avg / p95) | Edit Drag (avg / p95) | PNG Export (Viewport / Whole) |
|---|---|---:|---:|---:|---:|---:|---:|
| **Enterprise Core** (159 migrations, 181-deg hub) | 175 / 1,622 / 454 | 69 ms | 0.97 / 1.20 ms | 1.26 / 1.50 ms | 0.23 / 0.40 ms | 1.44 / 1.60 ms | 45 ms / 192 ms |
| **Synthetic 300-Table** | 300 / 3,600+ / 500 | 47 ms | 0.16 / 0.30 ms | — | — | 0.16 / 0.20 ms | — |

---

## Quick Start

```sh
# Install globally or run directly with npx
npm install -g crowfoot

# Build a static ERD site from a PostgreSQL dump or Flyway/SQL migration directory
npx crowfoot erd build --input ./schema.sql --output-dir ./dist

# Build with first-class Schema Diff against a baseline SQL or migration directory
npx crowfoot erd build \
  --input ./migrations \
  --baseline ./migrations-prev \
  --layout-dir ./erd-sidecars \
  --output-dir ./dist

# Preview locally
npx serve ./dist
```

---

## Supported Input Formats

| Format | Flag | Description |
|---|---|---|
| **PostgreSQL DDL** | `--format postgres` | Single `.sql` dump or ordered migration directory (replays `CREATE`/`ALTER`/`DROP`/`RENAME`, handles multi-MB seed DML safely, resolves implicit FK target PKs, reports unrepresented procedural statements in `unparsed`). |
| **tbls JSON** | `--format tbls` | [`tbls`](https://github.com/k1LoW/tbls) JSON schema output (PostgreSQL, MySQL, SQLite). |
| **Crowfoot JSON** | `--format json` | Canonical v2 or v1 `schema.json` IR (`--format liam` is accepted as a deprecated alias for `json`). |

When `--format` is omitted, `crowfoot` infers the format automatically from the file extension or JSON structure.

---

## CLI Commands

### 1. `crowfoot erd build`

Parses the schema (and optional `--baseline` for Diff) and emits a self-contained static web app (`index.html`, `assets/*`, `schema.json`, optional `diff.json`, sidecar JSONs, and `serve.json`).

```sh
crowfoot erd build \
  --input <file-or-migration-dir> \
  [--format postgres|tbls|json] \
  [--baseline <file-or-migration-dir>] \
  [--baseline-format postgres|tbls|json] \
  [--layout-dir <dir-with-sidecars>] \
  [--output-dir dist] \
  [--strict] \
  [--json]
```

- `--strict`: exits with code `1` if any `unparsed` statements with `impact: "may-change-schema"` (such as `DO $$ ... $$` blocks or unsupported `ALTER TABLE` subcommands that may add/alter tables, columns, or foreign keys) are encountered. Statements marked `impact: "not-in-erd"` (views, functions, triggers, RLS policies) are reported in `unparsed` without failing `--strict`.
- `--json`: prints a machine-readable build and diff summary to `stdout`.

> **Tip (dynamic DDL in migrations):** A static SQL parser cannot execute `DO $$ ... $$` blocks or procedural dynamic DDL. When your migrations construct or alter tables dynamically, feed a final schema dump from `pg_dump --schema-only` into `crowfoot erd build` instead of replaying raw migrations.

### 2. `crowfoot erd arrange`

Computes non-overlapping table coordinates using ELK layered layout + flat orphan packing and shared `LAYOUT_METRICS` SSOT dimensions. When `groups.json` is present in `--layout-dir`, tables are clustered per group so neither group boxes (including headers) nor ungrouped tables overlap. If `groups.json` references table names not found in the schema, `erd arrange` prints a warning to `stderr` (leaving ungrouped tables allowed without warning).

```sh
# Generate / update layout.json preserving existing tint colors (respects groups.json if present)
crowfoot erd arrange --input ./schema.sql --layout-dir ./erd

# Verify existing layout.json has 0 table overlaps, 0 group box overlaps, 0 ungrouped intrusions, and 0 unplaced tables
crowfoot erd arrange --input ./schema.sql --layout-dir ./erd --check --json
```

### 3. `crowfoot erd plan`

Compares the current schema against existing `schema.json`, `layout.json`, `groups.json`, and `memos.json` to report new, removed, orphan, unplaced, stale, ungrouped (`ungroupedTables`), and duplicate (`duplicateGroupTables`) entries.

```sh
crowfoot erd plan --input ./schema.sql --layout-dir ./erd [--check | --update] [--json]
```

- `--check`: exits with code `1` (without writing files) if `groups.json` has any stale, ungrouped, or duplicate table entries; passes with code `0` when `groups.json` is absent or empty. Cannot be combined with `--update`.
- `--update`: updates `schema.json` and prunes stale entries from `layout.json` and `groups.json`. If a non-empty `groups.json` or `layout.json` has zero table names matching the schema (for example, missing a schema prefix), `--update` aborts with code `1` and leaves all files unchanged.

### 4. `crowfoot erd from-link`

Extracts `?positions=`, `?colors=`, `?groups=`, `?memos=`, and detects `?schemaedits=` from a viewer Share Link and merges them cleanly into `layout.json`, `groups.json`, and `memos.json` (preserving untouched entries).

```sh
crowfoot erd from-link "<share-url>" --output-dir ./erd
```

### 5. `crowfoot init`

Scaffolds a `crowfoot.config.json` file and prints the ready-to-run build command.

```sh
crowfoot init --input ./schema.sql --format postgres --output-dir ./dist --yes
```

---

## Upgrading from v1.x to v2.0

### Compatible Without Changes
- Existing sidecar files (`layout.json`, `groups.json`, `memos.json`) and v1 `schema.json` load directly in v2.0.
- Existing v1 compressed share links (`?positions=`, `?colors=`, `?groups=`, `?memos=`) remain decodable by `crowfoot erd from-link`.
- Built static sites continue to work at any sub-path (`base: './'`).

### Breaking Changes in v2.0
- **Focused Format Support**: v2.0 supports `postgres`, `tbls`, and `json`. `schemarb`, `prisma`, and `drizzle` parsers have been removed (for those tools, export PostgreSQL DDL or `tbls` JSON and pass it to `crowfoot`).
- **Flag Compatibility**: `--format liam` emits a deprecation warning and maps to `--format json`.
- **Flat World Coordinates**: Tables without foreign keys are placed directly in world space alongside connected tables rather than inside a synthetic parent container.
- **`erd arrange --plan` Removed (Sidecars Are the Source of Truth)**: v2.0 reads `groups.json` directly from `--layout-dir` instead of accepting a separate `--plan plan.json` file.
  - **Migrating an existing 1.x `plan.json`**: Convert each group entry from `{ id?, name, color?, tables }` to `{ id, name, color?, tableNames }` in `--layout-dir/groups.json`, and run `crowfoot erd arrange --input ./schema.sql --layout-dir ./erd`.
  - **Creating `groups.json` and `memos.json` in v2.x**:
    - *In the browser*: open a built site, enable **Edit Mode**, group tables (`⌘G` / `Ctrl+G`) and add sticky memos, copy the Share Link, then run `crowfoot erd from-link "<share-url>" --output-dir ./erd` to write `layout.json`, `groups.json`, and `memos.json`.
    - *Directly in files*: author or edit `--layout-dir/groups.json` (and optional `memos.json`), run `crowfoot erd arrange --input ./schema.sql --layout-dir ./erd` to compute coordinates, and use `crowfoot erd plan --input ./schema.sql --layout-dir ./erd --update` when the schema changes to prune removed tables and inspect newly added ones.

---

## Development

Use Node.js 26.15.1 or newer (`.node-version` pins the CI version) and pnpm 10.34.10, as declared in `package.json`.

```sh
pnpm install
pnpm build       # Build all 4 packages + bundled CLI static site
pnpm typecheck   # Strict TypeScript check across all packages
pnpm test        # Run all Vitest unit suites
pnpm lint        # Biome + Syncpack + TypeScript checks
pnpm e2e:site    # Built static site Headless Chrome E2E (Diff + Edit + 300-table perf)
pnpm dev         # Launch interactive erd-viewer dev server
```

### Workspace Layout
- `packages/schema` (`@crowfoot/schema`): Schema IR, PostgreSQL / `tbls` / `json` parsers, schema Diff engine, PostgreSQL / MySQL / YAML deparsers, `LAYOUT_METRICS` SSOT.
- `packages/erd-engine` (`@crowfoot/erd-engine`): Pure TypeScript 2-layer HiDPI Canvas2D ERD engine.
- `packages/erd-viewer` (`@crowfoot/erd-viewer`): Lightweight React 19 UI shell.
- `packages/cli` (`crowfoot`): Publishable CLI binary and bundled static site template.

## License

MIT License — see [LICENSE](./LICENSE).
