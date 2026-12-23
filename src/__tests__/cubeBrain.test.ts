import { describe, expect, it } from 'vitest';
import {
  CubeBrain,
  DEFAULT_INITIAL_GREEN_PROBABILITY,
  DEFAULT_REINFORCEMENT_STEP,
  MAX_GREEN_PROBABILITY,
  MIN_GREEN_PROBABILITY,
} from '../rhythm/cubeBrain';

describe('CubeBrain', () => {
  it('starts neutral at 50/50 green vs. red', () => {
    const brain = new CubeBrain();

    expect(brain.getGreenProbability()).toBe(DEFAULT_INITIAL_GREEN_PROBABILITY);
    expect(brain.getRedProbability()).toBe(0.5);
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
    });
  });

  it('reinforces green on green hits and increases green selection likelihood', () => {
    const brain = new CubeBrain({ random: () => 0.55 });

    // At 50% green, RNG 0.55 selects red
    expect(brain.chooseColor()).toBe('red');

    // Reinforcing green increases probability from 0.50 -> 0.58
    brain.reinforce('green');
    expect(brain.getState()).toEqual({
      greenProbability: 0.5 + DEFAULT_REINFORCEMENT_STEP,
      redProbability: 0.5 - DEFAULT_REINFORCEMENT_STEP,
    });

    // Now RNG 0.55 < 0.58 selects green
    expect(brain.chooseColor()).toBe('green');
  });

  it('never pushes red above 50% when starting at 50/50 under red reinforcement or missed green', () => {
    const brain = new CubeBrain({ random: () => 0.45 });

    // At 50% green, RNG 0.45 selects green
    expect(brain.chooseColor()).toBe('green');

    // Reinforcing red at 50/50 keeps green at 0.50 / red at 0.50
    brain.reinforce('red');
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
    });
    expect(brain.chooseColor()).toBe('green');

    // Penalizing a missed green at 50/50 also keeps green at 0.50 / red at 0.50
    brain.penalizeMissedGreen();
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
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
    brain.reinforce('red');
    expect(brain.getState()).toEqual({
      greenProbability: 0.58,
      redProbability: 0.42,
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
    expect(brain.getGreenProbability()).toBe(MAX_GREEN_PROBABILITY);
    expect(brain.getRedProbability()).toBeCloseTo(1 - MAX_GREEN_PROBABILITY, 6);
    // Exploration floor still allows red when RNG >= 0.9
    rngValue = 0.95;
    expect(brain.chooseColor()).toBe('red');

    for (let i = 0; i < 40; i += 1) {
      brain.reinforce('red');
    }
    expect(brain.getGreenProbability()).toBe(MIN_GREEN_PROBABILITY);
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
  });

  it('resets learned probability back to initial state', () => {
    const brain = new CubeBrain();
    brain.reinforce('green');
    brain.reinforce('green');
    expect(brain.getGreenProbability()).toBeGreaterThan(0.5);

    brain.reset();
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
    });
  });

  it('lowers trained green probability by the smaller miss step on missed green beats and clamps at 50%', () => {
    const brain = new CubeBrain();
    expect(brain.greenMissStep).toBe(DEFAULT_REINFORCEMENT_STEP / 2);
    expect(brain.greenMissStep).toBeLessThan(brain.reinforcementStep);

    // Train green above 50% (0.50 -> 0.58)
    brain.reinforce('green');
    expect(brain.getGreenProbability()).toBe(0.58);

    // A missed green beat reduces green probability from 0.58 -> 0.54
    brain.penalizeMissedGreen();
    expect(brain.getState()).toEqual({
      greenProbability: 0.54,
      redProbability: 0.46,
    });

    // Repeated misses clamp at MIN_GREEN_PROBABILITY (0.5) so red never exceeds 50%
    for (let i = 0; i < 30; i += 1) {
      brain.penalizeMissedGreen();
    }
    expect(brain.getGreenProbability()).toBe(MIN_GREEN_PROBABILITY);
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
});
