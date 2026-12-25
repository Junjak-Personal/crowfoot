# Changelog

Notable changes per release. Written for someone deciding whether to upgrade, so it
records behaviour and reasons rather than commits — `git log` already has those.

Versions follow [semver](https://semver.org/). While the major is `0`, a minor bump
is where a breaking change may appear.

> Starts at `0.1.3`. `0.1.0`–`0.1.2` shipped the same day this project was renamed
> from `erdkit` and are on npm without notes; v2.0.0 is a ground-up Clean-room
> rewrite independent of the v1.x fork lineage.

## Unreleased

## 2.7.0

### Added

- **Full `ko` / `en` i18n across `@crowfoot/erd-viewer`.**
  Added a zero-dependency, type-safe `ko`/`en` dictionary (`packages/erd-viewer/src/i18n/`) with initial locale detection (`?lang=ko|en` → `localStorage('crowfoot.locale')` → `navigator.language`), wired `<DesignTheme locale={locale}>`, added a compact `KO`/`EN` toggle button in the top `Toolbar` synced with `localStorage` and `?lang=`, and localized all viewer chrome (`Toolbar`, `ZoomControls`, `LeftPane`, `TableDetailDrawer`, `TableEditor`, `CommandPalette`, `SelectionHud`, `ContextMenu`, `MemoEditorOverlay`, `ConnectingBanner`, and `Toast`) while keeping standard SQL/DB terms (`PK`, `FK`, `NOT NULL`, `DEFAULT`, column types) natural in both languages.

### Changed

- **Unified Pretendard typography across the UI shell and Canvas2D renderer.**
  Standardized the UI font stack to `"Pretendard Variable", "Pretendard JP", "Pretendard", -apple-system, BlinkMacSystemFont, system-ui, sans-serif` backed by the offline-bundled `PretendardJPVariable.woff2` asset from J-DS, applied `tabular-nums` to zoom percentages and counts (reserving monospace for SQL identifiers, types, and expressions), and updated `ErdEngine` to prepend Pretendard on Canvas2D and invalidate text-measurement/card caches for a clean redraw on `document.fonts.ready`.

### Fixed

- **Fixed bottom `ZoomControls` tooltip clipping and unified dark IDE tooltip & zoom bar styling.**
  Upgraded `RootTooltip` with `side` (`'top' | 'bottom'`), `sideOffset`, `collisionPadding`, viewport edge auto-flip/clamping, and a dark IDE surface (`#1b202d` + 1px hairline border), placed all bottom `ZoomControls` tooltips above their buttons (`side="top"`), added `engine.resetZoom()` on zoom percentage click, and aligned the zoom bar chrome with the top toolbar.

## 2.6.0

### Changed

- **Adopted `@junjak-personal/design-system@0.8.0` (J-DS) across the `@crowfoot/erd-viewer` UI shell.**
  Wrapped `ErdViewer` in `<DesignTheme appearance="dark" radius={6}>` harmonized with Crowfoot's dark ERD canvas palette, replacing raw browser controls in `TableEditor` (`Edit Schema`) with J-DS `Checkbox`, `Input`, `TextareaField`, `SelectField`, and `Button` at uniform `30px` height, and unifying `TableDetailDrawer`, `Toolbar`, `ZoomControls`, `LeftPane`, `CommandPalette`, `SelectionHud`, `ContextMenu`, `RootToast`, `RootTooltip`, and `MemoEditorOverlay` while preserving `@tanstack/react-virtual` virtualization, single-root tooltips, Korean IME composition safety, and zero unused heavy libraries in the static site bundle.
- **Refined developer-tool visual hierarchy across the UI shell and Canvas2D renderer.**
  Removed decorative color dots and background canvas dot grid, replaced thick `border-left` accent stripes and stacked pill/card clutter with 1px hairlines, low-saturation diff tints, and compact inline monospace metadata, and toned down active toolbar/group accents while keeping 300-table pan/zoom and drag performance sub-millisecond.
- **Upgraded workspace package manager to `pnpm@12.26.0` and wired GitHub Packages read access in CI.**
  Added `@junjak-personal:registry=https://npm.pkg.github.com` to `.npmrc`, explicit `allowBuilds` to `pnpm-workspace.yaml`, and ephemeral `NPM_CONFIG_USERCONFIG` authentication scoped strictly to `pnpm install` in `.github/actions/pnpm-setup`, `.github/workflows/ci.yml`, and `.github/workflows/release-crowfoot.yml` so npm OIDC trusted publishing in `release-crowfoot.yml` remains completely isolated.

## 2.5.0

### Changed

- **Switched development, CI, and CLI runtime baseline to Node 26 Active LTS (`26.15.1`, Lithium).**
  Pinned `.node-version` to `26.15.1`, declared `"engines": { "node": ">=26.0.0" }` in root and `crowfoot` CLI manifests, updated `packageManager` to `pnpm@10.34.10`, aligned `@types/node` to `26.6.12` and the CLI esbuild target to `node26`, removed the now-redundant `npm install -g npm@^11.5.1` step from `.github/workflows/release-crowfoot.yml` (Node 26.15.1 bundles `npm 11.21.3` with OIDC trusted publishing), and removed stale v1 exclusions from `.npmrc`.

### Security

- **Resolved all 30 known dependency advisories reported by `pnpm audit` (`5 critical`, `9 high`, `14 moderate`, `2 low` → `0`).**
  Updated `yaml` (`2.9.1`), `turbo` (`2.11.17`), `happy-dom` (`21.0.4`), `vite` (`6.4.6`), `@vitejs/plugin-react` (`4.7.0`), `vitest` (`5.1.2`), and `syncpack` (`15.5.0`), along with safe minor/patch refreshes for `react` / `react-dom` (`19.3.1`), `@types/react` (`19.3.4`), `@types/react-dom` (`19.3.0`), `@testing-library/react` (`16.3.3`), `valibot` (`1.6.0`), and `esbuild` (`0.28.2`).

## 2.4.0

### Changed

- **Switched project license to MIT.**
  Starting with `2.4.0`, `crowfoot` (which has been a 100% clean-room codebase since `2.0.0`) is licensed under the **MIT License** (`Copyright (c) 2026 Junjak`). Updated the root `LICENSE`, all workspace `package.json` manifests (`crowfoot`, `@crowfoot/schema`, `@crowfoot/erd-engine`, `@crowfoot/erd-viewer`), `README.md`, and bundled static site/tarball `LICENSE` artifacts.

### Fixed

- **Updated `demo/README.md` and `assets/crowfoot-logo.svg` for v2 CLI and Canvas2D.**
  Fixed stale v1 CLI flags (`--input demo/migrations` directory replay and `erd arrange --layout-dir`), updated the `--strict` / `unparsed` description, replaced the legacy React Flow DOM inspection snippet with `crowfoot erd arrange --check`, and removed the obsolete `NOTICE` header comment from `assets/crowfoot-logo.svg`.
- **Resolved CSS selector specificity warning in `TableDetailDrawer.module.css`.**
  Reordered `.relatedJumpBtn:hover .relatedName` after `.relatedName` to satisfy Biome's `noDescendingSpecificity` rule with zero lint warnings across all packages.

## 2.3.0

### Added

- **Partial index predicates (`WHERE`), generated column expressions, and `EXCLUDE` constraints in PostgreSQL DDL.**
  `schema.json` adds optional `where` on indexes, optional `generated` on columns, and `EXCLUDE` constraint entries. Older `schema.json` files without those fields continue to load unchanged. Partial index predicates appear in the table detail drawer, round-trip through the PostgreSQL deparser, and participate in `--baseline` diffs.

### Fixed

- **PostgreSQL expressions no longer change meaning or disappear in `schema.json`.**
  Expression formatting now preserves operator precedence and right-hand grouping (such as `(a > 0 OR b > 0) AND c > 0`, `(a + b) * c > 0`, `a - (b - c)`, `a / (b * c)`), handles `ANY` / `ALL`, `IS [NOT] DISTINCT FROM`, `[NOT] BETWEEN [SYMMETRIC]`, `[NOT] LIKE` / `ILIKE` / `SIMILAR TO`, `NULLIF`, `IS [NOT] TRUE` / `FALSE` / `UNKNOWN`, `CASE`, `COLLATE`, array subscripts/slices, aggregate `DISTINCT` / `ORDER BY` / `FILTER`, quoted identifiers, and negative integer literals. Expressions that cannot be formatted into equivalent SQL fall back to their source slice; if neither succeeds, they are reported in `unparsed` with `impact: 'may-change-schema'` so `--strict` exits `1`.
  - *Upgrade note for `--baseline`*: comparing a newly built schema against a `schema.json` produced by v2.2.0 or earlier may report diffs on existing `CHECK` constraints, defaults, or partial indexes whose expressions were previously misformatted or omitted (for example `= ANY (ARRAY[...])` previously written as `= ARRAY[...]`, or partial index `WHERE` clauses).
- **Collapsed table boxes at low zoom no longer overlap neighbours or leave their group.**
  Collapsed boxes now stay strictly within each table's laid-out width and height at every zoom level, long table names wrap cleanly across up to two lines at identifier separators before truncating, and pointer hit-testing and marquee selection match the drawn collapsed box. Existing `layout.json` files need no re-arrangement.
- **`schema.json` and `diff.json` no longer publish absolute or parent-escaping input paths.**
  Inputs outside the current working directory are recorded by filename (preserving distinct filenames across migration directories and leaving `sha256` unchanged), relative paths inside the working directory stay relative, and rebuilding from an older `schema.json` that contains absolute paths does not carry them over.

## 2.2.0

### Added

- **`erd plan` reports ungrouped and duplicate group tables, and gains `--check`.**
  `ungroupedTables` and `duplicateGroupTables` appear alongside `staleGroupTables`
  in both human and `--json` output, and human output lists every stale, ungrouped,
  and duplicate table without truncating. `--check` exits `1` without writing files
  when any of the three is non-empty, passes when `groups.json` is absent or empty,
  and cannot be combined with `--update`.
- **`erd arrange` warns on `stderr` when `groups.json` names tables missing from
  the schema** (with count and example names), without changing exit codes or
  warning about ungrouped tables.

### Fixed

- **`erd plan --update` refuses to wipe sidecars when no table names match the
  schema.** If a non-empty `groups.json` or `layout.json` has zero matches (such as
  missing a schema prefix), `--update` exits `1` before writing any file (including
  `schema.json`) and shows an example name from each side. Partial mismatches still
  prune only the stale entries.
- **`erd plan` and `erd arrange` fail loudly on unreadable or malformed sidecars.**
  If `groups.json`, `layout.json`, or `memos.json` exists with a JSON syntax error
  or invalid schema shape, both commands report the filename and reason on `stderr`
  and exit `1` without writing or overwriting any file. Absent files and empty
  sidecars (`[]` / `{}`) continue to pass.

## 2.1.0

### Added

- **`erd arrange` lays tables out by group.** With a `groups.json` in
  `--layout-dir`, each group's tables are placed together, group boxes do not
  overlap, and ungrouped tables stay outside every box. The viewer's automatic
  layout and Tidy Up do the same. Without groups, the layout is unchanged.
- **`erd arrange --check` fails on overlapping group boxes**, and on an ungrouped
  table sitting inside one. `--json` gains `groupCount`, `groupOverlaps` and
  `ungroupedIntrusions`. A layout that passed in 2.0.0 can fail now; run
  `erd arrange` again to fix it.

### Changed

- **`erd build --strict` fails only on statements that may change the diagram.**
  Each unparsed statement now carries an `impact`: `not-in-erd` (views,
  functions, triggers, policies, rules) or `may-change-schema` (`DO` blocks,
  unsupported `ALTER TABLE` forms, syntax errors). Only the second fails, so a
  `pg_dump --schema-only` file that contains views now passes.
- **`erd build` always writes `layout.json`, `groups.json` and `memos.json`**,
  empty when there is nothing to put in them. Files already in the output
  directory are kept. A build without `--baseline` removes a `diff.json` left by
  an earlier build.

### Fixed

- **Colours from v1 sidecars were lost.** `red`, `yellow`, `blue`, `mint` and
  `sand` now map to `rose`, `gold`, `indigo`, `green` and `gold`. `erd build`
  warns about a colour name it does not know.
- **The browser console logged 404s for optional files that were never built.**
  Layout files added after the build, by `erd arrange` or by copying them in,
  are still picked up.

## 2.0.0

A complete Clean-room rewrite built around a custom Canvas2D ERD engine, first-class
schema Diff, and streamlined core parsers.

### Breaking

- **Focused input formats (`postgres`, `tbls`, `json`)**: `schemarb`, `prisma`, and
  `drizzle` parsers have been removed along with their WASM/compiler toolchains.
  Use `postgres` DDL dumps/migrations, `tbls` JSON, or `schema.json` directly
  (`--format liam` remains accepted as a deprecated alias for `json`).
- **Monorepo restructured to root `packages/*`**: Replaced the legacy `frontend/`
  v1 codebase with 4 clean-room packages (`@crowfoot/schema`, `@crowfoot/erd-engine`,
  `@crowfoot/erd-viewer`, and `crowfoot`), removing all v1 React Flow and upstream
  dependencies.
- **Flat world layout for relationship-less tables**: Orphan tables live directly in
  world space with no synthetic parent container.

### Added

- **Custom 2-layer HiDPI Canvas2D ERD Engine (`@crowfoot/erd-engine`)**:
  - Deterministic `O(1)` port geometry (`LAYOUT_METRICS` SSOT shared with CLI),
    spatial-index viewport culling and hit testing, `OffscreenCanvas` table card
    caching, 3-tier zoom LOD (`full` / `table-name` / `group-only`), and zero DOM
    nodes per column.
  - Sustains locked 60fps across 175–300+ tables (p95 draw ≤ 1.6ms on a 175-table /
    454-FK / 181-degree hub production schema; hub 1-hop hover ≤ 0.4ms).
  - Native `OffscreenCanvas` PNG export (`viewport` and `whole` diagram).
  - Full Edit Mode with live drag, marquee multi-select, group create/rename/move/tint,
    sticky memos with inline editing/resizing, schema/column/FK editing, and Undo/Redo.
- **First-class Schema Diff (`crowfoot erd build --baseline`)**:
  - Pure domain IR Diff (`diffSchemas`) comparing baseline vs. current schemas across
    tables, columns, types, nullability, defaults, PK/FK/UNIQUE/CHECK constraints,
    and indexes, emitting `diff.json` alongside `schema.json`.
  - Interactive toolbar modes (**Off / Overlay / Changed Only**) with Canvas2D diff
    borders, badges, row highlights, and added/removed FK styling.
- **Hardened Clean-room PostgreSQL migration parser**:
  - Pre-WASM fast-path skipping for pure non-DDL statements (`INSERT`, `UPDATE`,
    `DELETE`, `COPY`, etc.) preventing WASM heap OOM on 20MB+ seed migrations.
  - `O(N)` statement splitter, implicit `REFERENCES` target primary-key resolution,
    and `AT_AlterConstraint` support.
  - Clean-room PostgreSQL, MySQL, and YAML deparsers with verified round-trip
    fidelity.
- **Clean-room CLI (`crowfoot`)**:
  - `erd build` (with `--baseline`, `--layout-dir`, `--strict`, `--json`), `erd plan`
    (`--update`), `erd arrange` (`--check` using shared `LAYOUT_METRICS`),
    `erd from-link` (supporting both v2 base64url JSON and v1 compressed Share Links),
    and `init`.

### Compatibility

- Existing `layout.json`, `groups.json`, `memos.json`, and v1 `schema.json` sidecars
  load directly without manual migration.

## 1.0.2

### Fixed

- **`DROP COLUMN` left behind a CHECK over the column it dropped.** Postgres
  drops everything that depends on a column, and a CHECK that names it
  depends on it — the replay was clearing constraints by their column list,
  and a CHECK has no column list. Its expression is all there is. The result
  was a diagram showing a condition on a column that is not there: in the
  demo's own migrations, `words.priority_check` outlived `words.priority` by
  4 migrations. Present since replay shipped in 0.9.0; only a replay of
  migrations is affected, never a final-state file like a `pg_dump`.
  - The expression is matched as text, because text is all that survives of
    it. A match has to stand alone as a name, so dropping `priority` leaves a
    CHECK over `priority_filter` where it is, and quoted literals are skipped,
    so `state <> 'priority'` is not a use of the column.
  - A rename still leaves a CHECK's text alone, and that is deliberate:
    rewriting an identifier inside an arbitrary expression would risk
    corrupting the condition rather than losing it. Dropping rewrites nothing.


## 1.0.1

### Fixed

- **A `DO $$ … $$` block that hides DDL is named.** Its body reaches the parser
  as one string, so a `CREATE TYPE` or an `ALTER TABLE` inside it changes a
  database and never this schema — the demo hid an enum in one for its whole
  life and nothing said so. Reported on what the body says, which is a guess
  and the only one available: a block that only moves data around stays quiet,
  because naming every one of those is the noise that gets a check switched
  off. On the demo's migrations that is 4 statements, and they are exactly the
  4 differences against the same database's `pg_dump`.
- **`a$b$c` was read as the start of a dollar-quoted body.** `$` is legal
  inside a name, so one identifier was taken for a name followed by a quote
  that never closed, swallowing the rest of the file. A quote now opens only
  where a name is not already being spelled.
- **`LIKE'a\'` swallowed the statement after it.** Only a standalone `E`
  makes the next string an escape string; a keyword ending in one does not, and
  reading it that way let a trailing backslash run past the closing quote.


## 1.0.0

### Breaking

- **The PostgreSQL reader cuts the input into statements instead of reading it
  in windows of N lines.** `processor`'s second argument is now a budget in
  characters for how much SQL to hand the parser at once, not a line count.
  Nothing in this repository passed it; if you did, the number means something
  else now.
- **A statement the parser rejects is reported in `unparsed` rather than
  failing the build.** It is identified exactly — the rest of the file still
  draws, and `--strict` refuses it. A file where *nothing* parsed and no table
  came out is still an error: that is the wrong file or the wrong `--format`,
  not one odd statement.

### Fixed

- **A large schema silently lost tables.** The reader took N lines at a time
  with no idea where a statement began or ended; when one straddled the edge of
  a window it went looking for a window size that happened to parse. On a
  10,000-line schema of 102 tables that returned 97 — and 11 at a different
  window size — reporting nothing either time and exiting 0. The same file now
  reads all 102 in under a second.
  - The window approach could also abandon the rest of a file after one
    statement longer than the window, and could loop forever on a position it
    gave up on. Both are gone with it.
- **A psql directive took the statement under it down too.** `\set
  ON_ERROR_STOP on` at the top of a migration carries no semicolon, so it ran
  into the first `CREATE TABLE` and the pair failed together. Every line
  starting with a backslash is now blanked before the input is cut, which is
  what was already being done for pg_dump's `\restrict`.
- Statements are never split mid-string, mid-comment or mid-`$$ … $$`, so a
  function body full of semicolons stays one statement.


## 0.9.1

### Fixed

- **Relationship lines stay behind group labels, including highlighted and
  elevated edges.** The node and edge containers now have explicit stacking
  layers, so an edge's own z-index cannot draw it over a group's name. Labels
  keep their opaque background and existing selection and drag behavior.

## 0.9.0

### Added

- **A folder of migrations builds the schema it ends at.** The files are read in
  order and each statement is applied to the schema the ones before it built, so
  a column added in one file, renamed in another and dropped in a third finishes
  where the last one left it. `ADD`/`DROP`/`RENAME` of a column, table, index,
  constraint and enum value, `ALTER COLUMN`'s type, nullability and default.
  - Applied, not executed: there is no database here, and needing one to draw a
    diagram is what this avoids. What still needs one stays out of reach — DDL
    inside a `DO $$ … $$` block, DDL a function or dynamic SQL runs, anything
    conditional on the data — and is listed under `unparsed` as before.
  - A rename follows the name everywhere it is written down: the column's key
    and its own `name`, the `columnNames` of every key and unique constraint over
    it, the `columns` of every index on it, and the `targetColumnNames` of every
    foreign key in another table pointing at it. A CHECK constraint's text is
    left alone — rewriting an identifier inside an arbitrary expression would
    corrupt the condition rather than lose it.
  - `IF EXISTS` is honoured as what it means. A drop of something already gone
    passes quietly; without it, a missing target means the schema is not the one
    the statement was written against, and it is reported.
  - 0.8.0 reported these statements and stopped. That was the right answer for
    anyone holding a `pg_dump` and no answer at all for the projects whose only
    record of the schema *is* the migration folder. Both now work, and the report
    is the backstop rather than the whole of it.

### Changed

- **`erd build --strict` no longer fails on a migration folder** whose changes it
  can now apply — the same input that exited 1 in 0.8.0 builds, and builds the
  right diagram. Anything it still cannot apply keeps exiting 1.
- The demo keeps both inputs. `demo/schema.sql` builds it; `demo/migrations/`
  builds the same thing, and the two are compared as a check on the replay. That
  comparison caught a real bug before release: `DROP COLUMN` was narrowing a
  two-column index to one column instead of dropping it, the way postgres does.

## 0.8.0

### Breaking

- **`erd build` now reports the changes a migration makes and the parser does
  not apply**, which means `--strict` exits 1 on input it used to pass. If you
  feed it a folder of migrations, expect it to start failing — that is the
  point, and the diagram it drew before was wrong. Feed the final state
  instead; see "Give it a schema, not a history" in the README.
- **`Unparsed` is a discriminated union** (`clause: 'DEFAULT' | 'STATEMENT'`).
  `table` and `column` are only on the `DEFAULT` arm, so a consumer reading
  them has to narrow first. The entries in `--json`'s `unparsed` changed shape
  to match.

### Fixed

- **A migration's `ALTER`, `DROP` and `RENAME` were passed over in silence.**
  The parser reads a schema rather than replaying one, so only `CREATE` and
  `ADD CONSTRAINT` ever reached the diagram: a column added to an earlier
  table was missing, a dropped one was still drawn, a renamed one kept its old
  name, and a `DROP NOT NULL` left the column marked `NOT NULL`. Nothing said
  so — the table count was right and every column listed was real, which is
  the one failure a count is blind to. They are named in `unparsed` now.
  - The two surfaces are classified the opposite way round, for opposite
    reasons. Every `ALTER TABLE` subtype acts on a table, so anything not
    applied and not on a list of known no-ops is reported — postgres adds
    subtypes with each release, and an unknown one there is far more likely to
    be a change than a no-op. At the top level most of what a dump contains is
    something this tool never drew, so only a `DROP`/`RENAME` of a table,
    column, index, constraint, type or extension is reported. A check that
    fires on a plain `pg_dump` gets switched off, and a check nobody runs
    catches nothing.
  - Still not caught: DDL inside a `DO $$ … $$` block, whose body is an opaque
    string to the parser.
- **A plain `pg_dump` could fail `--strict` on a default it had read
  correctly.** `DEFAULT ARRAY[]::uuid[]` — how pg_dump writes an empty array —
  was reported as unrepresentable. It reads as the `{}` literal now, the same
  value `DEFAULT '{}'` already gave, so the two spellings of one default no
  longer produce two different schemas.

### Changed

- **The demo is built from a `pg_dump` of the final schema** instead of the 37
  migrations behind it. Built the old way it had been drawing 45 columns that
  no longer existed or never appeared, 3 that had been dropped, 3 dropped
  indexes and no enum — with the table count correct at 23 throughout.

## 0.7.3

### Fixed

- **An edge drew over a group's name.** A group's box and the label it carries
  are one node, and React Flow writes `zIndex` and `transform` inline on the
  node wrapper — each starting its own stacking context — so the two cannot be
  given different depths. The box sat below every edge, which put the name there
  with it, and a hairline crossing an opaque label is the one place the backdrop
  had to win. The box now sits between the edges and the tables: still a
  backdrop for the tables it holds, no longer beneath the lines that pass over
  it. A non-member table overlapping the label still covers it — separating
  those two needs a second node, not a second z-index.

### Changed

- **A table's name is smaller at the zoom where the name is all that is drawn.**
  12px against the full node's 14, with less padding around it, which makes the
  chip about 16% narrower and 19% shorter. Names collided at that zoom long
  before they were hard to read, and the chip is what decides how much room a
  table takes there.

## 0.7.2

### Fixed

- **A group's name lurched between sizes as the canvas was zoomed.** It was
  ramped rather than scaled — `12px + (scale - 1) * 36px`, to clear a 14px
  table name from a 12px base — which reached 84px against the table's 42px and
  moved 18px at every half step of the scale against the table's 7px. It is a
  plain multiple now, from a base one step above the tables': the group still
  outranks the tables inside it at every zoom, and changes by exactly as much as
  they do.
- **A long name is no longer cut short with an ellipsis.** A table node is
  `width: auto` and a group's pill is drawn around whatever it holds, so both
  simply grow — there was nothing for the ellipsis to rescue, and it hid the end
  of a name inside a box that would happily have got wider.

## 0.7.1

### Fixed

- **`layout.json` was ignored for every table with no foreign key.** The viewer
  gathers those into a container of its own, and React Flow measures a child's
  position from its parent — so a canvas coordinate applied to one landed the
  table a whole container's offset away, and dragging one wrote that offset
  back as though it were a coordinate. Neither half said anything; the diagram
  drew, it just drew somewhere else. A table leaves the container the moment
  something places it, and a position is recorded in canvas space whatever the
  table is parented to.
- **`erd arrange` places every table now**, relationship-less ones included, and
  `erd plan` no longer warns that it cannot. The band `arrange` used to leave
  clear for that container goes with them, so a diagram starts at the origin
  rather than `x: 3100` — an existing plan re-arranged will come out with
  different coordinates, and the same diagram.

## 0.7.0

### Added

- **Zoomed out far enough, a group is only its label.** The box, the tables
  inside it and the edges between them all go; a table in no group stays,
  because nothing else speaks for it. Three rungs now, one per thing that stops
  being legible: a table draws its columns, then its name, then its group draws
  for it.
  - A member is hidden rather than unmounted. The group's box is its members'
    bounding box, so a member that stopped taking up space would drag the label
    that replaced it across the canvas.
  - Every edge goes at that zoom, not only the ones ending somewhere hidden.
    React Flow puts neither endpoint on the element, so telling them apart
    means driving `edge.hidden` from state and holding it there through every
    reconcile — and at this zoom an edge is a hairline.
- **The zoom each rung starts at is a setting**, under `Detail` in the toolbar
  and remembered in the browser. How dense a diagram is, and how far away
  whoever is reading it sits, are things only they know: 23 tables and 300
  tables stop being legible at very different zooms. Defaults are 40% for names
  only and 20% for groups only. A group rung asked to sit above the table rung
  is brought back down to it — above it there would be no zoom left at which a
  table draws its name.

### Fixed

- **A group read smaller than the tables inside it, at every zoom.** Its label
  was scaled by the same counter-scale as a table name but starts at 12px
  against a table's 14px, so pulling back never made the group the thing you
  could still read — the tables kept the diagram and the grouping disappeared
  into it. The label now ramps instead: unchanged at reading zoom, and by the
  point a table name is 42px the group above it is 84px. Zooming out gives way
  to the larger thing, which is what the mode is for.

## 0.6.0

### Added

- **`erd build --json`** prints what the build read — tables, columns,
  constraints by kind, indexes, enums, extensions, and anything it could not
  represent. Counted off the `schema.json` that was just written, so the
  numbers describe the file every consumer downstream reads. stdout carries
  only the report; everything for a person moves to stderr, so
  `erd build --json > report.json` is a file and not a transcript.
- **`unparsed`** names each such clause by table, column, clause and the source
  text as written. A `DEFAULT` the postgres parser cannot render used to come
  back `null` — which is exactly what a column with *no* default looks like,
  and no count of the output could tell the two apart. A one-line warning is
  printed with or without `--json`.
- **`--strict`** exits 1 when anything was read but not represented.
- **`schema.json` records what it was built from.** `meta` carries every source
  file with its sha256 (over the source bytes, so `sha256sum` agrees), the
  crowfoot version and the build time. `curl .../schema.json | jq .meta`
  answers it, and so does the help menu — a screenshot of the diagram now
  carries its own provenance. Optional, so a file written before this still
  loads.

### Fixed

- **`erd plan --update <plan>`** brings an existing plan back in step with a
  schema that moved under it. Tables the schema no longer has are dropped,
  groups they empty go with them, and tables it has gained are put in a group
  named `unassigned` for the next edit to place. Every grouping decision already
  made survives. A plan naming a table that is gone stops `arrange` outright, so
  the choice past a hundred tables used to be hand-editing the JSON or starting
  the grouping over.
- **`erd arrange --check`** reports the diagram a deploy actually serves and
  writes nothing: the size and position of every group box the viewer will
  draw, which members have no position of their own, and exit 1 if any two
  boxes cross. Two crossing boxes is what reads as a broken diagram, and until
  now the only way to see it was to open a browser and measure the DOM. It
  reads the `layout.json` and `groups.json` in `--output-dir` rather than
  re-running the layout — `arrange` places groups hundreds of units apart and
  its own boxes can never cross, so checking those would always pass. They
  cross after someone has dragged tables in edit mode.
- **`--help` carries the usage, not just the flag list.** Every command shows
  worked examples, and the top level shows the quick start, the supported
  formats and what to do about the ones with no parser. The package ships no
  documentation of its own — `files` carries the build and the licences and
  nothing else — so for anyone working in another repository, and for an agent
  especially, this is the manual. An unrecognised flag or command now points at
  it too.
- **An array column was read as its element type** — `text[]` as `text`.
  Postgres carries the dimensions in `TypeName.arrayBounds` and nowhere else,
  and the parser read only the names. Nothing downstream could catch it: the
  column count was right, which is what makes it the kind of loss counting
  cannot find. The deparser has always been able to write the suffix back out.
- **Files matched by a glob were read in whatever order the filesystem gave
  them,** then concatenated before parsing — so the same input could produce
  two different schemas. Sorted.
- **`pnpm lint` was not type-checking the `crowfoot` package at all.** Its
  `lint:tsc` ran `tsc --noEmit` against a root config that is `"files": []` plus
  project references, and without `-b` that walks nothing and exits 0. Three
  real errors were sitting behind it, including an `emptySchema` that did not
  satisfy `Schema`. Both projects are checked now.
- **A Windows path with a drive letter was fetched instead of read.**
  `C:\db\schema.sql` parses as a URL whose protocol is `c:`, so it went to
  `fetch` and failed with `fetch failed` — an absolute path was unusable on
  Windows. A POSIX absolute path was never affected, despite what the README
  said; that line is gone with the defect it described.
- **`erd build` with no `--input` threw a raw stack trace** from inside `glob`,
  at whoever left off the one flag the command cannot work without. It says
  `--input is required`, which is what `from-link`, `plan` and `arrange` have
  always said.

## 0.5.0

### Added

- **The canvas simplifies itself as it is zoomed out.** Past 50% zoom every
  table drops to its name alone, and the name is counter-scaled so it keeps a
  readable size on screen instead of shrinking with the diagram — a hundred
  tables zoomed out to fit were a wall of rows too small to read, which is the
  point at which an overview stops being one.
  - Rendering only. `?show=` and the show-mode picker keep whatever was chosen,
    nothing is written to the URL or the back button, and zooming in restores
    the columns. No table moves: the layout is left exactly as it was arranged.
  - Counter-scaling stops at 3x, so past roughly 30% zoom the names shrink
    again rather than growing their tables into each other. Group labels follow
    the same rule.

### Fixed

- **Typing in a memo or a group name lost the caret and broke Korean input.**
  Both fields commit through React Flow, which queues the change and applies it
  a render later — so the render in between put the *previous* text back in the
  box. Rewriting a text box sends the caret to its end, so a character typed
  mid-word landed at the end of the line instead; and it throws away an
  in-flight IME composition, which is how a Korean syllable came apart into
  jamo. The field now shows what was typed into it until it is left.
- **A table could not be resized by anything it drew.** The automatic layout
  wrote the size each table had when it ran onto the table itself, and React
  Flow honours an explicit size instead of measuring — so a table kept that
  size for as long as it stayed on the canvas, unable to shrink when its
  columns were hidden or widen for a longer name. Sizes are measured again.

## 0.4.2

### Breaking

- **A table belongs to at most one group.** The group box is derived from its
  members' bounding box on every render, so a table in two groups forced the
  two boxes to cross and made dragging either one deform the other — and
  `erd arrange`, which packs each group into its own column, could not place
  such a table in two columns at once: it wrote the last column's coordinate
  and left the first group's box stretched across the diagram to reach a table
  that was no longer next to it.
  - A `groups.json` or a link that names a table twice still opens. The group
    that names it **first** keeps it; a group left with no table of its own is
    dropped. The same resolution runs on every read, so the canvas, the sidebar
    and an export never disagree about which group owns a table.
  - `erd arrange` **refuses** such a plan instead, naming the table and the two
    groups. A plan is written now, not inherited, and quietly picking one group
    would teach whoever wrote it that the plan meant something it did not.
  - In the selection panel, `Add to` is now **`Move to`** — joining a group is
    the same act as leaving the one before it — and the `Remove from` menu is a
    single `Remove from group` button, since there is only ever one to leave.
    Hovering a `Move to` row previews both boxes changing at once.

### Fixed

- **`erd from-link` deleted the position of every table the link did not
  mention.** A link carries only the tables that were dragged, and
  `layout.json` was written from the link alone while `groups.json` and
  `memos.json` were merged into the deployed files. Updating an 86-table
  `layout.json` from a link that had moved 33 of them left 33 — the other 56
  positions were gone, with no error, no warning, and a `Wrote layout.json (33
  tables)` that read like success. `layout.json` is now merged like the other
  two.
  - Merged **per field**, not per entry: a table that was moved but not
    recoloured keeps the colour the deploy gave it, and one that was recoloured
    but not moved keeps its position. The second half of that was its own quiet
    loss — a colour-only edit used to arrive carrying an invented `(0, 0)`.
  - The report says what happened — `layout.json (89 tables: 53 kept, 33
    updated, 3 added)` — and says so when there was no deployed `layout.json`
    to merge into. The old count could not tell a merge from a deletion.
- **A rejected input printed a stack trace instead of its message.** Commands
  report a bad input two ways — some return the error, some throw it — and only
  the returned ones were being read out. Every check in `erd arrange`
  (unreadable plan, invalid plan, unknown table, duplicate group id, and now a
  shared table) throws, so all of them surfaced as a raw V8 trace with the
  message buried in it. They print as `ERROR: …` and exit 1 like everything
  else now. An error that is *not* a CLI error still keeps its stack trace —
  that one is a defect in this tool, and the trace is the point.

## 0.4.1

### Fixed

- **The selection panel sat on top of the toolbar.** Both were centred on the
  bottom edge, so the zoom controls and the show-mode picker were underneath
  it. It goes in the bottom right corner now, and above the toolbar rather than
  on it when the window is too narrow for both to share the edge.
- The panel no longer counts the groups a selection is in. `Remove from`
  already lists exactly those groups, so the count was a second way of saying
  the same thing — and it was what made the panel too wide to fit beside the
  toolbar.

## 0.4.0

The link is the diagram, and the back button undoes it.

### Breaking

- **`?groups=` and `?memos=` changed shape.** They carried the whole set and
  replaced `groups.json` / `memos.json`; they now carry only the difference,
  keyed by id, with a tombstone list for deletions. A link made by 0.3.0 or
  earlier still opens, and its schema edits, positions and colours still apply
  — but its **group and memo edits are ignored**, and what the deploy ships is
  shown instead. There is no fallback: rebuild the link, or pin the arrangement
  into the sidecar files with 0.3.0's `erd from-link` before upgrading.
- **`erd from-link` needs the deployed sidecars to be in `--output-dir`.** A
  link no longer carries the whole set, so reproducing `groups.json` and
  `memos.json` means applying its difference to the files that were on screen
  when it was made — which in the documented workflow are already there, from
  the build or a previous `from-link`. Records the link never mentions survive
  it; before, they would have been deleted. A link from 0.3.0 or earlier is
  refused with a message rather than misread.
  - `layout.json` is missing from that sentence because it was missing from the
    code: it kept being written from the link alone, which deleted the position
    of every table the link did not mention. Fixed in 0.4.2 — **all three files
    are merged.**
- The browser-storage working copies (`crowfoot:tableLayout`, `crowfoot:memos`,
  `crowfoot:groups`, and their `erdkit:` / `liam:` ancestors) are no longer read
  at all, and are deleted the first time an edit is made. An arrangement that
  only ever existed in one browser and was never copied into a link or a
  sidecar file is **gone**. Nothing that was shared is affected.

### Added

- **The back button is undo, and forward is redo** — `Cmd`/`Ctrl` + `Z` and
  `Cmd`/`Ctrl` + `Shift` + `Z` as well. Every edit is already the whole of the
  diagram's state written into the link, so the state before an edit is simply
  the entry before it: there is no separate history to keep in step, and redo
  costs nothing. Typing into a memo writes over the current entry rather than
  adding one per character, and commits the sentence when you leave the field.
  Inside a memo `Cmd`+`Z` is still the browser undoing text.
- **The viewer says when a link's edits were written against a different
  deploy.** `?base=` records which documents an edit was made against, and a
  mismatch raises a notice naming what the edits refer to that has since gone:
  a group's table that is no longer in the schema, a deletion with nothing left
  to delete. The edits are still applied.
- **A panel saying what is selected, and what can be done to it.** It appears
  in edit mode as soon as anything is, and carries the count — which until now
  existed only as a condition on a menu item, so "did the lasso catch four
  tables or five" could only be answered by counting outlines. Its buttons come
  from the selection and are absent rather than greyed out when they do not
  apply.
- **A table can be moved between groups without dissolving one.** `Add to` and
  `Remove from` act on the whole selection; before this the only way to change
  a grouping was to ungroup and build it again, which cost its name and its
  colour too. Resting on a row draws the box that row would produce, in the
  group's own colour, before anything is committed.

### Changed

- **A link carries only what it changed.** `?groups=` and `?memos=` used to
  carry the entire set and replace what `groups.json` and `memos.json` said, so
  touching one group meant a redeployed sidecar could never reach anyone
  holding that link again. They now carry the difference — including a
  tombstone for a deletion, which is the part a plain merge could not express —
  and `?positions=` drops entries that say what `layout.json` already says.
- **An edit lives in the link and nowhere else.** Browser storage used to hold
  a third copy of the diagram alongside the canvas and the URL; it now holds
  only a copy of the deployed files, used to describe the mismatch above, and
  is not touched at all on a plain load. Working copies written by releases up
  to 0.3.0 are cleared the first time an edit is made. `crowfootLayout.reset()`
  and friends drop the edit out of the link, which is the equivalent act.
- **Selecting a group and selecting the tables in it are two different
  things.** Clicking a group's label selects the group; double-clicking steps
  inside and hands you its tables, as does clicking any of them directly. They
  used to be one act — the label put every member into the selection — so
  nothing on screen could say which one a command was about to apply to, and
  `Cmd`+`Shift`+`G` quietly did nothing whenever a group was what you had in
  mind.
- Going back no longer re-runs the automatic layout or moves the camera. It
  restored the diagram by rearranging it, which is not what going back means.

### Fixed

- **Clicking a table on the canvas no longer moves the camera.** It framed the
  table you clicked, which meant the view lurched away from whatever else you
  had in front of you — worst while arranging groups, where clicking tables is
  the whole activity. Picking a table by name from the sidebar or the command
  palette still brings it into view; there the table may be anywhere.
- **A `DEFAULT` that is `false`, `0` or an empty string is no longer read as
  absent.** The parser's JSON drops a scalar it considers empty but keeps its
  wrapper, so every falsy default arrived looking like a column with no default
  at all. Negative integers are dropped the same way and are indistinguishable
  from zero, so those are read back out of the SQL rather than guessed —
  recording `0` where the column said `-1` would be worse than recording
  nothing.
- **`DEFAULT now()`, `gen_random_uuid()`, `CURRENT_TIMESTAMP` and casts are
  parsed.** Only bare literals were, and function defaults outnumbered literals
  two to one in the schemas this was measured against: 18 of 251 columns came
  back with a default before, 102 after. An expression that cannot be
  represented faithfully is still left empty rather than approximated.
- `erd arrange` no longer drops a table with no foreign key out of the group
  the plan put it in. It cannot be given a coordinate — the viewer parents it
  to a group of its own — but that is a fact about layout, not about which
  context the table belongs to. The membership is kept and the consequence is
  reported. `erd plan` clusters them like any other table for the same reason.

## 0.3.0

A diagram you can arrange without dragging, and take a picture of.

### Added

- **`erd plan` and `erd arrange` — a diagram arranged without dragging anything.**
  `plan` prints a grouping with every table name already in it, clustered by
  shared name prefix as a starting point. Edit it — rename the groups, move
  tables between them, add memos — and `arrange` turns it into the three sidecar
  files, working out every position. The plan has no coordinates in it on
  purpose: sizing tables, spacing groups so their boxes clear, and making a memo
  tall enough not to lose its last line are the parts that are wrong by default
  and say nothing when they are. Meant for an AI agent driving the CLI, and just
  as useful for a person who would rather not place forty tables by hand.
- A table with no foreign key is left out of the generated `layout.json` and
  reported rather than placed. The viewer gathers those into a group of its own,
  and React Flow reads a child's position in its parent's frame, so a coordinate
  written for one lands somewhere else entirely.
- **The export menu writes PNGs.** Three of them: the whole diagram, the pane as
  you are looking at it, or only the tables you have selected. Images come out at
  twice the on-screen size so text survives being dropped into a document, and
  the zoom controls and badges are left out — only the diagram is captured. The
  background is painted rather than left transparent, because the viewer is dark
  and a transparent PNG in a light document is pale text on white.
- A diagram too big for the browser's canvas is exported at reduced scale rather
  than refused. Past the point where even that will not do, the canvas stops
  working without raising anything, so an export that has not finished in 30
  seconds gives up and says which of the smaller exports to try instead.

## 0.2.3

### Fixed

- **A section of the table pane could be cut off partway through.** Each one
  animated open to a height its caller had guessed — 300px per column, 400px per
  constraint, 700px per foreign key — and whatever did not fit inside the guess
  was hidden, with no scrollbar or any other sign that there was more. The
  margins were thin: a four-column unique constraint already used 336px of its
  400, and each further column costs about 30px. Sections now fold to the height
  they actually measure, so there is nothing left to guess.
- `erd build` left the previous build's bundle behind on every rebuild into the
  same directory — 2.4MB each time, and a deploy that syncs without `--delete`
  carries all of them forever. `assets/` is emptied first now. Nothing else in
  the output directory is touched: `schema.json`, and the `layout.json`,
  `memos.json` and `groups.json` you put beside it, stay exactly as they were.

## 0.2.2

### Fixed

- Every section of the table editor was cut off partway through — the comment
  field, a column's checkboxes, the line saying a table has no check
  constraints. The editor's pane was a flex column, so each section was free to
  shrink under its own content, and the sections hide their overflow: the pane
  never grew tall enough to scroll, and nothing indicated there was more to see.

## 0.2.1

### Fixed

- **Memos and group boxes disappeared from any deployment carrying
  `memos.json` or `groups.json`.** The canvas takes them, and the pinned
  positions, once — when it mounts. Until 0.2.0 it was remounted whenever the
  schema changed, so it picked them up when the schema arrived; 0.2.0 stopped
  remounting it and the app was still mounting it immediately, against the empty
  schema it starts with and before the sidecars had been fetched. The sidebar
  went on listing the groups, which made it look like a canvas problem rather
  than a loading one. The app now waits for the sidecars and the schema before
  rendering the diagram.

## 0.2.0

The viewer could arrange a diagram but never change what it showed. It can now.

### Added

- **Schema editing in the browser.** In edit mode the table detail panel becomes
  a form covering the whole of a table's definition — name, comment, columns,
  primary/foreign/unique/check constraints and indexes — and tables can be added,
  renamed and removed. Each section folds, and its header carries the button that
  adds to it.
- **Connecting two tables is a gesture.** `Ctrl`/`Cmd` + right-click the table
  that should hold the key, pick `many : 1`, `1 : 1`, `1 : many` or
  `many : many`, then click the table to connect it to. The first three write a
  foreign key (one-to-one adds the `UNIQUE` that makes it so, one-to-many puts
  the column on the other end); many-to-many has no single-key form, so a join
  table is created between them and pinned halfway.
- **`⌘G` / `⌘⇧G`** group and ungroup the selection. Ungrouping asks first,
  from the shortcut and the right-click menu alike.
- Edits ride in `?schemaedits=` and carry only the tables actually touched, so a
  link stays proportional to the work. Nothing is written to `schema.json`, and
  the DDL export reflects the edits.
- Renames and deletions carry their references: foreign keys follow a renamed
  table or column, constraints and indexes left with no columns are dropped, and
  a renamed table keeps its pinned position, its tint and its group membership.

### Changed

- **Editing no longer rearranges the diagram.** The canvas used to be rebuilt on
  a key derived from the schema, so every edit reset the viewport, the selection
  and the position of every table nobody had dragged. It is reconciled in place
  now; when a table grows, only what is directly below it slides down to make
  room. `Tidy up` is still there for a full re-layout.
- **Shift + click adds to the selection.** React Flow's default is a single
  modifier, so it never did — even though this project's own documentation said
  it worked. Ctrl is deliberately not a selection modifier on macOS, where it is
  the secondary-click gesture.

### Fixed

- Pressing Enter to confirm an IME candidate committed the field mid-composition,
  which broke Korean syllables apart into jamo.
- A new relationship's edge did not appear until the page was reloaded: React
  Flow was never told about the handle the new key had grown.
- Reloading a link carrying `?schemaedits=` scattered the diagram into a single
  column — the schema arrives after the first render, and the automatic layout
  had already declared itself done against a partial one.

### Known

- Diagrams past roughly a hundred tables feel heavy while editing. The cost is in
  the per-table tooltip and context-menu machinery, not in the schema layer.

## 0.1.3

### Fixed

- The package page on npm documented a `pnpm dev` that runs against `fixtures/`. It
  fetches a remote schema over the network, so anyone following it offline watched a
  command fail for a reason the docs denied.
- Its only reference link pointed at upstream's CLI documentation, which describes a
  different command. It now points at the parser format docs, which do still apply,
  labelled as upstream — plus this repository's own usage guide, which the package
  page never offered.

### Added

- The npm page now states the `--input` relative-path constraint, that the output
  mounts at a sub-path unchanged, that `LICENSE` and `NOTICE` ship inside it, and the
  `--force` caveat for `erd-core`-only rebuilds.
