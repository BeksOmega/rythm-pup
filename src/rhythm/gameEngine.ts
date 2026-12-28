import { BeatClock, DEFAULT_BPM } from './beatClock';
import { getBehaviorColor, PROGRESSION_STEPS } from './behaviors';
import {
  type ActiveBoxColor,
  type BehaviorType,
  CubeBrain,
  type CubeBrainOptions,
  type CubeBrainState,
  type ProgressionStep,
  type TriggerType,
} from './cubeBrain';
import { type StreakState, StreakTracker } from './streakTracker';
import {
  type CompletedRunRecord,
  RunHistoryStore,
  RunTelemetryTracker,
  type StorageLike,
  type TelemetryExportPayload,
  type TelemetrySnapshot,
} from './telemetry';
import {
  DEFAULT_GAME_TUNING,
  type GameTuningConfig,
  sanitizeGameTuning,
} from './tuning';

export type {
  ActiveBoxColor,
  BehaviorType,
  GameTuningConfig,
  StreakState,
  TriggerType,
};

export const HIT_WINDOW_MS = 120;

const WINDOW_EPSILON_MS = 1e-6;
/** Number of non-spotlight breather cycles between guaranteed behavior spotlight spawns. */
const BEHAVIOR_SPOTLIGHT_BREATHER_CYCLES = 4;

export type BoxColor = 'neutral' | ActiveBoxColor;

export type RunStatus = 'idle' | 'running' | 'dead';

export type DeathReason = 'missed-green' | 'wrong-color' | 'off-beat' | 'tuned';

export type HitOutcome =
  'hit' | 'wrong-color' | 'too-early' | 'too-late' | 'duplicate';

export type TempoDirection = 'increased' | 'eased' | 'held';

export interface RunStats {
  score: number;
  survivalTimeSec: number;
  beatsSurvived: number;
  peakBpm: number;
  bestCombo: number;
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
  /** The active trigger for the evaluated cycle. */
  trigger: TriggerType;
  /** The pup's reaction behavior for the evaluated cycle. */
  behavior: BehaviorType;
  /** Updated cumulative score. */
  score: number;
  /** Snapshot of the cube brain's learned probabilities after this judgment. */
  brain: CubeBrainState;
  /** Progression step (trigger or behavior unlock) newly unlocked by this judgment, or null. */
  unlockedStep: ProgressionStep | null;
  /** Signed change applied to the streak meter by this judgment. */
  streakDelta: number;
  /** Snapshot of the streak / health state after this judgment. */
  streak: StreakState;
  /** True if this judgment caused the player to transition into the dead state. */
  justDied: boolean;
}

export interface EngineTickResult {
  /** True if automatic tempo control changed the BPM (increased or eased) on this tick. */
  bpmChanged: boolean;
  /** Direction of automatic tempo control on this tick. */
  tempoDirection: TempoDirection;
  /** True while an unlock breather window is holding automatic BPM increases. */
  inBreather: boolean;
  /** Active step-scoped BPM ceiling (clamped to [startingBpm, maxBpm]), or null when uncapped. */
  stepBpmCeiling: number | null;
  /** BPM after this tick. */
  currentBpm: number;
  /** Beat index of a green landing beat missed on this tick, or null. */
  missedGreenBeat: number | null;
  /** Trigger of the missed green beat on this tick, or null. */
  missedTrigger: TriggerType | null;
  /** Behavior of the missed green beat on this tick, or null. */
  missedBehavior: BehaviorType | null;
  /** Beat index of a red landing beat successfully avoided on this tick, or null. */
  avoidedRedBeat: number | null;
  /** Trigger of the avoided red beat on this tick, or null. */
  avoidedTrigger: TriggerType | null;
  /** Behavior of the avoided red beat on this tick, or null. */
  avoidedBehavior: BehaviorType | null;
  /** Signed streak delta from red avoid (if any). */
  avoidedRedDelta: number;
  /** Progression step newly unlocked during this tick (e.g., on a completing red avoid), or null. */
  unlockedStep: ProgressionStep | null;
  /** Current streak / health state. */
  streak: StreakState;
  /** True if this tick caused the player to transition into the dead state. */
  justDied: boolean;
  /** Current (or final if dead) run statistics. */
  stats: RunStats;
}

interface PreviousCycleSnapshot {
  readonly trigger: TriggerType;
  readonly behavior: BehaviorType;
}

