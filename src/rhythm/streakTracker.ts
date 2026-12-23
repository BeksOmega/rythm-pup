import {
  DEFAULT_GAME_TUNING,
  type StreakConfig,
  sanitizeGameTuning,
} from './tuning';

export interface StreakState {
  /** Current streak / health meter value, clamped to [deathThreshold, max]. */
  value: number;
  /** Configured maximum streak / health value. */
  max: number;
  /** Configured death threshold (value <= deathThreshold means dead). */
  deathThreshold: number;
  /** Normalized remaining meter in [0, 1] between deathThreshold and max. */
  normalized: number;
  /** Consecutive on-beat green hits without a mistake. */
  combo: number;
  /** Highest consecutive combo reached during this run. */
  bestCombo: number;
  /** Highest streak / health value reached during this run. */
  peakValue: number;
  /** True once `value <= deathThreshold`. */
  isDead: boolean;
}

export interface StreakChangeResult {
  /** Actual signed change applied to the streak meter after clamping. */
  delta: number;
  /** Full snapshot of streak state after the event. */
  state: StreakState;
}

function extractStreakConfig(partial?: Partial<StreakConfig>): StreakConfig {
  const full = sanitizeGameTuning(partial, DEFAULT_GAME_TUNING);
  return {
    startingStreak: full.startingStreak,
    maxStreak: full.maxStreak,
    deathThreshold: full.deathThreshold,
    greenHitGain: full.greenHitGain,
    redAvoidGain: full.redAvoidGain,
    missedGreenPenalty: full.missedGreenPenalty,
    redHitPenalty: full.redHitPenalty,
    offBeatPenalty: full.offBeatPenalty,
  };
}

/**
 * Pure streak / health tracker that rewards accurate green hits (and optional
 * red avoids), penalizes mistakes, tracks consecutive combo, and triggers death
 * when the meter drops to or below `deathThreshold`.
 */
export class StreakTracker {
  private config: StreakConfig;
  private value: number;
  private combo = 0;
  private bestCombo = 0;
  private peakValue: number;
  private isDead = false;

  constructor(config?: Partial<StreakConfig>) {
    this.config = extractStreakConfig(config);
    this.value = this.config.startingStreak;
    this.peakValue = this.value;
    this.isDead = this.value <= this.config.deathThreshold;
  }

  getConfig(): StreakConfig {
    return { ...this.config };
  }

  getState(): StreakState {
    const span = Math.max(
      1,
      this.config.maxStreak - this.config.deathThreshold,
    );
    const normalized = Math.min(
      1,
      Math.max(0, (this.value - this.config.deathThreshold) / span),
    );
    return {
      value: this.value,
      max: this.config.maxStreak,
      deathThreshold: this.config.deathThreshold,
      normalized,
      combo: this.combo,
      bestCombo: this.bestCombo,
      peakValue: this.peakValue,
      isDead: this.isDead,
    };
  }

  reset(config?: Partial<StreakConfig>): void {
    if (config) {
      this.config = extractStreakConfig({ ...this.config, ...config });
    }
    this.value = this.config.startingStreak;
    this.combo = 0;
    this.bestCombo = 0;
    this.peakValue = this.value;
    this.isDead = this.value <= this.config.deathThreshold;
  }

  updateConfig(partial: Partial<StreakConfig>): StreakState {
    const merged = sanitizeGameTuning(
      { ...this.config, ...partial },
      DEFAULT_GAME_TUNING,
    );
    this.config = {
      startingStreak: merged.startingStreak,
      maxStreak: merged.maxStreak,
      deathThreshold: merged.deathThreshold,
      greenHitGain: merged.greenHitGain,
      redAvoidGain: merged.redAvoidGain,
      missedGreenPenalty: merged.missedGreenPenalty,
      redHitPenalty: merged.redHitPenalty,
      offBeatPenalty: merged.offBeatPenalty,
    };
    this.value = Math.min(
      this.config.maxStreak,
      Math.max(this.config.deathThreshold, this.value),
    );
    this.peakValue = Math.min(
      this.config.maxStreak,
      Math.max(this.peakValue, this.value),
    );
    this.isDead = this.value <= this.config.deathThreshold;
    return this.getState();
  }

  recordGreenHit(): StreakChangeResult {
    this.combo += 1;
    if (this.combo > this.bestCombo) {
      this.bestCombo = this.combo;
    }
    return this.applyDelta(this.config.greenHitGain);
  }

  recordRedAvoid(): StreakChangeResult {
    return this.applyDelta(this.config.redAvoidGain);
  }

  recordMissedGreen(): StreakChangeResult {
    this.combo = 0;
    return this.applyDelta(-this.config.missedGreenPenalty);
  }

  recordRedHit(): StreakChangeResult {
    this.combo = 0;
    return this.applyDelta(-this.config.redHitPenalty);
  }

  recordOffBeat(): StreakChangeResult {
    this.combo = 0;
    return this.applyDelta(-this.config.offBeatPenalty);
  }

  private applyDelta(rawDelta: number): StreakChangeResult {
    const previous = this.value;
    const clamped = Math.min(
      this.config.maxStreak,
      Math.max(this.config.deathThreshold, previous + rawDelta),
    );
    this.value = clamped;
    if (this.value > this.peakValue) {
      this.peakValue = this.value;
    }
    if (this.value <= this.config.deathThreshold) {
      this.isDead = true;
    }
    return {
      delta: this.value - previous,
      state: this.getState(),
    };
  }
}
