import { describe, expect, it } from 'vitest';
import {
  BeatClock,
  clampBpm,
  DEFAULT_BPM,
  MAX_BPM,
  MIN_BPM,
} from '../rhythm/beatClock';
import {
  computeJumpHeight,
  findNearestLandingBeat,
  HIT_WINDOW_MS,
  RhythmGameEngine,
} from '../rhythm/gameEngine';
import { createSequenceRandom } from './helpers';

describe('BeatClock', () => {
  it('computes beat index and phase accurately at 120 BPM', () => {
    const clock = new BeatClock(120); // 0.5s per beat
    clock.start(10.0);

    expect(clock.getBeatState(10.0)).toMatchObject({
      beatIndex: 0,
      isJumpBeat: true,
      isLandingBeat: false,
    });
    expect(clock.getBeatState(10.0).phase).toBeCloseTo(0, 6);

    const midJump = clock.getBeatState(10.25);
    expect(midJump.beatIndex).toBe(0);
    expect(midJump.phase).toBeCloseTo(0.5, 6);
    expect(midJump.isJumpBeat).toBe(true);

    const landing = clock.getBeatState(10.5);
    expect(landing.beatIndex).toBe(1);
    expect(landing.phase).toBeCloseTo(0, 6);
    expect(landing.isJumpBeat).toBe(false);
    expect(landing.isLandingBeat).toBe(true);

    const nextJump = clock.getBeatState(11.125);
    expect(nextJump.beatIndex).toBe(2);
    expect(nextJump.phase).toBeCloseTo(0.25, 6);
    expect(nextJump.isJumpBeat).toBe(true);
  });

  it('clamps BPM to [MIN_BPM, MAX_BPM] and handles non-finite inputs', () => {
    expect(clampBpm(30)).toBe(MIN_BPM);
    expect(clampBpm(240)).toBe(MAX_BPM);
    expect(clampBpm(Number.NaN)).toBe(DEFAULT_BPM);
    expect(clampBpm(132)).toBe(132);
  });

  it('transitions cleanly across mid-run BPM changes without phase jump', () => {
    const clock = new BeatClock(120); // 0.5s per beat
    clock.start(0);

    // At t = 0.75s -> beat 1.5 (halfway through beat 1)
    const beforeChange = clock.getBeatPosition(0.75);
    expect(beforeChange).toBeCloseTo(1.5, 6);

    // Change BPM to 60 (1.0s per beat) at t = 0.75s
    clock.setBpm(60, 0.75);

    // Phase at the instant of change is continuous (no jump)
    expect(clock.getBeatPosition(0.75)).toBeCloseTo(1.5, 6);

    // Remaining 0.5 beats at 60 BPM takes 0.5s -> beat 2 lands at t = 1.25s
    expect(clock.getTimeForBeat(2)).toBeCloseTo(1.25, 6);
    expect(clock.getBeatPosition(1.25)).toBeCloseTo(2.0, 6);

    // Beat 3 lands 1.0s later at t = 2.25s
    expect(clock.getTimeForBeat(3)).toBeCloseTo(2.25, 6);

    // Speed up to 180 BPM (1/3 s per beat) at t = 2.25s (beat 3.0)
    clock.setBpm(180, 2.25);
    expect(clock.getBeatPosition(2.25)).toBeCloseTo(3.0, 6);
    expect(clock.getTimeForBeat(4)).toBeCloseTo(2.25 + 1 / 3, 6);
  });
});

describe('Jump / rest alternation & color assignment', () => {
  it('computes a smooth parabolic jump arc peaking at phase 0.5', () => {
    expect(computeJumpHeight(0)).toBe(0);
    expect(computeJumpHeight(0.25)).toBeCloseTo(0.75, 6);
    expect(computeJumpHeight(0.5)).toBeCloseTo(1, 6);
    expect(computeJumpHeight(0.75)).toBeCloseTo(0.75, 6);
    expect(computeJumpHeight(1)).toBe(0);
  });

  it('alternates jump (even beats) and rest (odd beats) and persists cycle trigger, behavior, and color', () => {
    // Cycle 0: trigger 0.0 -> tree, behavior 0.1 -> sniff (green)
    // Cycle 1: trigger 0.3 -> other_dog, behavior 0.9 -> bark (red)
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.1, 0.3, 0.9]),
      tuning: { progressiveTriggersEnabled: false },
    });

    // Neutral before starting
    expect(engine.getVisualState(0)).toMatchObject({
      boxColor: 'neutral',
      trigger: null,
      behavior: null,
      jumpHeight: 0,
    });

    engine.start(0);

    // Beat 0 (even): jumping, Tree -> sniff (green)
    const beat0Mid = engine.getVisualState(0.25);
    expect(beat0Mid.isJumpBeat).toBe(true);
    expect(beat0Mid.jumpHeight).toBeCloseTo(1, 6);
    expect(beat0Mid.boxColor).toBe('green');
    expect(beat0Mid.trigger).toBe('tree');
    expect(beat0Mid.behavior).toBe('sniff');

    // Beat 1 (odd): resting on ground, still Tree -> sniff (green)
    const beat1Start = engine.getVisualState(0.5);
    expect(beat1Start.isJumpBeat).toBe(false);
    expect(beat1Start.isLandingBeat).toBe(true);
    expect(beat1Start.jumpHeight).toBe(0);
    expect(beat1Start.boxColor).toBe('green');
    expect(beat1Start.trigger).toBe('tree');
    expect(beat1Start.behavior).toBe('sniff');

    const beat1Mid = engine.getVisualState(0.75);
    expect(beat1Mid.jumpHeight).toBe(0);
    expect(beat1Mid.boxColor).toBe('green');

    // Beat 2 (even): new jump, Other Dog -> bark (red)
    const beat2Mid = engine.getVisualState(1.25);
    expect(beat2Mid.isJumpBeat).toBe(true);
    expect(beat2Mid.jumpHeight).toBeCloseTo(1, 6);
    expect(beat2Mid.boxColor).toBe('red');
    expect(beat2Mid.trigger).toBe('other_dog');
    expect(beat2Mid.behavior).toBe('bark');

    // Beat 3 (odd): resting, stays Other Dog -> bark (red)
    const beat3Mid = engine.getVisualState(1.75);
    expect(beat3Mid.isLandingBeat).toBe(true);
    expect(beat3Mid.jumpHeight).toBe(0);
    expect(beat3Mid.boxColor).toBe('red');
    expect(beat3Mid.trigger).toBe('other_dog');
    expect(beat3Mid.behavior).toBe('bark');
  });

  it('finds the nearest odd landing beat correctly', () => {
    expect(findNearestLandingBeat(0.1)).toBe(1);
    expect(findNearestLandingBeat(0.95)).toBe(1);
    expect(findNearestLandingBeat(1.0)).toBe(1);
    expect(findNearestLandingBeat(1.8)).toBe(1);
    expect(findNearestLandingBeat(2.0)).toBe(3);
    expect(findNearestLandingBeat(2.9)).toBe(3);
  });
});

