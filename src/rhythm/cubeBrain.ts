import {
  type ActiveBoxColor,
  type BehaviorType,
  type PupReaction,
  TRIGGER_BEHAVIORS,
  TRIGGERS,
  type TriggerType,
} from './behaviors';

export type { ActiveBoxColor, BehaviorType, PupReaction, TriggerType };

export const MIN_GREEN_PROBABILITY = 0.5;
export const MAX_GREEN_PROBABILITY = 0.9;
export const DEFAULT_INITIAL_GREEN_PROBABILITY = 0.5;
export const DEFAULT_GREEN_REINFORCEMENT_STEP = 0.06;
export const DEFAULT_RED_REINFORCEMENT_STEP = 0.18;
export const DEFAULT_GREEN_MISS_STEP = 0.04;

export interface CubeBrainOptions {
  /** Starting probability of selecting a good (green) behavior per trigger (default: 0.5). */
  initialGreenProbability?: number;
  /** Probability shift toward good applied per on-beat good hit (default: 0.06). */
  greenReinforcementStep?: number;
  /** Probability drop from good applied per on-beat bad hit (default: 0.18). */
  redReinforcementStep?: number;
  /** Smaller probability drop applied when a good landing beat is missed (default: 0.04). */
  greenMissStep?: number;
  /** Injectable RNG returning a value in [0, 1) for deterministic testing. */
  random?: () => number;
}

export interface BehaviorProbabilityState {
  readonly behavior: BehaviorType;
  readonly color: ActiveBoxColor;
  readonly probability: number;
}

export interface TriggerBrainState {
  readonly trigger: TriggerType;
  /** Total learned probability of selecting a good (green) behavior for this trigger. */
  readonly greenProbability: number;
  /** Total learned probability of selecting a bad (red) behavior for this trigger. */
  readonly redProbability: number;
  /** Learned probability for each behavior belonging to this trigger. */
  readonly behaviors: readonly BehaviorProbabilityState[];
}

export interface CubeBrainState {
  /** Average learned good (green) probability across all triggers. */
  greenProbability: number;
  /** Average learned bad (red) probability across all triggers (1 - greenProbability). */
  redProbability: number;
  /** Per-trigger learned probability breakdown. */
  triggers: Record<TriggerType, TriggerBrainState>;
}

