import { BeatClock, DEFAULT_BPM } from './beatClock';
import {
  type ActiveBoxColor,
  CubeBrain,
  type CubeBrainOptions,
  type CubeBrainState,
} from './cubeBrain';
import { type StreakState, StreakTracker } from './streakTracker';
import {
  DEFAULT_GAME_TUNING,
  type GameTuningConfig,
  sanitizeGameTuning,
} from './tuning';

export type { ActiveBoxColor, GameTuningConfig, StreakState };

export const HIT_WINDOW_MS = 120;

const WINDOW_EPSILON_MS = 1e-6;

export type BoxColor = 'neutral' | ActiveBoxColor;

export type RunStatus = 'idle' | 'running' | 'dead';

export type DeathReason = 'missed-green' | 'wrong-color' | 'off-beat' | 'tuned';

export type HitOutcome =
  'hit' | 'wrong-color' | 'too-early' | 'too-late' | 'duplicate';

export interface RunStats {
  score: number;
  survivalTimeSec: number;
  beatsSurvived: number;
  peakBpm: number;
  bestCombo: number;
  peakStreak: number;
  deathReason: DeathReason | null;
}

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
  /** Snapshot of the cube brain's learned probabilities after this judgment. */
  brain: CubeBrainState;
  /** Signed change applied to the streak meter by this judgment. */
  streakDelta: number;
  /** Snapshot of the streak / health state after this judgment. */
  streak: StreakState;
  /** Current engine run status after this judgment. */
  status: RunStatus;
  /** True if this judgment caused the player to transition into the dead state. */
  justDied: boolean;
}

export interface EngineTickResult {
  /** True if progressive BPM ramp-up increased the BPM on this tick. */
  bpmChanged: boolean;
  /** BPM before this tick. */
  previousBpm: number;
  /** BPM after this tick. */
  currentBpm: number;
  /** Beat index of a green landing beat missed on this tick, or null. */
  missedGreenBeat: number | null;
  /** Beat index of a red landing beat successfully avoided on this tick, or null. */
  avoidedRedBeat: number | null;
  /** Signed streak delta from red avoid (if any). */
  avoidedRedDelta: number;
  /** Current streak / health state. */
  streak: StreakState;
  /** Current engine run status. */
  status: RunStatus;
  /** True if this tick caused the player to transition into the dead state. */
  justDied: boolean;
  /** Current (or final if dead) run statistics. */
  stats: RunStats;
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
  avoidReported: boolean;
}

export interface RhythmGameOptions {
  initialBpm?: number;
  random?: () => number;
  brainOptions?: Omit<CubeBrainOptions, 'random'>;
  tuning?: Partial<GameTuningConfig>;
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
 * Pure game engine coordinating beat timing, progressive BPM ramp-up,
 * jump/rest alternation, reinforcement-driven green/red color selection,
 * ±120 ms Spacebar hit judgment, and streak/health death state.
 */
export class RhythmGameEngine {
  readonly clock: BeatClock;
  private readonly brain: CubeBrain;
  private readonly streakTracker: StreakTracker;
  private tuning: GameTuningConfig;
  private status: RunStatus = 'idle';
  private currentCycle: CycleState | null = null;
  private previousCycle: CycleState | null = null;
  private score = 0;
  private runStartTimeSec = 0;
  private lastSpeedUpStep = 0;
  private peakBpm: number;
  private deathReason: DeathReason | null = null;
  private finalStats: RunStats | null = null;

  constructor(options: RhythmGameOptions = {}) {
    const initialTuning: Partial<GameTuningConfig> = {
      ...options.tuning,
    };
    if (
      options.initialBpm !== undefined &&
      initialTuning.startingBpm === undefined
    ) {
      initialTuning.startingBpm = options.initialBpm;
    }

    this.tuning = sanitizeGameTuning(initialTuning, {
      ...DEFAULT_GAME_TUNING,
      startingBpm: options.initialBpm ?? DEFAULT_BPM,
    });
    this.clock = new BeatClock(this.tuning.startingBpm);
    this.peakBpm = this.clock.getBpm();
    this.brain = new CubeBrain({
      ...options.brainOptions,
      random: options.random,
    });
    this.streakTracker = new StreakTracker(this.tuning);
  }

  getScore(): number {
    return this.score;
  }

  getStatus(): RunStatus {
    return this.status;
  }

  getTuning(): GameTuningConfig {
    return { ...this.tuning };
  }

  getStreakState(): StreakState {
    return this.streakTracker.getState();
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
    return this.status === 'running' && this.clock.isRunning();
  }

  getRunStats(timeSec?: number): RunStats {
    if (this.finalStats) {
      return { ...this.finalStats };
    }
    const streak = this.streakTracker.getState();
    const survivalTimeSec =
      this.status === 'running' && timeSec !== undefined
        ? Math.max(0, timeSec - this.runStartTimeSec)
        : 0;
    const beatsSurvived =
      this.status === 'running' && timeSec !== undefined
        ? Math.max(0, Math.floor(this.clock.getBeatPosition(timeSec)))
        : 0;
    return {
      score: this.score,
      survivalTimeSec,
      beatsSurvived,
      peakBpm: this.peakBpm,
      bestCombo: streak.bestCombo,
      peakStreak: streak.peakValue,
      deathReason: this.deathReason,
    };
  }

