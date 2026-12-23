import { describe, expect, it } from 'vitest';
import { RhythmGameEngine } from '../rhythm/gameEngine';
import {
  buildTelemetryExportPayload,
  computeTimingMetrics,
  getBpmBandId,
  MAX_RUN_HISTORY,
  RunHistoryStore,
  type StorageLike,
} from '../rhythm/telemetry';
import { DEFAULT_GAME_TUNING } from '../rhythm/tuning';

function createSequenceRandom(values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index % values.length] ?? 0;
    index += 1;
    return value;
  };
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('computeTimingMetrics & BPM band helpers', () => {
  it('computes mean signed offset, population std dev, p90 absolute offset, and last hit offset', () => {
    expect(computeTimingMetrics([], null)).toEqual({
      sampleCount: 0,
      meanOffsetMs: null,
      stdDevMs: null,
      p90AbsOffsetMs: null,
      lastHitOffsetMs: null,
    });

    // 10 samples with signed offsets -> abs values are 10..100
    const samples = [-10, 20, -30, 40, -50, 60, -70, 80, -90, 100];
    const metrics = computeTimingMetrics(samples, 100);
    // Mean = (-10+20-30+40-50+60-70+80-90+100)/10 = 50 / 10 = 5
    expect(metrics.sampleCount).toBe(10);
    expect(metrics.meanOffsetMs).toBe(5);
    expect(metrics.lastHitOffsetMs).toBe(100);
    // Sorted abs: [10,20,30,40,50,60,70,80,90,100], ceil(0.9*10)-1 = 8 -> 90
    expect(metrics.p90AbsOffsetMs).toBe(90);
    // Variance = mean((x - 5)^2) = (225+225+1225+1225+3025+3025+5625+5625+9025+9025)/10 = 3825
    expect(metrics.stdDevMs).toBeCloseTo(Math.sqrt(3825), 2);
  });

  it('classifies BPM into expected buckets', () => {
    expect(getBpmBandId(60)).toBe('lt80');
    expect(getBpmBandId(79.9)).toBe('lt80');
    expect(getBpmBandId(80)).toBe('80-99');
    expect(getBpmBandId(99)).toBe('80-99');
    expect(getBpmBandId(100)).toBe('100-119');
    expect(getBpmBandId(119)).toBe('100-119');
    expect(getBpmBandId(120)).toBe('120-139');
    expect(getBpmBandId(139)).toBe('120-139');
    expect(getBpmBandId(140)).toBe('140+');
    expect(getBpmBandId(180)).toBe('140+');
  });
});

