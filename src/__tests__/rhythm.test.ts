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
    // Cycle 0: trigger 0.0 -> person, behavior 0.1 -> wag (green)
    // Cycle 1: trigger 0.4 -> tree, behavior 0.9 -> zoomies (red)
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.1, 0.4, 0.9]),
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

    // Beat 0 (even): jumping, Person -> wag (green)
    const beat0Mid = engine.getVisualState(0.25);
    expect(beat0Mid.isJumpBeat).toBe(true);
    expect(beat0Mid.jumpHeight).toBeCloseTo(1, 6);
    expect(beat0Mid.boxColor).toBe('green');
    expect(beat0Mid.trigger).toBe('person');
    expect(beat0Mid.behavior).toBe('wag');

    // Beat 1 (odd): resting on ground, still Person -> wag (green)
    const beat1Start = engine.getVisualState(0.5);
    expect(beat1Start.isJumpBeat).toBe(false);
    expect(beat1Start.isLandingBeat).toBe(true);
    expect(beat1Start.jumpHeight).toBe(0);
    expect(beat1Start.boxColor).toBe('green');
    expect(beat1Start.trigger).toBe('person');
    expect(beat1Start.behavior).toBe('wag');

    const beat1Mid = engine.getVisualState(0.75);
    expect(beat1Mid.jumpHeight).toBe(0);
    expect(beat1Mid.boxColor).toBe('green');

    // Beat 2 (even): new jump, Tree -> zoomies (red)
    const beat2Mid = engine.getVisualState(1.25);
    expect(beat2Mid.isJumpBeat).toBe(true);
    expect(beat2Mid.jumpHeight).toBeCloseTo(1, 6);
    expect(beat2Mid.boxColor).toBe('red');
    expect(beat2Mid.trigger).toBe('tree');
    expect(beat2Mid.behavior).toBe('zoomies');

    // Beat 3 (odd): resting, stays Tree -> zoomies (red)
    const beat3Mid = engine.getVisualState(1.75);
    expect(beat3Mid.isLandingBeat).toBe(true);
    expect(beat3Mid.jumpHeight).toBe(0);
    expect(beat3Mid.boxColor).toBe('red');
    expect(beat3Mid.trigger).toBe('tree');
    expect(beat3Mid.behavior).toBe('zoomies');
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
    expect(engine.consumeMissedGreenBeat(0.63)).toBe(1);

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
    expect(engine.consumeMissedGreenBeat(1.025)).toBe(1);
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
    // Cycle 0: trigger 0.0 (person), behavior 0.2 -> wag (green). Hit raises person green 0.5 -> 0.6.
    // Cycle 1: trigger 0.0 (person), behavior 0.55 -> wag (green, since 0.55 < 0.6).
    // Cycle 2: trigger 0.4 (tree), behavior 0.55 -> zoomies (red, since tree is still at 0.5!).
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.2, 0.0, 0.55, 0.4, 0.55]),
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
      },
    });
    engine.start(0);

    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.5);

    const hit0 = engine.judgePress(0.5);
    expect(hit0).toMatchObject({
      outcome: 'hit',
      boxColor: 'green',
      trigger: 'person',
      behavior: 'wag',
      score: 1,
    });
    expect(hit0.brain.triggers.person.greenProbability).toBe(0.6);
    expect(hit0.brain.triggers.tree.greenProbability).toBe(0.5);

    // Cycle 1 (person) uses updated 0.6 green probability -> 0.55 becomes wag (green)
    expect(engine.getVisualState(1.25)).toMatchObject({
      trigger: 'person',
      behavior: 'wag',
      boxColor: 'green',
    });

    // Cycle 2 (tree) is still untrained at 0.5 -> 0.55 becomes zoomies (red)
    expect(engine.getVisualState(2.25)).toMatchObject({
      trigger: 'tree',
      behavior: 'zoomies',
      boxColor: 'red',
    });
  });

  it('reinforces red on on-beat red presses (wrong-color) without awarding points or exceeding 50% red', () => {
    // All 3 cycles roll trigger 0.0 (person):
    // Cycle 0: behavior 0.2 -> wag (green). Hit raises person greenProb 0.5 -> 0.6.
    // Cycle 1: behavior 0.8 -> pee (red). Press lowers person greenProb 0.6 -> 0.5.
    // Cycle 2: behavior 0.55 -> bark (red). Press keeps person greenProb clamped at 0.5.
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
      trigger: 'person',
      behavior: 'wag',
      score: 1,
    });
    expect(greenHit.brain.triggers.person.greenProbability).toBe(0.6);

    const redPressPullback = engine.judgePress(1.5);
    expect(redPressPullback).toMatchObject({
      outcome: 'wrong-color',
      boxColor: 'red',
      trigger: 'person',
      score: 1,
    });
    expect(redPressPullback.brain.triggers.person.greenProbability).toBe(0.5);
    expect(redPressPullback.brain.triggers.person.redProbability).toBe(0.5);

    // Cycle 2 uses updated 0.5 green probability -> 0.55 becomes red
    expect(engine.getVisualState(2.25).boxColor).toBe('red');

    // Another on-beat red press at 50/50 never pushes red above 50%
    const redPressAtFloor = engine.judgePress(2.5);
    expect(redPressAtFloor).toMatchObject({
      outcome: 'wrong-color',
      boxColor: 'red',
      score: 1,
    });
    expect(redPressAtFloor.brain.triggers.person.greenProbability).toBe(0.5);
    expect(redPressAtFloor.brain.triggers.person.redProbability).toBe(0.5);
  });

  it('does not reinforce on too-early, too-late, or duplicate presses, and penalizes missed green beats once', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.1, // always person -> wag (green)
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
        greenMissStep: 0.04,
      },
    });
    engine.start(0);

    // Train person green above 50% on cycle 0 (0.50 -> 0.60) so a subsequent miss dip is observable
    const initialHit = engine.judgePress(0.5);
    expect(initialHit.outcome).toBe('hit');
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.6);

    // Off-beat presses on cycle 1 (beat 3 at t = 1.5s) do not alter probability
    const early = engine.judgePress(1.5 - 0.15);
    expect(early.outcome).toBe('too-early');
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.6);

    const late = engine.judgePress(1.5 + 0.15);
    expect(late.outcome).toBe('too-late');
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.6);

    // Missed green beat on cycle 1 lowers person green probability once by greenMissStep (0.60 -> 0.56)
    expect(engine.consumeMissedGreenBeat(1.7)).toBe(3);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.56);

    // Additional miss checks or another late press on the same cycle do not double-penalize
    expect(engine.consumeMissedGreenBeat(1.75)).toBeNull();
    const secondLate = engine.judgePress(1.5 + 0.2);
    expect(secondLate.outcome).toBe('too-late');
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.56);

    // On-beat hit on cycle 2 (beat 5 at t = 2.5s) reinforces once (0.56 -> 0.66)
    const hit = engine.judgePress(2.5);
    expect(hit.outcome).toBe('hit');
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.66);

    // Duplicate press on cycle 2 does not reinforce again or trigger a miss penalty
    const dup = engine.judgePress(2.52);
    expect(dup.outcome).toBe('duplicate');
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.66);
    expect(engine.consumeMissedGreenBeat(2.7)).toBeNull();
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.66);
  });

  it('does not penalize missed red beats and clamps repeated green misses at 50% green / 50% red', () => {
    // All cycles roll trigger 0.0 (person):
    // Cycle 0 rolls behavior 0.9 -> red (missed red beat leaves probability unchanged).
    // Subsequent cycles roll behavior 0.0 -> green (missed green beats lower person green to 0.5 floor).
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
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.6);

    // Cycle 1 is green; missing beat 3 (t = 1.5s) dips person green 0.60 -> 0.54
    expect(engine.getVisualState(1.25).boxColor).toBe('green');
    expect(engine.consumeMissedGreenBeat(1.7)).toBe(3);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.54);

    // Cycle 2 is green; missing beat 5 (t = 2.5s) dips person green 0.54 -> 0.50 (clamped at 50% floor)
    expect(engine.getVisualState(2.25).boxColor).toBe('green');
    expect(engine.consumeMissedGreenBeat(2.7)).toBe(5);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.5);
    expect(engine.getBrainState().triggers.person.redProbability).toBe(0.5);

    // Cycle 3 is green; missing beat 7 (t = 3.5s) stays clamped at 0.50
    expect(engine.getVisualState(3.25).boxColor).toBe('green');
    expect(engine.consumeMissedGreenBeat(3.7)).toBe(7);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.5);
    expect(engine.getBrainState().triggers.person.redProbability).toBe(0.5);
  });

  it('resets the brain on engine.start() and via engine.resetBrain()', () => {
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: () => 0.1, // always person -> wag (green)
      tuning: { progressiveTriggersEnabled: false },
      brainOptions: {
        greenReinforcementStep: 0.1,
        redReinforcementStep: 0.1,
      },
    });
    engine.start(0);

    engine.judgePress(0.5);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.6);

    engine.resetBrain();
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.5);

    engine.judgePress(1.5);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.6);

    // Restarting the game also resets all triggers to neutral 50/50
    engine.start(10);
    expect(engine.getBrainState().greenProbability).toBe(0.5);
    expect(engine.getBrainState().redProbability).toBe(0.5);
    expect(engine.getBrainState().triggers.person.greenProbability).toBe(0.5);
  });

  it('progressively unlocks Person and Squirrel via gameplay, records telemetry unlock events, and resets on resetBrain/restart', () => {
    // Roll 0.9 for trigger (picks latest unlocked trigger), 0.1 for behavior (always green)
    let call = 0;
    const engine = new RhythmGameEngine({
      initialBpm: 120, // landing beats at 0.5s, 1.5s, 2.5s, ...
      random: () => {
        const isTriggerRoll = call % 2 === 0;
        call += 1;
        return isTriggerRoll ? 0.9 : 0.1;
      },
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
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);

    // Cycle 0: Tree 0.50 -> 0.65 (no unlock yet)
    const hit0 = engine.judgePress(0.5);
    expect(hit0.trigger).toBe('tree');
    expect(hit0.unlockedTriggers).toEqual([]);

    // Cycle 1: Tree 0.65 -> 0.80 (>= 0.75) unlocks Person!
    const hit1 = engine.judgePress(1.5);
    expect(hit1.trigger).toBe('tree');
    expect(hit1.unlockedTriggers).toEqual(['person']);
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree', 'person']);

    // Cycle 2: trigger roll 0.9 now selects Person -> wag (green), 0.50 -> 0.65
    const hit2 = engine.judgePress(2.5);
    expect(hit2.trigger).toBe('person');
    expect(hit2.unlockedTriggers).toEqual([]);

    // Cycle 3: Person 0.65 -> 0.80 (>= 0.75) unlocks Squirrel!
    const hit3 = engine.judgePress(3.5);
    expect(hit3.trigger).toBe('person');
    expect(hit3.unlockedTriggers).toEqual(['squirrel']);
    expect(engine.getBrainState().unlockedTriggers).toEqual([
      'tree',
      'person',
      'squirrel',
    ]);

    // Telemetry recorded both unlock events
    const tel = engine.getTelemetry();
    expect(tel.brainContext.unlockEvents.map((e) => e.trigger)).toEqual([
      'person',
      'squirrel',
    ]);
    expect(tel.brainContext.unlockedTriggers).toEqual([
      'tree',
      'person',
      'squirrel',
    ]);

    // resetBrain() returns unlocked progression back to Tree only
    engine.resetBrain();
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);

    // Restarting after a run also resets unlocked progression back to Tree only
    engine.updateTuning({ progressiveTriggersEnabled: false });
    expect(engine.getBrainState().unlockedTriggers).toEqual([
      'tree',
      'person',
      'squirrel',
    ]);
    engine.updateTuning({ progressiveTriggersEnabled: true });
    engine.start(10);
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);
    expect(engine.getTelemetry().brainContext.unlockEvents).toEqual([]);
  });

  it('pre-rolls nextTrigger in VisualState and consumes it as the next cycle trigger while sampling behavior fresh', () => {
    // Cycle 0: trigger 0.0 (person), behavior 0.1 (wag, green) -> nextTrigger roll 0.8 (squirrel)
    // Cycle 1: consumes nextTrigger (squirrel), behavior 0.1 (sniff, green) -> nextTrigger roll 0.4 (tree)
    // Cycle 2: consumes nextTrigger (tree), behavior 0.9 (zoomies, red) -> nextTrigger roll 0.0 (person)
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.1, 0.8, 0.1, 0.4, 0.9, 0.0]),
      tuning: { progressiveTriggersEnabled: false },
    });

    // Idle state has nextTrigger = null
    expect(engine.getVisualState(0).nextTrigger).toBeNull();

    engine.start(0);

    // Cycle 0: active is person, previewed nextTrigger is squirrel
    const cycle0 = engine.getVisualState(0.25);
    expect(cycle0.trigger).toBe('person');
    expect(cycle0.nextTrigger).toBe('squirrel');

    // Still in cycle 0 on landing beat: nextTrigger stays stable
    expect(engine.getVisualState(0.75).nextTrigger).toBe('squirrel');

    // Cycle 1: consumes previously previewed squirrel, previews tree
    const cycle1 = engine.getVisualState(1.25);
    expect(cycle1.trigger).toBe('squirrel');
    expect(cycle1.nextTrigger).toBe('tree');

    // Cycle 2: consumes previously previewed tree, previews person
    const cycle2 = engine.getVisualState(2.25);
    expect(cycle2.trigger).toBe('tree');
    expect(cycle2.behavior).toBe('zoomies');
    expect(cycle2.nextTrigger).toBe('person');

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

    // Cycle 1: Hit Tree (65% -> 80% >= 75%) unlocks Person -> nextTrigger immediately queues person!
    expect(engine.getVisualState(1.25).trigger).toBe('tree');
    const unlockHit = engine.judgePress(1.5);
    expect(unlockHit.unlockedTriggers).toEqual(['person']);
    expect(engine.getVisualState(1.75).nextTrigger).toBe('person');

    // Reset Brain mid-run clears queued person and re-rolls from unlocked pool (tree only)
    engine.resetBrain();
    expect(engine.getBrainState().unlockedTriggers).toEqual(['tree']);
    expect(engine.getVisualState(1.8).nextTrigger).toBe('tree');
    expect(engine.getVisualState(2.25).trigger).toBe('tree');

    // Toggle Progressive Triggers Off -> squirrel can be queued; toggling back On re-rolls to unlocked tree
    roll = 0.9;
    engine.updateTuning({ progressiveTriggersEnabled: false }, 2.3);
    // Advance to cycle 3 so nextTrigger rolls from all 3 (0.9 -> squirrel)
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
});
