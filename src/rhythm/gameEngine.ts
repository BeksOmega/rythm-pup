import { BeatClock, DEFAULT_BPM } from './beatClock';
import {
  type ActiveBoxColor,
  CubeBrain,
  type CubeBrainOptions,
  type CubeBrainState,
} from './cubeBrain';

export type { ActiveBoxColor, CubeBrainOptions, CubeBrainState };

export const HIT_WINDOW_MS = 120;

const WINDOW_EPSILON_MS = 1e-6;

export type BoxColor = 'neutral' | ActiveBoxColor;

export type HitOutcome =
  'hit' | 'wrong-color' | 'too-early' | 'too-late' | 'duplicate';

export interface JudgmentResult {
  outcome: HitOutcome;
  /** Signed timing offset relative to the target landing beat in ms (negative = early, positive = late). */
  offsetMs: number;
  /** The odd landing beat index evaluated. */
  targetBeat: number;
  /** The box color for the evaluated cycle. */
  boxColor: ActiveBoxColor;
  /** Updated cumulative score. */
  score: number;
  /** Color reinforced in the cube brain by this press, or null if no reinforcement occurred. */
  reinforcedColor: ActiveBoxColor | null;
  /** Snapshot of the cube brain's learned probabilities after this judgment. */
  brain: CubeBrainState;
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
  brain?: CubeBrain;
  brainOptions?: CubeBrainOptions;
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
 * reinforcement-driven green/red color selection, and ±120 ms Spacebar hit judgment.
 */
export class RhythmGameEngine {
  readonly clock: BeatClock;
  readonly brain: CubeBrain;
  private currentCycle: CycleState | null = null;
  private previousCycle: CycleState | null = null;
  private score = 0;

  constructor(options: RhythmGameOptions = {}) {
    this.clock = new BeatClock(options.initialBpm ?? DEFAULT_BPM);
    this.brain =
      options.brain ??
      new CubeBrain({
        ...options.brainOptions,
        random: options.random ?? options.brainOptions?.random,
      });
  }

  getScore(): number {
    return this.score;
  }

  getBrainState(): CubeBrainState {
    return this.brain.getState();
  }

  resetBrain(): void {
    this.brain.reset();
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
    this.brain.reset();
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
   * Must only be called while the engine is running.
   * Awards +1 if the cycle's box is green, press is within ±120 ms, and that beat
   * has not already been judged. Any on-beat press (within ±120 ms) reinforces
   * the current cycle's color in the cube brain; off-beat or duplicate presses
   * do not reinforce either color.
   */
  judgePress(pressTimeSec: number): JudgmentResult {
    const beatFloat = this.clock.getBeatPosition(pressTimeSec);
    const targetBeat = findNearestLandingBeat(beatFloat);
    const targetTimeSec = this.clock.getTimeForBeat(targetBeat);
    const offsetMs = (pressTimeSec - targetTimeSec) * 1000;
    const cycleIndex = (targetBeat - 1) / 2;

    const cycle = this.getOrCreateCycle(cycleIndex);

    let outcome: HitOutcome;
    let reinforcedColor: ActiveBoxColor | null = null;
    if (cycle.judged) {
      outcome = 'duplicate';
    } else if (Math.abs(offsetMs) <= HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.judged = true;
      reinforcedColor = cycle.color;
      this.brain.reinforce(cycle.color);
      if (cycle.color === 'green') {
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
      boxColor: cycle.color,
      score: this.score,
      reinforcedColor,
      brain: this.brain.getState(),
    };
  }

  /**
   * Checks whether a green landing beat has passed its +120 ms window without
   * being judged. Applies a small downward nudge to green probability and
   * returns the missed beat index at most once per beat.
   */
  consumeMissedGreenBeat(timeSec: number): number | null {
    if (!this.clock.isRunning()) {
      return null;
    }

    const beatFloat = this.clock.getBeatPosition(timeSec);
    const cycleIndex = Math.floor((beatFloat - 1) / 2);
    const latestOddBeat = cycleIndex * 2 + 1;
    const cycle = this.findCycle(cycleIndex);
    if (
      !cycle ||
      cycle.judged ||
      cycle.missReported ||
      cycle.color !== 'green'
    ) {
      return null;
    }

    const targetTimeSec = this.clock.getTimeForBeat(latestOddBeat);
    const elapsedMs = (timeSec - targetTimeSec) * 1000;
    if (elapsedMs > HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.missReported = true;
      this.brain.penalizeMissedGreen();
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
      color: this.brain.chooseColor(),
      judged: false,
      missReported: false,
    };
    this.previousCycle = this.currentCycle;
    this.currentCycle = next;
    return next;
  }
}
