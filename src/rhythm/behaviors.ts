export type ActiveBoxColor = 'green' | 'red';

export type TriggerType = 'person' | 'tree' | 'squirrel';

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
  'person',
  'tree',
  'squirrel',
] as const;

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  person: 'Person',
  tree: 'Tree',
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
  person: [
    { behavior: 'wag', color: 'green' },
    { behavior: 'bark', color: 'red' },
    { behavior: 'pee', color: 'red' },
  ],
  tree: [
    { behavior: 'sniff', color: 'green' },
    { behavior: 'pee', color: 'green' },
    { behavior: 'zoomies', color: 'red' },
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
