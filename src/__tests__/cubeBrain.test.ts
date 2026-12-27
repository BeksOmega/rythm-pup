import { describe, expect, it } from 'vitest';
import type { TriggerType } from '../rhythm/behaviors';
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
  STEP_PRACTICE_JUDGMENTS_REQUIRED,
} from '../rhythm/cubeBrain';

const unlockedBehaviors = (brain: CubeBrain, trigger: TriggerType) =>
  brain
    .getTriggerState(trigger)
    .behaviors.filter((b) => b.unlocked)
    .map((b) => b.behavior);

describe('CubeBrain', () => {
  it('starts neutral at 50/50 good vs. bad with Step 1 (Tree: sniff & bark) unlocked by default', () => {
    const brain = new CubeBrain();
    const state = brain.getState();

    expect(state.greenProbability).toBe(DEFAULT_INITIAL_GREEN_PROBABILITY);
    expect(state.redProbability).toBe(0.5);
    expect(state.progressiveTriggersEnabled).toBe(
      DEFAULT_PROGRESSIVE_TRIGGERS_ENABLED,
    );
    expect(state.triggerUnlockThreshold).toBe(DEFAULT_TRIGGER_UNLOCK_THRESHOLD);
    expect(state.unlockedStepCount).toBe(1);
    expect(state.totalSteps).toBe(8);
    expect(state.nextUnlockStep?.step).toBe(2);
    expect(state.stepPracticeCount).toBe(0);
    expect(state.stepPracticeRequired).toBe(0);
    expect(state.unlockedTriggers).toEqual(['tree']);
    expect(unlockedBehaviors(brain, 'tree')).toEqual(['sniff', 'bark']);
    expect(brain.greenReinforcementStep).toBe(0.06);
    expect(brain.redReinforcementStep).toBe(0.18);
    expect(brain.greenMissStep).toBe(0.04);

    // Tree starts with sniff (50%) and bark (50%); pee is locked (0%)
    expect(state.triggers.tree).toEqual({
      trigger: 'tree',
      unlocked: true,
      greenProbability: 0.5,
      redProbability: 0.5,
      behaviors: [
        { behavior: 'sniff', color: 'green', unlocked: true, probability: 0.5 },
        { behavior: 'pee', color: 'green', unlocked: false, probability: 0 },
        { behavior: 'bark', color: 'red', unlocked: true, probability: 0.5 },
      ],
    });

    // Locked triggers have all behaviors locked (0% effective probability)
    expect(state.triggers.other_dog.unlocked).toBe(false);
    expect(state.triggers.other_dog.behaviors.every((b) => !b.unlocked)).toBe(
      true,
    );
    expect(state.triggers.person.unlocked).toBe(false);
    expect(state.triggers.squirrel.unlocked).toBe(false);
  });

  it('unlocks all 4 triggers and all 12 trigger-behavior pairs immediately when Progressive Triggers is Off', () => {
    const brain = new CubeBrain({ progressiveTriggersEnabled: false });
    const state = brain.getState();

    expect(state.unlockedStepCount).toBe(8);
    expect(state.nextUnlockStep).toBeNull();
    expect(state.unlockedTriggers).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);

    expect(state.triggers.tree).toEqual({
      trigger: 'tree',
      unlocked: true,
      greenProbability: 0.5,
      redProbability: 0.5,
      behaviors: [
        {
          behavior: 'sniff',
          color: 'green',
          unlocked: true,
          probability: 0.25,
        },
        { behavior: 'pee', color: 'green', unlocked: true, probability: 0.25 },
        { behavior: 'bark', color: 'red', unlocked: true, probability: 0.5 },
      ],
    });

    expect(state.triggers.other_dog.behaviors).toEqual([
      { behavior: 'wag', color: 'green', unlocked: true, probability: 0.25 },
      { behavior: 'sniff', color: 'green', unlocked: true, probability: 0.25 },
      { behavior: 'bark', color: 'red', unlocked: true, probability: 0.5 },
    ]);

    expect(state.triggers.person.behaviors).toEqual([
      { behavior: 'wag', color: 'green', unlocked: true, probability: 0.5 },
      { behavior: 'pee', color: 'red', unlocked: true, probability: 0.25 },
      { behavior: 'bark', color: 'red', unlocked: true, probability: 0.25 },
    ]);

    expect(state.triggers.squirrel.behaviors).toEqual([
      { behavior: 'sniff', color: 'green', unlocked: true, probability: 0.5 },
      { behavior: 'zoomies', color: 'red', unlocked: true, probability: 0.25 },
      { behavior: 'bark', color: 'red', unlocked: true, probability: 0.25 },
    ]);
  });

  it('reinforces good behavior under one trigger independently of other triggers', () => {
    const brain = new CubeBrain({
      progressiveTriggersEnabled: false,
      random: () => 0.52,
    });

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
      { behavior: 'sniff', color: 'green', unlocked: true, probability: 0.25 },
      { behavior: 'pee', color: 'green', unlocked: true, probability: 0.31 },
      { behavior: 'bark', color: 'red', unlocked: true, probability: 0.44 },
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
      { behavior: 'wag', color: 'green', unlocked: true, probability: 0.5 },
      { behavior: 'pee', color: 'red', unlocked: true, probability: 0.25 },
      { behavior: 'bark', color: 'red', unlocked: true, probability: 0.25 },
    ]);
    expect(brain.getTriggerState('squirrel').greenProbability).toBe(0.5);
  });

  it('never pushes bad probability above 50% at the floor under bad reinforcement or missed good', () => {
    const brain = new CubeBrain({
      progressiveTriggersEnabled: false,
      random: () => 0.45,
    });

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
    const brain = new CubeBrain({
      progressiveTriggersEnabled: false,
      random: () => 0.8,
    });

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
    const brain = new CubeBrain({
      progressiveTriggersEnabled: false,
      random: () => rngValue,
    });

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

  it('unlocks all 8 trigger and behavior steps one at a time, never samples locked behaviors, and keeps unlocks permanent during a run', () => {
    let roll = 0.9;
    const brain = new CubeBrain({ random: () => roll });

    const sampleAllRolls = (
      trigger: 'tree' | 'other_dog' | 'person' | 'squirrel',
    ): Set<string> => {
      const seen = new Set<string>();
      for (const r of [0.0, 0.1, 0.25, 0.49, 0.5, 0.65, 0.85, 0.99]) {
        roll = r;
        seen.add(brain.chooseBehavior(trigger).behavior);
      }
      return seen;
    };

    // Step 1: only Tree is unlocked with sniff & bark (pee never spawns)
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);
    expect(unlockedBehaviors(brain, 'tree')).toEqual(['sniff', 'bark']);
    expect(brain.chooseTrigger()).toBe('tree');
    expect(sampleAllRolls('tree')).toEqual(new Set(['sniff', 'bark']));

    // 4 good hits on Tree: 0.50 -> 0.74 (still below 0.75 threshold)
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('tree', 'sniff')).toBeNull();
    }
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.74);
    expect(brain.getState().unlockedStepCount).toBe(1);

    // 5th good hit on Tree: 0.74 -> 0.80 (>= 0.75) -> Step 2 unlocks Other Dog (sniff & bark only, wag locked)
    const step2 = brain.reinforce('tree', 'sniff');
    expect(step2).toMatchObject({
      step: 2,
      kind: 'trigger',
      trigger: 'other_dog',
      behaviors: ['sniff', 'bark'],
    });
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);
    expect(unlockedBehaviors(brain, 'other_dog')).toEqual(['sniff', 'bark']);
    expect(sampleAllRolls('other_dog')).toEqual(new Set(['sniff', 'bark']));
    expect(sampleAllRolls('tree')).toEqual(new Set(['sniff', 'bark']));

    // Mark Step 2's showcase behaviors (other_dog -> sniff & bark) as seen
    brain.markBehaviorSeen('other_dog', 'sniff');
    brain.markBehaviorSeen('other_dog', 'bark');

    // Permanence: even if Tree dips below 0.75 later, Other Dog stays unlocked
    brain.reinforce('tree', 'bark'); // 0.80 -> 0.62
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.62);
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);
    // Re-train Tree back to 0.80 so it is ready after Step 3
    for (let i = 0; i < 3; i += 1) {
      expect(brain.reinforce('tree', 'sniff')).toBeNull();
    }
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.8);

    // Master Other Dog to >= 0.75 -> Step 3 unlocks Tree + pee (good) without cascading to Step 4!
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    }
    const step3 = brain.reinforce('other_dog', 'sniff');
    expect(step3).toMatchObject({
      step: 3,
      kind: 'behavior',
      trigger: 'tree',
      behaviors: ['pee'],
    });
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(unlockedBehaviors(brain, 'tree')).toEqual(['sniff', 'pee', 'bark']);
    expect(sampleAllRolls('tree')).toEqual(new Set(['sniff', 'pee', 'bark']));
    // Other Dog still has wag locked
    expect(sampleAllRolls('other_dog')).toEqual(new Set(['sniff', 'bark']));

    // Hitting unrelated Tree -> sniff (even though Tree is already >= 0.75) does NOT count toward Step 3 practice
    expect(brain.reinforce('tree', 'sniff')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.getState().stepPracticeRequired).toBe(
      STEP_PRACTICE_JUDGMENTS_REQUIRED,
    );

    // Once Tree -> pee has been seen, hitting Other Dog still does NOT advance Step 4 (requires Tree -> pee)
    brain.markBehaviorSeen('tree', 'pee');
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(0);

    // 1st and 2nd correct hits on Tree -> pee advance practice (1/3, 2/3) without unlocking Step 4
    expect(brain.reinforce('tree', 'pee')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.reinforce('tree', 'pee')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(2);

    // 3rd correct judgment on Tree -> pee (already >= 0.75, Step 3 seen, 3/3 practice) -> Step 4 unlocks Other Dog + wag (good)
    const step4 = brain.reinforce('tree', 'pee');
    expect(step4).toMatchObject({
      step: 4,
      kind: 'behavior',
      trigger: 'other_dog',
      behaviors: ['wag'],
    });
    expect(brain.getState().unlockedStepCount).toBe(4);
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(sampleAllRolls('other_dog')).toEqual(
      new Set(['wag', 'sniff', 'bark']),
    );
    expect(brain.getTriggerState('person').unlocked).toBe(false);

    // Mark Step 4's showcase behavior (other_dog -> wag) as seen; unrelated Other Dog -> sniff does NOT count
    brain.markBehaviorSeen('other_dog', 'wag');
    expect(brain.reinforce('other_dog', 'wag')).toBeNull();
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.reinforce('other_dog', 'wag')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(2);
    expect(brain.getState().unlockedStepCount).toBe(4);

    // 3rd correct judgment on Other Dog -> wag (>= 0.75) -> Step 5 unlocks Person (wag & bark only, pee locked)
    const step5 = brain.reinforce('other_dog', 'wag');
    expect(step5).toMatchObject({
      step: 5,
      kind: 'trigger',
      trigger: 'person',
      behaviors: ['wag', 'bark'],
    });
    expect(brain.getUnlockedTriggers()).toEqual([
      'tree',
      'other_dog',
      'person',
    ]);
    expect(sampleAllRolls('person')).toEqual(new Set(['wag', 'bark']));

    // Mark Step 5's showcase behaviors (person -> wag & bark) as seen
    brain.markBehaviorSeen('person', 'wag');
    brain.markBehaviorSeen('person', 'bark');

    // Master Person to >= 0.75 -> Step 6 unlocks Person + pee (bad — rule flip!)
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('person', 'wag')).toBeNull();
    }
    const step6 = brain.reinforce('person', 'wag');
    expect(step6).toMatchObject({
      step: 6,
      kind: 'behavior',
      trigger: 'person',
      behaviors: ['pee'],
    });
    expect(sampleAllRolls('person')).toEqual(new Set(['wag', 'pee', 'bark']));
    expect(brain.getTriggerState('squirrel').unlocked).toBe(false);

    // Mark Step 6's showcase behavior (person -> pee) as seen; routine Person -> wag does NOT count toward Step 6 practice
    brain.markBehaviorSeen('person', 'pee');
    expect(brain.recordAvoidedRed('person', 'pee')).toBeNull();
    expect(brain.reinforce('person', 'wag')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.recordAvoidedRed('person', 'pee')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(2);
    expect(brain.getState().unlockedStepCount).toBe(6);

    // 3rd avoided Person -> pee (>= 0.75) -> Step 7 unlocks Squirrel (sniff & bark only, zoomies locked)
    const step7 = brain.recordAvoidedRed('person', 'pee');
    expect(step7).toMatchObject({
      step: 7,
      kind: 'trigger',
      trigger: 'squirrel',
      behaviors: ['sniff', 'bark'],
    });
    expect(brain.getUnlockedTriggers()).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);
    expect(sampleAllRolls('squirrel')).toEqual(new Set(['sniff', 'bark']));

    // Mark Step 7's showcase behaviors (squirrel -> sniff & bark) as seen
    brain.markBehaviorSeen('squirrel', 'sniff');
    brain.markBehaviorSeen('squirrel', 'bark');

    // Master Squirrel to >= 0.75 -> Step 8 unlocks Squirrel + zoomies (bad)
    for (let i = 0; i < 4; i += 1) {
      expect(brain.reinforce('squirrel', 'sniff')).toBeNull();
    }
    const step8 = brain.reinforce('squirrel', 'sniff');
    expect(step8).toMatchObject({
      step: 8,
      kind: 'behavior',
      trigger: 'squirrel',
      behaviors: ['zoomies'],
    });
    expect(brain.getState().unlockedStepCount).toBe(8);
    expect(brain.getState().nextUnlockStep).toBeNull();
    expect(brain.getState().stepPracticeRequired).toBe(0);
    expect(brain.isFinalStepPracticed()).toBe(false);
    expect(sampleAllRolls('squirrel')).toEqual(
      new Set(['sniff', 'zoomies', 'bark']),
    );

    // Final step keeps counting practice on Squirrel while reporting stepPracticeRequired === 0
    expect(brain.reinforce('tree', 'sniff')).toBeNull();
    expect(brain.isFinalStepPracticed()).toBe(false);
    expect(brain.reinforce('squirrel', 'sniff')).toBeNull();
    expect(brain.recordAvoidedRed('squirrel', 'zoomies')).toBeNull();
    expect(brain.isFinalStepPracticed()).toBe(false);
    expect(brain.reinforce('squirrel', 'sniff')).toBeNull();
    expect(brain.isFinalStepPracticed()).toBe(true);
    expect(brain.getState().stepPracticeRequired).toBe(0);
    expect(brain.getState().stepPracticeCount).toBe(0);

    // Reset restores unlocks back to Step 1 (Tree: sniff & bark only) and clears final-step practice
    brain.reset();
    expect(brain.isFinalStepPracticed()).toBe(false);
    expect(brain.getState().unlockedStepCount).toBe(1);
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);
    expect(unlockedBehaviors(brain, 'tree')).toEqual(['sniff', 'bark']);
    expect(brain.getTriggerState('other_dog').unlocked).toBe(false);
    expect(brain.getTriggerState('person').unlocked).toBe(false);
    expect(brain.getTriggerState('squirrel').unlocked).toBe(false);
  });

  it('gates unlocking the next step until all newly unlocked behaviors of the current step have been seen', () => {
    const brain = new CubeBrain({
      greenReinforcementStep: 0.3,
      triggerUnlockThreshold: 0.75,
    });

    // Single hit pushes Tree 0.50 -> 0.80 (>= 0.75), unlocking Step 2 (Other Dog: sniff & bark)
    const step2 = brain.reinforce('tree', 'sniff');
    expect(step2?.step).toBe(2);

    // Even if Other Dog immediately reaches 0.80 (>= 0.75), Step 3 is gated until both sniff & bark are seen
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.getTriggerState('other_dog').greenProbability).toBe(0.8);
    expect(brain.getState().unlockedStepCount).toBe(2);

    // Seeing only sniff is not enough; bark must also be seen
    brain.markBehaviorSeen('other_dog', 'sniff');
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(2);

    // Unrelated trigger/behavior does not satisfy Other Dog's bark
    brain.markBehaviorSeen('tree', 'bark');
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(2);

    // Once other_dog -> bark is seen, next good hit on Other Dog unlocks Step 3 (Tree -> pee)
    brain.markBehaviorSeen('other_dog', 'bark');
    const step3 = brain.reinforce('other_dog', 'sniff');
    expect(step3).toMatchObject({
      step: 3,
      kind: 'behavior',
      trigger: 'tree',
      behaviors: ['pee'],
    });

    // Tree is already >= 0.75 from Step 1, but Step 4 cannot unlock until tree -> pee is seen AND 3 tree -> pee judgments complete
    expect(brain.reinforce('tree', 'sniff')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(0);

    // Once tree -> pee is seen, 1st and 2nd hits on Tree -> pee advance practice (1/3, 2/3)
    brain.markBehaviorSeen('tree', 'pee');
    expect(brain.reinforce('tree', 'pee')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.reinforce('tree', 'pee')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(2);

    // 3rd correct judgment on Tree -> pee unlocks Step 4 cleanly
    const step4 = brain.reinforce('tree', 'pee');
    expect(step4).toMatchObject({
      step: 4,
      kind: 'behavior',
      trigger: 'other_dog',
      behaviors: ['wag'],
    });
  });

  it('requires 3 practice judgments on Steps 3 & 4 when Tree and Other Dog are already >=75%, and counts red avoids on bad-behavior steps', () => {
    const brain = new CubeBrain({
      greenReinforcementStep: 0.3,
      triggerUnlockThreshold: 0.75,
    });

    // Step 1 -> Step 2: Tree reaches 0.80 (>= 0.75)
    expect(brain.reinforce('tree', 'sniff')?.step).toBe(2);

    // Step 2 -> Step 3: Other Dog sees both sniff & bark and completes 3 correct judgments (2 hits + 1 red avoid)
    brain.markBehaviorSeen('other_dog', 'sniff');
    brain.markBehaviorSeen('other_dog', 'bark');
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.getTriggerState('other_dog').greenProbability).toBe(0.8);
    expect(brain.recordAvoidedRed('other_dog', 'bark')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(2);
    expect(brain.getState().stepPracticeCount).toBe(2);

    // 3rd judgment unlocks Step 3 (Tree + pee); both Tree and Other Dog are already >= 0.75
    const step3 = brain.reinforce('other_dog', 'sniff');
    expect(step3).toMatchObject({
      step: 3,
      trigger: 'tree',
      behaviors: ['pee'],
    });
    expect(
      brain.getTriggerState('tree').greenProbability,
    ).toBeGreaterThanOrEqual(0.75);
    expect(
      brain.getTriggerState('other_dog').greenProbability,
    ).toBeGreaterThanOrEqual(0.75);
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.getState().stepPracticeRequired).toBe(3);

    // Step 3 (Tree + pee): hitting Tree + pee ONCE does NOT unlock Step 4; unrelated behaviors do NOT increment practice
    brain.markBehaviorSeen('tree', 'pee');
    expect(brain.reinforce('tree', 'pee')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.getBehaviorSpotlightTarget()).toEqual({
      trigger: 'tree',
      behavior: 'pee',
    });

    // Wrong-color bad hit and unrelated behaviors on Tree do NOT count toward Step 3 practice
    expect(brain.reinforce('tree', 'bark')).toBeNull();
    expect(brain.reinforce('tree', 'sniff')).toBeNull();
    expect(brain.recordAvoidedRed('tree', 'bark')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);

    // 2nd correct judgment on Tree -> pee still does NOT unlock Step 4
    expect(brain.reinforce('tree', 'pee')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(3);
    expect(brain.getState().stepPracticeCount).toBe(2);

    // 3rd correct judgment on Tree -> pee unlocks Step 4 (Other Dog + wag)
    const step4 = brain.reinforce('tree', 'pee');
    expect(step4).toMatchObject({
      step: 4,
      trigger: 'other_dog',
      behaviors: ['wag'],
    });
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.getBehaviorSpotlightTarget()).toEqual({
      trigger: 'other_dog',
      behavior: 'wag',
    });

    // Step 4 (Other Dog + wag): unrelated Other Dog behaviors (sniff, bark) do NOT count toward practice
    brain.markBehaviorSeen('other_dog', 'wag');
    expect(brain.reinforce('other_dog', 'wag')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(4);
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.reinforce('other_dog', 'sniff')).toBeNull();
    expect(brain.recordAvoidedRed('other_dog', 'bark')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);

    // 2nd and 3rd hits on Other Dog -> wag unlock Step 5 (Person)
    expect(brain.reinforce('other_dog', 'wag')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(2);
    const step5 = brain.reinforce('other_dog', 'wag');
    expect(step5).toMatchObject({
      step: 5,
      trigger: 'person',
      behaviors: ['wag', 'bark'],
    });
    // Trigger step has no behavior spotlight target
    expect(brain.getBehaviorSpotlightTarget()).toBeNull();

    // Step 5 -> Step 6: unrelated triggers do not count; Person sees wag & bark and gets 3 correct judgments
    brain.markBehaviorSeen('person', 'wag');
    brain.markBehaviorSeen('person', 'bark');
    expect(brain.reinforce('tree', 'sniff')).toBeNull();
    expect(brain.reinforce('other_dog', 'wag')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.reinforce('person', 'wag')).toBeNull();
    expect(brain.recordAvoidedRed('person', 'bark')).toBeNull();
    const step6 = brain.reinforce('person', 'wag');
    expect(step6).toMatchObject({
      step: 6,
      kind: 'behavior',
      trigger: 'person',
      behaviors: ['pee'],
    });
    expect(brain.getBehaviorSpotlightTarget()).toEqual({
      trigger: 'person',
      behavior: 'pee',
    });

    // Step 6 (Person + pee [bad]): Person -> wag hits and Person -> bark avoids do NOT count; 3 Person -> pee avoids unlock Step 7!
    brain.markBehaviorSeen('person', 'pee');
    expect(brain.reinforce('person', 'wag')).toBeNull();
    expect(brain.recordAvoidedRed('person', 'bark')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.recordAvoidedRed('person', 'pee')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.reinforce('person', 'wag')).toBeNull();
    expect(brain.recordAvoidedRed('person', 'bark')).toBeNull();
    expect(brain.getState().stepPracticeCount).toBe(1);
    expect(brain.recordAvoidedRed('person', 'pee')).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(6);
    expect(brain.getState().stepPracticeCount).toBe(2);
    const step7 = brain.recordAvoidedRed('person', 'pee');
    expect(step7).toMatchObject({
      step: 7,
      kind: 'trigger',
      trigger: 'squirrel',
      behaviors: ['sniff', 'bark'],
    });
    expect(brain.getState().stepPracticeCount).toBe(0);

    // Reset and Progressive Off/On clear practice counters cleanly
    brain.markBehaviorSeen('squirrel', 'sniff');
    brain.reinforce('squirrel', 'sniff');
    expect(brain.getState().stepPracticeCount).toBe(1);
    brain.setProgressiveTriggers(false);
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.getState().stepPracticeRequired).toBe(0);
    brain.setProgressiveTriggers(true);
    expect(brain.getState().stepPracticeCount).toBe(0);
    brain.reset();
    expect(brain.getState().unlockedStepCount).toBe(1);
    expect(brain.getState().stepPracticeCount).toBe(0);
    expect(brain.getState().stepPracticeRequired).toBe(0);
  });

  it('handles toggling Progressive Triggers Off/On and dynamic threshold changes cleanly', () => {
    const brain = new CubeBrain({
      greenReinforcementStep: 0.1,
      triggerUnlockThreshold: 0.75,
    });

    expect(brain.getState().unlockedStepCount).toBe(1);
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);

    // Switching Off immediately activates all 4 triggers and all 12 behaviors
    brain.setProgressiveTriggers(false);
    expect(brain.getState().unlockedStepCount).toBe(8);
    expect(brain.getUnlockedTriggers()).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);
    expect(unlockedBehaviors(brain, 'tree')).toEqual(['sniff', 'pee', 'bark']);

    // Train Tree to 70% while Off (still < 75%)
    brain.reinforce('tree', 'sniff');
    brain.reinforce('tree', 'sniff');
    expect(brain.getTriggerState('tree').greenProbability).toBe(0.7);

    // Switching back On reflects current mastery: Tree is 70% < 75%, so back to Step 1
    brain.setProgressiveTriggers(true);
    expect(brain.getState().unlockedStepCount).toBe(1);
    expect(brain.getUnlockedTriggers()).toEqual(['tree']);
    expect(unlockedBehaviors(brain, 'tree')).toEqual(['sniff', 'bark']);

    // Lowering threshold to 65% immediately unlocks Step 2 (Other Dog: sniff & bark)
    const thresholdUnlock = brain.setTriggerUnlockThreshold(0.65);
    expect(thresholdUnlock).toMatchObject({
      step: 2,
      kind: 'trigger',
      trigger: 'other_dog',
    });
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);

    // Raising threshold back to 85% does not re-lock Step 2 during the run
    expect(brain.setTriggerUnlockThreshold(0.85)).toBeNull();
    expect(brain.getState().unlockedStepCount).toBe(2);
    expect(brain.getUnlockedTriggers()).toEqual(['tree', 'other_dog']);
  });
});
