import { clampBpm, DEFAULT_BPM } from './beatClock';

export type BpmRampIntervalUnit = 'beats' | 'seconds';

interface BpmRampConfig {
  /** Whether BPM automatically ramps up over time during a run. */
  autoSpeedUpEnabled: boolean;
  /** Starting BPM when a run begins or restarts. */
  startingBpm: number;
  /** BPM added on each speed-up step. */
  bpmIncreaseAmount: number;
  /** Number of beats or seconds between speed-up steps. */
  bpmIncreaseInterval: number;
  /** Whether `bpmIncreaseInterval` is measured in beats or seconds. */
  bpmIncreaseUnit: BpmRampIntervalUnit;
  /** Maximum BPM cap that auto speed-up will not exceed. */
  maxBpm: number;
  /** Base BPM dip applied at the next cycle boundary on unlock (1.5x on behavior/rule-flip unlocks). */
  unlockReliefBpm: number;
  /** Minimum number of 2-beat cycles to hold auto speed-up after an unlock. */
  unlockBreatherCycles: number;
}

export interface StreakConfig {
  /** Initial streak / health meter value at the start of a run. */
  startingStreak: number;
  /** Maximum streak / health meter value. */
  maxStreak: number;
  /** Streak / health value at or below which the player dies. */
  deathThreshold: number;
  /** Streak gained on an on-beat green hit. */
  greenHitGain: number;
  /** Streak gained when successfully avoiding a red beat without pressing. */
  redAvoidGain: number;
  /** Streak lost when missing a green landing beat. */
  missedGreenPenalty: number;
  /** Streak lost when pressing on a red landing beat. */
  redHitPenalty: number;
  /** Streak lost when pressing too early or too late (off-beat). */
  offBeatPenalty: number;
}

interface TriggerProgressionConfig {
  /** Whether triggers and behaviors unlock progressively step-by-step based on brain mastery. */
  progressiveTriggersEnabled: boolean;
  /** Good-behavior probability percentage (60-90%) required to unlock the next progression step. */
  triggerUnlockThresholdPct: number;
}

export type GameTuningConfig = BpmRampConfig &
  StreakConfig &
  TriggerProgressionConfig;

const MIN_BPM_INCREASE_AMOUNT = 1;
const MAX_BPM_INCREASE_AMOUNT = 30;
const MIN_BPM_INCREASE_INTERVAL = 2;
const MAX_BPM_INCREASE_INTERVAL = 64;
const MIN_UNLOCK_RELIEF_BPM = 0;
const MAX_UNLOCK_RELIEF_BPM = 40;
const MIN_UNLOCK_BREATHER_CYCLES = 0;
const MAX_UNLOCK_BREATHER_CYCLES = 12;

const MIN_MAX_STREAK = 10;
const MAX_MAX_STREAK = 200;
const MIN_STREAK_DELTA = 0;
const MAX_STREAK_DELTA = 50;

export const MIN_TRIGGER_UNLOCK_THRESHOLD_PCT = 60;
export const MAX_TRIGGER_UNLOCK_THRESHOLD_PCT = 90;

export const DEFAULT_GAME_TUNING: Readonly<GameTuningConfig> = Object.freeze({
  autoSpeedUpEnabled: true,
  startingBpm: DEFAULT_BPM,
  bpmIncreaseAmount: 5,
  bpmIncreaseInterval: 8,
  bpmIncreaseUnit: 'beats',
  maxBpm: 160,
  unlockReliefBpm: 10,
  unlockBreatherCycles: 4,
  startingStreak: 50,
  maxStreak: 100,
  deathThreshold: 0,
  greenHitGain: 6,
  redAvoidGain: 2,
  missedGreenPenalty: 12,
  redHitPenalty: 18,
  offBeatPenalty: 8,
  progressiveTriggersEnabled: true,
  triggerUnlockThresholdPct: 75,
});

function clampFinite(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const candidate =
    value !== undefined && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, candidate));
}

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return Math.round(clampFinite(value, fallback, min, max));
}

/**
 * Merges partial tuning overrides with `DEFAULT_GAME_TUNING`
 * and enforces all bounds and cross-field invariants.
 */
