# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Guidelines

### Core Principle: **Less is more**

Keep every implementation as small and obvious as possible.

- **Let the code speak** – If you need a multi-paragraph comment, refactor until intent is obvious
- **Delete fearlessly, Git remembers** – Cut dead code, stale logic, and verbose history

### TypeScript Standards

- Strict TypeScript, zero `any`
- Use runtime type validation with `valibot` for external data validation
- Use early returns for readability

### Code Editing

- Write simple, direct code without unnecessary indirection — update call sites together
- Use named exports only (no default exports)
- Event handlers should be prefixed with `handle` (e.g., `handleClick`)
- Use `const` arrow functions rather than `function` declarations
- Keep `packages/erd-engine` strictly framework-agnostic (no React or DOM framework dependencies)

### CSS

- Use CSS Modules (`*.module.css`) and design tokens in `packages/erd-viewer/src/theme/tokens.css`

### Testing

- Follow principles in `@docs/test-principles.md`
- Verify changes with `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`

## Pull Requests

When creating pull requests, refer to `@.github/pull_request_template.md` for the required information and format.
