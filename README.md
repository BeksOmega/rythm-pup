# rythm-pup

Minimal grey-box 2D rhythm runner prototype built with **Vite**, **TypeScript**, **PixiJS**, **Web Audio API**, and **Vitest**, with automated GitHub Pages production and per-PR preview deployments.

## Stack

- **Build & Dev Server:** Vite + TypeScript (strict mode)
- **2D Renderer:** PixiJS v8 (responsive desktop & mobile canvas)
- **Rhythm Clock & Audio:** Native Web Audio API (`AudioContext.currentTime` master clock + synthesized kick/bass pulse, accented metronome click, and hit SFX — no external audio assets)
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

## Controls & Audio Calibration

- **Start / Restart:** Tap/click the overlay button (or anywhere on the overlay) or press `Space`. This unlocks the Web Audio `AudioContext` cleanly on desktop and mobile browsers.
- **Jump / Hit:** Tap/click anywhere on the canvas (`pointerdown`) or press `Space` when an obstacle reaches the cyan hit zone.
- **Audio Offset (ms):** Adjust the slider or `-5ms` / `+5ms` buttons in the top HUD (`-150ms` to `+150ms`, persisted to `localStorage`).
  - **Positive offset (`+ms`)**: Use when audio arrives late (e.g. Bluetooth headphones) so visuals and hit judgment delay to match what you hear.
  - **Negative offset (`-ms`)**: Use if you feel consistently early relative to the visual hit zone.

## Project Structure

```text
src/
├── audio/
│   └── rhythmAudio.ts        # AudioContext.currentTime clock & lookahead Web Audio synth
├── game/
│   └── runnerScene.ts        # PixiJS v8 grey-box runner, ground track, hit zone & obstacles
├── rhythm/
│   ├── __tests__/
│   │   └── rhythm.test.ts    # Vitest unit tests for pure rhythm math & state
│   ├── chart.ts              # Deterministic beat chart generator
│   ├── clock.ts              # beatToTime, timeToBeat, getEffectiveTime (with offset)
│   ├── judgment.ts           # Hit-window judgment (Perfect/Good/Miss) & note lookup
│   ├── score.ts              # Pure score & combo state transitions
│   ├── scroll.ts             # Beat-synced horizontal scroll positioning
│   └── types.ts              # Shared TypeScript interfaces
├── main.ts                   # App bootstrap, input handling, HUD & game loop
└── styles.css                # Responsive desktop/mobile styling
```

## CI/CD & GitHub Pages PR Previews

Two workflows live in `.github/workflows/`:

1. **`ci.yml`** (runs on pushes to `main` and PRs):
   - Runs `npm ci`, `npm run typecheck`, `npm test`, and `npm run build`.
   - Dynamically sets `VITE_BASE_PATH` to `/rythm-pup/` on `main` and `/rythm-pup/pr-preview/pr-<number>/` on pull requests so all Vite asset URLs resolve cleanly.
   - Deploys `main` to the root of the `gh-pages` branch (preserving `pr-preview/`).
   - Deploys open PRs from this repository to `gh-pages` under `pr-preview/pr-<number>/` and posts/updates a PR comment with the live preview URL.
2. **`pr-preview-cleanup.yml`** (runs when a PR is closed):
   - Deletes `pr-preview/pr-<number>/` from the `gh-pages` branch and updates the PR comment.

### One-Time GitHub Repository Setup

To enable GitHub Pages and PR preview deployments for `BeksOmega/rythm-pup`, configure these settings once in GitHub:

1. **Enable Workflow Write Permissions:**
   - Go to **Settings → Actions → General → Workflow permissions**.
   - Select **Read and write permissions** (so `GITHUB_TOKEN` can push to `gh-pages` and post/update PR comments).
2. **Enable GitHub Pages from `gh-pages`:**
   - Go to **Settings → Pages**.
   - Under **Build and deployment → Source**, choose **Deploy from a branch**.
   - Select branch **`gh-pages`** and folder **`/ (root)`**, then click **Save**.
   - *(Note: The `gh-pages` branch is created automatically on the first successful deploy from a PR or push to `main`.)*
