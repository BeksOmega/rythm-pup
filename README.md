# rythm-pup

Minimal web app scaffold built with **Vite**, **TypeScript**, **PixiJS**, and **Vitest**, with automated GitHub Pages production and per-PR preview deployments.

## Stack

- **Build & Dev Server:** Vite + TypeScript (strict mode)
- **2D Renderer:** PixiJS v8 (responsive desktop & mobile canvas)
- **Unit Testing:** Vitest

## Getting Started

```bash
npm install
npm run dev
```

### Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start the Vite local dev server |
| `npm run build` | Build the production bundle into `dist/` (respects `VITE_BASE_PATH`) |
| `npm run preview` | Preview the built bundle locally |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit tests once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run lint` | Run Biome linter across the codebase |
| `npm run format` | Auto-fix formatting, safe lint issues, and assists in place (`biome check --write .`) |
| `npm run format:check` | Check formatting with Biome without modifying files |
| `npm run check` | Run strict Biome lint, format, and assist checks, failing on warnings (`biome ci --error-on-warnings .`) |
| `npm run knip` | Check for unused files, exports, exported types, and npm dependencies with Knip (`knip`) |
| `npm run unused-deps` | Check for unused, unlisted, or unresolved npm dependencies with Knip (`knip --dependencies`) |

## Project Structure

```text
src/
├── __tests__/
│   ├── behaviors.test.ts            # Unit tests for trigger-behavior mappings and progression steps
│   ├── cubeBrain.test.ts            # Unit tests for CubeBrain per-trigger reinforcement learning and progression
│   ├── helpers.ts                   # Shared test helpers (deterministic random sequence generator)
│   ├── laneMotion.test.ts           # Unit tests for vertical lane chunked stepping and beat squash-and-stretch
│   ├── progressionAndDeath.test.ts  # Unit tests for BPM ramp-up, streak/death, and tuning
│   ├── rhythm.test.ts               # Unit tests for BeatClock and RhythmGameEngine
│   ├── smoke.test.ts                # Minimal Vitest smoke test
│   └── telemetry.test.ts            # Unit tests for timing telemetry, BPM bands, and run history
├── assets/
│   └── icons/                       # Bundled OpenMoji SVG icons for triggers and pup behaviors
├── audio/
│   └── metronome.ts                 # Web Audio API lookahead metronome scheduler
├── rhythm/
│   ├── beatClock.ts                 # Tempo-change-safe beat clock driven by AudioContext time
│   ├── behaviors.ts                 # Trigger-behavior mappings, progression steps, and label helpers
│   ├── cubeBrain.ts                 # Per-trigger reinforcement learning and progressive step unlocking
│   ├── gameEngine.ts                # Jump/rest alternation, BPM ramp, streak/death, and ±120 ms hit judgment
│   ├── laneMotion.ts                # Beat-locked chunked lane stepping and squash-and-stretch animation math
│   ├── streakTracker.ts             # Bounded streak/health meter, combo counter, and death threshold tracker
│   ├── telemetry.ts                 # Live run telemetry, BPM-bucketed stats, and persisted run history store
│   └── tuning.ts                    # Balance tuning schema, defaults, and sanitization invariants
├── ui/
│   ├── dom.ts                       # Shared DOM lookup helper
│   ├── format.ts                    # Shared UI formatting helpers
│   ├── iconTextures.ts              # PixiJS Assets loader for bundled trigger and behavior SVG icons
│   ├── telemetryPanel.ts            # Collapsible Run Telemetry drawer and JSON export controller
│   └── tunerPanel.ts                # Collapsible Balance Tuners drawer and Spacebar-safe input bindings
├── main.ts                          # Mobile-first PixiJS v8 vertical rhythm lane, touch/Space input, and render loop
└── styles.css                       # Mobile-first vertical dark canvas, compact HUD, and responsive drawer styling
```

## CI/CD & GitHub Pages PR Previews

Three workflows live in `.github/workflows/`, alongside `.github/dependabot.yml`:

1. **`ci.yml`** (runs on pushes to `main` and PRs):
   - Runs `npm ci`, `npm run check`, `actionlint` (with `shellcheck`), `npm run knip`, `npm run typecheck`, `npm test`, and `npm run build`.
   - Dynamically sets `VITE_BASE_PATH` to `/rythm-pup/` on `main` and `/rythm-pup/pr-preview/pr-<number>/` on pull requests so all Vite asset URLs resolve cleanly.
   - Deploys `main` to the root of the `gh-pages` branch (preserving `pr-preview/`).
   - Deploys open PRs from this repository (excluding `dependabot[bot]`) to `gh-pages` under `pr-preview/pr-<number>/` and posts/updates a PR comment with the live preview URL.
2. **`pr-preview-cleanup.yml`** (runs when a PR is closed):
   - Deletes `pr-preview/pr-<number>/` from the `gh-pages` branch and updates the PR comment (skips `dependabot[bot]` PRs).
3. **`dependency-audit.yml`** (runs on pushes to `main`, PRs touching `package.json` or `package-lock.json`, weekly on a schedule, and via `workflow_dispatch`):
   - Runs `npm audit --omit=dev --audit-level=high` as a blocking check for high and critical production advisories (you can run the same command locally before opening a PR).
   - On scheduled and manual runs, also executes a full `npm audit --audit-level=high` report and publishes findings (including dev-only advisories) to the workflow job summary.

Automated weekly dependency updates are configured in **`.github/dependabot.yml`** for both `npm` (grouping minor and patch dev-dependency updates) and `github-actions` (grouping all action updates together).

### One-Time GitHub Repository Setup

To enable GitHub Pages for `BeksOmega/rythm-pup`, configure this setting once in GitHub:

- Go to **Settings → Pages**.
- Under **Build and deployment → Source**, choose **Deploy from a branch**.
- Select branch **`gh-pages`** and folder **`/ (root)`**, then click **Save**.
- *(Note: The `gh-pages` branch is created automatically on the first successful deploy from a PR or push to `main`.)*
