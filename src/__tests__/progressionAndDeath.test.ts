import { describe, expect, it } from 'vitest';
import { MAX_BPM, MIN_BPM } from '../rhythm/beatClock';
import { RhythmGameEngine } from '../rhythm/gameEngine';
import { StreakTracker } from '../rhythm/streakTracker';
import {
  DEFAULT_GAME_TUNING,
  MAX_TRIGGER_UNLOCK_THRESHOLD_PCT,
  MIN_TRIGGER_UNLOCK_THRESHOLD_PCT,
  sanitizeGameTuning,
} from '../rhythm/tuning';
import { createSequenceRandom } from './helpers';

describe('sanitizeGameTuning', () => {
  it('returns default tuning when called with no overrides', () => {
    expect(sanitizeGameTuning()).toEqual(DEFAULT_GAME_TUNING);
  });

  it('clamps out-of-range values and enforces cross-field invariants', () => {
    const sanitized = sanitizeGameTuning({
      startingBpm: 170,
      maxBpm: 120, // below startingBpm -> raised to startingBpm
      bpmIncreaseAmount: 999,
      bpmIncreaseInterval: 1,
      maxStreak: 20,
      deathThreshold: 25, // >= maxStreak -> clamped to maxStreak - 1
      startingStreak: 5, // <= deathThreshold -> raised to deathThreshold + 1 (maxStreak)
      greenHitGain: -10,
      redHitPenalty: 999,
      triggerUnlockThresholdPct: 99,
    });

    expect(sanitized.startingBpm).toBe(170);
    expect(sanitized.maxBpm).toBe(170);
    expect(sanitized.bpmIncreaseAmount).toBe(30);
    expect(sanitized.bpmIncreaseInterval).toBe(2);
    expect(sanitized.maxStreak).toBe(20);
    expect(sanitized.deathThreshold).toBe(19);
    expect(sanitized.startingStreak).toBe(20);
    expect(sanitized.greenHitGain).toBe(0);
    expect(sanitized.redHitPenalty).toBe(50);
    expect(sanitized.triggerUnlockThresholdPct).toBe(
      MAX_TRIGGER_UNLOCK_THRESHOLD_PCT,
    );

    const lowBpm = sanitizeGameTuning({
      startingBpm: 10,
      maxBpm: 999,
      triggerUnlockThresholdPct: 20,
    });
    expect(lowBpm.startingBpm).toBe(MIN_BPM);
    expect(lowBpm.maxBpm).toBe(MAX_BPM);
    expect(lowBpm.triggerUnlockThresholdPct).toBe(
      MIN_TRIGGER_UNLOCK_THRESHOLD_PCT,
    );
  });

  it('re-clamps inherited startingStreak and deathThreshold when only maxStreak is lowered', () => {
    const loweredDefault = sanitizeGameTuning({ maxStreak: 20 });
    expect(loweredDefault.maxStreak).toBe(20);
    expect(loweredDefault.deathThreshold).toBe(0);
    expect(loweredDefault.startingStreak).toBe(20);

    const loweredBelowThreshold = sanitizeGameTuning({
      maxStreak: 10,
      deathThreshold: 15,
      startingStreak: 30,
    });
    expect(loweredBelowThreshold.maxStreak).toBe(10);
    expect(loweredBelowThreshold.deathThreshold).toBe(9);
    expect(loweredBelowThreshold.startingStreak).toBe(10);

    const engine = new RhythmGameEngine();
    const updated = engine.updateTuning({ maxStreak: 20 });
    expect(updated.startingStreak).toBe(20);
    expect(engine.getStreakState().value).toBe(20);
  });

  it('preserves requested startingStreak and maxBpm when temporarily clamped and restored', () => {
    const engine = new RhythmGameEngine();

    // Lowering maxStreak temporarily clamps startingStreak to 10, then restoring restores 50
    const lowered = engine.updateTuning({ maxStreak: 10 });
    expect(lowered.maxStreak).toBe(10);
    expect(lowered.startingStreak).toBe(10);

    const restored = engine.updateTuning({ maxStreak: 100 });
    expect(restored.maxStreak).toBe(100);
    expect(restored.startingStreak).toBe(50);
    expect(engine.getStreakState().value).toBe(50);

    // Raising idle BPM above maxBpm temporarily raises maxBpm to 180, then lowering restores 160
    engine.setBpm(180, 0);
    expect(engine.getTuning().startingBpm).toBe(180);
    expect(engine.getTuning().maxBpm).toBe(180);

    engine.setBpm(80, 0);
    expect(engine.getTuning().startingBpm).toBe(80);
    expect(engine.getTuning().maxBpm).toBe(160);
  });
});