  /**
   * Updates tuning parameters live or between runs.
   * When idle, updates the clock BPM to match `startingBpm` and resets the
   * preview streak meter to `startingStreak`. When running, updates interval
   * tracking without triggering an unexpected jump and clamps live BPM to `maxBpm`.
   */
  updateTuning(
    partial: Partial<GameTuningConfig>,
    atTimeSec?: number,
  ): GameTuningConfig {
    const previous = this.tuning;
    this.tuning = sanitizeGameTuning(partial, this.tuning);

    if (this.status === 'idle') {
      this.clock.setBpm(this.tuning.startingBpm, atTimeSec ?? 0);
      this.peakBpm = this.clock.getBpm();
      this.streakTracker.reset(this.tuning);
    } else if (this.status === 'dead') {
      this.streakTracker.updateConfig(this.tuning);
    } else {
      const streakState = this.streakTracker.updateConfig(this.tuning);
      if (atTimeSec !== undefined) {
        if (this.clock.getBpm() > this.tuning.maxBpm) {
          this.clock.setBpm(this.tuning.maxBpm, atTimeSec);
        }
        if (
          previous.bpmIncreaseInterval !== this.tuning.bpmIncreaseInterval ||
          previous.bpmIncreaseUnit !== this.tuning.bpmIncreaseUnit ||
          (!previous.autoSpeedUpEnabled && this.tuning.autoSpeedUpEnabled)
        ) {
          this.lastSpeedUpStep = this.computeSpeedUpStep(atTimeSec);
        }
        if (streakState.isDead) {
          this.triggerDeath('tuned', atTimeSec);
        }
      }
    }

    return this.getTuning();
  }

  resetTuning(atTimeSec?: number): GameTuningConfig {
    return this.updateTuning(DEFAULT_GAME_TUNING, atTimeSec);
  }

  start(startTimeSec: number): void {
    this.score = 0;
    this.currentCycle = null;
    this.previousCycle = null;
    this.brain.reset();
    this.streakTracker.reset(this.tuning);
    this.status = 'running';
    this.runStartTimeSec = startTimeSec;
    this.lastSpeedUpStep = 0;
    this.deathReason = null;
    this.finalStats = null;

    this.clock.stop();
    this.clock.setBpm(this.tuning.startingBpm, startTimeSec);
    this.clock.start(startTimeSec);
    this.peakBpm = this.clock.getBpm();
  }

  stop(): void {
    this.clock.stop();
    this.status = 'idle';
  }

  setBpm(newBpm: number, atTimeSec: number): number {
    const applied = this.clock.setBpm(newBpm, atTimeSec);
    if (this.status === 'running') {
      this.peakBpm = Math.max(this.peakBpm, applied);
      this.lastSpeedUpStep = this.computeSpeedUpStep(atTimeSec);
    } else if (this.status === 'idle') {
      this.tuning = sanitizeGameTuning({ startingBpm: applied }, this.tuning);
      this.peakBpm = applied;
    }
    return applied;
  }

  /**
   * Advances time-driven mechanics for the active run:
   * - Missed green beat detection (applies streak & brain penalties, may trigger death)
   * - Avoided red beat detection (applies red-avoid streak gain)
   * - Progressive BPM speed-up (phase-continuous via BeatClock.setBpm)
   */
  update(timeSec: number): EngineTickResult {
    const previousBpm = this.clock.getBpm();

    if (!this.isRunning()) {
      return {
        bpmChanged: false,
        previousBpm,
        currentBpm: previousBpm,
        missedGreenBeat: null,
        avoidedRedBeat: null,
        avoidedRedDelta: 0,
        streak: this.streakTracker.getState(),
        status: this.status,
        justDied: false,
        stats: this.getRunStats(timeSec),
      };
    }

    const beatFloat = this.clock.getBeatPosition(timeSec);
    if (beatFloat < 0) {
      return {
        bpmChanged: false,
        previousBpm,
        currentBpm: previousBpm,
        missedGreenBeat: null,
        avoidedRedBeat: null,
        avoidedRedDelta: 0,
        streak: this.streakTracker.getState(),
        status: this.status,
        justDied: false,
        stats: this.getRunStats(timeSec),
      };
    }

    // Ensure the current cycle exists even when update() is called without getVisualState()
    const currentCycleIndex = Math.floor(Math.floor(beatFloat) / 2);
    this.getOrCreateCycle(currentCycleIndex);

    const missedGreenBeat = this.consumeMissedGreenBeat(timeSec);
    if (this.status === 'dead') {
      return {
        bpmChanged: false,
        previousBpm,
        currentBpm: this.clock.getBpm(),
        missedGreenBeat,
        avoidedRedBeat: null,
        avoidedRedDelta: 0,
        streak: this.streakTracker.getState(),
        status: this.status,
        justDied: true,
        stats: this.getRunStats(timeSec),
      };
    }

    const avoidedRed = this.consumeAvoidedRedBeat(timeSec);

    let bpmChanged = false;
    if (this.tuning.autoSpeedUpEnabled) {
      const currentStep = this.computeSpeedUpStep(timeSec);
      if (currentStep > this.lastSpeedUpStep) {
        const stepsGained = currentStep - this.lastSpeedUpStep;
        this.lastSpeedUpStep = currentStep;
        const currentBpm = this.clock.getBpm();
        const targetBpm = Math.min(
          this.tuning.maxBpm,
          currentBpm + stepsGained * this.tuning.bpmIncreaseAmount,
        );
        if (targetBpm > currentBpm) {
          const applied = this.clock.setBpm(targetBpm, timeSec);
          this.peakBpm = Math.max(this.peakBpm, applied);
          bpmChanged = applied !== currentBpm;
        }
      }
    }

    return {
      bpmChanged,
      previousBpm,
      currentBpm: this.clock.getBpm(),
      missedGreenBeat,
      avoidedRedBeat: avoidedRed?.beat ?? null,
      avoidedRedDelta: avoidedRed?.delta ?? 0,
      streak: this.streakTracker.getState(),
      status: this.status,
      justDied: false,
      stats: this.getRunStats(timeSec),
    };
  }