export interface VisualState {
  isJumpBeat: boolean;
  isLandingBeat: boolean;
  /** Discrete beat index (Math.floor(beatFloat)), or -1 when idle. */
  beatIndex: number;
  /** Fractional progress within the current beat in [0, 1), or 0 when idle. */
  beatPhase: number;
  /** Current 2-beat cycle index, or -1 when idle. */
  cycleIndex: number;
  /** Normalized parabolic jump height in [0, 1]. 0 when resting or stopped. */
  jumpHeight: number;
  /** Current box color: neutral when idle/pre-beat-0, green/red per 2-beat cycle. */
  boxColor: BoxColor;
  /** Active trigger for the current 2-beat cycle, or null when idle. */
  trigger: TriggerType | null;
  /** Pre-rolled trigger queued for the upcoming 2-beat cycle, or null when idle. */
  nextTrigger: TriggerType | null;
  /** Active pup reaction behavior for the current 2-beat cycle, or null when idle. */
  behavior: BehaviorType | null;
  /** Immediately preceding cycle (index = cycleIndex - 1) for exit animation, or null. */
  previousCycle: PreviousCycleSnapshot | null;
  /** Visual metronome pulse strength in [0, 1], peaking at the start of every beat. */
  beatPulse: number;
}

const IDLE_VISUAL_STATE: VisualState = {
  isJumpBeat: false,
  isLandingBeat: false,
  beatIndex: -1,
  beatPhase: 0,
  cycleIndex: -1,
  jumpHeight: 0,
  boxColor: 'neutral',
  trigger: null,
  nextTrigger: null,
  behavior: null,
  previousCycle: null,
  beatPulse: 0,
};

interface CycleState {
  index: number;
  trigger: TriggerType;
  behavior: BehaviorType;
  color: ActiveBoxColor;
  judged: boolean;
  resolved: boolean;
}

export interface RhythmGameOptions {
  initialBpm?: number;
  random?: () => number;
  brainOptions?: Omit<CubeBrainOptions, 'random'>;
  tuning?: Partial<GameTuningConfig>;
  historyStorage?: StorageLike | null;
  maxRunHistory?: number;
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
  private telemetry = new RunTelemetryTracker();
  private readonly runHistory: RunHistoryStore;
  private requestedTuning: GameTuningConfig;
  private tuning: GameTuningConfig;
  private status: RunStatus = 'idle';
  private currentCycle: CycleState | null = null;
  private previousCycle: CycleState | null = null;
  private nextTrigger: TriggerType | null = null;
  private showcaseQueue: Array<{
    trigger: TriggerType;
    behavior: BehaviorType;
  }> = [];
  private nonSpotlightCyclesSinceTarget = 0;
  private score = 0;
  private runStartTimeSec = 0;
  private lastSpeedUpStep = 0;
  private pendingReliefCycleIndex: number | null = null;
  private pendingReliefDipBpm = 0;
  private breatherEndCycleIndex: number | null = null;
  private peakBpm: number;
  private deathReason: DeathReason | null = null;
  private finalStats: RunStats | null = null;

