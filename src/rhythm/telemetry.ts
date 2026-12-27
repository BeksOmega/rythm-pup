import {
  type ActiveBoxColor,
  type BehaviorType,
  type ProgressionStep,
  type ProgressionStepKind,
  TRIGGERS,
  type TriggerType,
} from './behaviors';
import type { CubeBrainState } from './cubeBrain';
import type { DeathReason, HitOutcome, RunStats } from './gameEngine';
import type { GameTuningConfig } from './tuning';

export const DANGER_ZONE_THRESHOLD = 0.25;
const RECOVERY_THRESHOLD = 0.5;
export const MAX_RUN_HISTORY = 10;
const TELEMETRY_HISTORY_STORAGE_KEY = 'rythm-pup:telemetry-history:v1';

export type BpmBandId = 'lt80' | '80-99' | '100-119' | '120-139' | '140+';

interface BpmBandDefinition {
  id: BpmBandId;
  label: string;
  minBpm: number;
}

const BPM_BAND_DEFINITIONS: readonly BpmBandDefinition[] = [
  { id: 'lt80', label: '<80', minBpm: 0 },
  { id: '80-99', label: '80–99', minBpm: 80 },
  { id: '100-119', label: '100–119', minBpm: 100 },
  { id: '120-139', label: '120–139', minBpm: 120 },
  { id: '140+', label: '140+', minBpm: 140 },
] as const;

export interface BpmBandStats {
  id: BpmBandId;
  label: string;
  greenHits: number;
  missedGreens: number;
  totalGreenBeats: number;
  greenHitRate: number | null;
  redAvoids: number;
  redHits: number;
  totalRedBeats: number;
  redAvoidRate: number | null;
  offBeatPresses: number;
  totalBeats: number;
}

interface ActionBreakdownSnapshot {
  greenHits: number;
  missedGreens: number;
  totalGreenBeats: number;
  greenHitRate: number | null;
  redAvoids: number;
  redHits: number;
  totalRedBeats: number;
  redAvoidRate: number | null;
  offBeatPresses: number;
  duplicatePresses: number;
  totalPresses: number;
  offBeatRate: number | null;
  cumulativeStreakDelta: number;
  beatsElapsed: number;
  netStreakDeltaPer10Beats: number | null;
}

export interface TimingAccuracySnapshot {
  sampleCount: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
  p90AbsOffsetMs: number | null;
  lastHitOffsetMs: number | null;
}

interface StreakDynamicsSnapshot {
  dangerZoneTimeSec: number;
  trackedTimeSec: number;
  dangerZoneRatio: number;
  inDangerZone: boolean;
  dangerDrops: number;
  recoveries: number;
  deathReason: DeathReason | null;
}

interface TriggerBehaviorTelemetrySnapshot {
  behavior: BehaviorType;
  color: ActiveBoxColor;
  unlocked: boolean;
  probability: number;
  spawnedCount: number;
}

export interface TriggerTelemetrySnapshot {
  trigger: TriggerType;
  unlocked: boolean;
  greenProbability: number;
  redProbability: number;
  spawnedCount: number;
  spawnedGreenCount: number;
  spawnedRedCount: number;
  behaviors: readonly TriggerBehaviorTelemetrySnapshot[];
}

export interface ProgressionUnlockEvent {
  step: number;
  kind: ProgressionStepKind;
  trigger: TriggerType;
  behaviors: readonly BehaviorType[];
  beat: number;
  timeSec: number;
  threshold: number;
}

export interface BrainContextSnapshot {
  greenProbability: number;
  redProbability: number;
  progressiveTriggersEnabled: boolean;
  triggerUnlockThreshold: number;
  unlockedStepCount: number;
  totalSteps: number;
  nextUnlockStep: ProgressionStep | null;
  stepPracticeCount: number;
  stepPracticeRequired: number;
  unlockedTriggers: readonly TriggerType[];
  unlockEvents: readonly ProgressionUnlockEvent[];
  spawnedGreenCount: number;
  spawnedRedCount: number;
  totalSpawnedBoxes: number;
  actualGreenRate: number | null;
  actualRedRate: number | null;
  triggers: Record<TriggerType, TriggerTelemetrySnapshot>;
}

