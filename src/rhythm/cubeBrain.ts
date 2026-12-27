import {
  type ActiveBoxColor,
  type BehaviorType,
  PROGRESSION_STEPS,
  type ProgressionStep,
  type PupReaction,
  TRIGGER_BEHAVIORS,
  TRIGGERS,
  type TriggerType,
} from './behaviors';

export type {
  ActiveBoxColor,
  BehaviorType,
  ProgressionStep,
  PupReaction,
  TriggerType,
};

export const MIN_GREEN_PROBABILITY = 0.5;
export const MAX_GREEN_PROBABILITY = 0.9;
export const DEFAULT_INITIAL_GREEN_PROBABILITY = 0.5;
export const DEFAULT_GREEN_REINFORCEMENT_STEP = 0.06;
export const DEFAULT_RED_REINFORCEMENT_STEP = 0.18;
export const DEFAULT_GREEN_MISS_STEP = 0.04;
export const DEFAULT_PROGRESSIVE_TRIGGERS_ENABLED = true;
export const DEFAULT_TRIGGER_UNLOCK_THRESHOLD = 0.75;
export const STEP_PRACTICE_JUDGMENTS_REQUIRED = 3;

const THRESHOLD_EPSILON = 1e-9;

export interface CubeBrainOptions {
  /** Starting probability of selecting a good (green) behavior per trigger (default: 0.5). */
  initialGreenProbability?: number;
  /** Probability shift toward good applied per on-beat good hit (default: 0.06). */
  greenReinforcementStep?: number;
  /** Probability drop from good applied per on-beat bad hit (default: 0.18). */
  redReinforcementStep?: number;
  /** Smaller probability drop applied when a good landing beat is missed (default: 0.04). */
  greenMissStep?: number;
  /** Whether triggers and behaviors unlock progressively in 8 steps based on mastery (default: true). */
  progressiveTriggersEnabled?: boolean;
  /** Good-behavior probability threshold in [0.6, 0.9] required to unlock the next progression step (default: 0.75). */
  triggerUnlockThreshold?: number;
  /** Injectable RNG returning a value in [0, 1) for deterministic testing. */
  random?: () => number;
}

export interface BehaviorProbabilityState {
  readonly behavior: BehaviorType;
  readonly color: ActiveBoxColor;
  /** Whether this behavior is currently unlocked for its trigger. */
  readonly unlocked: boolean;
  /** Effective probability of sampling this behavior (0 when locked). */
  readonly probability: number;
}

export interface TriggerBrainState {
  readonly trigger: TriggerType;
  /** Whether this trigger is currently unlocked and eligible for sampling. */
  readonly unlocked: boolean;
  /** Total learned probability of selecting a good (green) behavior for this trigger. */
  readonly greenProbability: number;
  /** Total learned probability of selecting a bad (red) behavior for this trigger. */
  readonly redProbability: number;
  /** Learned probability and unlock status for each behavior belonging to this trigger. */
  readonly behaviors: readonly BehaviorProbabilityState[];
}

export interface CubeBrainState {
  /** Average learned good (green) probability across all triggers. */
  greenProbability: number;
  /** Average learned bad (red) probability across all triggers (1 - greenProbability). */
  redProbability: number;
  /** Whether progressive trigger/behavior unlocking is currently enabled. */
  progressiveTriggersEnabled: boolean;
  /** Mastery threshold (in [0, 1]) required to unlock the next progression step. */
  triggerUnlockThreshold: number;
  /** Number of progression steps currently unlocked (1..8 when progressive is On, 8 when Off). */
  unlockedStepCount: number;
  /** Total number of progression steps (8). */
  totalSteps: number;
  /** Next locked progression step, or null if all steps are unlocked. */
  nextUnlockStep: ProgressionStep | null;
  /** Correct judgments completed on the current step's trigger (or newly unlocked behavior on behavior steps) since it unlocked. */
  stepPracticeCount: number;
  /** Correct judgments required on the current step before the next step can unlock (0 when not gated). */
  stepPracticeRequired: number;
  /** Triggers currently eligible to be sampled, in unlock order. */
  unlockedTriggers: readonly TriggerType[];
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
 * Models dog-training reinforcement independently for each trigger (Tree, Other Dog, Person, Squirrel):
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
  private progressiveTriggersEnabled: boolean;
  private triggerUnlockThreshold: number;
  private unlockedStepCount: number;
  private stepPracticeCount = 0;
  private readonly pendingStepBehaviors = new Set<BehaviorType>();

