# AGENTS.md

Guidelines for contributors and coding agents working on `rythm-pup`.

## Environment

- **Node.js:** Version 22 (matches `.github/workflows/ci.yml`)
- **Package Manager:** `npm`

Install dependencies locally:

```bash
npm install
```

Running `npm install` automatically activates the Husky Git hooks via the `prepare` script in `package.json`. In CI environments (when `CI` is set, e.g. `CI=true npm ci`), hook installation is skipped.

## Local Validation Checks

Run the same checks that `.github/workflows/ci.yml` executes before pushing changes:

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Run strict TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run all Vitest unit tests once (`vitest run`) |
| `npm run build` | Build the production bundle into `dist/` (respects `VITE_BASE_PATH`) |

Additional development scripts:

- `npm run dev` — Start the Vite local dev server
- `npm run preview` — Preview the production build locally
- `npm run test:watch` — Run Vitest in watch mode

### Guardrails

- Do not weaken strict compiler options in `tsconfig.json` (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`).
- Keep all existing npm scripts in `package.json` intact.

## Pre-Commit Hook Behavior

Commits are guarded by [Husky](https://typicode.github.io/husky/) and [lint-staged](https://github.com/lint-staged/lint-staged):

1. **`.husky/pre-commit`** runs in strict shell mode (`set -eu`), so any non-zero exit code immediately aborts the commit without swallowing output.
2. It executes:
   - `npm run typecheck` — verifies TypeScript compilation across the project.
   - `npx lint-staged` — runs `vitest related --run` on staged `*.{ts,tsx}` files.
3. **`lint-staged`** automatically stashes unstaged working-tree edits before running checks and restores them afterward, so partial commits work safely.
4. **Extensibility:** Future linters or formatters can be added directly to the `"lint-staged"` configuration in `package.json` without changing `.husky/pre-commit`.