export interface TelemetrySnapshot {
  actions: ActionBreakdownSnapshot;
  timing: TimingAccuracySnapshot;
  bpmBands: BpmBandStats[];
  bpmAtFirstMiss: number | null;
  bpmAtDeath: number | null;
  streakDynamics: StreakDynamicsSnapshot;
  brainContext: BrainContextSnapshot;
}

export interface CompletedRunRecord {
  id: number;
  completedAt: string;
  durationSec: number;
  beatsSurvived: number;
  score: number;
  peakBpm: number;
  bpmAtFirstMiss: number | null;
  bpmAtDeath: number | null;
  bestCombo: number;
  deathReason: DeathReason | null;
  greenHitRate: number | null;
  redAvoidRate: number | null;
  offBeatRate: number | null;
  meanOffsetMs: number | null;
  p90AbsOffsetMs: number | null;
  dangerZoneRatio: number;
  dangerDrops: number;
  recoveries: number;
  tuning: GameTuningConfig;
}

export interface TelemetryExportPayload {
  exportedAt: string;
  currentRun: TelemetrySnapshot;
  activeTuning: GameTuningConfig;
  runHistory: CompletedRunRecord[];
}

interface MutableBpmBand {
  greenHits: number;
  missedGreens: number;
  redAvoids: number;
  redHits: number;
  offBeatPresses: number;
}

