import { describe, expect, it } from 'vitest';
import {
  CubeBrain,
  DEFAULT_GREEN_MISS_STEP,
  DEFAULT_INITIAL_GREEN_PROBABILITY,
  DEFAULT_MAX_GREEN_PROBABILITY,
  DEFAULT_MIN_GREEN_PROBABILITY,
  DEFAULT_REINFORCEMENT_STEP,
} from '../rhythm/cubeBrain';

describe('CubeBrain', () => {
  it('starts neutral at 50/50 green vs. red with zero reinforcements', () => {
    const brain = new CubeBrain();

    expect(brain.getGreenProbability()).toBe(DEFAULT_INITIAL_GREEN_PROBABILITY);
    expect(brain.getRedProbability()).toBe(0.5);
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

  it('reinforces red on red hits and increases red selection likelihood', () => {
    const brain = new CubeBrain({ random: () => 0.45 });

    // At 50% green, RNG 0.45 selects green
    expect(brain.chooseColor()).toBe('green');

    // Reinforcing red lowers green probability from 0.50 -> 0.42
    const state = brain.reinforce('red');
    expect(state).toEqual({
      greenProbability: 0.5 - DEFAULT_REINFORCEMENT_STEP,
      redProbability: 0.5 + DEFAULT_REINFORCEMENT_STEP,
      greenReinforcements: 0,
      redReinforcements: 1,
      lastReinforced: 'red',
    });

    // Now RNG 0.45 >= 0.42 selects red
    expect(brain.chooseColor()).toBe('red');
  });

  it('clamps probabilities within exploration bounds [0.1, 0.9] and never locks at 0% or 100%', () => {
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
    expect(brain.getRedProbability()).toBeCloseTo(
      1 - DEFAULT_MIN_GREEN_PROBABILITY,
      6,
    );
    // Exploration floor still allows green when RNG < 0.1
    rngValue = 0.05;
    expect(brain.chooseColor()).toBe('green');
  });

  it('supports retraining from a strong green preference back toward red', () => {
    const brain = new CubeBrain({
      reinforcementStep: 0.1,
      minGreenProbability: 0.1,
      maxGreenProbability: 0.9,
      random: () => 0.45,
    });

    // Train strongly toward green (0.5 -> 0.9)
    for (let i = 0; i < 4; i += 1) {
      brain.reinforce('green');
    }
    expect(brain.getGreenProbability()).toBe(0.9);
    expect(brain.chooseColor()).toBe('green');

    // Retrain toward red (0.9 -> 0.4 over 5 red hits)
    for (let i = 0; i < 5; i += 1) {
      brain.reinforce('red');
    }
    expect(brain.getGreenProbability()).toBe(0.4);
    expect(brain.getRedProbability()).toBe(0.6);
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

  it('lowers green probability by the smaller miss step on missed green beats and respects the lower bound', () => {
    const brain = new CubeBrain();
    expect(brain.greenMissStep).toBe(DEFAULT_GREEN_MISS_STEP);
    expect(brain.greenMissStep).toBeLessThan(brain.reinforcementStep);

    // A missed green beat reduces green probability from 0.50 -> 0.46 without counting as a red reinforcement
    const afterMiss = brain.penalizeMissedGreen();
    expect(afterMiss).toEqual({
      greenProbability: 0.5 - DEFAULT_GREEN_MISS_STEP,
      redProbability: 0.5 + DEFAULT_GREEN_MISS_STEP,
      greenReinforcements: 0,
      redReinforcements: 0,
      lastReinforced: null,
    });

    // Repeated misses still clamp at minGreenProbability (0.1)
    for (let i = 0; i < 30; i += 1) {
      brain.penalizeMissedGreen();
    }
    expect(brain.getGreenProbability()).toBe(DEFAULT_MIN_GREEN_PROBABILITY);
    expect(brain.getRedProbability()).toBeCloseTo(
      1 - DEFAULT_MIN_GREEN_PROBABILITY,
      6,
    );
  });

  it('defaults greenMissStep to half of a custom reinforcementStep and supports explicit overrides', () => {
    const halfDefaultBrain = new CubeBrain({ reinforcementStep: 0.1 });
    expect(halfDefaultBrain.greenMissStep).toBe(0.05);

    const customMissBrain = new CubeBrain({
      reinforcementStep: 0.1,
      greenMissStep: 0.02,
    });
    expect(customMissBrain.greenMissStep).toBe(0.02);
    customMissBrain.penalizeMissedGreen();
    expect(customMissBrain.getGreenProbability()).toBe(0.48);
  });

  it('sanitizes invalid or inverted custom options safely', () => {
    const brain = new CubeBrain({
      minGreenProbability: 0.85,
      maxGreenProbability: 0.15,
      initialGreenProbability: Number.NaN,
      reinforcementStep: -1,
      greenMissStep: -0.5,
    });

    expect(brain.minGreenProbability).toBe(0.15);
    expect(brain.maxGreenProbability).toBe(0.85);
    expect(brain.initialGreenProbability).toBe(0.5);
    expect(brain.reinforcementStep).toBe(DEFAULT_REINFORCEMENT_STEP);
    expect(brain.greenMissStep).toBe(DEFAULT_GREEN_MISS_STEP);
  });
});