function roundProbability(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function normalizeProbabilities(probs: number[]): number[] {
  const rounded = probs.map((p) => roundProbability(Math.max(0, p)));
  let sumExceptLast = 0;
  for (let i = 0; i < rounded.length - 1; i += 1) {
    sumExceptLast += rounded[i] ?? 0;
  }
  const lastIndex = rounded.length - 1;
  rounded[lastIndex] = roundProbability(Math.max(0, 1 - sumExceptLast));
  return rounded;
}

function createInitialProbabilities(
  trigger: TriggerType,
  initialGreenProbability: number,
): number[] {
  const specs = TRIGGER_BEHAVIORS[trigger];
  const goodCount = specs.filter((s) => s.color === 'green').length;
  const badCount = specs.length - goodCount;
  const perGood = initialGreenProbability / goodCount;
  const perBad = (1 - initialGreenProbability) / badCount;
  return normalizeProbabilities(
    specs.map((s) => (s.color === 'green' ? perGood : perBad)),
  );
}

/**
 * Per-trigger reinforcement-learning "brain" for the bouncing pup cube.
 *
 * Models dog-training reinforcement independently for each trigger (Person, Tree, Squirrel):
 * - Each trigger starts neutral (50% good / 50% bad), distributed evenly across its
 *   good and bad behaviors.
 * - Reinforcing a good behavior under a trigger shifts that behavior's probability up
 *   by +6% (capping total good probability for that trigger at 90%).
 * - Reinforcing a bad behavior pulls that trigger's good probability down by -18%
 *   (toward that bad behavior), and missing a good beat nudges it down by -4%,
 *   never letting bad exceed 50% (total good stays within [50%, 90%]).
 */
export class CubeBrain {
  readonly initialGreenProbability: number;
  readonly greenReinforcementStep: number;
  readonly redReinforcementStep: number;
  readonly greenMissStep: number;
  private readonly random: () => number;

  private readonly probabilities: Record<TriggerType, number[]>;

  constructor(options: CubeBrainOptions = {}) {
    this.initialGreenProbability =
      options.initialGreenProbability ?? DEFAULT_INITIAL_GREEN_PROBABILITY;
    this.greenReinforcementStep =
      options.greenReinforcementStep ?? DEFAULT_GREEN_REINFORCEMENT_STEP;
    this.redReinforcementStep =
      options.redReinforcementStep ?? DEFAULT_RED_REINFORCEMENT_STEP;
    this.greenMissStep = options.greenMissStep ?? DEFAULT_GREEN_MISS_STEP;
    this.random = options.random ?? Math.random;
    this.probabilities = {
      person: createInitialProbabilities(
        'person',
        this.initialGreenProbability,
      ),
      tree: createInitialProbabilities('tree', this.initialGreenProbability),
      squirrel: createInitialProbabilities(
        'squirrel',
        this.initialGreenProbability,
      ),
    };
  }

  getTriggerState(trigger: TriggerType): TriggerBrainState {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const probs = this.probabilities[trigger];
    let greenSum = 0;
    const behaviors: BehaviorProbabilityState[] = specs.map((spec, index) => {
      const probability = probs[index] ?? 0;
      if (spec.color === 'green') {
        greenSum += probability;
      }
      return {
        behavior: spec.behavior,
        color: spec.color,
        probability,
      };
    });
    const greenProbability = roundProbability(greenSum);
    return {
      trigger,
      greenProbability,
      redProbability: roundProbability(1 - greenProbability),
      behaviors,
    };
  }

  getState(): CubeBrainState {
    const person = this.getTriggerState('person');
    const tree = this.getTriggerState('tree');
    const squirrel = this.getTriggerState('squirrel');
    const avgGreen = roundProbability(
      (person.greenProbability +
        tree.greenProbability +
        squirrel.greenProbability) /
        TRIGGERS.length,
    );
    return {
      greenProbability: avgGreen,
      redProbability: roundProbability(1 - avgGreen),
      triggers: {
        person,
        tree,
        squirrel,
      },
    };
  }

  /**
   * Uniformly samples the active trigger for the next beat cycle.
   */
  chooseTrigger(): TriggerType {
    const index = Math.min(
      TRIGGERS.length - 1,
      Math.max(0, Math.floor(this.random() * TRIGGERS.length)),
    );
    return TRIGGERS[index] ?? 'person';
  }

  /**
   * Samples a behavior reaction for the given trigger according to its
   * current learned probability distribution.
   */
  chooseBehavior(trigger: TriggerType): PupReaction {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const probs = this.probabilities[trigger];
    const roll = this.random();
    let cumulative = 0;
    for (let i = 0; i < specs.length; i += 1) {
      cumulative += probs[i] ?? 0;
      const spec = specs[i];
      if (spec && roll < cumulative) {
        return {
          trigger,
          behavior: spec.behavior,
          color: spec.color,
        };
      }
    }
    const fallback = specs[specs.length - 1];
    if (!fallback) {
      throw new Error(`No behaviors defined for trigger "${trigger}"`);
    }
    return {
      trigger,
      behavior: fallback.behavior,
      color: fallback.color,
    };
  }

  /**
   * Reinforces the given behavior under the given trigger after an on-beat press.
   * Good behaviors increase that behavior's probability (up to MAX_GREEN_PROBABILITY
   * total good for that trigger); bad behaviors pull good probability back toward
   * MIN_GREEN_PROBABILITY and add that mass to the reinforced bad behavior.
   */
  reinforce(trigger: TriggerType, behavior: BehaviorType): void {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const targetIndex = specs.findIndex((s) => s.behavior === behavior);
    if (targetIndex < 0) {
      throw new Error(
        `Behavior "${behavior}" is not valid for trigger "${trigger}"`,
      );
    }

    const probs = [...this.probabilities[trigger]];
    const targetSpec = specs[targetIndex];
    if (!targetSpec) {
      return;
    }

    const currentGreen = this.sumColorProbability(trigger, probs, 'green');
    const currentBad = 1 - currentGreen;

    if (targetSpec.color === 'green') {
      const actualDelta = Math.min(
        this.greenReinforcementStep,
        MAX_GREEN_PROBABILITY - currentGreen,
      );
      if (actualDelta <= 0 || currentBad <= 0) {
        return;
      }
      probs[targetIndex] = (probs[targetIndex] ?? 0) + actualDelta;
      for (let i = 0; i < specs.length; i += 1) {
        if (specs[i]?.color === 'red') {
          const share = (probs[i] ?? 0) / currentBad;
          probs[i] = (probs[i] ?? 0) - actualDelta * share;
        }
      }
    } else {
      const actualDelta = Math.min(
        this.redReinforcementStep,
        currentGreen - MIN_GREEN_PROBABILITY,
      );
      if (actualDelta <= 0 || currentGreen <= 0) {
        return;
      }
      probs[targetIndex] = (probs[targetIndex] ?? 0) + actualDelta;
      for (let i = 0; i < specs.length; i += 1) {
        if (specs[i]?.color === 'green') {
          const share = (probs[i] ?? 0) / currentGreen;
          probs[i] = (probs[i] ?? 0) - actualDelta * share;
        }
      }
    }

    this.probabilities[trigger] = normalizeProbabilities(probs);
  }

  /**
   * Applies a smaller downward nudge to good probability for the given trigger
   * when a good landing beat is missed, clamped at MIN_GREEN_PROBABILITY.
   */
  penalizeMissedGreen(trigger: TriggerType, behavior: BehaviorType): void {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const targetIndex = specs.findIndex((s) => s.behavior === behavior);
    if (targetIndex < 0) {
      throw new Error(
        `Behavior "${behavior}" is not valid for trigger "${trigger}"`,
      );
    }

    const probs = [...this.probabilities[trigger]];
    const currentGreen = this.sumColorProbability(trigger, probs, 'green');
    const currentBad = 1 - currentGreen;
    const actualDelta = Math.min(
      this.greenMissStep,
      currentGreen - MIN_GREEN_PROBABILITY,
    );
    if (actualDelta <= 0 || currentBad <= 0) {
      return;
    }

    const targetProb = probs[targetIndex] ?? 0;
    const fromTarget = Math.min(actualDelta, targetProb);
    probs[targetIndex] = targetProb - fromTarget;

    const remaining = actualDelta - fromTarget;
    if (remaining > 0) {
      const otherGoodTotal = currentGreen - targetProb;
      for (let i = 0; i < specs.length; i += 1) {
        if (i !== targetIndex && specs[i]?.color === 'green') {
          const share =
            otherGoodTotal > 0 ? (probs[i] ?? 0) / otherGoodTotal : 0;
          probs[i] = (probs[i] ?? 0) - remaining * share;
        }
      }
    }

    for (let i = 0; i < specs.length; i += 1) {
      if (specs[i]?.color === 'red') {
        const share = (probs[i] ?? 0) / currentBad;
        probs[i] = (probs[i] ?? 0) + actualDelta * share;
      }
    }

    this.probabilities[trigger] = normalizeProbabilities(probs);
  }

  /**
   * Resets learned probabilities for all triggers back to the initial state.
   */
  reset(): void {
    for (const trigger of TRIGGERS) {
      this.probabilities[trigger] = createInitialProbabilities(
        trigger,
        this.initialGreenProbability,
      );
    }
  }

  private sumColorProbability(
    trigger: TriggerType,
    probs: readonly number[],
    color: ActiveBoxColor,
  ): number {
    const specs = TRIGGER_BEHAVIORS[trigger];
    let sum = 0;
    for (let i = 0; i < specs.length; i += 1) {
      if (specs[i]?.color === color) {
        sum += probs[i] ?? 0;
      }
    }
    return sum;
  }
}