  constructor(options: CubeBrainOptions = {}) {
    this.initialGreenProbability =
      options.initialGreenProbability ?? DEFAULT_INITIAL_GREEN_PROBABILITY;
    this.greenReinforcementStep =
      options.greenReinforcementStep ?? DEFAULT_GREEN_REINFORCEMENT_STEP;
    this.redReinforcementStep =
      options.redReinforcementStep ?? DEFAULT_RED_REINFORCEMENT_STEP;
    this.greenMissStep = options.greenMissStep ?? DEFAULT_GREEN_MISS_STEP;
    this.progressiveTriggersEnabled =
      options.progressiveTriggersEnabled ??
      DEFAULT_PROGRESSIVE_TRIGGERS_ENABLED;
    this.triggerUnlockThreshold =
      options.triggerUnlockThreshold ?? DEFAULT_TRIGGER_UNLOCK_THRESHOLD;
    this.random = options.random ?? Math.random;
    this.probabilities = {
      tree: createInitialProbabilities('tree', this.initialGreenProbability),
      other_dog: createInitialProbabilities(
        'other_dog',
        this.initialGreenProbability,
      ),
      person: createInitialProbabilities(
        'person',
        this.initialGreenProbability,
      ),
      squirrel: createInitialProbabilities(
        'squirrel',
        this.initialGreenProbability,
      ),
    };
    this.unlockedStepCount = this.computeUnlockedStepCountFromMastery();
  }

  isTriggerUnlocked(trigger: TriggerType): boolean {
    if (!this.progressiveTriggersEnabled) {
      return true;
    }
    for (let i = 0; i < this.unlockedStepCount; i += 1) {
      if (PROGRESSION_STEPS[i]?.trigger === trigger) {
        return true;
      }
    }
    return false;
  }

  isBehaviorUnlocked(trigger: TriggerType, behavior: BehaviorType): boolean {
    if (!this.progressiveTriggersEnabled) {
      return true;
    }
    for (let i = 0; i < this.unlockedStepCount; i += 1) {
      const step = PROGRESSION_STEPS[i];
      if (step?.trigger === trigger && step.behaviors.includes(behavior)) {
        return true;
      }
    }
    return false;
  }

  isFinalStepPracticed(): boolean {
    return (
      this.unlockedStepCount >= PROGRESSION_STEPS.length &&
      this.stepPracticeCount >= STEP_PRACTICE_JUDGMENTS_REQUIRED
    );
  }

  getUnlockedTriggers(): TriggerType[] {
    return TRIGGERS.filter((trigger) => this.isTriggerUnlocked(trigger));
  }

  /**
   * Returns the newly unlocked `(trigger, behavior)` pair to spotlight while
   * an active behavior step still has remaining practice judgments, or null.
   */
  getBehaviorSpotlightTarget(): {
    trigger: TriggerType;
    behavior: BehaviorType;
  } | null {
    const required = this.getStepPracticeRequired();
    if (required <= 0 || this.stepPracticeCount >= required) {
      return null;
    }
    const currentStep = PROGRESSION_STEPS[this.unlockedStepCount - 1];
    if (currentStep?.kind !== 'behavior') {
      return null;
    }
    return {
      trigger: currentStep.trigger,
      behavior: currentStep.behaviors[0],
    };
  }

  setProgressiveTriggers(enabled: boolean): void {
    if (this.progressiveTriggersEnabled === enabled) {
      return;
    }
    this.progressiveTriggersEnabled = enabled;
    this.pendingStepBehaviors.clear();
    this.stepPracticeCount = 0;
    if (enabled) {
      this.unlockedStepCount = this.computeUnlockedStepCountFromMastery();
    }
  }

