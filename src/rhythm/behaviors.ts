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

export interface ProgressionStep {
  /** 1-based step number (1..8). */
  readonly step: number;
  /** Whether this step introduces a new trigger (with 2 starter behaviors) or adds a single behavior to an already-unlocked trigger. */
  readonly kind: ProgressionStepKind;
  /** Trigger introduced or expanded in this step. */
  readonly trigger: TriggerType;
  /** Behavior(s) unlocked in this step (2 for a new trigger, 1 for a behavior unlock). */
  readonly behaviors: readonly BehaviorType[];
  /** Trigger whose mastery (>= threshold) unlocks this step, or null for Step 1. */
  readonly masteryTrigger: TriggerType | null;
}

/**
 * Gentle 8-step "one new thing at a time" progression when Progressive Triggers is On:
 * 1. Start: Tree (sniff, bark)
 * 2. Unlock Other Dog (sniff, bark)
 * 3. Unlock Tree + pee (good)
 * 4. Unlock Other Dog + wag (good)
 * 5. Unlock Person (wag, bark)
 * 6. Unlock Person + pee (bad — rule flip)
 * 7. Unlock Squirrel (sniff, bark)
 * 8. Unlock Squirrel + zoomies (bad)
 */
export const PROGRESSION_STEPS: readonly ProgressionStep[] = [
  {
    step: 1,
    kind: 'trigger',
    trigger: 'tree',
    behaviors: ['sniff', 'bark'],
    masteryTrigger: null,
  },
  {
    step: 2,
    kind: 'trigger',
    trigger: 'other_dog',
    behaviors: ['sniff', 'bark'],
    masteryTrigger: 'tree',
  },
  {
    step: 3,
    kind: 'behavior',
    trigger: 'tree',
    behaviors: ['pee'],
    masteryTrigger: 'other_dog',
  },
  {
    step: 4,
    kind: 'behavior',
    trigger: 'other_dog',
    behaviors: ['wag'],
    masteryTrigger: 'tree',
  },
  {
    step: 5,
    kind: 'trigger',
    trigger: 'person',
    behaviors: ['wag', 'bark'],
    masteryTrigger: 'other_dog',
  },
  {
    step: 6,
    kind: 'behavior',
    trigger: 'person',
    behaviors: ['pee'],
    masteryTrigger: 'person',
  },
  {
    step: 7,
    kind: 'trigger',
    trigger: 'squirrel',
    behaviors: ['sniff', 'bark'],
    masteryTrigger: 'person',
  },
  {
    step: 8,
    kind: 'behavior',
    trigger: 'squirrel',
    behaviors: ['zoomies'],
    masteryTrigger: 'squirrel',
  },
] as const;

/**
 * Progressive trigger introduction order: Tree -> Other Dog -> Person -> Squirrel.
 */
export const TRIGGER_UNLOCK_ORDER: readonly TriggerType[] = [
  'tree',
  'other_dog',
  'person',
  'squirrel',
] as const;

export function getUnlockPrerequisite(
  trigger: TriggerType,
): TriggerType | null {
  const index = TRIGGER_UNLOCK_ORDER.indexOf(trigger);
  if (index <= 0) {
    return null;
  }
  return TRIGGER_UNLOCK_ORDER[index - 1] ?? null;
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
