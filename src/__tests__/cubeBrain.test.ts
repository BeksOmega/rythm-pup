import { describe, expect, it } from 'vitest';
import {
  CubeBrain,
  DEFAULT_GREEN_MISS_STEP,
  DEFAULT_GREEN_REINFORCEMENT_STEP,
  DEFAULT_INITIAL_GREEN_PROBABILITY,
  DEFAULT_RED_REINFORCEMENT_STEP,
  MAX_GREEN_PROBABILITY,
  MIN_GREEN_PROBABILITY,
} from '../rhythm/cubeBrain';

describe('CubeBrain', () => {
  it('starts neutral at 50/50 green vs. red with +6% green, -18% red, and -4% missed green steps', () => {
    const brain = new CubeBrain();

    expect(brain.getState()).toEqual({
      greenProbability: DEFAULT_INITIAL_GREEN_PROBABILITY,
      redProbability: 0.5,
    });
    expect(brain.greenReinforcementStep).toBe(0.06);
    expect(brain.redReinforcementStep).toBe(0.18);
    expect(brain.greenMissStep).toBe(0.04);
  });

  it('reinforces green by +6% on green hits and increases green selection likelihood', () => {
    const brain = new CubeBrain({ random: () => 0.55 });

    // At 50% green, RNG 0.55 selects red
    expect(brain.chooseColor()).toBe('red');

    // Reinforcing green increases probability from 0.50 -> 0.56
    brain.reinforce('green');
    expect(brain.getState()).toEqual({
      greenProbability: 0.5 + DEFAULT_GREEN_REINFORCEMENT_STEP,
      redProbability: 0.5 - DEFAULT_GREEN_REINFORCEMENT_STEP,
    });

    // Now RNG 0.55 < 0.56 selects green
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

  it('pulls trained green probability back down by -18% on red hits and clamps at 50/50', () => {
    const brain = new CubeBrain({ random: () => 0.75 });

    // Train green to 90% cap: 0.50 -> 0.56 -> ... -> 0.90
    for (let i = 0; i < 7; i += 1) {
      brain.reinforce('green');
    }
    expect(brain.getState()).toEqual({
      greenProbability: 0.9,
      redProbability: 0.1,
    });
    expect(brain.chooseColor()).toBe('green');

    // Reinforcing red drops green probability by -18%: 0.90 -> 0.72 (red 0.10 -> 0.28)
    brain.reinforce('red');
    expect(brain.getState()).toEqual({
      greenProbability: 0.9 - DEFAULT_RED_REINFORCEMENT_STEP,
      redProbability: 0.28,
    });
    // Now RNG 0.75 >= 0.72 selects red
    expect(brain.chooseColor()).toBe('red');

    // Another red hit drops green probability 0.72 -> 0.54 (red 0.46)
    brain.reinforce('red');
    expect(brain.getState()).toEqual({
      greenProbability: 0.54,
      redProbability: 0.46,
    });

    // Additional red reinforcements pull green back to 0.50 and clamp there (red capped at 50%)
    brain.reinforce('red');
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
    });

    brain.reinforce('red');
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
    });
  });

  it('clamps probabilities within [0.5, 0.9] for green ([0.1, 0.5] for red)', () => {
    let rngValue = 0.95;
    const brain = new CubeBrain({ random: () => rngValue });

    for (let i = 0; i < 20; i += 1) {
      brain.reinforce('green');
    }
    const maxState = brain.getState();
    expect(maxState.greenProbability).toBe(MAX_GREEN_PROBABILITY);
    expect(maxState.redProbability).toBeCloseTo(1 - MAX_GREEN_PROBABILITY, 6);
    // Exploration floor still allows red when RNG >= 0.9
    rngValue = 0.95;
    expect(brain.chooseColor()).toBe('red');

    for (let i = 0; i < 40; i += 1) {
      brain.reinforce('red');
    }
    expect(brain.getState()).toEqual({
      greenProbability: MIN_GREEN_PROBABILITY,
      redProbability: 0.5,
    });
    // At 50/50 floor, RNG < 0.5 selects green and RNG >= 0.5 selects red
    rngValue = 0.45;
    expect(brain.chooseColor()).toBe('green');
    rngValue = 0.55;
    expect(brain.chooseColor()).toBe('red');
  });

  it('resets learned probability back to initial state', () => {
    const brain = new CubeBrain();
    brain.reinforce('green');
    brain.reinforce('green');
    expect(brain.getState().greenProbability).toBeGreaterThan(0.5);

    brain.reset();
    expect(brain.getState()).toEqual({
      greenProbability: 0.5,
      redProbability: 0.5,
    });
  });

  it('lowers trained green probability by -4% on missed green beats and clamps at 50%', () => {
    const brain = new CubeBrain();
    expect(brain.greenMissStep).toBe(DEFAULT_GREEN_MISS_STEP);
    expect(brain.greenMissStep).toBeLessThan(brain.greenReinforcementStep);

    // Train green above 50% (0.50 -> 0.56)
    brain.reinforce('green');
    expect(brain.getState().greenProbability).toBe(0.56);

    // A missed green beat reduces green probability from 0.56 -> 0.52
    brain.penalizeMissedGreen();
    expect(brain.getState()).toEqual({
      greenProbability: 0.52,
      redProbability: 0.48,
    });

    // Repeated misses clamp at MIN_GREEN_PROBABILITY (0.5) so red never exceeds 50%
    for (let i = 0; i < 30; i += 1) {
      brain.penalizeMissedGreen();
    }
    expect(brain.getState()).toEqual({
      greenProbability: MIN_GREEN_PROBABILITY,
      redProbability: 0.5,
    });
  });

  it('supports explicit step overrides and legacy symmetric reinforcementStep fallback', () => {
    const customAsymmetricBrain = new CubeBrain({
      initialGreenProbability: 0.7,
      greenReinforcementStep: 0.05,
      redReinforcementStep: 0.15,
      greenMissStep: 0.02,
    });
    expect(customAsymmetricBrain.greenReinforcementStep).toBe(0.05);
    expect(customAsymmetricBrain.redReinforcementStep).toBe(0.15);
    expect(customAsymmetricBrain.greenMissStep).toBe(0.02);

    customAsymmetricBrain.reinforce('green');
    expect(customAsymmetricBrain.getState().greenProbability).toBe(0.75);
    customAsymmetricBrain.reinforce('red');
    expect(customAsymmetricBrain.getState().greenProbability).toBe(0.6);
    customAsymmetricBrain.penalizeMissedGreen();
    expect(customAsymmetricBrain.getState().greenProbability).toBe(0.58);

    const legacySymmetricBrain = new CubeBrain({ reinforcementStep: 0.1 });
    expect(legacySymmetricBrain.greenReinforcementStep).toBe(0.1);
    expect(legacySymmetricBrain.redReinforcementStep).toBe(0.1);
    expect(legacySymmetricBrain.greenMissStep).toBe(0.05);
  });
});