describe('StreakTracker', () => {
  it('tracks gains, penalties, clamping, combo, and death threshold', () => {
    const tracker = new StreakTracker({
      startingStreak: 20,
      maxStreak: 30,
      deathThreshold: 5,
      greenHitGain: 6,
      redAvoidGain: 3,
      missedGreenPenalty: 10,
      redHitPenalty: 15,
      offBeatPenalty: 8,
    });

    expect(tracker.getState()).toMatchObject({
      value: 20,
      max: 30,
      deathThreshold: 5,
      combo: 0,
      bestCombo: 0,
      isDead: false,
    });

    // Two green hits -> +6 (26), then +4 clamped at 30
    const hit1 = tracker.recordGreenHit();
    expect(hit1.delta).toBe(6);
    expect(hit1.state).toMatchObject({
      value: 26,
      combo: 1,
      bestCombo: 1,
    });

    const hit2 = tracker.recordGreenHit();
    expect(hit2.delta).toBe(4);
    expect(hit2.state).toMatchObject({
      value: 30,
      combo: 2,
      bestCombo: 2,
      normalized: 1,
    });

    // Red hit -> -15 (15), resets combo while preserving bestCombo
    const redHit = tracker.recordRedHit();
    expect(redHit.delta).toBe(-15);
    expect(redHit.state).toMatchObject({
      value: 15,
      combo: 0,
      bestCombo: 2,
      isDead: false,
    });

    // Red avoid -> +3 (18)
    const redAvoid = tracker.recordRedAvoid();
    expect(redAvoid.delta).toBe(3);
    expect(redAvoid.state.value).toBe(18);

    // Off-beat -> -8 (10)
    const offBeat = tracker.recordOffBeat();
    expect(offBeat.delta).toBe(-8);
    expect(offBeat.state).toMatchObject({ value: 10, isDead: false });

    // Missed green -> -10 clamped at deathThreshold 5 -> dead!
    const miss = tracker.recordMissedGreen();
    expect(miss.delta).toBe(-5);
    expect(miss.state).toMatchObject({
      value: 5,
      normalized: 0,
      isDead: true,
    });

    // Reset restores clean starting state
    tracker.reset();
    expect(tracker.getState()).toMatchObject({
      value: 20,
      combo: 0,
      bestCombo: 0,
      isDead: false,
    });
  });
});