describe('RhythmGameEngine telemetry tracking', () => {
  it('tracks Green Hit %, Red Avoid %, off-beat %, timing offsets, net streak delta per 10 beats, and Cube Brain spawns', () => {
    // 120 BPM => 0.5s per beat. Odd landing beats: 1 (0.5s), 3 (1.5s), 5 (2.5s), 7 (3.5s)
    // Cycles: 0=green, 1=red, 2=green, 3=red
    const engine = new RhythmGameEngine({
      random: createSequenceRandom([0.1, 0.9, 0.1, 0.9]),
      historyStorage: null,
      tuning: {
        startingBpm: 120,
        autoSpeedUpEnabled: false,
        startingStreak: 50,
        maxStreak: 100,
        greenHitGain: 6,
        redAvoidGain: 2,
        missedGreenPenalty: 12,
        redHitPenalty: 18,
        offBeatPenalty: 8,
      },
    });

    engine.start(0);

    // Cycle 0 (green): hit at beat 1 + 20ms (t = 0.52s) -> streak +6 (56)
    engine.update(0.1);
    const hit1 = engine.judgePress(0.52);
    expect(hit1.outcome).toBe('hit');

    // Cycle 1 (red): avoid past beat 3 + 120ms (t = 1.65s) -> streak +2 (58)
    engine.update(1.1);
    const avoid1 = engine.update(1.65);
    expect(avoid1.avoidedRedBeat).toBe(3);

    // Cycle 2 (green): off-beat press too early at t = 2.3s (-200ms) -> streak -8 (50), then miss beat 5 at t = 2.65s -> streak -12 (38)
    engine.update(2.1);
    const offBeat = engine.judgePress(2.3);
    expect(offBeat.outcome).toBe('too-early');
    const miss1 = engine.update(2.65);
    expect(miss1.missedGreenBeat).toBe(5);

    // Cycle 3 (red): press on red at beat 7 - 40ms (t = 3.46s) -> streak -18 (20)
    engine.update(3.1);
    const redHit = engine.judgePress(3.46);
    expect(redHit.outcome).toBe('wrong-color');

    // Advance to beat 10 (t = 5.0s) so beatsElapsed = 10
    engine.update(5.0);

    const tel = engine.getTelemetry();

    // Green: 1 hit, 1 missed => 50%
    expect(tel.actions.greenHits).toBe(1);
    expect(tel.actions.missedGreens).toBe(1);
    expect(tel.actions.totalGreenBeats).toBe(2);
    expect(tel.actions.greenHitRate).toBeCloseTo(0.5, 5);

    // Red: 1 avoided, 1 hit => 50%
    expect(tel.actions.redAvoids).toBe(1);
    expect(tel.actions.redHits).toBe(1);
    expect(tel.actions.totalRedBeats).toBe(2);
    expect(tel.actions.redAvoidRate).toBeCloseTo(0.5, 5);

    // Off-beat: 1 out of 3 total presses (1 green hit + 1 off-beat + 1 red hit)
    expect(tel.actions.offBeatPresses).toBe(1);
    expect(tel.actions.totalPresses).toBe(3);
    expect(tel.actions.offBeatRate).toBeCloseTo(1 / 3, 5);

    // Cumulative streak delta: +6 + 2 - 8 - 12 - 18 = -30 over 10 beats => -30 per 10 beats
    expect(tel.actions.cumulativeStreakDelta).toBe(-30);
    expect(tel.actions.beatsElapsed).toBeCloseTo(10, 2);
    expect(tel.actions.netStreakDeltaPer10Beats).toBeCloseTo(-30, 1);

    // Timing accuracy across 2 judged presses: +20ms and -40ms
    expect(tel.timing.sampleCount).toBe(2);
    expect(tel.timing.meanOffsetMs).toBeCloseTo(-10, 1);
    expect(tel.timing.stdDevMs).toBeCloseTo(30, 1);
    expect(tel.timing.p90AbsOffsetMs).toBeCloseTo(40, 1);
    expect(tel.timing.lastHitOffsetMs).toBeCloseTo(-40, 1);

    // BPM at first miss was recorded on the off-beat press at 120 BPM
    expect(tel.bpmAtFirstMiss).toBe(120);
    expect(tel.bpmAtDeath).toBeNull();

    // Cube Brain context: spawned boxes match cycle creations
    expect(tel.brainContext.totalSpawnedBoxes).toBeGreaterThanOrEqual(4);
    expect(tel.brainContext.spawnedGreenCount).toBeGreaterThanOrEqual(2);
    expect(tel.brainContext.spawnedRedCount).toBeGreaterThanOrEqual(2);
    expect(
      (tel.brainContext.actualGreenRate ?? 0) +
        (tel.brainContext.actualRedRate ?? 0),
    ).toBeCloseTo(1, 5);
    expect(tel.brainContext.greenProbability).toBe(
      engine.getBrainState().greenProbability,
    );
  });

  it('buckets performance across BPM bands and records BPM at first miss and BPM at death', () => {
    // Start at 90 BPM (band 80-99), ramp +30 BPM every 2 beats (to 120 BPM = band 120-139, then 150 BPM = band 140+)
    const engine = new RhythmGameEngine({
      random: createSequenceRandom([0.1, 0.1, 0.1]), // all green
      historyStorage: null,
      tuning: {
        startingBpm: 90,
        autoSpeedUpEnabled: true,
        bpmIncreaseAmount: 30,
        bpmIncreaseInterval: 2,
        bpmIncreaseUnit: 'beats',
        maxBpm: 150,
        startingStreak: 20,
        maxStreak: 100,
        deathThreshold: 0,
        greenHitGain: 5,
        missedGreenPenalty: 15,
      },
    });

    engine.start(0);

    // Beat 1 at 90 BPM: t = 60/90 = 0.6667s -> hit green in 80-99 band (streak 20 -> 25)
    engine.update(0.2);
    const beat1Time = engine.clock.getTimeForBeat(1);
    expect(engine.judgePress(beat1Time).outcome).toBe('hit');

    // Beat 2 at 90 BPM: t = 120/90 = 1.3333s -> ramps to 120 BPM!
    const beat2Time = engine.clock.getTimeForBeat(2);
    const ramp1 = engine.update(beat2Time + 0.01);
    expect(ramp1.bpmChanged).toBe(true);
    expect(ramp1.currentBpm).toBe(120);

    // Miss beat 3 at 120 BPM (streak 25 -> 10) -> first miss recorded at 120 BPM in 120-139 band
    const beat3Time = engine.clock.getTimeForBeat(3);
    const miss1 = engine.update(beat3Time + 0.2);
    expect(miss1.missedGreenBeat).toBe(3);
    expect(miss1.justDied).toBe(false);

    // Beat 4 at 120 BPM -> ramps to 150 BPM!
    const beat4Time = engine.clock.getTimeForBeat(4);
    const ramp2 = engine.update(beat4Time + 0.01);
    expect(ramp2.bpmChanged).toBe(true);
    expect(ramp2.currentBpm).toBe(150);

    // Miss beat 5 at 150 BPM (streak 10 -> 0) -> death at 150 BPM in 140+ band
    const beat5Time = engine.clock.getTimeForBeat(5);
    const miss2 = engine.update(beat5Time + 0.2);
    expect(miss2.missedGreenBeat).toBe(5);
    expect(miss2.justDied).toBe(true);

    const tel = engine.getTelemetry();
    expect(tel.bpmAtFirstMiss).toBe(120);
    expect(tel.bpmAtDeath).toBe(150);
    expect(tel.streakDynamics.deathReason).toBe('missed-green');

    const band80 = tel.bpmBands.find((b) => b.id === '80-99');
    const band120 = tel.bpmBands.find((b) => b.id === '120-139');
    const band140 = tel.bpmBands.find((b) => b.id === '140+');

    expect(band80).toMatchObject({
      greenHits: 1,
      missedGreens: 0,
      greenHitRate: 1,
    });
    expect(band120).toMatchObject({
      greenHits: 0,
      missedGreens: 1,
      greenHitRate: 0,
    });
    expect(band140).toMatchObject({
      greenHits: 0,
      missedGreens: 1,
      greenHitRate: 0,
    });
  });

  it('tracks danger-zone time percentage, danger drops, and recoveries above 50%', () => {
    const engine = new RhythmGameEngine({
      random: () => 0.1, // always green
      historyStorage: null,
      tuning: {
        startingBpm: 120, // 0.5s/beat
        autoSpeedUpEnabled: false,
        startingStreak: 40, // 40% (not danger)
        maxStreak: 100,
        deathThreshold: 0,
        greenHitGain: 35,
        offBeatPenalty: 20,
      },
    });

    engine.start(0);

    // t = 0..1.0s at 40% (safe)
    engine.update(1.0);

    // Off-beat press at t = 1.0s drops streak 40 -> 20 (20% <= 25% danger zone!)
    const drop = engine.judgePress(1.0);
    expect(drop.outcome).toBe('too-early');
    expect(drop.streak.normalized).toBeCloseTo(0.2, 5);

    // Stay in danger zone from t = 1.0s to t = 2.0s (1.0s in danger)
    // Hit beat 5 at t = 2.5s? Let's just sample at t = 1.5s then hit beat 3 at t = 1.5s!
    // Wait: at t = 1.5s, beat 3 is green landing -> hit raises streak 20 -> 55 (55% > 50% recovery!)
    const recover = engine.judgePress(1.5);
    expect(recover.outcome).toBe('hit');
    expect(recover.streak.normalized).toBeCloseTo(0.55, 5);

    // Continue safely from t = 1.5s to t = 2.0s (0.5s safe)
    engine.update(2.0);

    const tel = engine.getTelemetry();
    // Total tracked = 2.0s; danger zone = 0.5s (1.0s..1.5s) => 25%
    expect(tel.streakDynamics.trackedTimeSec).toBeCloseTo(2.0, 2);
    expect(tel.streakDynamics.dangerZoneTimeSec).toBeCloseTo(0.5, 2);
    expect(tel.streakDynamics.dangerZoneRatio).toBeCloseTo(0.25, 2);
    expect(tel.streakDynamics.dangerDrops).toBe(1);
    expect(tel.streakDynamics.recoveries).toBe(1);
    expect(tel.streakDynamics.inDangerZone).toBe(false);
  });

  it('records completed runs into capped RunHistoryStore, persists to storage, resets per-run telemetry, and exports JSON payload', () => {
    const storage = createMemoryStorage();
    const engine = new RhythmGameEngine({
      random: () => 0.9, // always red
      historyStorage: storage,
      maxRunHistory: 3,
      tuning: {
        startingBpm: 120,
        autoSpeedUpEnabled: false,
        startingStreak: 10,
        maxStreak: 100,
        deathThreshold: 0,
        redHitPenalty: 10,
      },
    });

    // Complete 4 quick runs; history should cap at 3 most recent runs
    for (let i = 0; i < 4; i += 1) {
      const startT = i * 5;
      engine.start(startT);
      // Verify per-run telemetry resets cleanly on start()
      expect(engine.getTelemetry().actions.totalPresses).toBe(0);
      expect(engine.getTelemetry().bpmAtDeath).toBeNull();

      // Hit red at beat 1 (startT + 0.5s) -> instant death
      const res = engine.judgePress(startT + 0.5);
      expect(res.justDied).toBe(true);
    }

    const history = engine.getRunHistory();
    expect(history).toHaveLength(3);
    // Most recent first: ids 4, 3, 2
    expect(history.map((r) => r.id)).toEqual([4, 3, 2]);
    expect(history[0]).toMatchObject({
      deathReason: 'wrong-color',
      bpmAtDeath: 120,
      bpmAtFirstMiss: 120,
      peakBpm: 120,
      redAvoidRate: 0,
    });
    expect(history[0]?.tuning.startingBpm).toBe(120);

    // Reloading a fresh RunHistoryStore from the same storage restores the 3 runs
    const reloaded = new RunHistoryStore({ storage, maxEntries: 3 });
    expect(reloaded.getAll()).toHaveLength(3);
    expect(reloaded.getAll()[0]?.id).toBe(4);

    // Export payload includes currentRun, activeTuning, and runHistory and serializes cleanly
    const payload = engine.getTelemetryExportPayload();
    expect(payload.activeTuning).toEqual(engine.getTuning());
    expect(payload.runHistory).toHaveLength(3);
    expect(payload.currentRun.bpmAtDeath).toBe(120);
    expect(() => JSON.stringify(payload)).not.toThrow();

    // Clear history empties both in-memory and storage
    engine.clearRunHistory();
    expect(engine.getRunHistory()).toHaveLength(0);
    expect(new RunHistoryStore({ storage }).getAll()).toHaveLength(0);

    // Default max history constant is 10
    expect(MAX_RUN_HISTORY).toBe(10);
    const manualExport = buildTelemetryExportPayload({
      currentRun: engine.getTelemetry(),
      activeTuning: DEFAULT_GAME_TUNING,
      runHistory: [],
      exportedAt: '2026-12-23T00:00:00.000Z',
    });
    expect(manualExport.exportedAt).toBe('2026-12-23T00:00:00.000Z');
  });
});
