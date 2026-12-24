import { describe, expect, it } from 'vitest';
import {
  CubeBrain,
  DEFAULT_GREEN_MISS_STEP,
  DEFAULT_GREEN_REINFORCEMENT_STEP,
  DEFAULT_INITIAL_GREEN_PROBABILITY,
  DEFAULT_PROGRESSIVE_TRIGGERS_ENABLED,
  DEFAULT_RED_REINFORCEMENT_STEP,
  DEFAULT_TRIGGER_UNLOCK_THRESHOLD,
  MAX_GREEN_PROBABILITY,
  MIN_GREEN_PROBABILITY,
} from '../rhythm/cubeBrain';

describe('CubeBrain', () => {
  it('starts neutral at 50/50 good vs. bad for every trigger with Tree unlocked by default', () => {
    const brain = new CubeBrain();
    const state = brain.getState();

    expect(state.greenProbability).toBe(DEFAULT_INITIAL_GREEN_PROBABILITY);
    expect(state.redProbability).toBe(0.5);
    expect(state.progressiveTriggersEnabled).toBe(
      DEFAULT_PROGRESSIVE_TRIGGERS_ENABLED,
    );
    expect(state.triggerUnlockThreshold).toBe(DEFAULT_TRIGGER_UNLOCK_THRESHOLD);
    expect(state.unlockedTriggers).toEqual(['tree']);
    expect(brain.greenReinforcementStep).toBe(0.06);
    expect(brain.redReinforcementStep).toBe(0.18);
    expect(brain.greenMissStep).toBe(0.04);

    expect(state.triggers.tree).toEqual({
      trigger: 'tree',
      unlocked: true,
      greenProbability: 0.5,
      redProbability: 0.5,
      behaviors: [
        { behavior: 'sniff', color: 'green', probability: 0.25 },
        { behavior: 'pee', color: 'green', probability: 0.25 },
        { behavior: 'bark', color: 'red', probability: 0.5 },
      ],
    });

    expect(state.triggers.other_dog).toEqual({
      trigger: 'other_dog',
      unlocked: false,
      greenProbability: 0.5,
      redProbability: 0.5,
      behaviors: [
        { behavior: 'wag', color: 'green', probability: 0.25 },
        { behavior: 'sniff', color: 'green', probability: 0.25 },
        { behavior: 'bark', color: 'red', probability: 0.5 },
      ],
    });

    expect(state.triggers.person).toEqual({
      trigger: 'person',
      unlocked: false,
      greenProbability: 0.5,
      redProbability: 0.5,
      behaviors: [
        { behavior: 'wag', color: 'green', probability: 0.5 },
        { behavior: 'pee', color: 'red', probability: 0.25 },
        { behavior: 'bark', color: 'red', probability: 0.25 },
      ],
    });

    expect(state.triggers.squirrel).toEqual({
      trigger: 'squirrel',
      unlocked: false,
      greenProbability: 0.5,
      redProbability: 0.5,
      behaviors: [
        { behavior: 'sniff', color: 'green', probability: 0.5 },
        { behavior: 'zoomies', color: 'red', probability: 0.25 },
        { behavior: 'bark', color: 'red', probability: 0.25 },
      ],
    });
  });

  it('reinforces good behavior under one trigger independently of other triggers', () => {
    const brain = new CubeBrain({ random: () => 0.52 });

    // At 50% good on Tree, roll 0.52 selects bark (red)
    expect(brain.chooseBehavior('tree')).toEqual({
      trigger: 'tree',
      behavior: 'bark',
      color: 'red',
    });

    // Reinforcing pee on Tree increases Tree's pee (+6%) and Tree's greenProbability (0.50 -> 0.56)
    brain.reinforce('tree', 'pee');

    const treeState = brain.getTriggerState('tree');
    expect(treeState.greenProbability).toBe(
      0.5 + DEFAULT_GREEN_REINFORCEMENT_STEP,
    );
    expect(treeState.redProbability).toBe(
      0.5 - DEFAULT_GREEN_REINFORCEMENT_STEP,
    );
    expect(treeState.behaviors).toEqual([
      { behavior: 'sniff', color: 'green', probability: 0.25 },
      { behavior: 'pee', color: 'green', probability: 0.31 },
      { behavior: 'bark', color: 'red', probability: 0.44 },
    ]);

    // Roll 0.52 now lands inside Tree's pee bucket (0.25..0.56)
    expect(brain.chooseBehavior('tree')).toEqual({
      trigger: 'tree',
      behavior: 'pee',
      color: 'green',
    });

    // Other Dog, Person (including pee on Person), and Squirrel remain completely unaffected
    expect(brain.getTriggerState('other_dog').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('person').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('person').behaviors).toEqual([
      { behavior: 'wag', color: 'green', probability: 0.5 },
      { behavior: 'pee', color: 'red', probability: 0.25 },
      { behavior: 'bark', color: 'red', probability: 0.25 },
    ]);
    expect(brain.getTriggerState('squirrel').greenProbability).toBe(0.5);
  });

  it('never pushes bad probability above 50% at the floor under bad reinforcement or missed good', () => {
    const brain = new CubeBrain({ random: () => 0.45 });

    expect(brain.chooseBehavior('person').color).toBe('green');

    brain.reinforce('person', 'bark');
    expect(brain.getTriggerState('person').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('person').redProbability).toBe(0.5);

    brain.penalizeMissedGreen('person', 'wag');
    expect(brain.getTriggerState('person').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('person').redProbability).toBe(0.5);
    expect(brain.chooseBehavior('person').color).toBe('green');
  });

  it('pulls trained good probability back down by -18% on bad hits toward that bad behavior and clamps at 50/50', () => {
    const brain = new CubeBrain({ random: () => 0.8 });

    // Train Person -> wag to 90% cap
    for (let i = 0; i < 7; i += 1) {
      brain.reinforce('person', 'wag');
    }
    expect(brain.getTriggerState('person').greenProbability).toBe(0.9);
    expect(brain.getTriggerState('person').redProbability).toBe(0.1);
    expect(brain.chooseBehavior('person').behavior).toBe('wag');

    // Reinforcing bark drops good 0.90 -> 0.72 and adds +0.18 directly to bark (0.05 -> 0.23)
    brain.reinforce('person', 'bark');
    const afterBark = brain.getTriggerState('person');
    expect(afterBark.greenProbability).toBe(
      0.9 - DEFAULT_RED_REINFORCEMENT_STEP,
    );
    expect(afterBark.redProbability).toBe(0.28);
    expect(
      afterBark.behaviors.find((b) => b.behavior === 'bark')?.probability,
    ).toBeCloseTo(0.23, 6);
    expect(
      afterBark.behaviors.find((b) => b.behavior === 'pee')?.probability,
    ).toBeCloseTo(0.05, 6);

    // Roll 0.80 >= 0.77 (wag 0.72 + pee 0.05) now selects bark
    expect(brain.chooseBehavior('person')).toEqual({
      trigger: 'person',
      behavior: 'bark',
      color: 'red',
    });

    // Additional bad hits clamp total good at 0.50
    brain.reinforce('person', 'pee');
    brain.reinforce('person', 'pee');
    expect(brain.getTriggerState('person').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('person').redProbability).toBe(0.5);
  });

  it('clamps probabilities within [0.5, 0.9] per trigger and preserves exploration floor', () => {
    let rngValue = 0.95;
    const brain = new CubeBrain({ random: () => rngValue });

    for (let i = 0; i < 20; i += 1) {
      brain.reinforce('squirrel', 'sniff');
    }
    const maxState = brain.getTriggerState('squirrel');
    expect(maxState.greenProbability).toBe(MAX_GREEN_PROBABILITY);
    expect(maxState.redProbability).toBeCloseTo(1 - MAX_GREEN_PROBABILITY, 6);
    // Exploration floor still allows bad behavior when RNG >= 0.9
    rngValue = 0.95;
    expect(brain.chooseBehavior('squirrel').color).toBe('red');

    for (let i = 0; i < 40; i += 1) {
      brain.reinforce('squirrel', 'bark');
    }
    expect(brain.getTriggerState('squirrel').greenProbability).toBe(
      MIN_GREEN_PROBABILITY,
    );
    expect(brain.getTriggerState('squirrel').redProbability).toBe(0.5);

    rngValue = 0.45;
    expect(brain.chooseBehavior('squirrel').color).toBe('green');
    rngValue = 0.55;
    expect(brain.chooseBehavior('squirrel').color).toBe('red');
  });

  it('resets all triggers back to initial neutral probabilities', () => {
    const brain = new CubeBrain();
    brain.reinforce('tree', 'pee');
    brain.reinforce('other_dog', 'wag');
    brain.reinforce('person', 'wag');
    brain.reinforce('squirrel', 'sniff');
    expect(brain.getState().greenProbability).toBeGreaterThan(0.5);

    brain.reset();
    expect(brain.getState().greenProbability).toBe(0.5);
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('other_dog').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('person').greenProbability).toBe(0.5);
    expect(brain.getTriggerState('squirrel').greenProbability).toBe(0.5);
  });

  it('lowers trained good probability by -4% on missed good beats for that trigger only', () => {
    const brain = new CubeBrain();
    expect(brain.greenMissStep).toBe(DEFAULT_GREEN_MISS_STEP);
    expect(brain.greenMissStep).toBeLessThan(brain.greenReinforcementStep);

    brain.reinforce('person', 'wag');
    brain.reinforce('tree', 'sniff');
    expect(brain.getTriggerState('person').greenProbability).toBe(0.56);
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.56);

    // Missing Person -> wag dips Person 0.56 -> 0.52 while Tree stays at 0.56
    brain.penalizeMissedGreen('person', 'wag');
    expect(brain.getTriggerState('person').greenProbability).toBe(0.52);
    expect(brain.getTriggerState('person').redProbability).toBe(0.48);
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.56);

    // Repeated misses clamp at MIN_GREEN_PROBABILITY (0.5)
    for (let i = 0; i < 30; i += 1) {
      brain.penalizeMissedGreen('person', 'wag');
    }
    expect(brain.getTriggerState('person').greenProbability).toBe(
      MIN_GREEN_PROBABILITY,
    );
  });

  it('supports explicit step overrides and uniform trigger sampling when progressive mode is off', () => {
    const rolls = [0.0, 0.3, 0.6, 0.9];
    let idx = 0;
    const customBrain = new CubeBrain({
      initialGreenProbability: 0.7,
      greenReinforcementStep: 0.05,
      redReinforcementStep: 0.15,
      greenMissStep: 0.02,
      progressiveTriggersEnabled: false,
      random: () => {
        const val = rolls[idx % rolls.length] ?? 0;
        idx += 1;
        return val;
      },
    });

    expect(customBrain.getState().unlockedTriggers).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);
    expect(customBrain.chooseTrigger()).toBe('tree');
    expect(customBrain.chooseTrigger()).toBe('other_dog');
    expect(customBrain.chooseTrigger()).toBe('person');
    expect(customBrain.chooseTrigger()).toBe('squirrel');

    customBrain.reinforce('other_dog', 'wag');
    expect(customBrain.getTriggerState('other_dog').greenProbability).toBe(
      0.75,
    );
    customBrain.reinforce('other_dog', 'bark');
    expect(customBrain.getTriggerState('other_dog').greenProbability).toBe(0.6);
    customBrain.penalizeMissedGreen('other_dog', 'sniff');
    expect(customBrain.getTriggerState('other_dog').greenProbability).toBe(
      0.58,
    );
  });

  it('unlocks triggers progressively in Tree -> Other Dog -> Person -> Squirrel order at the mastery threshold and keeps them unlocked', () => {
    let roll = 0.9;
    const brain = new CubeBrain({ random: () => roll });

    // Initially only Tree is unlocked and sampled regardless of roll
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);
    expect(brain.chooseTrigger()).toBe('tree');

    // 4 good hits on Tree: 0.50 -> 0.74 (still below 0.75 threshold)
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('tree', 'sniff')).toEqual([]);
    }
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.74);
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);

    // 5th good hit on Tree: 0.74 -> 0.80 (>= 0.75) unlocks Other Dog!
    expect(brain.reinforce('tree', 'pee')).toEqual(['other_dog']);
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);
    expect(brain.getTriggerState('other_dog').unlocked).toBe(true);
    expect(brain.getTriggerState('person').unlocked).toBe(false);
    expect(brain.getTriggerState('squirrel').unlocked).toBe(false);

    // Other Dog is immediately eligible in chooseTrigger()
    roll = 0.1;
    expect(brain.chooseTrigger()).toBe('tree');
    roll = 0.9;
    expect(brain.chooseTrigger()).toBe('other_dog');

    // Permanence: even if Tree dips below 0.75 later, Other Dog stays unlocked
    brain.reinforce('tree', 'bark'); // 0.80 -> 0.62
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.62);
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);

    // Mastering Other Dog to >= 0.75 unlocks Person
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('other_dog', 'wag')).toEqual([]);
    }
    expect(brain.reinforce('other_dog', 'sniff')).toEqual(['person']);
    expect(brain.getUnlockedTriggers()).toEqual([
      'tree',
      'other_dog',
      'person',
    ]);
    roll = 0.9;
    expect(brain.chooseTrigger()).toBe('person');

    // Mastering Person to >= 0.75 unlocks Squirrel
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('person', 'wag')).toEqual([]);
    }
    expect(brain.reinforce('person', 'wag')).toEqual(['squirrel']);
    expect(brain.getUnlockedTriggers()).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);
    roll = 0.9;
    expect(brain.chooseTrigger()).toBe('squirrel');

    // Reset restores unlocks back to Tree only
    brain.reset();
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);
    expect(brain.getTriggerState('other_dog').unlocked).toBe(false);
    expect(brain.getTriggerState('person').unlocked).toBe(false);
    expect(brain.getTriggerState('squirrel').unlocked).toBe(false);
  });

  it('handles toggling Progressive Triggers Off/On and dynamic threshold changes cleanly', () => {
    const brain = new CubeBrain({
      greenReinforcementStep: 0.1,
      triggerUnlockThreshold: 0.75,
    });

    expect(brain.getUnlockedTriggers()).toEqual(['tree']);

    // Switching Off immediately activates all 4 triggers
    brain.setProgressiveTriggers(false);
    expect(brain.getUnlockedTriggers()).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);
    expect(brain.getTriggerState('other_dog').unlocked).toBe(true);
    expect(brain.getTriggerState('person').unlocked).toBe(true);
    expect(brain.getTriggerState('squirrel').unlocked).toBe(true);

    // Train Tree to 70% while Off (still < 75%)
    brain.reinforce('tree', 'sniff');
    brain.reinforce('tree', 'sniff');
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.7);

    // Switching back On reflects current mastery: Tree is 70% < 75%, so only Tree is unlocked
    brain.setProgressiveTriggers(true);
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);

    // Lowering threshold to 65% immediately unlocks Other Dog (since Tree is at 70%)
    expect(brain.setTriggerUnlockThreshold(0.65)).toEqual(['other_dog']);
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);

    // Raising threshold back to 85% does not re-lock Other Dog during the run
    expect(brain.setTriggerUnlockThreshold(0.85)).toEqual([]);
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);
  });
});
