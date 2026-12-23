import { BeatClock, DEFAULT_BPM } from './beatClock';

export const HIT_WINDOW_MS = 120;

const WINDOW_EPSILON_MS = 1e-6;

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
  /** Updated cumulative score. */
  score: number;
}

export interface VisualState {
  isJumpBeat: boolean;
  isLandingBeat: boolean;
  /** Normalized parabolic jump height in [0, 1]. 0 when resting or stopped. */
  jumpHeight: number;
  /** Current box color: neutral when idle/pre-beat-0, green/red per 2-beat cycle. */
  boxColor: BoxColor;
  /** Visual metronome pulse strength in [0, 1], peaking at the start of every beat. */
  beatPulse: number;
}

const IDLE_VISUAL_STATE: VisualState = {
  isJumpBeat: false,
  isLandingBeat: false,
  jumpHeight: 0,
  boxColor: 'neutral',
  beatPulse: 0,
};

interface CycleState {
  index: number;
  color: ActiveBoxColor;
  judged: boolean;
  missReported: boolean;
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
  private currentCycle: CycleState | null = null;
  private previousCycle: CycleState | null = null;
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

  start(startTimeSec: number): void {
    this.score = 0;
    this.currentCycle = null;
    this.previousCycle = null;
    this.clock.start(startTimeSec);
  }

  stop(): void {
    this.clock.stop();
  }

  setBpm(newBpm: number, atTimeSec: number): number {
    return this.clock.setBpm(newBpm, atTimeSec);
  }

  /**
   * Computes the current visual state at `timeSec` for rendering.
   */
  getVisualState(timeSec: number): VisualState {
    if (!this.clock.isRunning()) {
      return IDLE_VISUAL_STATE;
    }

    const beat = this.clock.getBeatState(timeSec);
    if (beat.beatFloat < 0) {
      return IDLE_VISUAL_STATE;
    }

    const cycleIndex = Math.floor(beat.beatIndex / 2);
    const boxColor = this.getOrCreateCycle(cycleIndex).color;
    const jumpHeight = beat.isJumpBeat ? computeJumpHeight(beat.phase) : 0;
    const beatPulse = Math.max(0, 1 - beat.phase * 4);

    return {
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
        score: this.score,
      };
    }

    const beatFloat = this.clock.getBeatPosition(pressTimeSec);
    const targetBeat = findNearestLandingBeat(beatFloat);
    const targetTimeSec = this.clock.getTimeForBeat(targetBeat);
    const offsetMs = (pressTimeSec - targetTimeSec) * 1000;
    const cycleIndex = (targetBeat - 1) / 2;

    // Only assign/read the cycle color once the jump beat (2 * cycleIndex) has begun.
    const cycle = beatFloat >= cycleIndex * 2 ? this.getOrCreateCycle(cycleIndex) : null;
    const boxColor: BoxColor = cycle ? cycle.color : 'neutral';

    let outcome: HitOutcome;
    if (cycle?.judged) {
      outcome = 'duplicate';
    } else if (Math.abs(offsetMs) <= HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      if (cycle) {
        cycle.judged = true;
      }
      if (boxColor === 'green') {
        this.score += 1;
        outcome = 'hit';
      } else {
        outcome = 'wrong-color';
      }
    } else {
      outcome = offsetMs < 0 ? 'too-early' : 'too-late';
    }

    return {
      outcome,
      offsetMs,
      targetBeat,
      boxColor,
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

    const cycleIndex = (latestOddBeat - 1) / 2;
    const cycle = this.findCycle(cycleIndex);
    if (!cycle || cycle.judged || cycle.missReported || cycle.color !== 'green') {
      return null;
    }

    const targetTimeSec = this.clock.getTimeForBeat(latestOddBeat);
    const elapsedMs = (timeSec - targetTimeSec) * 1000;
    if (elapsedMs > HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.missReported = true;
      return latestOddBeat;
    }

    return null;
  }

  private findCycle(cycleIndex: number): CycleState | null {
    if (this.currentCycle?.index === cycleIndex) {
      return this.currentCycle;
    }
    if (this.previousCycle?.index === cycleIndex) {
      return this.previousCycle;
    }
    return null;
  }

  private getOrCreateCycle(cycleIndex: number): CycleState {
    const existing = this.findCycle(cycleIndex);
    if (existing) {
      return existing;
    }
    const next: CycleState = {
      index: cycleIndex,
      color: this.random() < 0.5 ? 'green' : 'red',
      judged: false,
      missReported: false,
    };
    this.previousCycle = this.currentCycle;
    this.currentCycle = next;
    return next;
  }
}