  constructor(options: RhythmGameOptions = {}) {
    this.requestedTuning = {
      ...DEFAULT_GAME_TUNING,
      startingBpm: options.initialBpm ?? DEFAULT_BPM,
      ...options.tuning,
    };
    this.tuning = sanitizeGameTuning(this.requestedTuning);
    this.clock = new BeatClock(this.tuning.startingBpm);
    this.peakBpm = this.clock.getBpm();
    this.brain = new CubeBrain({
      progressiveTriggersEnabled: this.tuning.progressiveTriggersEnabled,
      triggerUnlockThreshold: this.tuning.triggerUnlockThresholdPct / 100,
      ...options.brainOptions,
      random: options.random,
    });
    this.streakTracker = new StreakTracker(this.tuning);
    this.runHistory = new RunHistoryStore({
      storage: options.historyStorage,
      maxEntries: options.maxRunHistory,
    });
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

  getTelemetry(): TelemetrySnapshot {
    return this.telemetry.getSnapshot(this.brain.getState());
  }

  getRunHistory(): CompletedRunRecord[] {
    return this.runHistory.getAll();
  }

  clearRunHistory(): void {
    this.runHistory.clear();
  }

  getTelemetryExportPayload(): TelemetryExportPayload {
    return {
      exportedAt: new Date().toISOString(),
      currentRun: this.getTelemetry(),
      activeTuning: this.getTuning(),
      runHistory: this.getRunHistory(),
    };
  }

  resetBrain(): void {
    this.brain.reset();
    this.clearShowcaseState();
    this.clearTempoReliefState();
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
    this.requestedTuning = { ...this.requestedTuning, ...partial };
    this.tuning = sanitizeGameTuning(this.requestedTuning);

    if (
      previous.triggerUnlockThresholdPct !==
      this.tuning.triggerUnlockThresholdPct
    ) {
      const newlyUnlocked = this.brain.setTriggerUnlockThreshold(
        this.tuning.triggerUnlockThresholdPct / 100,
      );
      if (
        newlyUnlocked &&
        this.tuning.progressiveTriggersEnabled &&
        this.isRunning() &&
        atTimeSec !== undefined
      ) {
        this.handleUnlock(
          newlyUnlocked,
          Math.max(0, this.clock.getBeatPosition(atTimeSec)),
          atTimeSec - this.runStartTimeSec,
        );
      }
    }
    if (
      previous.progressiveTriggersEnabled !==
      this.tuning.progressiveTriggersEnabled
    ) {
      this.showcaseQueue = [];
      this.clearTempoReliefState();
      this.nonSpotlightCyclesSinceTarget = 0;
      this.brain.setProgressiveTriggers(this.tuning.progressiveTriggersEnabled);
    }
    if (previous.autoSpeedUpEnabled && !this.tuning.autoSpeedUpEnabled) {
      this.clearTempoReliefState();
    }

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
        this.telemetry.recordTimeSample(
          atTimeSec,
          Math.max(0, this.clock.getBeatPosition(atTimeSec)),
          streakState.normalized,
        );
        if (streakState.isDead) {
          this.triggerDeath('tuned', atTimeSec);
        }
      }
    }