describe('RhythmGameEngine progressive BPM ramp-up', () => {
  it('ramps up BPM every N beats up to maxBpm while preserving beat phase continuity', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.9, // always red so no missed-green death during idle survival
      tuning: {
        autoSpeedUpEnabled: true,
        startingBpm: 120, // 0.5s per beat
        bpmIncreaseAmount: 10,
        bpmIncreaseInterval: 4,
        bpmIncreaseUnit: 'beats',
        maxBpm: 135,
      },
    });

    engine.start(0);
    expect(engine.getBpm()).toBe(120);

    // At t = 1.5s -> beat 3.0 (< 4 beats): no speed-up yet
    const tickBefore = engine.update(1.5);
    expect(tickBefore.bpmChanged).toBe(false);
    expect(tickBefore.currentBpm).toBe(120);

    // At t = 2.0s -> beat 4.0: first speed-up 120 -> 130 BPM
    const beatBeforeChange = engine.clock.getBeatPosition(2.0);
    const tick1 = engine.update(2.0);
    expect(tick1.bpmChanged).toBe(true);
    expect(tick1.currentBpm).toBe(130);
    // Phase continuity at the exact instant of BPM change
    expect(engine.clock.getBeatPosition(2.0)).toBeCloseTo(beatBeforeChange, 6);

    // Next 4 beats at 130 BPM take 4 * (60 / 130) seconds -> beat 8.0
    const timeAtBeat8 = 2.0 + 4 * (60 / 130);
    const tick2 = engine.update(timeAtBeat8);
    expect(tick2.bpmChanged).toBe(true);
    expect(tick2.currentBpm).toBe(135); // capped at maxBpm

    // Further beats stay capped at maxBpm
    const timeAtBeat12 = timeAtBeat8 + 4 * (60 / 135);
    const tick3 = engine.update(timeAtBeat12);
    expect(tick3.bpmChanged).toBe(false);
    expect(tick3.currentBpm).toBe(135);
    expect(tick3.stats.peakBpm).toBe(135);
  });

  it('ramps up BPM every N seconds when bpmIncreaseUnit is seconds', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.9, // always red
      tuning: {
        autoSpeedUpEnabled: true,
        startingBpm: 80,
        bpmIncreaseAmount: 10,
        bpmIncreaseInterval: 5,
        bpmIncreaseUnit: 'seconds',
        maxBpm: 100,
      },
    });

    engine.start(10.0);
    expect(engine.update(14.9).bpmChanged).toBe(false);
    expect(engine.getBpm()).toBe(80);

    const step1 = engine.update(15.0);
    expect(step1.bpmChanged).toBe(true);
    expect(step1.currentBpm).toBe(90);

    const step2 = engine.update(20.0);
    expect(step2.bpmChanged).toBe(true);
    expect(step2.currentBpm).toBe(100);

    const step3 = engine.update(25.0);
    expect(step3.bpmChanged).toBe(false);
    expect(step3.currentBpm).toBe(100);
  });

  it('does not ramp BPM when autoSpeedUpEnabled is false', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.9,
      tuning: {
        autoSpeedUpEnabled: false,
        startingBpm: 90,
        bpmIncreaseAmount: 10,
        bpmIncreaseInterval: 2,
        bpmIncreaseUnit: 'beats',
        maxBpm: 180,
      },
    });

    engine.start(0);
    const tick = engine.update(10);
    expect(tick.bpmChanged).toBe(false);
    expect(engine.getBpm()).toBe(90);
  });

  it('resets BPM back to startingBpm when restarting a run', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.9,
      tuning: {
        autoSpeedUpEnabled: true,
        startingBpm: 85,
        bpmIncreaseAmount: 15,
        bpmIncreaseInterval: 4,
        bpmIncreaseUnit: 'beats',
        maxBpm: 160,
      },
    });

    engine.start(0);
    // Advance past beat 4 at 85 BPM (4 * 60/85 ≈ 2.824s)
    engine.update(3.0);
    expect(engine.getBpm()).toBe(100);

    // Restarting resets BPM to startingBpm
    engine.start(10.0);
    expect(engine.getBpm()).toBe(85);
    expect(engine.getRunStats(10.0).peakBpm).toBe(85);
  });
});

