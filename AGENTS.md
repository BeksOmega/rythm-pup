# AGENTS.md

Instructions for contributors and coding agents working in `rythm-pup`.

## Local Verification (CI Parity)

Before opening or updating a pull request, run all checks executed by the `verify` job in `.github/workflows/ci.yml`:

```bash
npm run check
npm run typecheck
npm test
npm run build
```

All four commands must exit with status `0`.

## Linting and Formatting

This repository uses [Biome](https://biomejs.dev/) (`biome.json`) for linting and formatting TypeScript, JavaScript, JSON, and CSS files (2-space indentation, single quotes in TS/JS, and semicolons). Markdown and HTML files are excluded from Biome checks.

- `npm run check` — Run strict read-only Biome lint and format checks (`biome ci .`), matching CI.
- `npm run lint` — Run Biome lint checks only (`biome lint .`).
- `npm run format:check` — Verify formatting without modifying files (`biome format .`).
- `npm run format` — Auto-format files in place (`biome format --write .`).

Do not disable recommended Biome rules or add inline suppressions to silence lint errors unless explicitly justified.