export function sanitizeGameTuning(
  partial: Partial<GameTuningConfig> = {},
): GameTuningConfig {
  const autoSpeedUpEnabled =
    typeof partial.autoSpeedUpEnabled === 'boolean'
      ? partial.autoSpeedUpEnabled
      : DEFAULT_GAME_TUNING.autoSpeedUpEnabled;

  const startingBpm = Math.round(
    clampBpm(
      partial.startingBpm !== undefined && Number.isFinite(partial.startingBpm)
        ? partial.startingBpm
        : DEFAULT_GAME_TUNING.startingBpm,
    ),
  );

  const requestedMaxBpm = Math.round(
    clampBpm(
      partial.maxBpm !== undefined && Number.isFinite(partial.maxBpm)
        ? partial.maxBpm
        : DEFAULT_GAME_TUNING.maxBpm,
    ),
  );
  const maxBpm = Math.max(startingBpm, requestedMaxBpm);

  const bpmIncreaseAmount = clampInt(
    partial.bpmIncreaseAmount,
    DEFAULT_GAME_TUNING.bpmIncreaseAmount,
    MIN_BPM_INCREASE_AMOUNT,
    MAX_BPM_INCREASE_AMOUNT,
  );

  const bpmIncreaseInterval = clampInt(
    partial.bpmIncreaseInterval,
    DEFAULT_GAME_TUNING.bpmIncreaseInterval,
    MIN_BPM_INCREASE_INTERVAL,
    MAX_BPM_INCREASE_INTERVAL,
  );

  const bpmIncreaseUnit: BpmRampIntervalUnit =
    partial.bpmIncreaseUnit === 'beats' || partial.bpmIncreaseUnit === 'seconds'
      ? partial.bpmIncreaseUnit
      : DEFAULT_GAME_TUNING.bpmIncreaseUnit;

  const unlockReliefBpm = clampInt(
    partial.unlockReliefBpm,
    DEFAULT_GAME_TUNING.unlockReliefBpm,
    MIN_UNLOCK_RELIEF_BPM,
    MAX_UNLOCK_RELIEF_BPM,
  );

  const unlockBreatherCycles = clampInt(
    partial.unlockBreatherCycles,
    DEFAULT_GAME_TUNING.unlockBreatherCycles,
    MIN_UNLOCK_BREATHER_CYCLES,
    MAX_UNLOCK_BREATHER_CYCLES,
  );

  const maxStreak = clampInt(
    partial.maxStreak,
    DEFAULT_GAME_TUNING.maxStreak,
    MIN_MAX_STREAK,
    MAX_MAX_STREAK,
  );

  const deathThreshold = clampInt(
    partial.deathThreshold,
    DEFAULT_GAME_TUNING.deathThreshold,
    0,
    maxStreak - 1,
  );

  const startingStreak = clampInt(
    partial.startingStreak,
    DEFAULT_GAME_TUNING.startingStreak,
    deathThreshold + 1,
    maxStreak,
  );

  const greenHitGain = clampInt(
    partial.greenHitGain,
    DEFAULT_GAME_TUNING.greenHitGain,
    MIN_STREAK_DELTA,
    MAX_STREAK_DELTA,
  );

  const redAvoidGain = clampInt(
    partial.redAvoidGain,
    DEFAULT_GAME_TUNING.redAvoidGain,
    MIN_STREAK_DELTA,
    MAX_STREAK_DELTA,
  );

  const missedGreenPenalty = clampInt(
    partial.missedGreenPenalty,
    DEFAULT_GAME_TUNING.missedGreenPenalty,
    MIN_STREAK_DELTA,
    MAX_STREAK_DELTA,
  );

  const redHitPenalty = clampInt(
    partial.redHitPenalty,
    DEFAULT_GAME_TUNING.redHitPenalty,
    MIN_STREAK_DELTA,
    MAX_STREAK_DELTA,
  );

  const offBeatPenalty = clampInt(
    partial.offBeatPenalty,
    DEFAULT_GAME_TUNING.offBeatPenalty,
    MIN_STREAK_DELTA,
    MAX_STREAK_DELTA,
  );

  const progressiveTriggersEnabled =
    typeof partial.progressiveTriggersEnabled === 'boolean'
      ? partial.progressiveTriggersEnabled
      : DEFAULT_GAME_TUNING.progressiveTriggersEnabled;

  const triggerUnlockThresholdPct = clampInt(
    partial.triggerUnlockThresholdPct,
    DEFAULT_GAME_TUNING.triggerUnlockThresholdPct,
    MIN_TRIGGER_UNLOCK_THRESHOLD_PCT,
    MAX_TRIGGER_UNLOCK_THRESHOLD_PCT,
  );

  return {
    autoSpeedUpEnabled,
    startingBpm,
    bpmIncreaseAmount,
    bpmIncreaseInterval,
    bpmIncreaseUnit,
    maxBpm,
    unlockReliefBpm,
    unlockBreatherCycles,
    startingStreak,
    maxStreak,
    deathThreshold,
    greenHitGain,
    redAvoidGain,
    missedGreenPenalty,
    redHitPenalty,
    offBeatPenalty,
    progressiveTriggersEnabled,
    triggerUnlockThresholdPct,
  };
}