describe('RhythmGameEngine streak, death, and restart', () => {
  it('rewards green hits and avoided red beats at most once per red cycle', () => {
    const engine = new RhythmGameEngine({
      random: createSequenceRandom([0.0, 0.1, 0.3, 0.9]), // cycle 0 tree/sniff (green), cycle 1 other_dog/bark (red)
      tuning: {
        startingBpm: 120,
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: false,
        startingStreak: 50,
        maxStreak: 100,
        greenHitGain: 7,
        redAvoidGain: 4,
      },
    });

    engine.start(0);

    // Cycle 0 (green) hit at beat 1 (t = 0.5s)
    const hit = engine.judgePress(0.5);
    expect(hit.outcome).toBe('hit');
    expect(hit.streakDelta).toBe(7);
    expect(hit.streak.value).toBe(57);
    expect(hit.streak.combo).toBe(1);

    // Cycle 1 (red) appears at beat 2 (t = 1.0s), lands at beat 3 (t = 1.5s)
    engine.update(1.25);
    // Still inside window at +100ms -> not yet awarded
    expect(engine.update(1.6).avoidedRedBeat).toBeNull();

    // Past +120ms window at t = 1.65s -> avoided red awarded once
    const avoided = engine.update(1.65);
    expect(avoided.avoidedRedBeat).toBe(3);
    expect(avoided.avoidedTrigger).toBe('other_dog');
    expect(avoided.avoidedBehavior).toBe('bark');
    expect(avoided.avoidedRedDelta).toBe(4);
    expect(avoided.streak.value).toBe(61);

    // Subsequent frame does not double-award
    const nextTick = engine.update(1.75);
    expect(nextTick.avoidedRedBeat).toBeNull();
    expect(nextTick.streak.value).toBe(61);
  });

  it('triggers death on missed green beat when streak hits deathThreshold and stops engine', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.1, // always green
      tuning: {
        startingBpm: 120,
        autoSpeedUpEnabled: false,
        startingStreak: 20,
        maxStreak: 100,
        deathThreshold: 0,
        missedGreenPenalty: 10,
      },
    });

    engine.start(0);
    engine.update(0.25); // cycle 0 green
    const miss1 = engine.update(0.65); // missed beat 1 -> 20 - 10 = 10
    expect(miss1.missedGreenBeat).toBe(1);
    expect(miss1.streak.value).toBe(10);
    expect(miss1.justDied).toBe(false);
    expect(engine.getStatus()).toBe('running');

    engine.update(1.25); // cycle 1 green
    const miss2 = engine.update(1.65); // missed beat 3 -> 10 - 10 = 0 -> dead!
    expect(miss2.missedGreenBeat).toBe(3);
    expect(miss2.streak.value).toBe(0);
    expect(miss2.justDied).toBe(true);
    expect(engine.getStatus()).toBe('dead');
    expect(miss2.stats.deathReason).toBe('missed-green');
    expect(engine.isRunning()).toBe(false);
  });

  it('triggers death on red hit or off-beat press and cleanly resets on restart', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.9, // always red
      tuning: {
        startingBpm: 120,
        autoSpeedUpEnabled: true,
        bpmIncreaseAmount: 10,
        bpmIncreaseInterval: 2,
        bpmIncreaseUnit: 'beats',
        maxBpm: 150,
        startingStreak: 15,
        maxStreak: 100,
        deathThreshold: 5,
        redHitPenalty: 12,
        offBeatPenalty: 10,
      },
    });

    engine.start(0);
    // Hit red at beat 1 (t = 0.5s): 15 - 12 -> clamped to deathThreshold 5 -> dead
    const redResult = engine.judgePress(0.5);
    expect(redResult.outcome).toBe('wrong-color');
    expect(redResult.justDied).toBe(true);
    expect(engine.getStatus()).toBe('dead');
    expect(engine.getRunStats().deathReason).toBe('wrong-color');
    expect(engine.isRunning()).toBe(false);

    // Restart cleanly resets status, streak, BPM, score, and deathReason
    engine.start(5.0);
    expect(engine.getStatus()).toBe('running');
    expect(engine.isRunning()).toBe(true);
    expect(engine.getBpm()).toBe(120);
    expect(engine.getStreakState()).toMatchObject({
      value: 15,
      isDead: false,
      combo: 0,
    });
    expect(engine.getRunStats(5.0).deathReason).toBeNull();

    // Trigger death via off-beat press (too-early at beat 1: 5.5 - 0.2 = 5.3s)
    // 15 - 10 = 5 <= deathThreshold 5 -> dead
    const offBeatResult = engine.judgePress(5.3);
    expect(offBeatResult.outcome).toBe('too-early');
    expect(offBeatResult.justDied).toBe(true);
    expect(engine.getStatus()).toBe('dead');
    expect(engine.getRunStats().deathReason).toBe('off-beat');
  });

  it('resets clock BPM back to startingBpm when stopped mid-run', () => {
    const engine = new RhythmGameEngine({
      tuning: {
        startingBpm: 80,
        autoSpeedUpEnabled: true,
        bpmIncreaseAmount: 10,
        bpmIncreaseInterval: 2,
        bpmIncreaseUnit: 'beats',
        maxBpm: 160,
      },
    });

    engine.start(0);
    // At 80 BPM, 2 beats = 1.5s -> ramps to 90 BPM
    const tick = engine.update(1.5);
    expect(tick.bpmChanged).toBe(true);
    expect(engine.getBpm()).toBe(90);

    // Stopping resets the clock back to startingBpm so idle HUD matches next start()
    engine.stop();
    expect(engine.getStatus()).toBe('idle');
    expect(engine.getBpm()).toBe(80);
  });
});