  /**
   * Records that the player has seen the given `(trigger, behavior)` pair in a cycle,
   * clearing it from the most recently unlocked step's showcase gate once observed.
   */
  markBehaviorSeen(trigger: TriggerType, behavior: BehaviorType): void {
    if (
      !this.progressiveTriggersEnabled ||
      this.pendingStepBehaviors.size === 0
    ) {
      return;
    }
    const currentStep = PROGRESSION_STEPS[this.unlockedStepCount - 1];
    if (currentStep?.trigger === trigger) {
      this.pendingStepBehaviors.delete(behavior);
    }
  }

  setTriggerUnlockThreshold(threshold: number): ProgressionStep | null {
    this.triggerUnlockThreshold = roundProbability(threshold);
    return this.evaluateNextUnlock();
  }

  getTriggerState(trigger: TriggerType): TriggerBrainState {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const rawProbs = this.probabilities[trigger];
    const effectiveProbs = this.getEffectiveProbabilities(trigger);
    const greenProbability = roundProbability(
      this.sumColorProbability(trigger, rawProbs, 'green'),
    );
    const behaviors: BehaviorProbabilityState[] = specs.map((spec, index) => ({
      behavior: spec.behavior,
      color: spec.color,
      unlocked: this.isBehaviorUnlocked(trigger, spec.behavior),
      probability: effectiveProbs[index] ?? 0,
    }));
    return {
      trigger,
      unlocked: this.isTriggerUnlocked(trigger),
      greenProbability,
      redProbability: roundProbability(1 - greenProbability),
      behaviors,
    };
  }

  getState(): CubeBrainState {
    const tree = this.getTriggerState('tree');
    const otherDog = this.getTriggerState('other_dog');
    const person = this.getTriggerState('person');
    const squirrel = this.getTriggerState('squirrel');
    const avgGreen = roundProbability(
      (tree.greenProbability +
        otherDog.greenProbability +
        person.greenProbability +
        squirrel.greenProbability) /
        TRIGGERS.length,
    );
    const activeStepCount = this.progressiveTriggersEnabled
      ? this.unlockedStepCount
      : PROGRESSION_STEPS.length;
    const stepPracticeRequired = this.getStepPracticeRequired();
    return {
      greenProbability: avgGreen,
      redProbability: roundProbability(1 - avgGreen),
      progressiveTriggersEnabled: this.progressiveTriggersEnabled,
      triggerUnlockThreshold: this.triggerUnlockThreshold,
      unlockedStepCount: activeStepCount,
      totalSteps: PROGRESSION_STEPS.length,
      nextUnlockStep: this.progressiveTriggersEnabled
        ? (PROGRESSION_STEPS[this.unlockedStepCount] ?? null)
        : null,
      stepPracticeCount:
        stepPracticeRequired > 0
          ? Math.min(stepPracticeRequired, this.stepPracticeCount)
          : 0,
      stepPracticeRequired,
      unlockedTriggers: this.getUnlockedTriggers(),
      triggers: {
        tree,
        other_dog: otherDog,
        person,
        squirrel,
      },
    };
  }

  /**
   * Uniformly samples the active trigger for the next beat cycle
   * from the currently unlocked triggers.
   */
  chooseTrigger(): TriggerType {
    const pool = this.getUnlockedTriggers();
    const index = Math.min(
      pool.length - 1,
      Math.max(0, Math.floor(this.random() * pool.length)),
    );
    return pool[index] ?? 'tree';
  }