describe('Spacebar ±120 ms hit window & scoring', () => {
  it('awards +1 on green landing beat within ±120 ms (exact, early, and late boundaries)', () => {
    // All green cycles
    const engine = new RhythmGameEngine({
      initialBpm: 120, // 0.5s per beat -> landing beats at 0.5s, 1.5s, 2.5s
      random: () => 0.1,
    });
    engine.start(0);

    // Cycle 0 (beat 1 at t = 0.500s): exact hit (0 ms)
    const exact = engine.judgePress(0.5);
    expect(exact).toMatchObject({
      outcome: 'hit',
      targetBeat: 1,
      boxColor: 'green',
      score: 1,
    });
    expect(exact.offsetMs).toBeCloseTo(0, 6);

    // Cycle 1 (beat 3 at t = 1.500s): early boundary (-120 ms)
    const earlyEdge = engine.judgePress(1.5 - HIT_WINDOW_MS / 1000);
    expect(earlyEdge).toMatchObject({
      outcome: 'hit',
      targetBeat: 3,
      boxColor: 'green',
      score: 2,
    });
    expect(earlyEdge.offsetMs).toBeCloseTo(-120, 6);

    // Cycle 2 (beat 5 at t = 2.500s): late boundary (+120 ms)
    const lateEdge = engine.judgePress(2.5 + HIT_WINDOW_MS / 1000);
    expect(lateEdge).toMatchObject({
      outcome: 'hit',
      targetBeat: 5,
      boxColor: 'green',
      score: 3,
    });
    expect(lateEdge.offsetMs).toBeCloseTo(120, 6);
  });

  it('rejects presses on a red box with wrong-color and awards 0 points', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.9, // always red
    });
    engine.start(0);

    const result = engine.judgePress(0.51);
    expect(result).toMatchObject({
      outcome: 'wrong-color',
      targetBeat: 1,
      boxColor: 'red',
      score: 0,
    });
    expect(result.offsetMs).toBeCloseTo(10, 5);
  });

  it('rejects presses outside ±120 ms as too-early or too-late', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120, // beat 1 at t = 0.500s
      random: () => 0.1, // green
    });
    engine.start(0);

    // -121 ms -> too early
    const tooEarly = engine.judgePress(0.5 - 0.121);
    expect(tooEarly).toMatchObject({
      outcome: 'too-early',
      targetBeat: 1,
      score: 0,
    });

    // +121 ms -> too late
    const tooLate = engine.judgePress(0.5 + 0.121);
    expect(tooLate).toMatchObject({
      outcome: 'too-late',
      targetBeat: 1,
      score: 0,
    });
  });

  it('prevents double-scoring on the same landing beat', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120, // beat 1 at t = 0.500s
      random: () => 0.1, // green
    });
    engine.start(0);

    const first = engine.judgePress(0.48);
    expect(first.outcome).toBe('hit');
    expect(first.score).toBe(1);

    const second = engine.judgePress(0.52);
    expect(second).toMatchObject({
      outcome: 'duplicate',
      targetBeat: 1,
      score: 1,
    });
  });

  it('reports missed green landing beats once after the +120 ms window closes', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120, // beat 1 at t = 0.500s
      random: () => 0.1, // green
    });
    engine.start(0);

    // Ensure cycle 0 visual state has been evaluated so cycle 0 color is green
    engine.getVisualState(0.25);

    // Still inside window at +100 ms
    expect(engine.consumeMissedGreenBeat(0.6)).toBeNull();

    // Past window at +130 ms -> reported once
    expect(engine.consumeMissedGreenBeat(0.63)?.beat).toBe(1);

    // Subsequent calls for the same beat return null
    expect(engine.consumeMissedGreenBeat(0.7)).toBeNull();
  });

  it('still reports a missed green beat if a late frame advances into the next cycle', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120, // beat 1 at t = 0.500s, beat 2 at t = 1.000s
      random: createSequenceRandom([0.0, 0.1, 0.0, 0.9]), // cycle 0 green, cycle 1 red
    });
    engine.start(0);

    // Cycle 0 is observed during beat 0
    expect(engine.getVisualState(0.25).boxColor).toBe('green');

    // Next frame arrives late, already in cycle 1 (beat 2.05 at t = 1.025s)
    expect(engine.getVisualState(1.025).boxColor).toBe('red');

    // Cycle 0's missed green beat (beat 1) is still detected once via previousCycle
    expect(engine.consumeMissedGreenBeat(1.025)?.beat).toBe(1);
    expect(engine.consumeMissedGreenBeat(1.05)).toBeNull();
  });

  it('evaluates hit window accurately after a mid-run BPM change', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120, // 0.5s/beat
      random: () => 0.1, // green
    });
    engine.start(0);

    // Halfway through beat 0 (t = 0.25s, beat 0.5), slow down to 60 BPM (1.0s/beat).
    // Beat 1 now lands at t = 0.25 + 0.5 * 1.0 = 0.75s.
    engine.setBpm(60, 0.25);

    // Pressing at t = 0.50s (old beat 1 time) is now -250 ms -> too early
    const atOldBeatTime = engine.judgePress(0.5);
    expect(atOldBeatTime.outcome).toBe('too-early');
    expect(atOldBeatTime.offsetMs).toBeCloseTo(-250, 5);

    // Pressing at t = 0.78s (+30 ms after new beat 1 time) -> hit!
    const atNewBeatTime = engine.judgePress(0.78);
    expect(atNewBeatTime).toMatchObject({
      outcome: 'hit',
      targetBeat: 1,
      score: 1,
    });
    expect(atNewBeatTime.offsetMs).toBeCloseTo(30, 5);
  });
});