export function getBpmBandId(bpm: number): BpmBandId {
  for (let i = BPM_BAND_DEFINITIONS.length - 1; i >= 0; i -= 1) {
    const def = BPM_BAND_DEFINITIONS[i];
    if (def && bpm >= def.minBpm) {
      return def.id;
    }
  }
  return BPM_BAND_DEFINITIONS[0]?.id ?? 'lt80';
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function computeTimingMetrics(
  offsetsMs: readonly number[],
  lastHitOffsetMs: number | null,
): TimingAccuracySnapshot {
  const n = offsetsMs.length;
  if (n === 0) {
    return {
      sampleCount: 0,
      meanOffsetMs: null,
      stdDevMs: null,
      p90AbsOffsetMs: null,
      lastHitOffsetMs,
    };
  }

  let sum = 0;
  for (const offset of offsetsMs) {
    sum += offset;
  }
  const mean = sum / n;

  let sqDiffSum = 0;
  for (const offset of offsetsMs) {
    const diff = offset - mean;
    sqDiffSum += diff * diff;
  }
  const stdDev = Math.sqrt(sqDiffSum / n);

  const absSorted = offsetsMs.map((v) => Math.abs(v)).sort((a, b) => a - b);
  const p90Index = Math.min(n - 1, Math.max(0, Math.ceil(0.9 * n) - 1));
  const p90Abs = absSorted[p90Index] ?? 0;

  return {
    sampleCount: n,
    meanOffsetMs: roundTo(mean, 2),
    stdDevMs: roundTo(stdDev, 2),
    p90AbsOffsetMs: roundTo(p90Abs, 2),
    lastHitOffsetMs:
      lastHitOffsetMs !== null ? roundTo(lastHitOffsetMs, 2) : null,
  };
}

/**
 * Pure per-run telemetry accumulator tracking accuracy, timing offsets,
 * BPM-bucketed performance, streak danger-zone & recovery dynamics, and
 * cube brain spawn distribution.
 */
export class RunTelemetryTracker {
  private greenHits = 0;
  private missedGreens = 0;
  private redAvoids = 0;
  private redHits = 0;
  private offBeatPresses = 0;
  private duplicatePresses = 0;
  private cumulativeStreakDelta = 0;
  private beatsElapsed = 0;

  private timingOffsetsMs: number[] = [];
  private lastHitOffsetMs: number | null = null;

  private bpmBands = new Map<BpmBandId, MutableBpmBand>();
  private bpmAtFirstMiss: number | null = null;
  private bpmAtDeath: number | null = null;

  private lastSampleTimeSec: number | null = null;
  private trackedTimeSec = 0;
  private dangerZoneTimeSec = 0;
  private inDangerZone = false;
  private awaitingRecovery = false;
  private dangerDrops = 0;
  private recoveries = 0;
  private deathReason: DeathReason | null = null;

  private spawnedGreenCount = 0;
  private spawnedRedCount = 0;
  private unlockEvents: ProgressionUnlockEvent[] = [];
  private spawnedByTrigger: Record<
    TriggerType,
    {
      total: number;
      green: number;
      red: number;
      byBehavior: Partial<Record<BehaviorType, number>>;
    }
  > = {
    tree: { total: 0, green: 0, red: 0, byBehavior: {} },
    other_dog: { total: 0, green: 0, red: 0, byBehavior: {} },
    person: { total: 0, green: 0, red: 0, byBehavior: {} },
    squirrel: { total: 0, green: 0, red: 0, byBehavior: {} },
  };

  constructor(startTimeSec?: number, initialStreakNormalized = 0.5) {
    for (const def of BPM_BAND_DEFINITIONS) {
      this.bpmBands.set(def.id, {
        greenHits: 0,
        missedGreens: 0,
        redAvoids: 0,
        redHits: 0,
        offBeatPresses: 0,
      });
    }
    this.lastSampleTimeSec = startTimeSec ?? null;
    this.inDangerZone = initialStreakNormalized <= DANGER_ZONE_THRESHOLD;
  }

  recordBoxSpawn(
    color: ActiveBoxColor,
    trigger?: TriggerType,
    behavior?: BehaviorType,
  ): void {
    if (color === 'green') {
      this.spawnedGreenCount += 1;
    } else {
      this.spawnedRedCount += 1;
    }

    if (trigger) {
      const bucket = this.spawnedByTrigger[trigger];
      bucket.total += 1;
      if (color === 'green') {
        bucket.green += 1;
      } else {
        bucket.red += 1;
      }
      if (behavior) {
        bucket.byBehavior[behavior] = (bucket.byBehavior[behavior] ?? 0) + 1;
      }
    }
  }

  recordUnlock(event: ProgressionUnlockEvent): void {
    this.unlockEvents.push({
      step: event.step,
      kind: event.kind,
      trigger: event.trigger,
      behaviors: [...event.behaviors],
      beat: roundTo(Math.max(0, event.beat), 1),
      timeSec: roundTo(Math.max(0, event.timeSec), 2),
      threshold: event.threshold,
    });
  }

  recordTimeSample(
    timeSec: number,
    beatsElapsed: number,
    streakNormalized: number,
  ): void {
    if (Number.isFinite(beatsElapsed)) {
      this.beatsElapsed = Math.max(
        this.beatsElapsed,
        Math.max(0, beatsElapsed),
      );
    }

    if (this.lastSampleTimeSec !== null) {
      const dt = Math.max(0, timeSec - this.lastSampleTimeSec);
      if (dt > 0) {
        this.trackedTimeSec += dt;
        if (this.inDangerZone) {
          this.dangerZoneTimeSec += dt;
        }
      }
    }
    this.lastSampleTimeSec = timeSec;
    this.updateDangerState(streakNormalized);
  }

  recordPress(params: {
    outcome: HitOutcome;
    offsetMs: number;
    bpm: number;
    streakDelta: number;
    streakNormalized: number;
    timeSec: number;
    beatsElapsed: number;
  }): void {
    this.recordTimeSample(
      params.timeSec,
      params.beatsElapsed,
      params.streakNormalized,
    );
    this.cumulativeStreakDelta += params.streakDelta;

    const band = this.getBand(params.bpm);
    switch (params.outcome) {
      case 'hit':
        this.greenHits += 1;
        band.greenHits += 1;
        this.timingOffsetsMs.push(params.offsetMs);
        this.lastHitOffsetMs = params.offsetMs;
        break;
      case 'wrong-color':
        this.redHits += 1;
        band.redHits += 1;
        this.timingOffsetsMs.push(params.offsetMs);
        this.lastHitOffsetMs = params.offsetMs;
        this.recordFirstMiss(params.bpm);
        break;
      case 'too-early':
      case 'too-late':
        this.offBeatPresses += 1;
        band.offBeatPresses += 1;
        this.recordFirstMiss(params.bpm);
        break;
      case 'duplicate':
        this.duplicatePresses += 1;
        break;
    }
  }

  recordMissedGreen(params: {
    bpm: number;
    streakDelta: number;
    streakNormalized: number;
    timeSec: number;
    beatsElapsed: number;
  }): void {
    this.recordTimeSample(
      params.timeSec,
      params.beatsElapsed,
      params.streakNormalized,
    );
    this.missedGreens += 1;
    this.cumulativeStreakDelta += params.streakDelta;
    this.getBand(params.bpm).missedGreens += 1;
    this.recordFirstMiss(params.bpm);
  }

  recordAvoidedRed(params: {
    bpm: number;
    streakDelta: number;
    streakNormalized: number;
    timeSec: number;
    beatsElapsed: number;
  }): void {
    this.recordTimeSample(
      params.timeSec,
      params.beatsElapsed,
      params.streakNormalized,
    );
    this.redAvoids += 1;
    this.cumulativeStreakDelta += params.streakDelta;
    this.getBand(params.bpm).redAvoids += 1;
  }

  recordDeath(params: {
    reason: DeathReason;
    bpm: number;
    timeSec: number;
    beatsElapsed: number;
    streakNormalized: number;
  }): void {
    this.recordTimeSample(
      params.timeSec,
      params.beatsElapsed,
      params.streakNormalized,
    );
    this.deathReason = params.reason;
    this.bpmAtDeath = roundTo(params.bpm, 1);
  }

  getSnapshot(brainState: CubeBrainState): TelemetrySnapshot {
    const totalGreenBeats = this.greenHits + this.missedGreens;
    const totalRedBeats = this.redAvoids + this.redHits;
    const totalPresses =
      this.greenHits +
      this.redHits +
      this.offBeatPresses +
      this.duplicatePresses;

    const netStreakDeltaPer10Beats =
      this.beatsElapsed > 0
        ? roundTo((this.cumulativeStreakDelta / this.beatsElapsed) * 10, 2)
        : null;

    const bpmBands: BpmBandStats[] = BPM_BAND_DEFINITIONS.map((def) => {
      const band = this.bpmBands.get(def.id);
      const greenHits = band?.greenHits ?? 0;
      const missedGreens = band?.missedGreens ?? 0;
      const redAvoids = band?.redAvoids ?? 0;
      const redHits = band?.redHits ?? 0;
      const offBeatPresses = band?.offBeatPresses ?? 0;
      const bandGreenTotal = greenHits + missedGreens;
      const bandRedTotal = redAvoids + redHits;
      return {
        id: def.id,
        label: def.label,
        greenHits,
        missedGreens,
        totalGreenBeats: bandGreenTotal,
        greenHitRate: bandGreenTotal > 0 ? greenHits / bandGreenTotal : null,
        redAvoids,
        redHits,
        totalRedBeats: bandRedTotal,
        redAvoidRate: bandRedTotal > 0 ? redAvoids / bandRedTotal : null,
        offBeatPresses,
        totalBeats: bandGreenTotal + bandRedTotal,
      };
    });

    const totalSpawnedBoxes = this.spawnedGreenCount + this.spawnedRedCount;
    const triggers = Object.fromEntries(
      TRIGGERS.map((trigger) => {
        const brainTrigger = brainState.triggers[trigger];
        const spawned = this.spawnedByTrigger[trigger];
        const snapshot: TriggerTelemetrySnapshot = {
          trigger,
          unlocked: brainTrigger.unlocked,
          greenProbability: brainTrigger.greenProbability,
          redProbability: brainTrigger.redProbability,
          spawnedCount: spawned.total,
          spawnedGreenCount: spawned.green,
          spawnedRedCount: spawned.red,
          behaviors: brainTrigger.behaviors.map((entry) => ({
            behavior: entry.behavior,
            color: entry.color,
            unlocked: entry.unlocked,
            probability: entry.probability,
            spawnedCount: spawned.byBehavior[entry.behavior] ?? 0,
          })),
        };
        return [trigger, snapshot];
      }),
    ) as Record<TriggerType, TriggerTelemetrySnapshot>;

    return {
      actions: {
        greenHits: this.greenHits,
        missedGreens: this.missedGreens,
        totalGreenBeats,
        greenHitRate:
          totalGreenBeats > 0 ? this.greenHits / totalGreenBeats : null,
        redAvoids: this.redAvoids,
        redHits: this.redHits,
        totalRedBeats,
        redAvoidRate: totalRedBeats > 0 ? this.redAvoids / totalRedBeats : null,
        offBeatPresses: this.offBeatPresses,
        duplicatePresses: this.duplicatePresses,
        totalPresses,
        offBeatRate:
          totalPresses > 0 ? this.offBeatPresses / totalPresses : null,
        cumulativeStreakDelta: this.cumulativeStreakDelta,
        beatsElapsed: roundTo(this.beatsElapsed, 2),
        netStreakDeltaPer10Beats,
      },
      timing: computeTimingMetrics(this.timingOffsetsMs, this.lastHitOffsetMs),
      bpmBands,
      bpmAtFirstMiss: this.bpmAtFirstMiss,
      bpmAtDeath: this.bpmAtDeath,
      streakDynamics: {
        dangerZoneTimeSec: roundTo(this.dangerZoneTimeSec, 3),
        trackedTimeSec: roundTo(this.trackedTimeSec, 3),
        dangerZoneRatio:
          this.trackedTimeSec > 0
            ? Math.min(1, this.dangerZoneTimeSec / this.trackedTimeSec)
            : 0,
        inDangerZone: this.inDangerZone,
        dangerDrops: this.dangerDrops,
        recoveries: this.recoveries,
        deathReason: this.deathReason,
      },
      brainContext: {
        greenProbability: brainState.greenProbability,
        redProbability: brainState.redProbability,
        progressiveTriggersEnabled: brainState.progressiveTriggersEnabled,
        triggerUnlockThreshold: brainState.triggerUnlockThreshold,
        unlockedStepCount: brainState.unlockedStepCount,
        totalSteps: brainState.totalSteps,
        nextUnlockStep: brainState.nextUnlockStep,
        stepPracticeCount: brainState.stepPracticeCount,
        stepPracticeRequired: brainState.stepPracticeRequired,
        unlockedTriggers: [...brainState.unlockedTriggers],
        unlockEvents: this.unlockEvents.map((event) => ({
          ...event,
          behaviors: [...event.behaviors],
        })),
        spawnedGreenCount: this.spawnedGreenCount,
        spawnedRedCount: this.spawnedRedCount,
        totalSpawnedBoxes,
        actualGreenRate:
          totalSpawnedBoxes > 0
            ? this.spawnedGreenCount / totalSpawnedBoxes
            : null,
        actualRedRate:
          totalSpawnedBoxes > 0
            ? this.spawnedRedCount / totalSpawnedBoxes
            : null,
        triggers,
      },
    };
  }

  private getBand(bpm: number): MutableBpmBand {
    const id = getBpmBandId(bpm);
    const band = this.bpmBands.get(id);
    if (!band) {
      throw new Error(`Missing BPM band ${id}`);
    }
    return band;
  }

  private recordFirstMiss(bpm: number): void {
    if (this.bpmAtFirstMiss === null) {
      this.bpmAtFirstMiss = roundTo(bpm, 1);
    }
  }

  private updateDangerState(streakNormalized: number): void {
    const nowInDanger = streakNormalized <= DANGER_ZONE_THRESHOLD;
    if (!this.inDangerZone && nowInDanger) {
      this.dangerDrops += 1;
      this.awaitingRecovery = true;
    } else if (this.awaitingRecovery && streakNormalized > RECOVERY_THRESHOLD) {
      this.recoveries += 1;
      this.awaitingRecovery = false;
    }
    this.inDangerZone = nowInDanger;
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Bounded store for the last N completed runs, safely persisted to localStorage
 * when available and cleanly usable in-memory during tests/SSR.
 */
export class RunHistoryStore {
  private readonly maxEntries: number;
  private readonly storage: StorageLike | null;
  private records: CompletedRunRecord[] = [];
  private nextId = 1;

  constructor(options?: {
    maxEntries?: number;
    storage?: StorageLike | null;
  }) {
    this.maxEntries = Math.max(1, options?.maxEntries ?? MAX_RUN_HISTORY);
    this.storage =
      options?.storage !== undefined ? options.storage : getDefaultStorage();
    this.load();
  }

  getAll(): CompletedRunRecord[] {
    return this.records.map((record) => ({
      ...record,
      tuning: { ...record.tuning },
    }));
  }

  recordRun(params: {
    stats: RunStats;
    telemetry: TelemetrySnapshot;
    tuning: GameTuningConfig;
  }): void {
    const entry: CompletedRunRecord = {
      id: this.nextId,
      completedAt: new Date().toISOString(),
      durationSec: roundTo(params.stats.survivalTimeSec, 2),
      beatsSurvived: params.stats.beatsSurvived,
      score: params.stats.score,
      peakBpm: roundTo(params.stats.peakBpm, 1),
      bpmAtFirstMiss: params.telemetry.bpmAtFirstMiss,
      bpmAtDeath: params.telemetry.bpmAtDeath,
      bestCombo: params.stats.bestCombo,
      deathReason: params.stats.deathReason,
      greenHitRate: params.telemetry.actions.greenHitRate,
      redAvoidRate: params.telemetry.actions.redAvoidRate,
      offBeatRate: params.telemetry.actions.offBeatRate,
      meanOffsetMs: params.telemetry.timing.meanOffsetMs,
      p90AbsOffsetMs: params.telemetry.timing.p90AbsOffsetMs,
      dangerZoneRatio: params.telemetry.streakDynamics.dangerZoneRatio,
      dangerDrops: params.telemetry.streakDynamics.dangerDrops,
      recoveries: params.telemetry.streakDynamics.recoveries,
      tuning: { ...params.tuning },
    };
    this.nextId += 1;
    this.records = [entry, ...this.records].slice(0, this.maxEntries);
    this.save();
  }

  clear(): void {
    this.records = [];
    this.save();
  }

  private load(): void {
    if (!this.storage) {
      return;
    }
    try {
      const raw = this.storage.getItem(TELEMETRY_HISTORY_STORAGE_KEY);
      if (!raw) {
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return;
      }
      const valid = parsed
        .filter(
          (item): item is CompletedRunRecord =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as CompletedRunRecord).id === 'number' &&
            typeof (item as CompletedRunRecord).completedAt === 'string' &&
            typeof (item as CompletedRunRecord).tuning === 'object' &&
            (item as CompletedRunRecord).tuning !== null,
        )
        .slice(0, this.maxEntries);
      this.records = valid;
      const maxId = valid.reduce((acc, item) => Math.max(acc, item.id), 0);
      this.nextId = maxId + 1;
    } catch {
      this.records = [];
    }
  }

  private save(): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(
        TELEMETRY_HISTORY_STORAGE_KEY,
        JSON.stringify(this.records),
      );
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }
}
