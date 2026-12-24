import { describe, expect, it } from 'vitest';
import {
  type ActiveBoxColor,
  type BehaviorType,
  getBehaviorColor,
  getUnlockPrerequisite,
  TRIGGER_BEHAVIORS,
  TRIGGER_UNLOCK_ORDER,
  TRIGGERS,
  type TriggerType,
} from '../rhythm/behaviors';

describe('Trigger-to-behavior classification', () => {
  const expectedPairs: ReadonlyArray<
    readonly [TriggerType, BehaviorType, ActiveBoxColor]
  > = [
    ['tree', 'sniff', 'green'],
    ['tree', 'pee', 'green'],
    ['tree', 'bark', 'red'],
    ['other_dog', 'wag', 'green'],
    ['other_dog', 'sniff', 'green'],
    ['other_dog', 'bark', 'red'],
    ['person', 'wag', 'green'],
    ['person', 'pee', 'red'],
    ['person', 'bark', 'red'],
    ['squirrel', 'sniff', 'green'],
    ['squirrel', 'zoomies', 'red'],
    ['squirrel', 'bark', 'red'],
  ];

  it('defines exactly 3 behaviors for each of the 4 triggers (12 total pairs)', () => {
    expect(TRIGGERS).toEqual(['tree', 'other_dog', 'person', 'squirrel']);
    for (const trigger of TRIGGERS) {
      expect(TRIGGER_BEHAVIORS[trigger]).toHaveLength(3);
    }
  });

  it.each(expectedPairs)(
    'classifies %s -> %s as %s',
    (trigger, behavior, expectedColor) => {
      expect(getBehaviorColor(trigger, behavior)).toBe(expectedColor);
    },
  );

  it('classifies context-dependent behaviors differently across triggers', () => {
    // Pee is good on a Tree but bad on a Person
    expect(getBehaviorColor('tree', 'pee')).toBe('green');
    expect(getBehaviorColor('person', 'pee')).toBe('red');
  });

  it('throws on invalid trigger-behavior combinations', () => {
    expect(() => getBehaviorColor('tree', 'wag')).toThrow();
    expect(() => getBehaviorColor('tree', 'zoomies')).toThrow();
    expect(() => getBehaviorColor('other_dog', 'pee')).toThrow();
    expect(() => getBehaviorColor('other_dog', 'zoomies')).toThrow();
    expect(() => getBehaviorColor('squirrel', 'pee')).toThrow();
    expect(() => getBehaviorColor('person', 'zoomies')).toThrow();
  });

  it('defines progressive trigger unlock order Tree -> Other Dog -> Person -> Squirrel', () => {
    expect(TRIGGER_UNLOCK_ORDER).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);
    expect(getUnlockPrerequisite('tree')).toBeNull();
    expect(getUnlockPrerequisite('other_dog')).toBe('tree');
    expect(getUnlockPrerequisite('person')).toBe('other_dog');
    expect(getUnlockPrerequisite('squirrel')).toBe('person');
  });
});