  /**
   * Samples a behavior reaction for the given trigger according to its
   * current learned probability distribution over unlocked behaviors only.
   */
  chooseBehavior(trigger: TriggerType): PupReaction {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const probs = this.getEffectiveProbabilities(trigger);
    const roll = this.random();
    let cumulative = 0;
    let lastEligibleIndex = -1;
    for (let i = 0; i < specs.length; i += 1) {
      const prob = probs[i] ?? 0;
      if (prob <= 0) {
        continue;
      }
      lastEligibleIndex = i;
      cumulative += prob;
      const spec = specs[i];
      if (spec && roll < cumulative) {
        return {
          trigger,
          behavior: spec.behavior,
          color: spec.color,
        };
      }
    }
    const fallback =
      lastEligibleIndex >= 0 ? specs[lastEligibleIndex] : undefined;
    if (!fallback) {
      throw new Error(`No unlocked behaviors for trigger "${trigger}"`);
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
   * Advances progression by at most one step when progressive mode is enabled and
   * returns the newly unlocked step (if any).
   */
  reinforce(
    trigger: TriggerType,
    behavior: BehaviorType,
  ): ProgressionStep | null {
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
      return null;
    }

    const currentGreen = this.sumColorProbability(trigger, probs, 'green');
    const currentBad = 1 - currentGreen;

    if (targetSpec.color === 'green') {
      this.recordStepPractice(trigger, behavior);
      const actualDelta = Math.min(
        this.greenReinforcementStep,
        MAX_GREEN_PROBABILITY - currentGreen,
      );
      if (actualDelta <= 0 || currentBad <= 0) {
        return this.evaluateNextUnlock(trigger);
      }
      probs[targetIndex] = (probs[targetIndex] ?? 0) + actualDelta;
      for (let i = 0; i < specs.length; i += 1) {
        if (specs[i]?.color === 'red') {
          const share = (probs[i] ?? 0) / currentBad;
          probs[i] = (probs[i] ?? 0) - actualDelta * share;
        }
      }
      this.probabilities[trigger] = normalizeProbabilities(probs);
      return this.evaluateNextUnlock(trigger);
    }

    const actualDelta = Math.min(
      this.redReinforcementStep,
      currentGreen - MIN_GREEN_PROBABILITY,
    );
    if (actualDelta <= 0 || currentGreen <= 0) {
      return null;
    }
    probs[targetIndex] = (probs[targetIndex] ?? 0) + actualDelta;
    for (let i = 0; i < specs.length; i += 1) {
      if (specs[i]?.color === 'green') {
        const share = (probs[i] ?? 0) / currentGreen;
        probs[i] = (probs[i] ?? 0) - actualDelta * share;
      }
    }

    this.probabilities[trigger] = normalizeProbabilities(probs);
    return null;
  }

  /**
   * Records a successfully avoided bad (red) beat under the given trigger.
   * Leaves learned probabilities unchanged, counts toward the active step's
   * practice gate when applicable, and evaluates whether the next progression
   * step is now eligible to unlock.
   */
  recordAvoidedRed(
    trigger: TriggerType,
    behavior: BehaviorType,
  ): ProgressionStep | null {
    const targetSpec = TRIGGER_BEHAVIORS[trigger].find(
      (s) => s.behavior === behavior,
    );
    if (!targetSpec) {
      throw new Error(
        `Behavior "${behavior}" is not valid for trigger "${trigger}"`,
      );
    }
    if (targetSpec.color !== 'red') {
      return null;
    }
    this.recordStepPractice(trigger, behavior);
    return this.evaluateNextUnlock(trigger);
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
   * Resets learned probabilities for all triggers back to the initial state
   * and resets progressive unlocks back to Step 1 (Tree: sniff & bark).
   */
  reset(): void {
    for (const trigger of TRIGGERS) {
      this.probabilities[trigger] = createInitialProbabilities(
        trigger,
        this.initialGreenProbability,
      );
    }
    this.pendingStepBehaviors.clear();
    this.stepPracticeCount = 0;
    this.unlockedStepCount = this.computeUnlockedStepCountFromMastery();
  }

  private getEffectiveProbabilities(trigger: TriggerType): number[] {
    const specs = TRIGGER_BEHAVIORS[trigger];
    const raw = this.probabilities[trigger];
    const unlockedFlags = specs.map((spec) =>
      this.isBehaviorUnlocked(trigger, spec.behavior),
    );
    if (unlockedFlags.every(Boolean)) {
      return [...raw];
    }
    if (unlockedFlags.every((flag) => !flag)) {
      return specs.map(() => 0);
    }

    const totalGreen = this.sumColorProbability(trigger, raw, 'green');
    const totalRed = Math.max(0, 1 - totalGreen);

    let unlockedGreenSum = 0;
    let unlockedGreenCount = 0;
    let unlockedRedSum = 0;
    let unlockedRedCount = 0;
    let lastUnlockedIndex = -1;

    for (let i = 0; i < specs.length; i += 1) {
      if (!unlockedFlags[i]) {
        continue;
      }
      lastUnlockedIndex = i;
      if (specs[i]?.color === 'green') {
        unlockedGreenSum += raw[i] ?? 0;
        unlockedGreenCount += 1;
      } else {
        unlockedRedSum += raw[i] ?? 0;
        unlockedRedCount += 1;
      }
    }

    const result = specs.map((spec, i) => {
      if (!unlockedFlags[i]) {
        return 0;
      }
      if (spec.color === 'green') {
        const value =
          unlockedGreenSum > 0
            ? totalGreen * ((raw[i] ?? 0) / unlockedGreenSum)
            : totalGreen / unlockedGreenCount;
        return roundProbability(Math.max(0, value));
      }
      const value =
        unlockedRedSum > 0
          ? totalRed * ((raw[i] ?? 0) / unlockedRedSum)
          : totalRed / unlockedRedCount;
      return roundProbability(Math.max(0, value));
    });

    let sumExceptLast = 0;
    for (let i = 0; i < result.length; i += 1) {
      if (i !== lastUnlockedIndex) {
        sumExceptLast += result[i] ?? 0;
      }
    }
    result[lastUnlockedIndex] = roundProbability(
      Math.max(0, 1 - sumExceptLast),
    );

    return result;
  }

  private hasMastered(trigger: TriggerType): boolean {
    const green = roundProbability(
      this.sumColorProbability(trigger, this.probabilities[trigger], 'green'),
    );
    return green + THRESHOLD_EPSILON >= this.triggerUnlockThreshold;
  }

  private computeUnlockedStepCountFromMastery(): number {
    let count = 1;
    while (count < PROGRESSION_STEPS.length) {
      const nextStep = PROGRESSION_STEPS[count];
      if (!nextStep?.masteryTrigger) {
        break;
      }
      if (this.hasMastered(nextStep.masteryTrigger)) {
        count += 1;
      } else {
        break;
      }
    }
    return count;
  }

  private getStepPracticeRequired(): number {
    if (
      !this.progressiveTriggersEnabled ||
      this.unlockedStepCount <= 1 ||
      this.unlockedStepCount >= PROGRESSION_STEPS.length
    ) {
      return 0;
    }
    return STEP_PRACTICE_JUDGMENTS_REQUIRED;
  }

  private recordStepPractice(
    trigger: TriggerType,
    behavior: BehaviorType,
  ): void {
    if (!this.progressiveTriggersEnabled || this.unlockedStepCount <= 1) {
      return;
    }
    const currentStep = PROGRESSION_STEPS[this.unlockedStepCount - 1];
    if (!currentStep || currentStep.trigger !== trigger) {
      return;
    }
    // Step 8 has no spotlight (stepPracticeRequired is 0), so Squirrel -> zoomies
    // is rare once Squirrel is mastered; count any Squirrel judgment to lift its cap.
    if (
      this.unlockedStepCount < PROGRESSION_STEPS.length &&
      currentStep.kind === 'behavior' &&
      !currentStep.behaviors.includes(behavior)
    ) {
      return;
    }
    this.stepPracticeCount = Math.min(
      STEP_PRACTICE_JUDGMENTS_REQUIRED,
      this.stepPracticeCount + 1,
    );
  }

  private evaluateNextUnlock(
    onlyForTrigger?: TriggerType,
  ): ProgressionStep | null {
    const requiredPractice = this.getStepPracticeRequired();
    if (
      !this.progressiveTriggersEnabled ||
      this.pendingStepBehaviors.size > 0 ||
      this.stepPracticeCount < requiredPractice
    ) {
      return null;
    }
    const nextStep = PROGRESSION_STEPS[this.unlockedStepCount];
    if (!nextStep?.masteryTrigger) {
      return null;
    }
    if (
      onlyForTrigger !== undefined &&
      nextStep.masteryTrigger !== onlyForTrigger
    ) {
      return null;
    }
    if (this.hasMastered(nextStep.masteryTrigger)) {
      this.unlockedStepCount += 1;
      this.stepPracticeCount = 0;
      this.pendingStepBehaviors.clear();
      for (const behavior of nextStep.behaviors) {
        this.pendingStepBehaviors.add(behavior);
      }
      return nextStep;
    }
    return null;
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