describe('CubeBrain integration with RhythmGameEngine', () => {
  it('reinforces good behavior per trigger and shifts future cycle selection for that trigger only', () => {
    // Cycle 0: trigger 0.0 (tree), behavior 0.2 -> sniff (green). Hit raises tree green 0.5 -> 0.6.
    // Cycle 1: trigger 0.0 (tree), behavior 0.55 -> pee (green, since 0.55 < 0.6).
    // Cycle 2: trigger 0.3 (other_dog), behavior 0.55 -> bark (red, since other_dog is still at 0.5!).
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.2, 0.0, 0.55, 0.3, 0.55]),
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
      },
    });
    engine.start(0);

    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.5);

    const hit0 = engine.judgePress(0.5);
    expect(hit0).toMatchObject({
      outcome: 'hit',
      boxColor: 'green',
      trigger: 'tree',
      behavior: 'sniff',
      score: 1,
    });
    expect(hit0.brain.triggers.tree.greenProbability).toBe(0.6);
    expect(hit0.brain.triggers.other_dog.greenProbability).toBe(0.5);

    // Cycle 1 (tree) uses updated 0.6 green probability -> 0.55 becomes pee (green)
    expect(engine.getVisualState(1.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'pee',
      boxColor: 'green',
    });

    // Cycle 2 (other_dog) is still untrained at 0.5 -> 0.55 becomes bark (red)
    expect(engine.getVisualState(2.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'bark',
      boxColor: 'red',
    });
  });

  it('reinforces red on on-beat red presses (wrong-color) without awarding points or exceeding 50% red', () => {
    // All 3 cycles roll trigger 0.0 (tree):
    // Cycle 0: behavior 0.2 -> sniff (green). Hit raises tree greenProb 0.5 -> 0.6.
    // Cycle 1: behavior 0.8 -> bark (red). Press lowers tree greenProb 0.6 -> 0.5.
    // Cycle 2: behavior 0.55 -> bark (red). Press keeps tree greenProb clamped at 0.5.
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.2, 0.0, 0.8, 0.0, 0.55]),
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
      },
    });
    engine.start(0);

    const greenHit = engine.judgePress(0.5);
    expect(greenHit).toMatchObject({
      outcome: 'hit',
      boxColor: 'green',
      trigger: 'tree',
      behavior: 'sniff',
      score: 1,
    });
    expect(greenHit.brain.triggers.tree.greenProbability).toBe(0.6);

    const redPressPullback = engine.judgePress(1.5);
    expect(redPressPullback).toMatchObject({
      outcome: 'wrong-color',
      boxColor: 'red',
      trigger: 'tree',
      score: 1,
    });
    expect(redPressPullback.brain.triggers.tree.greenProbability).toBe(0.5);
    expect(redPressPullback.brain.triggers.tree.redProbability).toBe(0.5);

    // Cycle 2 uses updated 0.5 green probability -> 0.55 becomes red
    expect(engine.getVisualState(2.25).boxColor).toBe('red');

    // Another on-beat red press at 50/50 never pushes red above 50%
    const redPressAtFloor = engine.judgePress(2.5);
    expect(redPressAtFloor).toMatchObject({
      outcome: 'wrong-color',
      boxColor: 'red',
      score: 1,
    });
    expect(redPressAtFloor.brain.triggers.tree.greenProbability).toBe(0.5);
    expect(redPressAtFloor.brain.triggers.tree.redProbability).toBe(0.5);
  });

  it('does not reinforce on too-early, too-late, or duplicate presses, and penalizes missed green beats once', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.1, // always tree -> sniff (green)
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
        greenMissStep: 0.04,
      },
    });
    engine.start(0);

    // Train tree green above 50% on cycle 0 (0.50 -> 0.60) so a subsequent miss dip is observable
    const initialHit = engine.judgePress(0.5);
    expect(initialHit.outcome).toBe('hit');
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.6);

    // Off-beat presses on cycle 1 (beat 3 at t = 1.5s) do not alter probability
    const early = engine.judgePress(1.5 - 0.15);
    expect(early.outcome).toBe('too-early');
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.6);

    const late = engine.judgePress(1.5 + 0.15);
    expect(late.outcome).toBe('too-late');
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.6);

    // Missed green beat on cycle 1 lowers tree green probability once by greenMissStep (0.60 -> 0.56)
    expect(engine.consumeMissedGreenBeat(1.7)?.beat).toBe(3);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.56);

    // Additional miss checks or another late press on the same cycle do not double-penalize
    expect(engine.consumeMissedGreenBeat(1.75)).toBeNull();
    const secondLate = engine.judgePress(1.5 + 0.2);
    expect(secondLate.outcome).toBe('too-late');
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.56);

    // On-beat hit on cycle 2 (beat 5 at t = 2.5s) reinforces once (0.56 -> 0.66)
    const hit = engine.judgePress(2.5);
    expect(hit.outcome).toBe('hit');
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.66);

    // Duplicate press on cycle 2 does not reinforce again or trigger a miss penalty
    const dup = engine.judgePress(2.52);
    expect(dup.outcome).toBe('duplicate');
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.66);
    expect(engine.consumeMissedGreenBeat(2.7)).toBeNull();
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.66);
  });

  it('does not penalize missed red beats and clamps repeated green misses at 50% green / 50% red', () => {
    // All cycles roll trigger 0.0 (tree):
    // Cycle 0 rolls behavior 0.9 -> red (missed red beat leaves probability unchanged).
    // Subsequent cycles roll behavior 0.0 -> green (missed green beats lower tree green to 0.5 floor).
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.9, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]),
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        initialGreenProbability: 0.6,
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
        greenMissStep: 0.06,
      },
    });
    engine.start(0);

    // Cycle 0 is red; letting its landing beat (beat 1 at t = 0.5s) pass causes no miss penalty
    expect(engine.getVisualState(0.25).boxColor).toBe('red');
    expect(engine.consumeMissedGreenBeat(0.7)).toBeNull();
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.6);

    // Cycle 1 is green; missing beat 3 (t = 1.5s) dips tree green 0.60 -> 0.54
    expect(engine.getVisualState(1.25).boxColor).toBe('green');
    expect(engine.consumeMissedGreenBeat(1.7)?.beat).toBe(3);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.54);

    // Cycle 2 is green; missing beat 5 (t = 2.5s) dips tree green 0.54 -> 0.50 (clamped at 50% floor)
    expect(engine.getVisualState(2.25).boxColor).toBe('green');
    expect(engine.consumeMissedGreenBeat(2.7)?.beat).toBe(5);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.5);
    expect(engine.getBrainState().triggers.tree.redProbability).toBe(0.5);

    // Cycle 3 is green; missing beat 7 (t = 3.5s) stays clamped at 0.50
    expect(engine.getVisualState(3.25).boxColor).toBe('green');
    expect(engine.consumeMissedGreenBeat(3.7)?.beat).toBe(7);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.5);
    expect(engine.getBrainState().triggers.tree.redProbability).toBe(0.5);
  });

  it('resets the brain on engine.start() and via engine.resetBrain()', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.1, // always tree -> sniff (green)
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
      },
    });
    engine.start(0);

    engine.judgePress(0.5);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.6);

    engine.resetBrain();
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.5);

    engine.judgePress(1.5);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.6);

    // Restarting the game also resets all triggers to neutral 50/50
    engine.start(10);
    expect(engine.getBrainState().greenProbability).toBe(0.5);
    expect(engine.getBrainState().redProbability).toBe(0.5);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.5);
  });

  it('progressively unlocks all 8 trigger and behavior steps one at a time with deterministic showcases, records telemetry unlock events, and resets on resetBrain/restart', () => {
    // Showcase cycles consume 0 RNG calls for (trigger, behavior) and 1 call for nextTrigger when the queue empties;
    // normal cycles consume 1 call for behavior + 1 call for nextTrigger.
    // Roll 0.1 for behavior (green) and 0.9 for trigger (latest unlocked trigger) via a simple helper.
    let rngValue = 0.1;
    const engine = new RhythmGameEngine({
      initialBpm: 120, // landing beats at 0.5s, 1.5s, 2.5s, ...
      random: () => rngValue,
      brainOptions: {
        greenReinforcementStep: 0.15,
      },
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
      },
    });

    engine.start(0);
    expect(engine.getBrainState().unlockedStepCount).toBe(1);
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);

    // Cycle 0: Tree (sniff, green) 0.50 -> 0.65 (no unlock yet)
    const hit0 = engine.judgePress(0.5);
    expect(hit0.trigger).toBe('tree');
    expect(hit0.behavior).toBe('sniff');
    expect(hit0.unlockedStep).toBeNull();

    // Cycle 1: Tree (sniff, green) 0.65 -> 0.80 (>= 0.75) -> Step 2 unlocks Other Dog (sniff, bark)!
    const hit1 = engine.judgePress(1.5);
    expect(hit1.trigger).toBe('tree');
    expect(hit1.unlockedStep).toMatchObject({
      step: 2,
      kind: 'trigger',
      trigger: 'other_dog',
      behaviors: ['sniff', 'bark'],
    });
    expect(engine.getBrainState().unlockedStepCount).toBe(2);
    expect(engine.getVisualState(1.75).nextTrigger).toBe('other_dog');

    // Cycle 2 (Showcase 1): Other Dog -> sniff (green), nextTrigger stays other_dog for Showcase 2
    expect(engine.getVisualState(2.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'sniff',
      boxColor: 'green',
      nextTrigger: 'other_dog',
    });
    const hit2 = engine.judgePress(2.5);
    expect(hit2.trigger).toBe('other_dog');
    expect(hit2.behavior).toBe('sniff');
    expect(hit2.unlockedStep).toBeNull();

    // Cycle 3 (Showcase 2): Other Dog -> bark (red) — avoid red beat; pre-roll nextTrigger = other_dog (0.9)
    rngValue = 0.9;
    expect(engine.getVisualState(3.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'bark',
      boxColor: 'red',
      nextTrigger: 'other_dog',
    });
    expect(engine.update(3.7).avoidedRedBeat).toBe(7);

    // Cycle 4: Other Dog -> sniff (0.1 -> green, 0.65 -> 0.80 >= 0.75) -> Step 3 unlocks Tree + pee (good)!
    rngValue = 0.1;
    const hit4 = engine.judgePress(4.5);
    expect(hit4.trigger).toBe('other_dog');
    expect(hit4.unlockedStep).toMatchObject({
      step: 3,
      kind: 'behavior',
      trigger: 'tree',
      behaviors: ['pee'],
    });
    expect(engine.getBrainState().unlockedStepCount).toBe(3);
    expect(engine.getVisualState(4.75).nextTrigger).toBe('tree');

    // Cycle 5 (Showcase): Tree -> pee (good) spawns deterministically! Hitting it once is 1/3 practice (does NOT unlock Step 4 yet)
    rngValue = 0.0; // pre-roll nextTrigger = tree, behavior = sniff (green)
    expect(engine.getVisualState(5.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'pee',
      boxColor: 'green',
    });
    const hit5 = engine.judgePress(5.5);
    expect(hit5.trigger).toBe('tree');
    expect(hit5.behavior).toBe('pee');
    expect(hit5.unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(1);

    // Cycles 6-9: 4 breather cycles (Tree -> sniff does NOT increment Step 3 practice); Cycle 10 spotlights Tree -> pee (2/3)
    for (let cycle = 6; cycle <= 9; cycle += 1) {
      const breather = engine.judgePress(cycle + 0.5);
      expect(breather.trigger).toBe('tree');
      expect(breather.behavior).toBe('sniff');
      expect(breather.unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(1);
    }
    expect(engine.getVisualState(9.75).nextTrigger).toBe('tree');
    const hit10 = engine.judgePress(10.5);
    expect(hit10.trigger).toBe('tree');
    expect(hit10.behavior).toBe('pee');
    expect(hit10.unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(2);

    // Cycles 11-14: 4 breather cycles; Cycle 15 spotlights Tree -> pee (3/3) -> Step 4 unlocks Other Dog + wag (good)!
    for (let cycle = 11; cycle <= 14; cycle += 1) {
      expect(engine.judgePress(cycle + 0.5).unlockedStep).toBeNull();
    }
    const hit15 = engine.judgePress(15.5);
    expect(hit15.trigger).toBe('tree');
    expect(hit15.behavior).toBe('pee');
    expect(hit15.unlockedStep).toMatchObject({
      step: 4,
      kind: 'behavior',
      trigger: 'other_dog',
      behaviors: ['wag'],
    });
    expect(engine.getVisualState(15.75).nextTrigger).toBe('other_dog');

    // Cycle 16 (Showcase): Other Dog -> wag (good) spawns deterministically! Hitting it once is 1/3 practice (does NOT unlock Step 5 yet)
    rngValue = 0.9; // pre-roll nextTrigger = other_dog (highest unlocked trigger)
    expect(engine.getVisualState(16.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'wag',
      boxColor: 'green',
      nextTrigger: 'other_dog',
    });
    const hit16 = engine.judgePress(16.5);
    expect(hit16.trigger).toBe('other_dog');
    expect(hit16.behavior).toBe('wag');
    expect(hit16.unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(1);

    // Cycles 17-20: 4 breather cycles (Other Dog -> bark avoids do NOT count toward Step 4 practice); Cycle 21 spotlights Other Dog -> wag (2/3)
    for (let cycle = 17; cycle <= 20; cycle += 1) {
      expect(engine.getVisualState(cycle + 0.25)).toMatchObject({
        trigger: 'other_dog',
        behavior: 'bark',
        boxColor: 'red',
      });
      const avoidBreather = engine.update(cycle + 0.7);
      expect(avoidBreather.unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(1);
    }
    const hit21 = engine.judgePress(21.5);
    expect(hit21.trigger).toBe('other_dog');
    expect(hit21.behavior).toBe('wag');
    expect(hit21.unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(2);

    // Cycles 22-25: 4 breather cycles; Cycle 26 spotlights Other Dog -> wag (3/3) -> Step 5 unlocks Person (wag, bark)!
    for (let cycle = 22; cycle <= 25; cycle += 1) {
      expect(engine.update(cycle + 0.7).unlockedStep).toBeNull();
    }
    const hit26 = engine.judgePress(26.5);
    expect(hit26.trigger).toBe('other_dog');
    expect(hit26.behavior).toBe('wag');
    expect(hit26.unlockedStep).toMatchObject({
      step: 5,
      kind: 'trigger',
      trigger: 'person',
      behaviors: ['wag', 'bark'],
    });
    expect(engine.getVisualState(26.75).nextTrigger).toBe('person');

    // Cycle 27 (Showcase 1): Person -> wag (0.50 -> 0.65, 1/3 practice, no unlock)
    expect(engine.getVisualState(27.25)).toMatchObject({
      trigger: 'person',
      behavior: 'wag',
      boxColor: 'green',
      nextTrigger: 'person',
    });
    const hit27 = engine.judgePress(27.5);
    expect(hit27.trigger).toBe('person');
    expect(hit27.behavior).toBe('wag');
    expect(hit27.unlockedStep).toBeNull();

    // Cycle 28 (Showcase 2): Person -> bark (red) — avoid red beat (2/3 practice); pre-roll nextTrigger = person (0.9)
    rngValue = 0.9;
    expect(engine.getVisualState(28.25)).toMatchObject({
      trigger: 'person',
      behavior: 'bark',
      boxColor: 'red',
      nextTrigger: 'person',
    });
    expect(engine.update(28.7).avoidedRedBeat).toBe(57);

    // Cycle 29: Person -> wag (0.1 -> green, 0.65 -> 0.80, 3/3 practice) -> Step 6 unlocks Person + pee (bad)!
    rngValue = 0.1;
    const hit29 = engine.judgePress(29.5);
    expect(hit29.trigger).toBe('person');
    expect(hit29.behavior).toBe('wag');
    expect(hit29.unlockedStep).toMatchObject({
      step: 6,
      kind: 'behavior',
      trigger: 'person',
      behaviors: ['pee'],
    });
    expect(engine.getVisualState(29.75).nextTrigger).toBe('person');

    // Cycle 30 (Showcase): Person -> pee (RED!) spawns deterministically — avoid red beat (1/3 practice)
    rngValue = 0.0; // breathers will roll tree -> sniff (green)
    expect(engine.getVisualState(30.25)).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
    });
    const avoid30 = engine.update(30.7);
    expect(avoid30.avoidedRedBeat).toBe(61);
    expect(avoid30.unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(1);

    // Cycles 31-34: 4 breather cycles; Cycle 35 spotlights Person -> pee (2/3)
    for (let cycle = 31; cycle <= 34; cycle += 1) {
      expect(engine.judgePress(cycle + 0.5).unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(1);
    }
    expect(engine.getVisualState(34.75).nextTrigger).toBe('person');
    expect(engine.getVisualState(35.25)).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
    });
    const avoid35 = engine.update(35.7);
    expect(avoid35.avoidedRedBeat).toBe(71);
    expect(avoid35.unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(2);

    // Cycles 36-39: 4 breather cycles; Cycle 40 spotlights Person -> pee (3/3) -> Step 7 unlocks Squirrel (sniff, bark)!
    for (let cycle = 36; cycle <= 39; cycle += 1) {
      expect(engine.judgePress(cycle + 0.5).unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(2);
    }
    expect(engine.getVisualState(40.25)).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
    });
    const avoid40 = engine.update(40.7);
    expect(avoid40.avoidedRedBeat).toBe(81);
    expect(avoid40.unlockedStep).toMatchObject({
      step: 7,
      kind: 'trigger',
      trigger: 'squirrel',
      behaviors: ['sniff', 'bark'],
    });
    expect(engine.getVisualState(40.75).nextTrigger).toBe('squirrel');

    // Cycle 41 (Showcase 1): Squirrel -> sniff (0.50 -> 0.65, 1/3 practice, no unlock)
    expect(engine.getVisualState(41.25)).toMatchObject({
      trigger: 'squirrel',
      behavior: 'sniff',
      boxColor: 'green',
      nextTrigger: 'squirrel',
    });
    const hit41 = engine.judgePress(41.5);
    expect(hit41.trigger).toBe('squirrel');
    expect(hit41.behavior).toBe('sniff');
    expect(hit41.unlockedStep).toBeNull();

    // Cycle 42 (Showcase 2): Squirrel -> bark (red) — avoid red beat (2/3 practice); pre-roll nextTrigger = squirrel (0.9)
    rngValue = 0.9;
    expect(engine.getVisualState(42.25)).toMatchObject({
      trigger: 'squirrel',
      behavior: 'bark',
      boxColor: 'red',
      nextTrigger: 'squirrel',
    });
    expect(engine.update(42.7).avoidedRedBeat).toBe(85);

    // Cycle 43: Squirrel -> sniff (0.1 -> green, 0.65 -> 0.80, 3/3 practice) -> Step 8 unlocks Squirrel + zoomies (bad)!
    rngValue = 0.1;
    const hit43 = engine.judgePress(43.5);
    expect(hit43.trigger).toBe('squirrel');
    expect(hit43.behavior).toBe('sniff');
    expect(hit43.unlockedStep).toMatchObject({
      step: 8,
      kind: 'behavior',
      trigger: 'squirrel',
      behaviors: ['zoomies'],
    });
    expect(engine.getBrainState().unlockedStepCount).toBe(8);
    expect(engine.getBrainState().nextUnlockStep).toBeNull();
    expect(engine.getVisualState(43.75).nextTrigger).toBe('squirrel');

    // Cycle 44 (Showcase): Squirrel -> zoomies (RED!) spawns deterministically
    expect(engine.getVisualState(44.25)).toMatchObject({
      trigger: 'squirrel',
      behavior: 'zoomies',
      boxColor: 'red',
    });

    // Telemetry recorded all 7 unlock events (steps 2..8) with both trigger and behavior kinds
    const tel = engine.getTelemetry();
    expect(tel.brainContext.unlockEvents.map((e) => e.step)).toEqual([
      2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(tel.brainContext.unlockEvents.map((e) => e.kind)).toEqual([
      'trigger',
      'behavior',
      'behavior',
      'trigger',
      'behavior',
      'trigger',
      'behavior',
    ]);
    expect(tel.brainContext.unlockedTriggers).toEqual([
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ]);

    // resetBrain() returns unlocked progression back to Step 1 (Tree: sniff & bark)
    engine.resetBrain();
    expect(engine.getBrainState().unlockedStepCount).toBe(1);
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);

    // Restarting after a run also resets unlocked progression and telemetry unlockEvents
    engine.updateTuning({ progressiveTriggersEnabled: false });
    expect(engine.getBrainState().unlockedStepCount).toBe(8);
    engine.updateTuning({ progressiveTriggersEnabled: true });
    engine.start(10);
    expect(engine.getBrainState().unlockedStepCount).toBe(1);
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);
    expect(engine.getTelemetry().brainContext.unlockEvents).toEqual([]);
  });

  it('deterministically showcases newly unlocked trigger & behavior steps regardless of RNG and gates next unlock until seen', () => {
    // RNG defaults to 0.0 (which would normally pick tree -> sniff, never bark or pee!)
    let rngValue = 0.0;
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => rngValue,
      brainOptions: {
        greenReinforcementStep: 0.3, // single good hit reaches 0.80 (>= 0.75)
      },
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
      },
    });

    engine.start(0);

    // Cycle 0: Tree -> sniff (0.50 -> 0.80 >= 0.75) unlocks Step 2 (Other Dog: sniff & bark)
    const hit0 = engine.judgePress(0.5);
    expect(hit0.unlockedStep).toMatchObject({
      step: 2,
      kind: 'trigger',
      trigger: 'other_dog',
      behaviors: ['sniff', 'bark'],
    });
    expect(engine.getVisualState(0.75).nextTrigger).toBe('other_dog');

    // Cycle 1 (Showcase 1): Other Dog -> sniff spawns despite RNG = 0.0; nextTrigger remains other_dog
    expect(engine.getVisualState(1.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'sniff',
      boxColor: 'green',
      nextTrigger: 'other_dog',
    });
    // Hitting Other Dog -> sniff raises Other Dog to 0.80 (>= 0.75), but Step 3 is GATED because other_dog -> bark has not been seen yet!
    const hit1 = engine.judgePress(1.5);
    expect(hit1.brain.triggers.other_dog.greenProbability).toBe(0.8);
    expect(hit1.unlockedStep).toBeNull();
    expect(engine.getBrainState().unlockedStepCount).toBe(2);

    // Cycle 2 (Showcase 2): Other Dog -> bark (red) spawns deterministically despite RNG = 0.0!
    // Switch RNG to 0.9 right before Cycle 2 spawns so Cycle 3's pre-rolled trigger is other_dog
    rngValue = 0.9;
    expect(engine.getVisualState(2.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'bark',
      boxColor: 'red',
      nextTrigger: 'other_dog',
    });
    // Avoid red beat; Step 2 is now fully seen
    expect(engine.update(2.7).avoidedRedBeat).toBe(5);

    // Switch RNG back to 0.0 before Cycle 3 spawns so Other Dog picks sniff (green)
    rngValue = 0.0;
    expect(engine.getVisualState(3.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'sniff',
      boxColor: 'green',
    });
    // Hitting Other Dog (already >= 0.75, Step 2 seen) unlocks Step 3 (Tree -> pee)
    const hit3 = engine.judgePress(3.5);
    expect(hit3.unlockedStep).toMatchObject({
      step: 3,
      kind: 'behavior',
      trigger: 'tree',
      behaviors: ['pee'],
    });
    expect(engine.getVisualState(3.75).nextTrigger).toBe('tree');

    // Cycle 4 (Behavior Showcase): Tree -> pee spawns deterministically even though RNG = 0.0 would roll sniff!
    expect(engine.getVisualState(4.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'pee',
      boxColor: 'green',
    });
  });

  it('prevents 1-hit unlocks on Steps 3 & 4 when Tree/Other Dog are already >=75% and unlocks Step 7 cleanly on a completing red avoid', () => {
    let rngValue = 0.0;
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => rngValue,
      brainOptions: {
        greenReinforcementStep: 0.3, // single good hit reaches 0.80 (>= 0.75)
      },
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
      },
    });

    engine.start(0);

    // Step 1 -> Step 2 (Tree 0.50 -> 0.80)
    expect(engine.judgePress(0.5).unlockedStep?.step).toBe(2);

    // Step 2 (Other Dog): Showcase 1 hit (1/3, Other Dog -> 0.80), Showcase 2 avoid (2/3), Cycle 3 hit (3/3) -> Step 3 (Tree + pee)
    expect(engine.judgePress(1.5).unlockedStep).toBeNull();
    rngValue = 0.9; // pre-roll nextTrigger = other_dog after Showcase 2
    expect(engine.getVisualState(2.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'bark',
      boxColor: 'red',
    });
    expect(engine.update(2.7).avoidedRedBeat).toBe(5);
    rngValue = 0.0; // Cycle 3 rolls sniff (green) on other_dog
    expect(engine.judgePress(3.5).unlockedStep).toMatchObject({
      step: 3,
      trigger: 'tree',
      behaviors: ['pee'],
    });

    // Both Tree and Other Dog are already >= 0.75!
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.8);
    expect(engine.getBrainState().triggers.other_dog.greenProbability).toBe(
      0.9,
    );

    // Step 3 (Tree + pee): 1st hit on Tree -> pee does NOT unlock Step 4; 4 breathers (Tree -> sniff) do NOT increment practice
    expect(engine.getVisualState(4.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'pee',
    });
    expect(engine.judgePress(4.5).unlockedStep).toBeNull();
    expect(engine.getBrainState().unlockedStepCount).toBe(3);
    expect(engine.getBrainState().stepPracticeCount).toBe(1);

    for (let cycle = 5; cycle <= 8; cycle += 1) {
      expect(engine.judgePress(cycle + 0.5).unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(1);
    }

    // Spotlight 2 (Cycle 9): Tree -> pee (2/3)
    expect(engine.getVisualState(9.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'pee',
    });
    expect(engine.judgePress(9.5).unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(2);

    for (let cycle = 10; cycle <= 13; cycle += 1) {
      expect(engine.judgePress(cycle + 0.5).unlockedStep).toBeNull();
    }

    // Spotlight 3 (Cycle 14): 3rd hit on Tree -> pee unlocks Step 4 (Other Dog + wag)
    expect(engine.judgePress(14.5).unlockedStep).toMatchObject({
      step: 4,
      trigger: 'other_dog',
      behaviors: ['wag'],
    });

    // Step 4 (Other Dog + wag): 1st hit on Other Dog -> wag does NOT unlock Step 5; breathers (Other Dog -> bark) do NOT increment practice
    rngValue = 0.9; // keep pre-rolling other_dog + bark on breathers
    expect(engine.getVisualState(15.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'wag',
      nextTrigger: 'other_dog',
    });
    expect(engine.judgePress(15.5).unlockedStep).toBeNull();
    expect(engine.getBrainState().unlockedStepCount).toBe(4);

    for (let cycle = 16; cycle <= 19; cycle += 1) {
      expect(engine.getVisualState(cycle + 0.25)).toMatchObject({
        trigger: 'other_dog',
        behavior: 'bark',
        boxColor: 'red',
      });
      expect(engine.update(cycle + 0.7).unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(1);
    }

    // Spotlight 2 (Cycle 20): Other Dog -> wag (2/3)
    expect(engine.getVisualState(20.25)).toMatchObject({
      trigger: 'other_dog',
      behavior: 'wag',
    });
    expect(engine.judgePress(20.5).unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(2);

    for (let cycle = 21; cycle <= 24; cycle += 1) {
      expect(engine.update(cycle + 0.7).unlockedStep).toBeNull();
    }

    // Spotlight 3 (Cycle 25): Other Dog -> wag (3/3) unlocks Step 5 (Person)
    const step5Hit = engine.judgePress(25.5);
    expect(step5Hit.unlockedStep).toMatchObject({
      step: 5,
      kind: 'trigger',
      trigger: 'person',
      behaviors: ['wag', 'bark'],
    });
    // Showcase queue immediately previews Person!
    expect(engine.getVisualState(25.75).nextTrigger).toBe('person');

    // Advance Step 5 -> Step 6 (Person + pee [bad])
    expect(engine.judgePress(26.5).unlockedStep).toBeNull(); // Person -> wag (1/3, Person -> 0.80)
    rngValue = 0.9;
    expect(engine.getVisualState(27.25)).toMatchObject({
      trigger: 'person',
      behavior: 'bark',
      boxColor: 'red',
      nextTrigger: 'person',
    });
    expect(engine.update(27.7).avoidedRedBeat).toBe(55); // 2/3
    rngValue = 0.0;
    expect(engine.judgePress(28.5).unlockedStep).toMatchObject({
      step: 6,
      kind: 'behavior',
      trigger: 'person',
      behaviors: ['pee'],
    });

    // Step 6 (Person + pee [bad]): 3 spotlighted Person -> pee avoids unlock Step 7 (Squirrel) via update() tick!
    rngValue = 0.99; // breathers roll person -> bark (red), which must NOT increment Step 6 practice
    expect(engine.getVisualState(29.25)).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
      nextTrigger: 'person',
    });
    expect(engine.update(29.7).unlockedStep).toBeNull(); // 1/3
    expect(engine.getBrainState().stepPracticeCount).toBe(1);

    for (let cycle = 30; cycle <= 33; cycle += 1) {
      expect(engine.getVisualState(cycle + 0.25)).toMatchObject({
        trigger: 'person',
        behavior: 'bark',
        boxColor: 'red',
      });
      expect(engine.update(cycle + 0.7).unlockedStep).toBeNull();
      expect(engine.getBrainState().stepPracticeCount).toBe(1);
    }

    // Spotlight 2 (Cycle 34): Person -> pee (2/3)
    expect(engine.getVisualState(34.25)).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
    });
    expect(engine.update(34.7).unlockedStep).toBeNull();
    expect(engine.getBrainState().stepPracticeCount).toBe(2);

    for (let cycle = 35; cycle <= 38; cycle += 1) {
      expect(engine.update(cycle + 0.7).unlockedStep).toBeNull();
    }

    // Spotlight 3 (Cycle 39): Person -> pee (3/3) -> unlocks Step 7 via update() tick!
    expect(engine.getVisualState(39.25)).toMatchObject({
      trigger: 'person',
      behavior: 'pee',
      boxColor: 'red',
    });
    const step7Tick = engine.update(39.7);
    expect(step7Tick.avoidedRedBeat).toBe(79);
    expect(step7Tick.unlockedStep).toMatchObject({
      step: 7,
      kind: 'trigger',
      trigger: 'squirrel',
      behaviors: ['sniff', 'bark'],
    });
    expect(engine.getVisualState(39.75).nextTrigger).toBe('squirrel');
    expect(engine.getTelemetry().brainContext.unlockEvents.at(-1)?.step).toBe(
      7,
    );
  });

  it('clears pending showcase queue on Reset Brain, restart, Game Over, and toggling All Triggers mode', () => {
    // RNG always 0.0 -> would pick tree -> sniff normally
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.0,
      brainOptions: {
        greenReinforcementStep: 0.3,
      },
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
        startingStreak: 10,
        deathThreshold: 0,
        redHitPenalty: 30,
      },
    });

    // 1. Reset Brain clears pending showcase queue and practice counter
    engine.start(0);
    expect(engine.judgePress(0.5).unlockedStep?.step).toBe(2);
    expect(engine.getVisualState(0.75).nextTrigger).toBe('other_dog');
    engine.judgePress(1.5); // 1/3 practice on Step 2
    expect(engine.getBrainState().stepPracticeCount).toBe(1);
    engine.resetBrain();
    expect(engine.getBrainState().stepPracticeCount).toBe(0);
    expect(engine.getBrainState().stepPracticeRequired).toBe(0);
    expect(engine.getVisualState(1.8).nextTrigger).toBe('tree');
    expect(engine.getVisualState(2.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'sniff',
    });

    // 2. Toggling Progressive Triggers Off (All Triggers) clears pending showcase queue and practice counter
    engine.start(10);
    expect(engine.judgePress(10.5).unlockedStep?.step).toBe(2);
    expect(engine.getVisualState(10.75).nextTrigger).toBe('other_dog');
    engine.updateTuning({ progressiveTriggersEnabled: false }, 10.8);
    expect(engine.getBrainState().stepPracticeCount).toBe(0);
    expect(engine.getBrainState().stepPracticeRequired).toBe(0);
    // Cycle 1 consumes already-previewed other_dog, but behavior is sampled normally (0.0 -> wag, NOT forced sniff)
    // and Cycle 2 is NOT forced to other_dog -> bark!
    const afterAllTriggers1 = engine.getVisualState(11.25);
    expect(afterAllTriggers1.trigger).toBe('other_dog');
    expect(afterAllTriggers1.behavior).toBe('wag');
    const afterAllTriggers2 = engine.getVisualState(12.25);
    expect(afterAllTriggers2.trigger).toBe('tree');
    expect(afterAllTriggers2.behavior).toBe('sniff');

    // 3. Restart (start) clears pending showcase queue and practice counter
    engine.updateTuning({ progressiveTriggersEnabled: true });
    engine.start(20);
    expect(engine.judgePress(20.5).unlockedStep?.step).toBe(2);
    expect(engine.getVisualState(20.75).nextTrigger).toBe('other_dog');
    engine.judgePress(21.5);
    expect(engine.getBrainState().stepPracticeCount).toBe(1);
    engine.start(30);
    expect(engine.getBrainState().stepPracticeCount).toBe(0);
    expect(engine.getVisualState(30.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'sniff',
      nextTrigger: 'tree',
    });

    // 4. Game Over clears showcase state and hides nextTrigger; restarting clears practice counter
    expect(engine.judgePress(30.5).unlockedStep?.step).toBe(2);
    // Cycle 1 (Showcase 1: other_dog -> sniff) -> hit; Cycle 2 (Showcase 2: other_dog -> bark) -> press red -> death!
    engine.judgePress(31.5);
    expect(engine.getBrainState().stepPracticeCount).toBe(1);
    const deathPress = engine.judgePress(32.5);
    expect(deathPress.outcome).toBe('wrong-color');
    expect(deathPress.justDied).toBe(true);
    expect(engine.getVisualState(32.6).nextTrigger).toBeNull();
    engine.start(40);
    expect(engine.getBrainState().stepPracticeCount).toBe(0);
    expect(engine.getBrainState().unlockedStepCount).toBe(1);
  });

  it('pre-rolls nextTrigger in VisualState and consumes it as the next cycle trigger while sampling behavior fresh', () => {
    // Cycle 0: trigger 0.0 (tree), behavior 0.1 (sniff, green) -> nextTrigger roll 0.3 (other_dog)
    // Cycle 1: consumes nextTrigger (other_dog), behavior 0.1 (wag, green) -> nextTrigger roll 0.6 (person)
    // Cycle 2: consumes nextTrigger (person), behavior 0.9 (bark, red) -> nextTrigger roll 0.9 (squirrel)
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.1, 0.3, 0.1, 0.6, 0.9, 0.9]),
      tuning: { progressiveTriggersEnabled: false },
    });

    // Idle state has nextTrigger = null
    expect(engine.getVisualState(0).nextTrigger).toBeNull();

    engine.start(0);

    // Cycle 0: active is tree, previewed nextTrigger is other_dog
    const cycle0 = engine.getVisualState(0.25);
    expect(cycle0.trigger).toBe('tree');
    expect(cycle0.nextTrigger).toBe('other_dog');

    // Still in cycle 0 on landing beat: nextTrigger stays stable
    expect(engine.getVisualState(0.75).nextTrigger).toBe('other_dog');

    // Cycle 1: consumes previously previewed other_dog, previews person
    const cycle1 = engine.getVisualState(1.25);
    expect(cycle1.trigger).toBe('other_dog');
    expect(cycle1.behavior).toBe('wag');
    expect(cycle1.nextTrigger).toBe('person');

    // Cycle 2: consumes previously previewed person, previews squirrel
    const cycle2 = engine.getVisualState(2.25);
    expect(cycle2.trigger).toBe('person');
    expect(cycle2.behavior).toBe('bark');
    expect(cycle2.nextTrigger).toBe('squirrel');

    // Stop returns nextTrigger to null
    engine.stop();
    expect(engine.getVisualState(3.0).nextTrigger).toBeNull();
  });

  it('keeps nextTrigger consistent with Progressive Triggers, unlocks, Reset Brain, and restart', () => {
    // Roll 0.1 during tree mastery hits (green), then 0.9 when testing all-triggers lookahead (squirrel)
    let roll = 0.1;
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => roll,
      brainOptions: {
        greenReinforcementStep: 0.15,
      },
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
      },
    });

    engine.start(0);

    // Only Tree is unlocked initially -> both active and nextTrigger must be tree
    const cycle0 = engine.getVisualState(0.25);
    expect(cycle0.trigger).toBe('tree');
    expect(cycle0.nextTrigger).toBe('tree');

    // Hit cycle 0 (Tree 50% -> 65%, no unlock)
    engine.judgePress(0.5);
    expect(engine.getVisualState(0.75).nextTrigger).toBe('tree');

    // Cycle 1: Hit Tree (65% -> 80% >= 75%) unlocks Other Dog -> nextTrigger immediately queues other_dog!
    expect(engine.getVisualState(1.25).trigger).toBe('tree');
    const unlockHit = engine.judgePress(1.5);
    expect(unlockHit.unlockedStep).toMatchObject({
      step: 2,
      kind: 'trigger',
      trigger: 'other_dog',
    });
    expect(engine.getVisualState(1.75).nextTrigger).toBe('other_dog');

    // Reset Brain mid-run clears queued other_dog and re-rolls from unlocked pool (tree only)
    engine.resetBrain();
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);
    expect(engine.getVisualState(1.8).nextTrigger).toBe('tree');
    expect(engine.getVisualState(2.25).trigger).toBe('tree');

    // Toggle Progressive Triggers Off -> squirrel can be queued; toggling back On re-rolls to unlocked tree
    roll = 0.9;
    engine.updateTuning({ progressiveTriggersEnabled: false }, 2.3);
    // Advance to cycle 3 so nextTrigger rolls from all 4 (0.9 -> squirrel)
    const cycle3 = engine.getVisualState(3.25);
    expect(cycle3.nextTrigger).toBe('squirrel');

    // Toggling Progressive Triggers back On immediately replaces locked squirrel nextTrigger with tree
    engine.updateTuning({ progressiveTriggersEnabled: true }, 3.3);
    expect(engine.getVisualState(3.35).nextTrigger).toBe('tree');
    expect(engine.getVisualState(4.25).trigger).toBe('tree');

    // Restarting clears nextTrigger and starts fresh from unlocked pool
    engine.start(10);
    expect(engine.getVisualState(10.25)).toMatchObject({
      trigger: 'tree',
      nextTrigger: 'tree',
    });
  });

  it('applies the new unlock threshold before recomputing unlocked steps when progressiveTriggersEnabled and triggerUnlockThresholdPct change together', () => {
    // RNG 0.0 -> always selects tree -> sniff (green)
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.0,
      tuning: {
        autoSpeedUpEnabled: false,
        progressiveTriggersEnabled: false,
        triggerUnlockThresholdPct: 60,
      },
    });

    engine.start(0);
    // Two good hits on Tree while progressive is Off: 0.50 -> 0.56 -> 0.62 (> 60%, < 75%)
    engine.judgePress(0.5);
    engine.judgePress(1.5);
    expect(engine.getBrainState().triggers.tree.greenProbability).toBe(0.62);

    // Turning progressive On and raising threshold to 75% in one call (like tuner Reset)
    // must evaluate Tree's 62% against the new 75% threshold, keeping Other Dog locked.
    engine.updateTuning(
      {
        progressiveTriggersEnabled: true,
        triggerUnlockThresholdPct: 75,
      },
      1.75,
    );
    expect(engine.getBrainState().triggerUnlockThreshold).toBe(0.75);
    expect(engine.getBrainState().unlockedStepCount).toBe(1);
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);
  });
});
