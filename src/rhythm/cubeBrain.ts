export type ActiveBoxColor = 'green' | 'red';

export const MIN_GREEN_PROBABILITY = 0.5;
export const MAX_GREEN_PROBABILITY = 0.9;
export const DEFAULT_INITIAL_GREEN_PROBABILITY = 0.5;
export const DEFAULT_GREEN_REINFORCEMENT_STEP = 0.06;
export const DEFAULT_RED_REINFORCEMENT_STEP = 0.18;
export const DEFAULT_GREEN_MISS_STEP = 0.04;
export const DEFAULT_REINFORCEMENT_STEP = DEFAULT_GREEN_REINFORCEMENT_STEP;

export interface CubeBrainOptions {
  /** Starting probability of selecting green (default: 0.5). */
  initialGreenProbability?: number;
  /** Probability shift toward green applied per on-beat green hit (default: 0.06). */
  greenReinforcementStep?: number;
  /** Probability drop from green applied per on-beat red hit (default: 0.18). */
  redReinforcementStep?: number;
  /** Optional symmetric fallback shift applied when green/red reinforcement steps are not individually specified. */
  reinforcementStep?: number;
  /** Smaller probability drop applied when a green landing beat is missed (default: 0.04). */
  greenMissStep?: number;
  /** Injectable RNG returning a value in [0, 1) for deterministic testing. */
  random?: () => number;
}

export interface CubeBrainState {
  /** Current learned probability of selecting green on the next cycle. */
  greenProbability: number;
  /** Current learned probability of selecting red on the next cycle (1 - greenProbability). */
  redProbability: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundProbability(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Reinforcement-learning "brain" for the bouncing cube.
 *
 * Models simple dog-training reinforcement:
 * - Starts neutral (50% green / 50% red).
 * - Reinforcing green shifts future color selection toward green by +6% (up to 90%).
 * - Reinforcing red pulls future color selection back toward 50/50 by -18%, and
 *   missing a green beat nudges it back by -4%, never letting red exceed 50%
 *   (green stays within [50%, 90%], red within [10%, 50%]).
 */
export class CubeBrain {
  readonly initialGreenProbability: number;
  readonly greenReinforcementStep: number;
  readonly redReinforcementStep: number;
  readonly reinforcementStep: number;
  readonly greenMissStep: number;
  private readonly random: () => number;

  private greenProbability: number;

  constructor(options: CubeBrainOptions = {}) {
    this.initialGreenProbability =
      options.initialGreenProbability ?? DEFAULT_INITIAL_GREEN_PROBABILITY;
    this.greenReinforcementStep =
      options.greenReinforcementStep ??
      options.reinforcementStep ??
      DEFAULT_GREEN_REINFORCEMENT_STEP;
    this.redReinforcementStep =
      options.redReinforcementStep ??
      options.reinforcementStep ??
      DEFAULT_RED_REINFORCEMENT_STEP;
    this.reinforcementStep = this.greenReinforcementStep;
    this.greenMissStep =
      options.greenMissStep ??
      (options.reinforcementStep !== undefined
        ? options.reinforcementStep / 2
        : DEFAULT_GREEN_MISS_STEP);
    this.random = options.random ?? Math.random;
    this.greenProbability = this.initialGreenProbability;
  }

  getState(): CubeBrainState {
    return {
      greenProbability: this.greenProbability,
      redProbability: roundProbability(1 - this.greenProbability),
    };
  }

  /**
   * Samples the next cycle's color according to the current learned green probability.
   */
  chooseColor(): ActiveBoxColor {
    return this.random() < this.greenProbability ? 'green' : 'red';
  }

  /**
   * Reinforces the given color after an on-beat player hit (+6% green on green hit,
   * -18% green on red hit by default), shifting the learned probability within
   * [MIN_GREEN_PROBABILITY, MAX_GREEN_PROBABILITY].
   */
  reinforce(color: ActiveBoxColor): void {
    const delta =
      color === 'green'
        ? this.greenReinforcementStep
        : -this.redReinforcementStep;
    this.shiftGreen(delta);
  }

  /**
   * Applies a smaller downward nudge to green probability when a green landing
   * beat is missed, clamped within [MIN_GREEN_PROBABILITY, MAX_GREEN_PROBABILITY].
   */
  penalizeMissedGreen(): void {
    this.shiftGreen(-this.greenMissStep);
  }

  /**
   * Resets learned probabilities back to the initial state.
   */
  reset(): void {
    this.greenProbability = this.initialGreenProbability;
  }

  private shiftGreen(delta: number): void {
    this.greenProbability = roundProbability(
      clamp(
        this.greenProbability + delta,
        MIN_GREEN_PROBABILITY,
        MAX_GREEN_PROBABILITY,
      ),
    );
  }
}
