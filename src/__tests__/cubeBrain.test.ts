import { describe, expect, it } from 'vitest';
import {
  CubeBrain,
  DEFAULT_GREEN_MISS_STEP,
  DEFAULT_INITIAL_GREEN_PROBABILITY,
  DEFAULT_MAX_GREEN_PROBABILITY,
  DEFAULT_MIN_GREEN_PROBABILITY,
  DEFAULT_REINFORCEMENT_STEP,
  MIN_ALLOWED_GREEN_PROBABILITY,
} from '../rhythm/cubeBrain';

describe('CubeBrain', () => {
  it('starts neutral at 50/50 green vs. red with zero reinforcements', () => {
    const brain = new CubeBrain();

    expect(brain.getGreenProbability()).toBe(DEFAULT_INITIAL_GREEN_PROBABILITY);
    expect(brain.getRedProbability()).toBe(0.5);
    expect(brain.minGreenProbability).toBe(MIN_ALLOWED_GREEN_PROBABILITY);
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
      greenReinforcements: 0,
      redReinforcements: 0,
      lastReinforced: null,
    });
  });

  it('reinforces green on green hits and increases green selection likelihood', () => {
    const brain = new CubeBrain({ random: () => 0.55 });

    // At 50% green, RNG 0.55 selects red
    expect(brain.chooseColor()).toBe('red');

    // Reinforcing green increases probability from 0.50 -> 0.58
    const state = brain.reinforce('green');
    expect(state).toEqual({
      greenProbability: 0.5 + DEFAULT_REINFORCEMENT_STEP,
      redProbability: 0.5 - DEFAULT_REINFORCEMENT_STEP,
      greenReinforcements: 1,
      redReinforcements: 0,
      lastReinforced: 'green',
    });

    // Now RNG 0.55 < 0.58 selects green
    expect(brain.chooseColor()).toBe('green');
  });

  it('never pushes red above 50% when starting at 50/50 under red reinforcement or missed green', () => {
    const brain = new CubeBrain({ random: () => 0.45 });

    // At 50% green, RNG 0.45 selects green
    expect(brain.chooseColor()).toBe('green');

    // Reinforcing red at 50/50 records the reinforcement but keeps green at 0.50 / red at 0.50
    const afterRed = brain.reinforce('red');
    expect(afterRed).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
      greenReinforcements: 0,
      redReinforcements: 1,
      lastReinforced: 'red',
    });
    expect(brain.chooseColor()).toBe('green');

    // Penalizing a missed green at 50/50 also keeps green at 0.50 / red at 0.50
    const afterMiss = brain.penalizeMissedGreen();
    expect(afterMiss).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
      greenReinforcements: 0,
      redReinforcements: 1,
      lastReinforced: 'red',
    });
  });

  it('pulls trained green probability back down toward 50% on red hits and clamps at 50/50', () => {
    const brain = new CubeBrain({ random: () => 0.62 });

    // Train green above 50%: 0.50 -> 0.58 -> 0.66
    brain.reinforce('green');
    brain.reinforce('green');
    expect(brain.getGreenProbability()).toBe(0.66);
    expect(brain.chooseColor()).toBe('green');

    // Reinforcing red lowers green probability from 0.66 -> 0.58 (red 0.34 -> 0.42)
    const afterFirstRed = brain.reinforce('red');
    expect(afterFirstRed).toEqual({
      greenProbability: 0.58,
      redProbability: 0.42,
      greenReinforcements: 2,
      redReinforcements: 1,
      lastReinforced: 'red',
    });
    // Now RNG 0.62 >= 0.58 selects red
    expect(brain.chooseColor()).toBe('red');

    // Additional red reinforcements pull green back to 0.50 and clamp there (red capped at 50%)
    brain.reinforce('red');
    expect(brain.getGreenProbability()).toBe(0.5);
    expect(brain.getRedProbability()).toBe(0.5);

    brain.reinforce('red');
    expect(brain.getGreenProbability()).toBe(0.5);
    expect(brain.getRedProbability()).toBe(0.5);
  });

  it('clamps probabilities within [0.5, 0.9] for green ([0.1, 0.5] for red)', () => {
    let rngValue = 0.95;
    const brain = new CubeBrain({ random: () => rngValue });

    for (let i = 0; i < 20; i += 1) {
      brain.reinforce('green');
    }
    expect(brain.getGreenProbability()).toBe(DEFAULT_MAX_GREEN_PROBABILITY);
    expect(brain.getRedProbability()).toBeCloseTo(
      1 - DEFAULT_MAX_GREEN_PROBABILITY,
      6,
    );
    // Exploration floor still allows red when RNG >= 0.9
    rngValue = 0.95;
    expect(brain.chooseColor()).toBe('red');

    for (let i = 0; i < 40; i += 1) {
      brain.reinforce('red');
    }
    expect(brain.getGreenProbability()).toBe(DEFAULT_MIN_GREEN_PROBABILITY);
    expect(brain.getGreenProbability()).toBe(0.5);
    expect(brain.getRedProbability()).toBe(0.5);
    // At 50/50 floor, RNG < 0.5 selects green and RNG >= 0.5 selects red
    rngValue = 0.45;
    expect(brain.chooseColor()).toBe('green');
    rngValue = 0.55;
    expect(brain.chooseColor()).toBe('red');
  });

  it('supports retraining from a strong green preference back down to 50/50 without exceeding 50% red', () => {
    const brain = new CubeBrain({
      reinforcementStep: 0.1,
      minGreenProbability: 0.5,
      maxGreenProbability: 0.9,
      random: () => 0.55,
    });

    // Train strongly toward green (0.5 -> 0.9)
    for (let i = 0; i < 4; i += 1) {
      brain.reinforce('green');
    }
    expect(brain.getGreenProbability()).toBe(0.9);
    expect(brain.chooseColor()).toBe('green');

    // Retrain toward red (0.9 -> 0.5 over 5 red hits, clamped at 0.5)
    for (let i = 0; i < 5; i += 1) {
      brain.reinforce('red');
    }
    expect(brain.getGreenProbability()).toBe(0.5);
    expect(brain.getRedProbability()).toBe(0.5);
    expect(brain.chooseColor()).toBe('red');
    expect(brain.getState()).toMatchObject({
      greenReinforcements: 4,
      redReinforcements: 5,
      lastReinforced: 'red',
    });
  });

  it('resets learned probability and reinforcement history back to initial state', () => {
    const brain = new CubeBrain();
    brain.reinforce('green');
    brain.reinforce('green');
    expect(brain.getGreenProbability()).toBeGreaterThan(0.5);

    brain.reset();
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
      greenReinforcements: 0,
      redReinforcements: 0,
      lastReinforced: null,
    });
  });

  it('lowers trained green probability by the smaller miss step on missed green beats and clamps at 50%', () => {
    const brain = new CubeBrain();
    expect(brain.greenMissStep).toBe(DEFAULT_GREEN_MISS_STEP);
    expect(brain.greenMissStep).toBeLessThan(brain.reinforcementStep);

    // Train green above 50% (0.50 -> 0.58)
    brain.reinforce('green');
    expect(brain.getGreenProbability()).toBe(0.58);

    // A missed green beat reduces green probability from 0.58 -> 0.54 without counting as a red reinforcement
    const afterMiss = brain.penalizeMissedGreen();
    expect(afterMiss).toEqual({
      greenProbability: 0.54,
      redProbability: 0.46,
      greenReinforcements: 1,
      redReinforcements: 0,
      lastReinforced: 'green',
    });

    // Repeated misses clamp at DEFAULT_MIN_GREEN_PROBABILITY (0.5) so red never exceeds 50%
    for (let i = 0; i < 30; i += 1) {
      brain.penalizeMissedGreen();
    }
    expect(brain.getGreenProbability()).toBe(DEFAULT_MIN_GREEN_PROBABILITY);
    expect(brain.getGreenProbability()).toBe(0.5);
    expect(brain.getRedProbability()).toBe(0.5);
  });

  it('defaults greenMissStep to half of a custom reinforcementStep and supports explicit overrides', () => {
    const halfDefaultBrain = new CubeBrain({ reinforcementStep: 0.1 });
    expect(halfDefaultBrain.greenMissStep).toBe(0.05);

    const customMissBrain = new CubeBrain({
      initialGreenProbability: 0.6,
      reinforcementStep: 0.1,
      greenMissStep: 0.02,
    });
    expect(customMissBrain.greenMissStep).toBe(0.02);
    customMissBrain.penalizeMissedGreen();
    expect(customMissBrain.getGreenProbability()).toBe(0.58);
  });

  it('sanitizes invalid or inverted custom options safely and enforces the 50% minimum green floor', () => {
    const invertedBrain = new CubeBrain({
      minGreenProbability: 0.85,
      maxGreenProbability: 0.15,
      initialGreenProbability: Number.NaN,
      reinforcementStep: -1,
      greenMissStep: -0.5,
    });

    expect(invertedBrain.minGreenProbability).toBe(
      MIN_ALLOWED_GREEN_PROBABILITY,
    );
    expect(invertedBrain.maxGreenProbability).toBe(0.85);
    expect(invertedBrain.initialGreenProbability).toBe(0.5);
    expect(invertedBrain.reinforcementStep).toBe(DEFAULT_REINFORCEMENT_STEP);
    expect(invertedBrain.greenMissStep).toBe(DEFAULT_GREEN_MISS_STEP);

    const lowFloorBrain = new CubeBrain({
      minGreenProbability: 0.1,
      maxGreenProbability: 0.3,
      initialGreenProbability: 0.2,
    });

    expect(lowFloorBrain.minGreenProbability).toBe(
      MIN_ALLOWED_GREEN_PROBABILITY,
    );
    expect(lowFloorBrain.maxGreenProbability).toBe(
      MIN_ALLOWED_GREEN_PROBABILITY,
    );
    expect(lowFloorBrain.initialGreenProbability).toBe(
      MIN_ALLOWED_GREEN_PROBABILITY,
    );
    expect(lowFloorBrain.getGreenProbability()).toBe(0.5);
    expect(lowFloorBrain.getRedProbability()).toBe(0.5);
  });
});