describe('Behavior step spotlight practice gating', () => {
  it('gates Step 6 on 3 avoided Person -> PEE beats, schedules breather-spaced spotlights without distorting probabilities, and turns off spotlighting once practice completes', () => {
    let rngValue = 0.0;
    const engine = new RhythmGameEngine({
      initialBpm: 120, // 0.5s/beat -> 1.0s per 2-beat cycle
      random: () => rngValue,
      brainOptions: {
        greenReinforcementStep: 0.3, // single good hit reaches 0.80 (>= 0.75)
      },
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
        startingStreak: 50,
        maxStreak: 100,
      },
    });

    engine.start(0);
    let cycle = 0;
    const playCycle = (pressOnRed = false) => {
      const vis = engine.getVisualState(cycle + 0.25);
      const result =
        vis.boxColor === 'green' || pressOnRed
          ? engine.judgePress(cycle + 0.5)
          : engine.update(cycle + 0.7);
      cycle += 1;
      return { vis, result };
    };

    // Advance Steps 1 -> 6 using deterministic RNG
    // Step 1 -> 2 (Tree -> sniff)
    expect(playCycle().result.unlockedStep?.step).toBe(2);
    // Step 2 -> 3 (Other Dog: showcase sniff, showcase bark, then sniff)
    playCycle(); // other_dog -> sniff
    rngValue = 0.9;
    playCycle(); // other_dog -> bark (pre-rolls other_dog)
    rngValue = 0.0;
    expect(playCycle().result.unlockedStep?.step).toBe(3);

    // Step 3 (Tree -> pee): Tree -> sniff breathers must not advance practice; Tree greenProbability stays intact
    const treeGreenBeforeStep3 =
      engine.getBrainState().triggers.tree.greenProbability;
    expect(treeGreenBeforeStep3).toBe(0.8);
    let step4Unlocked = false;
    let treePeeHits = 0;
    while (!step4Unlocked && cycle < 30) {
      const { vis, result } = playCycle();
      if (vis.trigger === 'tree' && vis.behavior === 'pee') {
        treePeeHits += 1;
      } else {
        expect(result.unlockedStep).toBeNull();
      }
      if (result.unlockedStep?.step === 4) {
        step4Unlocked = true;
      }
    }
    expect(step4Unlocked).toBe(true);
    expect(treePeeHits).toBe(3);

    // Step 4 (Other Dog -> wag): unrelated behaviors must not advance practice
    rngValue = 0.0;
    let step5Unlocked = false;
    let otherDogWagHits = 0;
    while (!step5Unlocked && cycle < 60) {
      const { vis, result } = playCycle();
      if (vis.trigger === 'other_dog' && vis.behavior === 'wag') {
        otherDogWagHits += 1;
      } else {
        expect(result.unlockedStep).toBeNull();
      }
      if (result.unlockedStep?.step === 5) {
        step5Unlocked = true;
      }
    }
    expect(step5Unlocked).toBe(true);
    expect(otherDogWagHits).toBe(3);

    // Step 5 (Person: wag, bark): unrelated Tree hits do not advance Step 5
    expect(playCycle().vis).toMatchObject({
      trigger: 'person',
      behavior: 'wag',
    });
    rngValue = 0.0; // nextTrigger -> tree
    expect(playCycle().vis).toMatchObject({
      trigger: 'person',
      behavior: 'bark',
    });
    const treeDuringStep5 = playCycle();
    expect(treeDuringStep5.vis.trigger).toBe('tree');
    expect(engine.getBrainState().stepPracticeCount).toBe(2);
    // Switch RNG to roll Person -> wag and unlock Step 6
    rngValue = 0.9;
    playCycle(); // consumes tree, pre-rolls person
    rngValue = 0.0;
    expect(playCycle().result.unlockedStep?.step).toBe(6);

    // Step 6 (Person -> pee [bad]): Person greenProbability must not drop on unlock
    const personGreenOnStep6Unlock =
      engine.getBrainState().triggers.person.greenProbability;
    expect(personGreenOnStep6Unlock).toBe(0.9);

    // Hit Person -> pee ONCE on showcase to dip Person greenProbability below 75% (0.90 -> 0.72),
    // then verify routine Person -> wag hits do NOT advance Step 6 practice,
    // spotlighted Person -> pee cycles are separated by breather cycles,
    // and spotlighting turns off immediately once 3 Person -> pee avoids finish (even before mastery returns >= 75%).
    const showcaseHit = playCycle(true);
    expect(showcaseHit.vis).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
    });
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.72);
    expect(engine.getBrainState().stepPracticeCount).toBe(0);

    // Keep RNG rolling tree -> sniff on normal cycles so Person -> pee can only appear via spotlighting
    rngValue = 0.0;
    const spotlightCycles: number[] = [];
    while (engine.getBrainState().stepPracticeCount < 3 && cycle < 100) {
      const cycleBefore = cycle;
      const { vis, result } = playCycle();
      if (vis.trigger === 'person' && vis.behavior === 'pee') {
        spotlightCycles.push(cycleBefore);
      }
      // Step 7 cannot unlock yet because Person greenProbability is 0.72 (< 0.75)
      expect(result.unlockedStep).toBeNull();
    }

    // 3 spotlighted Person -> pee avoids completed, each separated by at least 1 breather cycle
    expect(spotlightCycles).toHaveLength(3);
    for (let i = 1; i < spotlightCycles.length; i += 1) {
      expect(
        (spotlightCycles[i] ?? 0) - (spotlightCycles[i - 1] ?? 0),
      ).toBeGreaterThan(1);
    }
    expect(engine.getBrainState().stepPracticeCount).toBe(3);
    expect(engine.getBrainState().unlockedStepCount).toBe(6);
    // Person's learned green probability was not altered by spotlight spawns
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.72);

    // Once stepPracticeCount reaches 3, spotlighting turns off immediately (6 normal cycles with rng=0.0 stay tree -> sniff)
    for (let i = 0; i < 6; i += 1) {
      const { vis } = playCycle();
      expect(vis.trigger).toBe('tree');
      expect(vis.behavior).toBe('sniff');
    }

    // Now roll Person -> wag once to restore mastery (0.72 -> 0.90 >= 0.75) and unlock Step 7
    rngValue = 0.9;
    playCycle(); // pre-rolls person
    rngValue = 0.0;
    const step7Unlock = playCycle();
    expect(step7Unlock.vis).toMatchObject({
      trigger: 'person',
      behavior: 'wag',
    });
    expect(step7Unlock.result.unlockedStep).toMatchObject({
      step: 7,
      kind: 'trigger',
      trigger: 'squirrel',
    });
  });
});
