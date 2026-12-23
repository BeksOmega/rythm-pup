export type ActiveBoxColor = 'green' | 'red';

export const MIN_GREEN_PROBABILITY = 0.5;
export const MAX_GREEN_PROBABILITY = 0.9;
export const DEFAULT_INITIAL_GREEN_PROBABILITY = 0.5;
export const DEFAULT_REINFORCEMENT_STEP = 0.08;

export interface CubeBrainOptions {
  /** Starting probability of selecting green (default: 0.5). */
  initialGreenProbability?: number;
  /** Probability shift applied per on-beat reinforcement (default: 0.08). */
  reinforcementStep?: number;
  /** Smaller probability drop applied when a green landing beat is missed (default: half of reinforcementStep). */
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
 * - Reinforcing green shifts future color selection toward green (up to 90%).
 * - Reinforcing red or missing green pulls future color selection back toward 50/50,
 *   never letting red exceed 50% (green stays within [50%, 90%], red within [10%, 50%]).
 */
export class CubeBrain {
  readonly initialGreenProbability: number;
  readonly reinforcementStep: number;
  readonly greenMissStep: number;
  private readonly random: () => number;

  private greenProbability: number;

  constructor(options: CubeBrainOptions = {}) {
    this.initialGreenProbability =
      options.initialGreenProbability ?? DEFAULT_INITIAL_GREEN_PROBABILITY;
    this.reinforcementStep =
      options.reinforcementStep ?? DEFAULT_REINFORCEMENT_STEP;
    this.greenMissStep = options.greenMissStep ?? this.reinforcementStep / 2;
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
   * probability toward that color within [MIN_GREEN_PROBABILITY, MAX_GREEN_PROBABILITY].
   */
  reinforce(color: ActiveBoxColor): void {
    const delta =
      color === 'green' ? this.reinforcementStep : -this.reinforcementStep;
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
