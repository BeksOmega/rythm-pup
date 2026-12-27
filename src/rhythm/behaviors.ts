export type ActiveBoxColor = 'green' | 'red';

export type TriggerType = 'tree' | 'other_dog' | 'person' | 'squirrel';

export type BehaviorType = 'wag' | 'bark' | 'pee' | 'sniff' | 'zoomies';

export interface TriggerBehaviorSpec {
  readonly behavior: BehaviorType;
  readonly color: ActiveBoxColor;
}

export interface PupReaction {
  readonly trigger: TriggerType;
  readonly behavior: BehaviorType;
  readonly color: ActiveBoxColor;
}

export const TRIGGERS: readonly TriggerType[] = [
  'tree',
  'other_dog',
  'person',
  'squirrel',
] as const;

export type ProgressionStepKind = 'trigger' | 'behavior';

interface ProgressionStepBase {
  /** 1-based step number (1..8). */
  readonly step: number;
  /** Trigger introduced or expanded in this step. */
  readonly trigger: TriggerType;
  /** Trigger whose mastery (>= threshold) unlocks this step, or null for Step 1. */
  readonly masteryTrigger: TriggerType | null;
  /** Step-scoped BPM ceiling applied while this step is active in progressive mode. */
  readonly bpmCeiling: number;
}

export type ProgressionStep =
  | (ProgressionStepBase & {
      readonly kind: 'trigger';
      /** Starter behaviors unlocked alongside the new trigger. */
      readonly behaviors: readonly BehaviorType[];
    })
  | (ProgressionStepBase & {
      readonly kind: 'behavior';
      /** Single behavior unlocked on an already-unlocked trigger. */
      readonly behaviors: readonly [BehaviorType];
    });

/**
 * Gentle 8-step "one new thing at a time" progression when Progressive Triggers is On:
 * 1. Start: Tree (sniff, bark) — cap 95 BPM
 * 2. Unlock Other Dog (sniff, bark) — cap 105 BPM
 * 3. Unlock Tree + pee (good) — cap 115 BPM
 * 4. Unlock Other Dog + wag (good) — cap 120 BPM
 * 5. Unlock Person (wag, bark) — cap 125 BPM
 * 6. Unlock Person + pee (bad — rule flip) — cap 135 BPM
 * 7. Unlock Squirrel (sniff, bark) — cap 145 BPM
 * 8. Unlock Squirrel + zoomies (bad) — cap 150 BPM during practice, then maxBpm
 */
export const PROGRESSION_STEPS: readonly ProgressionStep[] = [
  {
    step: 1,
    kind: 'trigger',
    trigger: 'tree',
    behaviors: ['sniff', 'bark'],
    masteryTrigger: null,
    bpmCeiling: 95,
  },
  {
    step: 2,
    kind: 'trigger',
    trigger: 'other_dog',
    behaviors: ['sniff', 'bark'],
    masteryTrigger: 'tree',
    bpmCeiling: 105,
  },
  {
    step: 3,
    kind: 'behavior',
    trigger: 'tree',
    behaviors: ['pee'],
    masteryTrigger: 'other_dog',
    bpmCeiling: 115,
  },
  {
    step: 4,
    kind: 'behavior',
    trigger: 'other_dog',
    behaviors: ['wag'],
    masteryTrigger: 'tree',
    bpmCeiling: 120,
  },
  {
    step: 5,
    kind: 'trigger',
    trigger: 'person',
    behaviors: ['wag', 'bark'],
    masteryTrigger: 'other_dog',
    bpmCeiling: 125,
  },
  {
    step: 6,
    kind: 'behavior',
    trigger: 'person',
    behaviors: ['pee'],
    masteryTrigger: 'person',
    bpmCeiling: 135,
  },
  {
    step: 7,
    kind: 'trigger',
    trigger: 'squirrel',
    behaviors: ['sniff', 'bark'],
    masteryTrigger: 'person',
    bpmCeiling: 145,
  },
  {
    step: 8,
    kind: 'behavior',
    trigger: 'squirrel',
    behaviors: ['zoomies'],
    masteryTrigger: 'squirrel',
    bpmCeiling: 150,
  },
] as const;

export function getUnlockPrerequisite(
  trigger: TriggerType,
): TriggerType | null {
  const unlockStep = PROGRESSION_STEPS.find(
    (step) => step.kind === 'trigger' && step.trigger === trigger,
  );
  return unlockStep?.masteryTrigger ?? null;
}

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  tree: 'Tree',
  other_dog: 'Other Dog',
  person: 'Person',
  squirrel: 'Squirrel',
};

export const BEHAVIOR_LABELS: Record<BehaviorType, string> = {
  wag: 'WAG',
  bark: 'BARK',
  pee: 'PEE',
  sniff: 'SNIFF',
  zoomies: 'ZOOMIES',
};

export function formatNextUnlockLabel(step: ProgressionStep): string {
  return step.kind === 'trigger'
    ? TRIGGER_LABELS[step.trigger]
    : `${TRIGGER_LABELS[step.trigger]} → ${BEHAVIOR_LABELS[step.behaviors[0]]}`;
}

/** Label of the behavior being practiced on a behavior step, followed by a space, else ''. */
export function formatPracticeTarget(unlockedStepCount: number): string {
  const step = PROGRESSION_STEPS[unlockedStepCount - 1];
  return step?.kind === 'behavior'
    ? `${BEHAVIOR_LABELS[step.behaviors[0]]} `
    : '';
}

export function formatLockedTriggerLabel(
  trigger: TriggerType,
  thresholdPct: number,
): string {
  const prereq = getUnlockPrerequisite(trigger);
  return prereq
    ? `LOCKED · ${TRIGGER_LABELS[prereq]} ${thresholdPct}%`
    : 'LOCKED';
}

/**
 * Context-dependent behavior table for each trigger.
 * Good ('green') behaviors are listed first so sampling a roll in [0, 1)
 * selects a good behavior whenever roll < greenProbability.
 */
export const TRIGGER_BEHAVIORS: Record<
  TriggerType,
  readonly TriggerBehaviorSpec[]
> = {
  tree: [
    { behavior: 'sniff', color: 'green' },
    { behavior: 'pee', color: 'green' },
    { behavior: 'bark', color: 'red' },
  ],
  other_dog: [
    { behavior: 'wag', color: 'green' },
    { behavior: 'sniff', color: 'green' },
    { behavior: 'bark', color: 'red' },
  ],
  person: [
    { behavior: 'wag', color: 'green' },
    { behavior: 'pee', color: 'red' },
    { behavior: 'bark', color: 'red' },
  ],
  squirrel: [
    { behavior: 'sniff', color: 'green' },
    { behavior: 'zoomies', color: 'red' },
    { behavior: 'bark', color: 'red' },
  ],
};

/**
 * Returns whether the given behavior is good ('green') or bad ('red')
 * in the context of the given trigger.
 */
export function getBehaviorColor(
  trigger: TriggerType,
  behavior: BehaviorType,
): ActiveBoxColor {
  const spec = TRIGGER_BEHAVIORS[trigger].find(
    (entry) => entry.behavior === behavior,
  );
  if (!spec) {
    throw new Error(
      `Behavior "${behavior}" is not valid for trigger "${trigger}"`,
    );
  }
  return spec.color;
}
