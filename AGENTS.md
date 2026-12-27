# AGENTS.md

Guidelines for contributors and coding agents working on `rythm-pup`.

## Environment

- **Node.js:** Version 22, at least 22.22.1 (required by `lint-staged` and declared in `engines.node` in `package.json`; `.nvmrc` selects the version for CI and local version managers)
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
npm run knip
npm run typecheck
npm test
npm run build
```

All five commands must exit with status `0`. When modifying `package.json` or `package-lock.json`, also run the production dependency audit check executed by `.github/workflows/dependency-audit.yml`:

```bash
npm audit --omit=dev --audit-level=high
```

When modifying files under `.github/workflows/`, also run [actionlint](https://github.com/rhysd/actionlint) (with `shellcheck` installed on `PATH`) to match the workflow lint step in `.github/workflows/ci.yml`:

```bash
actionlint
```

See [Available Scripts](README.md#available-scripts) for what each script does, including lint and format commands.

## Linting and Formatting

This repository uses [Biome](https://biomejs.dev/) (`biome.json`) for linting and formatting TypeScript, JavaScript, JSON, and CSS files (2-space indentation, single quotes in TS/JS, and semicolons), and for linting HTML files. Markdown files and experimental HTML formatting remain excluded from Biome checks.

### Guardrails

- Do not disable recommended Biome rules or add inline suppressions to silence lint errors unless explicitly justified.
- Do not weaken strict compiler options in `tsconfig.json` (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`).
- Keep all existing npm scripts in `package.json` intact.
- Pin every GitHub Actions `uses:` reference in `.github/workflows/` to a full 40-character commit SHA with an inline `# vX.Y.Z` version comment (for example, `uses: actions/checkout@<40-char-sha> # v7.0.1`).

## Pre-Commit Hook Behavior

Commits are guarded by [Husky](https://typicode.github.io/husky/) and [lint-staged](https://github.com/lint-staged/lint-staged):

1. **`.husky/pre-commit`** runs `npx lint-staged --hide-all`.
2. **`lint-staged.config.js`** runs strict, read-only Biome checks (`biome ci --error-on-warnings --no-errors-on-unmatched`) on staged files to match `npm run check` in CI, and runs `tsc --noEmit` (project-wide) and `vitest related --run` when added, modified, or renamed `*.{ts,tsx}` files are staged. If Biome reports formatting or lint issues, run `npm run format` to apply safe fixes and stage the updated files again. Commits that only delete files skip these staged-file checks and rely on CI.
3. Because `--hide-all` is enabled, `lint-staged` hides unstaged changes and untracked files before running checks and restores them afterward, so checks validate only the staged content.
4. **Extensibility:** Future linters or formatters can be added directly to `lint-staged.config.js` without changing `.husky/pre-commit`.
