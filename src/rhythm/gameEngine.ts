import { BeatClock, DEFAULT_BPM } from './beatClock';

export const HIT_WINDOW_MS = 120;

const WINDOW_EPSILON_MS = 1e-6;
const MAX_CACHED_CYCLES = 64;

export type ActiveBoxColor = 'green' | 'red';
export type BoxColor = 'neutral' | ActiveBoxColor;

export type HitOutcome =
  | 'hit'
  | 'wrong-color'
  | 'too-early'
  | 'too-late'
  | 'duplicate'
  | 'not-running';

export interface JudgmentResult {
  outcome: HitOutcome;
  /** Signed timing offset relative to the target landing beat in ms (negative = early, positive = late). */
  offsetMs: number | null;
  /** The odd landing beat index evaluated, if applicable. */
  targetBeat: number | null;
  /** The box color for the evaluated cycle. */
  boxColor: BoxColor;
  /** Points awarded by this press (+1 on valid green hit, 0 otherwise). */
  scoreDelta: number;
  /** Updated cumulative score. */
  score: number;
}

export interface VisualState {
  running: boolean;
  beatFloat: number;
  beatIndex: number;
  /** Fractional beat progress in [0, 1). */
  phase: number;
  isJumpBeat: boolean;
  isLandingBeat: boolean;
  /** Normalized parabolic jump height in [0, 1]. 0 when resting or stopped. */
  jumpHeight: number;
  /** Current box color: neutral when idle/pre-beat-0, green/red per 2-beat cycle. */
  boxColor: BoxColor;
  /** Visual metronome pulse strength in [0, 1], peaking at the start of every beat. */
  beatPulse: number;
}

export interface RhythmGameOptions {
  initialBpm?: number;
  random?: () => number;
}

/**
 * Computes a smooth parabolic jump arc over a single beat phase in [0, 1]:
 * starts at 0, peaks at 1 when phase = 0.5, and lands cleanly at 0 when phase = 1.
 */
export function computeJumpHeight(phase: number): number {
  const clamped = Math.min(1, Math.max(0, phase));
  return 4 * clamped * (1 - clamped);
}

/**
 * Finds the nearest odd (landing) beat index (1, 3, 5, ...) for a continuous beat position.
 */
export function findNearestLandingBeat(beatFloat: number): number {
  const cycleIndex = Math.max(0, Math.round((beatFloat - 1) / 2));
  return cycleIndex * 2 + 1;
}

/**
 * Pure game engine coordinating beat timing, jump/rest alternation,
 * per-jump random green/red color assignment, and ±120 ms Spacebar hit judgment.
 */
export class RhythmGameEngine {
  readonly clock: BeatClock;
  private readonly random: () => number;
  private readonly cycleColors = new Map<number, ActiveBoxColor>();
  private readonly judgedLandingBeats = new Set<number>();
  private readonly reportedMissedBeats = new Set<number>();
  private score = 0;

  constructor(options: RhythmGameOptions = {}) {
    this.clock = new BeatClock(options.initialBpm ?? DEFAULT_BPM);
    this.random = options.random ?? Math.random;
  }

  getScore(): number {
    return this.score;
  }

  getBpm(): number {
    return this.clock.getBpm();
  }

  isRunning(): boolean {
    return this.clock.isRunning();
  }

  start(startTimeSec: number, bpm?: number): void {
    this.score = 0;
    this.cycleColors.clear();
    this.judgedLandingBeats.clear();
    this.reportedMissedBeats.clear();
    this.clock.start(startTimeSec, bpm);
  }

  stop(): void {
    this.clock.stop();
  }

  setBpm(newBpm: number, atTimeSec: number): number {
    return this.clock.setBpm(newBpm, atTimeSec);
  }

  /**
   * Returns (and lazily assigns) the random green/red color for a 2-beat cycle.
   * Cycle k covers jump beat 2k and landing/rest beat 2k + 1.
   */
  getColorForCycle(cycleIndex: number): ActiveBoxColor {
    if (cycleIndex < 0) {
      return 'green';
    }
    const existing = this.cycleColors.get(cycleIndex);
    if (existing !== undefined) {
      return existing;
    }
    const color: ActiveBoxColor = this.random() < 0.5 ? 'green' : 'red';
    this.cycleColors.set(cycleIndex, color);
    this.pruneOldCycles(cycleIndex);
    return color;
  }