    return this.getTuning();
  }

  start(startTimeSec: number): void {
    this.score = 0;
    this.currentCycle = null;
    this.previousCycle = null;
    this.clearShowcaseState();
    this.clearTempoReliefState();
    this.brain.reset();
    this.streakTracker.reset(this.tuning);
    this.telemetry = new RunTelemetryTracker(
      startTimeSec,
      this.streakTracker.getState().normalized,
    );
    this.status = 'running';
    this.runStartTimeSec = startTimeSec;
    this.lastSpeedUpStep = 0;
    this.deathReason = null;
    this.finalStats = null;

    this.clock.stop();
    this.clock.setBpm(this.tuning.startingBpm, startTimeSec);
    this.clock.start(startTimeSec);
    this.peakBpm = this.clock.getBpm();
    this.nextTrigger = this.brain.chooseTrigger();
  }

  stop(): void {
    this.clock.stop();
    this.clock.setBpm(this.tuning.startingBpm, 0);
    this.clearShowcaseState();
    this.clearTempoReliefState();
    this.status = 'idle';
  }

  setBpm(newBpm: number, atTimeSec: number): number {
    const applied = this.clock.setBpm(newBpm, atTimeSec);
    if (this.status === 'running') {
      this.clearTempoReliefState();
      this.peakBpm = Math.max(this.peakBpm, applied);
      this.lastSpeedUpStep = this.computeSpeedUpStep(atTimeSec);
    } else if (this.status === 'idle') {
      this.requestedTuning = {
        ...this.requestedTuning,
        startingBpm: applied,
      };
      this.tuning = sanitizeGameTuning(this.requestedTuning);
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
    const buildResult = (
      overrides: Partial<EngineTickResult> = {},
    ): EngineTickResult => ({
      bpmChanged: false,
      tempoDirection: 'held',
      inBreather: false,
      stepBpmCeiling: this.getActiveStepCeiling(),
      currentBpm: this.clock.getBpm(),
      missedGreenBeat: null,
      missedTrigger: null,
      missedBehavior: null,
      avoidedRedBeat: null,
      avoidedTrigger: null,
      avoidedBehavior: null,
      avoidedRedDelta: 0,
      unlockedStep: null,
      streak: this.streakTracker.getState(),
      justDied: false,
      stats: this.getRunStats(timeSec),
      ...overrides,
    });

    const beatFloat = this.isRunning()
      ? this.clock.getBeatPosition(timeSec)
      : -1;
    if (!this.isRunning() || beatFloat < 0) {
      return buildResult();
    }

    // Ensure the current cycle exists even when update() is called without getVisualState()
    const currentCycleIndex = Math.floor(Math.floor(beatFloat) / 2);
    this.getOrCreateCycle(currentCycleIndex);
    this.telemetry.recordTimeSample(
      timeSec,
      beatFloat,
      this.streakTracker.getState().normalized,
    );

    const missedGreen = this.consumeMissedGreenBeat(timeSec);
    if (this.status === 'dead') {
      return buildResult({
        missedGreenBeat: missedGreen?.beat ?? null,
        missedTrigger: missedGreen?.trigger ?? null,
        missedBehavior: missedGreen?.behavior ?? null,
        justDied: true,
      });
    }

    const avoidedRed = this.consumeAvoidedRedBeat(timeSec);

    let bpmChanged = false;
    let tempoDirection: TempoDirection = 'held';
    const stepBpmCeiling = this.getActiveStepCeiling();

    if (this.tuning.autoSpeedUpEnabled) {
      if (
        this.pendingReliefCycleIndex !== null &&
        currentCycleIndex >= this.pendingReliefCycleIndex
      ) {
        const currentBpm = this.clock.getBpm();
        const relievedBpm = Math.max(
          this.tuning.startingBpm,
          currentBpm - this.pendingReliefDipBpm,
        );
        this.pendingReliefCycleIndex = null;
        this.pendingReliefDipBpm = 0;
        if (relievedBpm < currentBpm) {
          const applied = this.clock.setBpm(relievedBpm, timeSec);
          if (applied !== currentBpm) {
            bpmChanged = true;
            tempoDirection = 'eased';
          }
        }
      }

      if (this.breatherEndCycleIndex !== null) {
        this.lastSpeedUpStep = this.computeSpeedUpStep(timeSec);
        if (!this.isInBreather(currentCycleIndex)) {
          this.breatherEndCycleIndex = null;
        }
      }

      if (!this.isInBreather(currentCycleIndex) && tempoDirection !== 'eased') {
        const currentStep = this.computeSpeedUpStep(timeSec);
        if (currentStep > this.lastSpeedUpStep) {
          const stepsGained = currentStep - this.lastSpeedUpStep;
          this.lastSpeedUpStep = currentStep;
          const currentBpm = this.clock.getBpm();
          const effectiveCeiling = stepBpmCeiling ?? this.tuning.maxBpm;
          const targetBpm = Math.min(
            effectiveCeiling,
            currentBpm + stepsGained * this.tuning.bpmIncreaseAmount,
          );
          if (targetBpm > currentBpm) {
            const applied = this.clock.setBpm(targetBpm, timeSec);
            this.peakBpm = Math.max(this.peakBpm, applied);
            if (applied !== currentBpm) {
              bpmChanged = true;
              tempoDirection = 'increased';
            }
          }
        }
      }
    }

    const inBreather =
      this.tuning.autoSpeedUpEnabled && this.isInBreather(currentCycleIndex);

    return buildResult({
      bpmChanged,
      tempoDirection,
      inBreather,
      stepBpmCeiling,
      missedGreenBeat: missedGreen?.beat ?? null,
      missedTrigger: missedGreen?.trigger ?? null,
      missedBehavior: missedGreen?.behavior ?? null,
      avoidedRedBeat: avoidedRed?.beat ?? null,
      avoidedTrigger: avoidedRed?.trigger ?? null,
      avoidedBehavior: avoidedRed?.behavior ?? null,
      avoidedRedDelta: avoidedRed?.delta ?? 0,
      unlockedStep: avoidedRed?.unlockedStep ?? null,
    });
  }

  /**
   * Read-only lookup returning the active or upcoming trigger for a 2-beat cycle
   * (where even beat `2 * cycleIndex` is the jump beat), or `null` if unavailable.
   * Safe for the audio lookahead scheduler: never mutates cycles, brain, or telemetry.
   */
  getTriggerForCycle(cycleIndex: number): TriggerType | null {
    if (!this.isRunning() || !Number.isInteger(cycleIndex) || cycleIndex < 0) {
      return null;
    }

    const existing = this.findCycle(cycleIndex);
    if (existing) {
      return existing.trigger;
    }

    const expectedNextCycleIndex =
      this.currentCycle === null ? 0 : this.currentCycle.index + 1;
    if (cycleIndex === expectedNextCycleIndex) {
      return this.peekNextTrigger();
    }

    return null;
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
    const cycle = this.getOrCreateCycle(cycleIndex);
    if (
      this.nextTrigger === null ||
      !this.brain.isTriggerUnlocked(this.nextTrigger)
    ) {
      this.nextTrigger = this.brain.chooseTrigger();
    }
    const jumpHeight = beat.isJumpBeat ? computeJumpHeight(beat.phase) : 0;
    const beatPulse = Math.max(0, 1 - beat.phase * 4);

    const previousCycle =
      this.previousCycle && this.previousCycle.index === cycleIndex - 1
        ? {
            trigger: this.previousCycle.trigger,
            behavior: this.previousCycle.behavior,
          }
        : null;

    return {
      isJumpBeat: beat.isJumpBeat,
      isLandingBeat: beat.isLandingBeat,
      beatIndex: beat.beatIndex,
      beatPhase: beat.phase,
      cycleIndex,
      jumpHeight,
      boxColor: cycle.color,
      trigger: cycle.trigger,
      nextTrigger: this.nextTrigger,
      behavior: cycle.behavior,
      previousCycle,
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
    const currentBpm = this.clock.getBpm();

    let outcome: HitOutcome;
    let streakDelta = 0;
    let pendingDeathReason: DeathReason | null = null;
    let unlockedStep: ProgressionStep | null = null;

    if (cycle.judged) {
      outcome = 'duplicate';
    } else if (Math.abs(offsetMs) <= HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.judged = true;
      unlockedStep = this.brain.reinforce(cycle.trigger, cycle.behavior);
      if (unlockedStep) {
        this.handleUnlock(
          unlockedStep,
          Math.max(0, beatFloat),
          pressTimeSec - this.runStartTimeSec,
        );
      }
      if (cycle.color === 'green') {
        this.score += 1;
        outcome = 'hit';
        streakDelta = this.streakTracker.recordGreenHit().delta;
      } else {
        outcome = 'wrong-color';
        const res = this.streakTracker.recordRedHit();
        streakDelta = res.delta;
        if (res.state.isDead) {
          pendingDeathReason = 'wrong-color';
        }
      }
    } else {
      outcome = offsetMs < 0 ? 'too-early' : 'too-late';
      const res = this.streakTracker.recordOffBeat();
      streakDelta = res.delta;
      if (res.state.isDead) {
        pendingDeathReason = 'off-beat';
      }
    }

    const streakState = this.streakTracker.getState();
    this.telemetry.recordPress({
      outcome,
      offsetMs,
      bpm: currentBpm,
      streakDelta,
      streakNormalized: streakState.normalized,
      timeSec: pressTimeSec,
      beatsElapsed: Math.max(0, beatFloat),
    });

    if (pendingDeathReason !== null) {
      this.triggerDeath(pendingDeathReason, pressTimeSec);
    }

    return {
      outcome,
      offsetMs,
      targetBeat,
      boxColor: cycle.color,
      trigger: cycle.trigger,
      behavior: cycle.behavior,
      score: this.score,
      brain: this.brain.getState(),
      unlockedStep,
      streakDelta,
      streak: streakState,
      justDied: pendingDeathReason !== null,
    };
  }

  /**
   * Checks whether a green landing beat has passed its +120 ms window without
   * being judged. Applies a small downward nudge to green probability and
   * streak penalty, returning `{ beat, trigger, behavior }` at most once per beat.
   */
  consumeMissedGreenBeat(timeSec: number): {
    beat: number;
    trigger: TriggerType;
    behavior: BehaviorType;
  } | null {
    const expired = this.consumeExpiredCycle(timeSec, 'green');
    if (!expired) {
      return null;
    }

    this.brain.penalizeMissedGreen(
      expired.cycle.trigger,
      expired.cycle.behavior,
    );
    const res = this.streakTracker.recordMissedGreen();
    this.telemetry.recordMissedGreen({
      bpm: this.clock.getBpm(),
      streakDelta: res.delta,
      streakNormalized: res.state.normalized,
      timeSec,
      beatsElapsed: Math.max(0, expired.beatFloat),
    });
    if (res.state.isDead) {
      this.triggerDeath('missed-green', timeSec);
    }
    return {
      beat: expired.beat,
      trigger: expired.cycle.trigger,
      behavior: expired.cycle.behavior,
    };
  }

  /**
   * Checks whether a red landing beat has passed its +120 ms window without
   * being pressed. Applies `redAvoidGain` at most once per red beat and counts
   * the correct avoid toward the active progression step's practice gate.
   */
  private consumeAvoidedRedBeat(timeSec: number): {
    beat: number;
    trigger: TriggerType;
    behavior: BehaviorType;
    delta: number;
    unlockedStep: ProgressionStep | null;
  } | null {
    const expired = this.consumeExpiredCycle(timeSec, 'red');
    if (!expired) {
      return null;
    }

    const unlockedStep = this.brain.recordAvoidedRed(
      expired.cycle.trigger,
      expired.cycle.behavior,
    );
    if (unlockedStep) {
      this.handleUnlock(
        unlockedStep,
        Math.max(0, expired.beatFloat),
        timeSec - this.runStartTimeSec,
      );
    }

    const res = this.streakTracker.recordRedAvoid();
    this.telemetry.recordAvoidedRed({
      bpm: this.clock.getBpm(),
      streakDelta: res.delta,
      streakNormalized: res.state.normalized,
      timeSec,
      beatsElapsed: Math.max(0, expired.beatFloat),
    });
    return {
      beat: expired.beat,
      trigger: expired.cycle.trigger,
      behavior: expired.cycle.behavior,
      delta: res.delta,
      unlockedStep,
    };
  }

  private consumeExpiredCycle(
    timeSec: number,
    color: ActiveBoxColor,
  ): { beat: number; beatFloat: number; cycle: CycleState } | null {
    if (!this.isRunning()) {
      return null;
    }

    const beatFloat = this.clock.getBeatPosition(timeSec);
    const cycleIndex = Math.floor((beatFloat - 1) / 2);
    const latestOddBeat = cycleIndex * 2 + 1;
    const cycle = this.findCycle(cycleIndex);
    if (!cycle || cycle.judged || cycle.resolved || cycle.color !== color) {
      return null;
    }

    const targetTimeSec = this.clock.getTimeForBeat(latestOddBeat);
    const elapsedMs = (timeSec - targetTimeSec) * 1000;
    if (elapsedMs > HIT_WINDOW_MS + WINDOW_EPSILON_MS) {
      cycle.resolved = true;
      return { beat: latestOddBeat, beatFloat, cycle };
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

  private getActiveStepCeiling(): number | null {
    if (
      !this.tuning.progressiveTriggersEnabled ||
      this.brain.isFinalStepPracticed()
    ) {
      return null;
    }
    const brainState = this.brain.getState();
    const activeStep = PROGRESSION_STEPS[brainState.unlockedStepCount - 1];
    if (!activeStep) {
      return null;
    }
    return Math.min(
      this.tuning.maxBpm,
      Math.max(this.tuning.startingBpm, activeStep.bpmCeiling),
    );
  }

  private isInBreather(currentCycleIndex: number): boolean {
    return (
      this.pendingReliefCycleIndex !== null ||
      (this.breatherEndCycleIndex !== null &&
        (currentCycleIndex < this.breatherEndCycleIndex ||
          this.showcaseQueue.length > 0))
    );
  }

  private clearTempoReliefState(): void {
    this.pendingReliefCycleIndex = null;
    this.pendingReliefDipBpm = 0;
    this.breatherEndCycleIndex = null;
  }

  private triggerDeath(reason: DeathReason, timeSec: number): void {
    const beatsElapsed = Math.max(0, this.clock.getBeatPosition(timeSec));
    this.telemetry.recordDeath({
      reason,
      bpm: this.clock.getBpm(),
      timeSec,
      beatsElapsed,
      streakNormalized: this.streakTracker.getState().normalized,
    });
    this.deathReason = reason;
    this.finalStats = this.getRunStats(timeSec);
    this.runHistory.recordRun({
      stats: this.finalStats,
      telemetry: this.getTelemetry(),
      tuning: this.getTuning(),
    });
    this.clearShowcaseState();
    this.clearTempoReliefState();
    this.status = 'dead';
    this.clock.stop();
  }

  private clearShowcaseState(): void {
    this.showcaseQueue = [];
    this.nonSpotlightCyclesSinceTarget = 0;
    this.nextTrigger = null;
  }

  private handleUnlock(
    step: ProgressionStep,
    beat: number,
    timeSec: number,
  ): void {
    this.enqueueShowcaseStep(step);
    if (this.tuning.autoSpeedUpEnabled) {
      const nextCycleIndex = Math.floor(Math.floor(Math.max(0, beat)) / 2) + 1;
      const baseRelief = this.tuning.unlockReliefBpm;
      const reliefDip =
        step.kind === 'behavior' ? Math.round(baseRelief * 1.5) : baseRelief;
      if (reliefDip > 0) {
        this.pendingReliefDipBpm = Math.max(
          this.pendingReliefDipBpm,
          reliefDip,
        );
        if (this.pendingReliefCycleIndex === null) {
          this.pendingReliefCycleIndex = nextCycleIndex;
        }
      }
      const breatherDurationCycles = Math.max(
        this.showcaseQueue.length,
        this.tuning.unlockBreatherCycles,
      );
      this.breatherEndCycleIndex = Math.max(
        this.breatherEndCycleIndex ?? 0,
        nextCycleIndex + breatherDurationCycles,
      );
    }
    this.telemetry.recordUnlock({
      step: step.step,
      kind: step.kind,
      trigger: step.trigger,
      behaviors: step.behaviors,
      beat,
      timeSec,
      threshold: this.tuning.triggerUnlockThresholdPct / 100,
    });
  }

  private enqueueShowcaseStep(step: ProgressionStep): void {
    this.nonSpotlightCyclesSinceTarget = 0;
    for (const behavior of step.behaviors) {
      this.showcaseQueue.push({
        trigger: step.trigger,
        behavior,
      });
    }
    const nextQueued = this.showcaseQueue[0];
    if (nextQueued) {
      this.nextTrigger = nextQueued.trigger;
    }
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

  private peekNextTrigger(): TriggerType | null {
    const queued = this.showcaseQueue[0];
    if (queued) {
      return queued.trigger;
    }
    if (
      this.nextTrigger !== null &&
      this.brain.isTriggerUnlocked(this.nextTrigger)
    ) {
      return this.nextTrigger;
    }
    return null;
  }

  private getOrCreateCycle(cycleIndex: number): CycleState {
    const existing = this.findCycle(cycleIndex);
    if (existing) {
      return existing;
    }
    let trigger: TriggerType;
    let behavior: BehaviorType;
    let color: ActiveBoxColor;

    const activeSpotlight = this.brain.getBehaviorSpotlightTarget();

    const showcase = this.showcaseQueue.shift();
    if (showcase) {
      trigger = showcase.trigger;
      behavior = showcase.behavior;
      color = getBehaviorColor(trigger, behavior);
    } else if (
      activeSpotlight &&
      this.nonSpotlightCyclesSinceTarget >= BEHAVIOR_SPOTLIGHT_BREATHER_CYCLES
    ) {
      trigger = activeSpotlight.trigger;
      behavior = activeSpotlight.behavior;
      color = getBehaviorColor(trigger, behavior);
    } else {
      trigger = this.peekNextTrigger() ?? this.brain.chooseTrigger();
      const reaction = this.brain.chooseBehavior(trigger);
      behavior = reaction.behavior;
      color = reaction.color;
    }

    if (activeSpotlight) {
      const matchedTarget =
        trigger === activeSpotlight.trigger &&
        behavior === activeSpotlight.behavior;
      this.nonSpotlightCyclesSinceTarget = matchedTarget
        ? 0
        : this.nonSpotlightCyclesSinceTarget + 1;
    } else {
      this.nonSpotlightCyclesSinceTarget = 0;
    }

    const upcomingShowcase = this.showcaseQueue[0];
    if (upcomingShowcase) {
      this.nextTrigger = upcomingShowcase.trigger;
    } else if (
      activeSpotlight &&
      this.nonSpotlightCyclesSinceTarget >= BEHAVIOR_SPOTLIGHT_BREATHER_CYCLES
    ) {
      this.nextTrigger = activeSpotlight.trigger;
    } else {
      this.nextTrigger = this.brain.chooseTrigger();
    }

    this.brain.markBehaviorSeen(trigger, behavior);

    const next: CycleState = {
      index: cycleIndex,
      trigger,
      behavior,
      color,
      judged: false,
      resolved: false,
    };
    this.telemetry.recordBoxSpawn(next.color, next.trigger, next.behavior);
    this.previousCycle = this.currentCycle;
    this.currentCycle = next;
    return next;
  }
}
