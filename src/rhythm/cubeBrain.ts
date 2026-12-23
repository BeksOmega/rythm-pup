export type ActiveBoxColor = 'green' | 'red';

export const MIN_ALLOWED_GREEN_PROBABILITY = 0.5;
export const DEFAULT_INITIAL_GREEN_PROBABILITY = 0.5;
export const DEFAULT_MIN_GREEN_PROBABILITY = MIN_ALLOWED_GREEN_PROBABILITY;
export const DEFAULT_MAX_GREEN_PROBABILITY = 0.9;
export const DEFAULT_REINFORCEMENT_STEP = 0.08;
export const DEFAULT_GREEN_MISS_STEP = DEFAULT_REINFORCEMENT_STEP / 2;

export interface CubeBrainOptions {
  /** Starting probability of selecting green (default: 0.5). */
  initialGreenProbability?: number;
  /** Lower bound on green probability, clamped to [0.5, 1] so red never exceeds 50% (default: 0.5). */
  minGreenProbability?: number;
  /** Upper bound on green probability so the cube always keeps exploring (default: 0.9). */
  maxGreenProbability?: number;
  /** Probability shift applied per on-beat reinforcement (default: 0.08). */
  reinforcementStep?: number;
  /** Smaller probability drop applied when a green landing beat is missed (default: half of reinforcementStep, 0.04). */
  greenMissStep?: number;
  /** Injectable RNG returning a value in [0, 1) for deterministic testing. */
  random?: () => number;
}

export interface CubeBrainState {
  /** Current learned probability of selecting green on the next cycle. */
  greenProbability: number;
  /** Current learned probability of selecting red on the next cycle (1 - greenProbability). */
  redProbability: number;
  /** Total green reinforcements recorded since the last reset. */
  greenReinforcements: number;
  /** Total red reinforcements recorded since the last reset. */
  redReinforcements: number;
  /** Most recently reinforced color, or null if none since the last reset. */
  lastReinforced: ActiveBoxColor | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundProbability(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function sanitizeUnitNumber(
  value: number | undefined,
  fallback: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return clamp(value, 0, 1);
}

/**
 * Reinforcement-learning "brain" for the bouncing cube.
 *
 * Models simple dog-training reinforcement:
 * - Starts neutral (50% green / 50% red).
 * - Reinforcing green shifts future color selection toward green (up to 90% by default).
 * - Reinforcing red or missing green pulls future color selection back toward 50/50,
 *   never letting red exceed 50% (green stays within [50%, 90%] by default,
 *   red within [10%, 50%]).
 * - Probabilities remain clamped within [minGreenProbability, maxGreenProbability]
 *   (with minGreenProbability >= 0.5) so the cube always retains exploration and
 *   never favors red above 50%.
 */
export class CubeBrain {
  readonly minGreenProbability: number;
  readonly maxGreenProbability: number;
  readonly initialGreenProbability: number;
  readonly reinforcementStep: number;
  readonly greenMissStep: number;
  private readonly random: () => number;

  private greenProbability: number;
  private greenReinforcements = 0;
  private redReinforcements = 0;
  private lastReinforced: ActiveBoxColor | null = null;

  constructor(options: CubeBrainOptions = {}) {
    const rawMin = clamp(
      sanitizeUnitNumber(
        options.minGreenProbability,
        DEFAULT_MIN_GREEN_PROBABILITY,
      ),
      MIN_ALLOWED_GREEN_PROBABILITY,
      1,
    );
    const rawMax = clamp(
      sanitizeUnitNumber(
        options.maxGreenProbability,
        DEFAULT_MAX_GREEN_PROBABILITY,
      ),
      MIN_ALLOWED_GREEN_PROBABILITY,
      1,
    );

    this.minGreenProbability = Math.min(rawMin, rawMax);
    this.maxGreenProbability = Math.max(rawMin, rawMax);

    const rawInitial = sanitizeUnitNumber(
      options.initialGreenProbability,
      DEFAULT_INITIAL_GREEN_PROBABILITY,
    );
    this.initialGreenProbability = roundProbability(
      clamp(rawInitial, this.minGreenProbability, this.maxGreenProbability),
    );

    const rawStep = options.reinforcementStep;
    this.reinforcementStep =
      rawStep !== undefined && Number.isFinite(rawStep) && rawStep >= 0
        ? clamp(rawStep, 0, 1)
        : DEFAULT_REINFORCEMENT_STEP;

    const defaultMissStep = roundProbability(this.reinforcementStep / 2);
    const rawMissStep = options.greenMissStep;
    this.greenMissStep =
      rawMissStep !== undefined &&
      Number.isFinite(rawMissStep) &&
      rawMissStep >= 0
        ? clamp(rawMissStep, 0, 1)
        : defaultMissStep;

    this.random = options.random ?? Math.random;
    this.greenProbability = this.initialGreenProbability;
  }

  getGreenProbability(): number {
    return this.greenProbability;
  }

  getRedProbability(): number {
    return roundProbability(1 - this.greenProbability);
  }

  getState(): CubeBrainState {
    return {
      greenProbability: this.greenProbability,
      redProbability: this.getRedProbability(),
      greenReinforcements: this.greenReinforcements,
      redReinforcements: this.redReinforcements,
      lastReinforced: this.lastReinforced,
    };
  }

  /**
   * Samples the next cycle's color according to the current learned green probability.
   */
  chooseColor(): ActiveBoxColor {
    return this.random() < this.greenProbability ? 'green' : 'red';
  }

  /**
   * Reinforces the given color after an on-beat player hit, shifting the learned
   * probability toward that color within the configured exploration bounds.
   */
  reinforce(color: ActiveBoxColor): CubeBrainState {
    const delta =
      color === 'green' ? this.reinforcementStep : -this.reinforcementStep;
    this.greenProbability = roundProbability(
      clamp(
        this.greenProbability + delta,
        this.minGreenProbability,
        this.maxGreenProbability,
      ),
    );

    if (color === 'green') {
      this.greenReinforcements += 1;
    } else {
      this.redReinforcements += 1;
    }
    this.lastReinforced = color;

    return this.getState();
  }

  /**
   * Applies a smaller downward nudge to green probability when a green landing
   * beat is missed, clamped within the configured exploration bounds.
   */
  penalizeMissedGreen(): CubeBrainState {
    this.greenProbability = roundProbability(
      clamp(
        this.greenProbability - this.greenMissStep,
        this.minGreenProbability,
        this.maxGreenProbability,
      ),
    );

    return this.getState();
  }

  /**
   * Resets learned probabilities and reinforcement history back to the initial state.
   */
  reset(): void {
    this.greenProbability = this.initialGreenProbability;
    this.greenReinforcements = 0;
    this.redReinforcements = 0;
    this.lastReinforced = null;
  }
}
