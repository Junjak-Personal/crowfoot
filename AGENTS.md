# Repository Guidelines

Read `CLAUDE.md` first — it carries the rules that override defaults. Test
philosophy is in `docs/test-principles.md`; plans and findings live in `_docs/`
(start at `_docs/index.md`).

## Project Structure & Modules
- `packages/schema`: Clean-room schema IR, PostgreSQL (`pg-query-emscripten`) / `tbls` / `json` parsers, domain schema Diff engine, SQL/YAML deparsers, and shared `LAYOUT_METRICS` geometry SSOT.
- `packages/erd-engine`: Framework-agnostic Canvas2D ERD engine (2-layer HiDPI renderer, R-tree/Grid spatial index, 3-tier LOD, ELK Web Worker auto-layout, Edit Mode + Undo/Redo, native PNG export).
- `packages/erd-viewer`: Lightweight React 19 UI shell (virtualized table sidebar, command palette, detail/editor drawer, Diff controls, URL state sync).
- `packages/cli` (`crowfoot` npm package): CLI commands (`erd build` with `--baseline` Diff, `erd plan`, `erd arrange`, `erd from-link`, `init`) and bundled static site template.
- `assets/`: Images and media. `docs/`: Documentation. `demo/`: Live demo schema and sidecars.

## Build, Test, and Development
- Install: `pnpm install`
- All packages (Turbo):
  - Dev viewer: `pnpm dev` (or engine demo: `pnpm dev:engine`)
  - Build: `pnpm build`
  - Typecheck: `pnpm typecheck`
  - Test (unit): `pnpm test`
  - E2E (Headless Chrome static site): `pnpm e2e:site`

## Coding Style & Naming
- Language: TypeScript/TSX; React components in PascalCase (e.g., `ErdViewer.tsx`); utilities in camelCase (e.g., `diffSchemas.ts`).
- CSS Modules: `*.module.css`.
- Lint/Format: Biome and Syncpack. Run `pnpm fmt` and `pnpm lint`. Pre-commit hooks run `pnpm lint` (see `lefthook.yml`).

## Testing Guidelines
- Unit tests: Vitest. Place near source as `*.test.ts(x)` or in `__tests__/`.
- Commands: `pnpm test` for unit tests, `pnpm e2e:site` for built static site Headless Chrome E2E.

## Commit & Pull Requests
- Commit style: **gitmoji** — the emoji itself (`✨`), not `:sparkles:`. `.claude/commands/commit.md` is the convention this repo follows and is checked in.
- Before pushing: `pnpm fmt && pnpm lint && pnpm test`.
- PRs: clear description, linked issues, screenshots for UI changes. Template: `.github/pull_request_template.md`.

## Releasing
Bump `version` in `packages/cli/package.json` (and workspace manifests as needed), add the section to `CHANGELOG.md`, commit, then push a `v<version>` tag.

`.github/workflows/release-crowfoot.yml` is triggered by that tag. It verifies the tag matches the manifest, runs lint, typecheck, build, and tests, verifies built CLI/site artifacts, then publishes to npm over OIDC trusted publishing and opens the GitHub Release.

There are **no npm tokens anywhere**, by design — a lefthook hook rejects `_authToken` committed to `.npmrc`.

## Tips
- Target a single package with `pnpm --filter <package-name> <script>`.