  /**
   * Computes the current visual state at `timeSec` for rendering.
   */
  getVisualState(timeSec: number): VisualState {
    if (!this.clock.isRunning()) {
      return {
        running: false,
        beatFloat: 0,
        beatIndex: -1,
        phase: 0,
        isJumpBeat: false,
        isLandingBeat: false,
        jumpHeight: 0,
        boxColor: 'neutral',
        beatPulse: 0,
      };
    }

    const beat = this.clock.getBeatState(timeSec);

    if (beat.beatFloat < 0) {
      return {
        running: true,
        beatFloat: beat.beatFloat,
        beatIndex: beat.beatIndex,
        phase: 0,
        isJumpBeat: false,
        isLandingBeat: false,
        jumpHeight: 0,
        boxColor: 'neutral',
        beatPulse: 0,
      };
    }

    const cycleIndex = Math.floor(beat.beatIndex / 2);
    const boxColor = this.getColorForCycle(cycleIndex);
    const jumpHeight = beat.isJumpBeat ? computeJumpHeight(beat.phase) : 0;
    const beatPulse = Math.max(0, 1 - beat.phase * 4);

    return {
      running: true,
      beatFloat: beat.beatFloat,
      beatIndex: beat.beatIndex,
      phase: beat.phase,
      isJumpBeat: beat.isJumpBeat,
      isLandingBeat: beat.isLandingBeat,
      jumpHeight,
      boxColor,
      beatPulse,
    };
  }

  /**
   * Evaluates a Spacebar press at `pressTimeSec` against the nearest landing (odd) beat.
   * Awards +1 if the cycle's box is green, press is within ±120 ms, and that beat
   * has not already been judged.
   */
  judgePress(pressTimeSec: number): JudgmentResult {
    if (!this.clock.isRunning()) {
      return {
        outcome: 'not-running',
        offsetMs: null,
        targetBeat: null,
        boxColor: 'neutral',
        scoreDelta: 0,
        score: this.score,
      };
    }

    const beatFloat = this.clock.getBeatPosition(pressTimeSec);
    const targetBeat = findNearestLandingBeat(beatFloat);
    const targetTimeSec = this.clock.getTimeForBeat(targetBeat);
    const offsetMs = (pressTimeSec - targetTimeSec) * 1000;
    const cycleIndex = (targetBeat - 1) / 2;

    // Only assign/read the cycle color once the jump beat (2 * cycleIndex) has begun.
    const boxColor: BoxColor =
      beatFloat >= cycleIndex * 2 ? this.getColorForCycle(cycleIndex) : 'neutral';

    if (this.judgedLandingBeats.has(targetBeat)) {
      return {
        outcome: 'duplicate',
        offsetMs,
        targetBeat,
        boxColor,
        scoreDelta: 0,
        score: this.score,
      };
    }

    if (Math.abs(offsetMs) <= HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      this.judgedLandingBeats.add(targetBeat);

      if (boxColor === 'green') {
        this.score += 1;
        return {
          outcome: 'hit',
          offsetMs,
          targetBeat,
          boxColor,
          scoreDelta: 1,
          score: this.score,
        };
      }

      return {
        outcome: 'wrong-color',
        offsetMs,
        targetBeat,
        boxColor,
        scoreDelta: 0,
        score: this.score,
      };
    }

    return {
      outcome: offsetMs < 0 ? 'too-early' : 'too-late',
      offsetMs,
      targetBeat,
      boxColor,
      scoreDelta: 0,
      score: this.score,
    };
  }

  /**
   * Checks whether a green landing beat has passed its +120 ms window without
   * being judged. Returns the missed beat index at most once per beat.
   */
  consumeMissedGreenBeat(timeSec: number): number | null {
    if (!this.clock.isRunning()) {
      return null;
    }

    const beatFloat = this.clock.getBeatPosition(timeSec);
    if (beatFloat < 1) {
      return null;
    }

    const latestOddBeat =
      Math.floor(beatFloat) % 2 === 1
        ? Math.floor(beatFloat)
        : Math.floor(beatFloat) - 1;

    if (latestOddBeat < 1) {
      return null;
    }

    if (
      this.judgedLandingBeats.has(latestOddBeat) ||
      this.reportedMissedBeats.has(latestOddBeat)
    ) {
      return null;
    }

    const cycleIndex = (latestOddBeat - 1) / 2;
    const color = this.cycleColors.get(cycleIndex);
    if (color !== 'green') {
      return null;
    }

    const targetTimeSec = this.clock.getTimeForBeat(latestOddBeat);
    const elapsedMs = (timeSec - targetTimeSec) * 1000;
    if (elapsedMs > HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      this.reportedMissedBeats.add(latestOddBeat);
      return latestOddBeat;
    }

    return null;
  }

  private pruneOldCycles(currentCycle: number): void {
    const cutoffCycle = currentCycle - MAX_CACHED_CYCLES;
    if (cutoffCycle <= 0) {
      return;
    }
    for (const key of this.cycleColors.keys()) {
      if (key < cutoffCycle) {
        this.cycleColors.delete(key);
      }
    }
    const cutoffBeat = cutoffCycle * 2;
    for (const beat of this.judgedLandingBeats) {
      if (beat < cutoffBeat) {
        this.judgedLandingBeats.delete(beat);
      }
    }
    for (const beat of this.reportedMissedBeats) {
      if (beat < cutoffBeat) {
        this.reportedMissedBeats.delete(beat);
      }
    }
  }
}
