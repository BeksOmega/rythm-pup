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

/**
 * Progressive trigger introduction order: Tree starts unlocked,
 * mastering Tree unlocks Other Dog, mastering Other Dog unlocks Person,
 * and mastering Person unlocks Squirrel.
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
