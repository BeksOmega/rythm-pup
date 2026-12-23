# AGENTS.md

Guidelines for contributors and coding agents working on `rythm-pup`.

## Environment

- **Node.js:** Version 22, at least 22.22.1 (required by `lint-staged`; `.github/workflows/ci.yml` also uses 22)
- **Package Manager:** `npm`

Install dependencies locally:

```bash
npm install
```

Running `npm install` automatically activates the Husky Git hooks via the `prepare` script in `package.json`.

## Local Validation Checks

Before opening or updating a pull request, run all checks executed by the `verify` job in `.github/workflows/ci.yml`:

```bash
npm run check
npm run typecheck
npm test
npm run build
```

All four commands must exit with status `0`. When modifying `package.json` or `package-lock.json`, also run the production dependency audit check executed by `.github/workflows/dependency-audit.yml`:

```bash
npm audit --omit=dev --audit-level=high
```

See [Available Scripts](README.md#available-scripts) for what each script does, including lint and format commands. Dependency updates are automated weekly via `.github/dependabot.yml` (grouped for `npm` dev minor/patch updates and `github-actions`), and `.github/workflows/dependency-audit.yml` runs a blocking production audit on `main` pushes and lockfile PRs plus a weekly/manual full-tree audit summary.

## Linting and Formatting

This repository uses [Biome](https://biomejs.dev/) (`biome.json`) for linting and formatting TypeScript, JavaScript, JSON, and CSS files (2-space indentation, single quotes in TS/JS, and semicolons). Markdown and HTML files are excluded from Biome checks.

### Guardrails

- Do not disable recommended Biome rules or add inline suppressions to silence lint errors unless explicitly justified.
- Do not weaken strict compiler options in `tsconfig.json` (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`).
- Keep all existing npm scripts in `package.json` intact.

## Pre-Commit Hook Behavior

Commits are guarded by [Husky](https://typicode.github.io/husky/) and [lint-staged](https://github.com/lint-staged/lint-staged):

1. **`.husky/pre-commit`** runs `npx lint-staged --hide-all`.
2. **`lint-staged.config.js`** runs `tsc --noEmit` (project-wide) and `vitest related --run` when added, modified, or renamed `*.{ts,tsx}` files are staged. Other commits, including ones that only delete TypeScript files, skip both checks and rely on CI.
3. Because `--hide-all` is enabled, `lint-staged` hides unstaged changes and untracked files before running checks and restores them afterward, so checks validate only the staged content.
4. **Extensibility:** Future linters or formatters can be added directly to `lint-staged.config.js` without changing `.husky/pre-commit`.
