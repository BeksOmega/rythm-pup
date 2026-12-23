export const MIN_BPM = 60;
export const MAX_BPM = 180;
export const DEFAULT_BPM = 110;

export interface BeatState {
  /** Continuous beat position since start (0.0 at beat 0, 1.0 at beat 1, etc.). */
  beatFloat: number;
  /** Integer index of the current beat (Math.floor(beatFloat)). */
  beatIndex: number;
  /** Fractional progress within the current beat in [0, 1). */
  phase: number;
  /** True on even beats (0, 2, 4, ...) when the box jumps. */
  isJumpBeat: boolean;
  /** True on odd beats (1, 3, 5, ...) when the box lands and rests. */
  isLandingBeat: boolean;
}

export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) {
    return DEFAULT_BPM;
  }
  return Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
}

/**
 * Pure tempo-change-safe beat clock driven by an external monotonic clock
 * (e.g., AudioContext.currentTime in seconds).
 *
 * Maintains an anchor pair (anchorTimeSec, anchorBeatFloat) so changing BPM
 * mid-run preserves exact beat phase continuity without jumps or drift.
 */
export class BeatClock {
  private bpm: number;
  private running = false;
  private anchorTimeSec = 0;
  private anchorBeatFloat = 0;

  constructor(initialBpm: number = DEFAULT_BPM) {
    this.bpm = clampBpm(initialBpm);
  }

  getBpm(): number {
    return this.bpm;
  }

  getBeatDurationSec(): number {
    return 60 / this.bpm;
  }

  isRunning(): boolean {
    return this.running;
  }

  start(startTimeSec: number, bpm?: number): void {
    if (bpm !== undefined) {
      this.bpm = clampBpm(bpm);
    }
    this.anchorTimeSec = startTimeSec;
    this.anchorBeatFloat = 0;
    this.running = true;
  }

  stop(): void {
    this.running = false;
    this.anchorTimeSec = 0;
    this.anchorBeatFloat = 0;
  }

  /**
   * Updates tempo at `atTimeSec`, re-anchoring the beat position so phase
   * transitions smoothly with zero discontinuity.
   */
  setBpm(newBpm: number, atTimeSec: number): number {
    const clamped = clampBpm(newBpm);
    if (this.running) {
      const currentBeat = this.getBeatPosition(atTimeSec);
      this.anchorTimeSec = atTimeSec;
      this.anchorBeatFloat = currentBeat;
    }
    this.bpm = clamped;
    return this.bpm;
  }

  /**
   * Returns the continuous beat position at `timeSec`.
   */
  getBeatPosition(timeSec: number): number {
    if (!this.running) {
      return 0;
    }
    return this.anchorBeatFloat + (timeSec - this.anchorTimeSec) * (this.bpm / 60);
  }

  /**
   * Returns the clock timestamp (in seconds) for a given beat index under the
   * current anchor and BPM.
   */
  getTimeForBeat(beatIndex: number): number {
    return this.anchorTimeSec + (beatIndex - this.anchorBeatFloat) * (60 / this.bpm);
  }

  /**
   * Computes discrete beat index, fractional phase [0, 1), and jump/landing flags.
   */
  getBeatState(timeSec: number): BeatState {
    const beatFloat = this.getBeatPosition(timeSec);
    const beatIndex = Math.floor(beatFloat);
    const phase = beatFloat - beatIndex;
    const isJumpBeat = beatIndex >= 0 && beatIndex % 2 === 0;
    const isLandingBeat = beatIndex >= 0 && beatIndex % 2 === 1;

    return {
      beatFloat,
      beatIndex,
      phase,
      isJumpBeat,
      isLandingBeat,
    };
  }
}