  /**
   * Computes the current visual state at `timeSec` for rendering.
   */
  getVisualState(timeSec: number): VisualState {
    if (!this.isRunning()) {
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
    let streakDelta = 0;
    let justDied = false;

    if (cycle.judged) {
      outcome = 'duplicate';
    } else if (Math.abs(offsetMs) <= HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.judged = true;
      this.brain.reinforce(cycle.color);
      if (cycle.color === 'green') {
        this.score += 1;
        outcome = 'hit';
        streakDelta = this.streakTracker.recordGreenHit().delta;
      } else {
        outcome = 'wrong-color';
        const res = this.streakTracker.recordRedHit();
        streakDelta = res.delta;
        if (res.state.isDead) {
          this.triggerDeath('wrong-color', pressTimeSec);
          justDied = true;
        }
      }
    } else {
      outcome = offsetMs < 0 ? 'too-early' : 'too-late';
      const res = this.streakTracker.recordOffBeat();
      streakDelta = res.delta;
      if (res.state.isDead) {
        this.triggerDeath('off-beat', pressTimeSec);
        justDied = true;
      }
    }

    return {
      outcome,
      offsetMs,
      targetBeat,
      boxColor: cycle.color,
      score: this.score,
      brain: this.brain.getState(),
      streakDelta,
      streak: this.streakTracker.getState(),
      status: this.status,
      justDied,
    };
  }

  /**
   * Checks whether a green landing beat has passed its +120 ms window without
   * being judged. Applies a small downward nudge to green probability and
   * streak penalty, returning the missed beat index at most once per beat.
   */
  consumeMissedGreenBeat(timeSec: number): number | null {
    if (!this.isRunning()) {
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
      const res = this.streakTracker.recordMissedGreen();
      if (res.state.isDead) {
        this.triggerDeath('missed-green', timeSec);
      }
      return latestOddBeat;
    }

    return null;
  }

  /**
   * Checks whether a red landing beat has passed its +120 ms window without
   * being pressed. Applies `redAvoidGain` at most once per red beat.
   */
  private consumeAvoidedRedBeat(
    timeSec: number,
  ): { beat: number; delta: number } | null {
    if (!this.isRunning()) {
      return null;
    }

    const beatFloat = this.clock.getBeatPosition(timeSec);
    const cycleIndex = Math.floor((beatFloat - 1) / 2);
    const latestOddBeat = cycleIndex * 2 + 1;
    const cycle = this.findCycle(cycleIndex);
    if (
      !cycle ||
      cycle.judged ||
      cycle.avoidReported ||
      cycle.color !== 'red'
    ) {
      return null;
    }

    const targetTimeSec = this.clock.getTimeForBeat(latestOddBeat);
    const elapsedMs = (timeSec - targetTimeSec) * 1000;
    if (elapsedMs > HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.avoidReported = true;
      const res = this.streakTracker.recordRedAvoid();
      return { beat: latestOddBeat, delta: res.delta };
    }

    return null;
  }

  private computeSpeedUpStep(timeSec: number): number {
    if (this.tuning.bpmIncreaseUnit === 'seconds') {
      const elapsedSec = Math.max(0, timeSec - this.runStartTimeSec);
      return Math.floor(elapsedSec / this.tuning.bpmIncreaseInterval);
    }
    const beatFloat = Math.max(0, this.clock.getBeatPosition(timeSec));
    return Math.floor(beatFloat / this.tuning.bpmIncreaseInterval);
  }

  private triggerDeath(reason: DeathReason, timeSec: number): void {
    this.deathReason = reason;
    this.finalStats = this.getRunStats(timeSec);
    this.status = 'dead';
    this.clock.stop();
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
      avoidReported: false,
    };
    this.previousCycle = this.currentCycle;
    this.currentCycle = next;
    return next;
  }
}
