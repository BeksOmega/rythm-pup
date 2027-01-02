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
| `npm run posterize -- ...` | Run the CLI image posterization pipeline on a file or directory using committed JSON presets |

## Image Posterization Pipeline

Use the reusable CLI pipeline (`npm run posterize`) to process raw raster assets (`.png`, `.webp`, `.jpg`, `.jpeg`, `.tif`, `.tiff`, `.avif`, `.gif`) into the game's "crispified" early-2010s Doge meme aesthetic—flattened posterized color bands, punchy contrast/saturation, crisp outlines, and preserved alpha transparency.

### CLI Usage

```bash
# List committed presets in presets/posterize/
npm run posterize -- --list-presets

# Show all options and examples
npm run posterize -- --help

# Posterize a single transparent sprite using the committed "sprite" preset
npm run posterize -- --input raw/doge.png --output out/doge.png --preset sprite

# Batch-posterize a directory of backgrounds using the committed "background" preset
npm run posterize -- --input raw/backgrounds --output out/backgrounds --preset background

# Use a custom preset JSON file by path
npm run posterize -- -i raw/prop.webp -o out/prop.webp -p ./my-preset.json
```

### Preset Format & Adding New Presets

Committed presets live in `presets/posterize/*.json` (`background.json` and `sprite.json` are included as starters). To add a new committed preset, create `presets/posterize/<preset-name>.json` following this schema—it will immediately appear in `--list-presets` and be selectable via `--preset <preset-name>`:

```json
{
  "name": "sprite",
  "description": "Short summary shown by --list-presets.",
  "levels": 4,
  "smooth": 3,
  "contrast": 1.22,
  "saturation": 1.28,
  "brightness": 1.02,
  "sharpen": {
    "sigma": 1.0,
    "strength": 0.7
  },
  "outline": {
    "enabled": true,
    "threshold": 54,
    "strength": 0.95,
    "thickness": 3,
    "color": "#1a1412",
    "alphaEdge": true,
    "alphaThreshold": 128
  },
  "preserveAlpha": true
}
```

| Field | Range / Type | Description |
| --- | --- | --- |
| `name` | non-empty `string` | Display name for the preset |
| `description` | non-empty `string` | Summary printed by `--list-presets` |
| `levels` | integer `2–32` | Quantization bands per RGB channel (lower = flatter color bands) |
| `smooth` | `0` or odd integer `3–9` | Optional median pre-filter window size to reduce noise before posterizing (`0` disables) |
| `contrast` | number `0.5–3.0` | Linear contrast multiplier around mid-gray (`1.0` = neutral) |
| `saturation` | number `0.0–3.0` | Color saturation multiplier (`1.0` = neutral) |
| `brightness` | number `0.5–2.0` | Brightness multiplier (`1.0` = neutral) |
| `sharpen.sigma` | number `0.3–10.0` | Sharpening Gaussian radius |
| `sharpen.strength` | number `0.0–5.0` | Sharpening strength on edges (`0` disables sharpening) |
| `outline.enabled` | `boolean` | Enable crisp outline overlay |
| `outline.threshold` | number `1–255` | Sobel edge gradient threshold for internal outlines (lower = more edges outlined) |
| `outline.strength` | number `0.0–1.0` | Opacity of the outline color blended onto detected edges |
| `outline.thickness` | integer `1–5` | Outline dilation level (`1` = no dilation). A straight silhouette edge is `thickness` px wide; a straight internal edge is about `2 × thickness` px, because both sides of the color step are inked |
| `outline.color` | `#RRGGBB` hex string | Ink color used for outlines |
| `outline.alphaEdge` | `boolean` | Outline opaque pixels bordering transparent pixels (recommended for cutout sprites) |
| `outline.alphaThreshold` | integer `1–255` | Alpha cutoff separating opaque pixels from transparency |
| `preserveAlpha` | `boolean` | Preserve original pixel transparency (`false` flattens onto an opaque white background) |

Presets are validated at runtime; missing fields, out-of-range values, invalid hex colors, or unknown keys fail immediately with a detailed error listing every issue.

## Project Structure

```text
presets/
└── posterize/
    ├── background.json              # Posterization preset for backgrounds
    └── sprite.json                  # Crispified Doge meme preset for transparent sprites
scripts/
└── posterize/
    ├── __tests__/
    │   ├── cli.test.ts              # CLI integration and argument-handling tests
    │   ├── presets.test.ts          # Preset discovery and runtime validation tests
    │   └── processor.test.ts        # Posterization, alpha preservation, and outline tests
    ├── cli.ts                       # CLI entrypoint (`npm run posterize`)
    ├── presets.ts                   # Preset schema types, loader, and runtime validator
    └── processor.ts                 # Sharp-backed posterization and outline pipeline
src/
├── __tests__/
│   ├── behaviors.test.ts            # Unit tests for trigger-behavior mappings and progression steps
│   ├── cubeBrain.test.ts            # Unit tests for CubeBrain per-trigger reinforcement learning and progression
│   ├── helpers.ts                   # Shared test helpers (deterministic random sequence generator)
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
│   ├── streakTracker.ts             # Bounded streak/health meter, combo counter, and death threshold tracker
│   ├── telemetry.ts                 # Live run telemetry, BPM-bucketed stats, and persisted run history store
│   └── tuning.ts                    # Balance tuning schema, defaults, and sanitization invariants
├── ui/
│   ├── dom.ts                       # Shared DOM lookup helper
│   ├── format.ts                    # Shared UI formatting helpers
│   ├── iconTextures.ts              # PixiJS Assets loader for bundled trigger and behavior SVG icons
│   ├── telemetryPanel.ts            # Collapsible Run Telemetry drawer and JSON export controller
│   └── tunerPanel.ts                # Collapsible Balance Tuners drawer and Spacebar-safe input bindings
├── main.ts                          # PixiJS v8 grey-box rhythm stage, HUD controls, and render loop
└── styles.css                       # Full-viewport dark canvas, HUD, and side-drawer styling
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
