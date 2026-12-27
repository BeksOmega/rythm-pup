import type { BeatClock } from '../rhythm/beatClock';
import type { TriggerType } from '../rhythm/behaviors';
import type { StorageLike } from '../rhythm/telemetry';

const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;
const START_LEAD_IN_SEC = 0.06;

const FALLBACK_JUMP_BEAT_FREQ_HZ = 880;
const LANDING_BEAT_FREQ_HZ = 587.33; // D5
const GAIN_FLOOR = 0.0001;

export const AUDIO_MUTE_STORAGE_KEY = 'rythm-pup:audio-muted:v1';

export type AudioSfxKind =
  | 'hit'
  | 'wrong-color'
  | 'too-early'
  | 'too-late'
  | 'missed-green'
  | 'avoided-red'
  | 'unlock'
  | 'bpm-up'
  | 'game-over';

export interface MetronomeAudioOptions {
  /** Read-only lookup returning the trigger for a 2-beat cycle (even beat / 2). */
  getTriggerForCycle?: (cycleIndex: number) => TriggerType | null;
  /** Optional storage backend for persisting mute state (defaults to localStorage). */
  storage?: StorageLike | null;
  /** Optional AudioContext factory for dependency injection in tests. */
  createAudioContext?: () => AudioContext;
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return null;
}

function readPersistedMuted(storage: StorageLike | null): boolean {
  if (!storage) {
    return false;
  }
  try {
    return storage.getItem(AUDIO_MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writePersistedMuted(
  storage: StorageLike | null,
  muted: boolean,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(AUDIO_MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore quota or privacy-mode storage errors.
  }
}

/**
 * Procedural Web Audio API lookahead metronome and SFX synthesizer.
 *
 * Routes all synthesized audio through a shared master GainNode (for drift-free
 * muting without ever suspending AudioContext) and a dedicated beat-bus GainNode
 * that silences cleanly on stop() so lookahead-scheduled beats never leak.
 */
export class MetronomeAudio {
  private readonly clock: BeatClock;
  private readonly getTriggerForCycle?: (
    cycleIndex: number,
  ) => TriggerType | null;
  private readonly storage: StorageLike | null;
  private readonly createAudioContext: () => AudioContext;
  private audioContext: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private beatBusGain: GainNode | null = null;
  private schedulerTimer: ReturnType<typeof globalThis.setInterval> | null =
    null;
  private nextBeatToSchedule = 0;
  private muted: boolean;

  constructor(clock: BeatClock, options: MetronomeAudioOptions = {}) {
    this.clock = clock;
    this.getTriggerForCycle = options.getTriggerForCycle;
    this.storage =
      options.storage === undefined ? resolveDefaultStorage() : options.storage;
    this.createAudioContext =
      options.createAudioContext ?? (() => new AudioContext());
    this.muted = readPersistedMuted(this.storage);
  }

  /**
   * Returns the current AudioContext time in seconds (0 if not initialized yet).
   */
  getCurrentTime(): number {
    return this.audioContext ? this.audioContext.currentTime : 0;
  }

  /**
   * Returns whether master audio output is currently muted.
   */
  isMuted(): boolean {
    return this.muted;
  }

  /**
   * Sets mute state by zeroing/restoring the master GainNode without suspending
   * AudioContext so BeatClock and PixiJS animations stay phase-locked.
   */
  setMuted(muted: boolean): void {
    this.muted = muted;
    writePersistedMuted(this.storage, muted);
    if (this.masterGain && this.audioContext) {
      const now = this.audioContext.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(muted ? 0 : 1, now);
    }
  }

  /**
   * Toggles mute state and returns the new muted value.
   */
  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * Creates/resumes the AudioContext (must be called inside a user gesture),
   * creates a fresh beat bus, invokes `onClockStart` with the scheduled
   * startTimeSec for beat 0, and starts lookahead scheduling.
   */
  async start(onClockStart: (startTimeSec: number) => void): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.stop();

    const master = this.masterGain;
    if (master) {
      const beatBus = ctx.createGain();
      beatBus.gain.setValueAtTime(1, ctx.currentTime);
      beatBus.connect(master);
      this.beatBusGain = beatBus;
    }

    const startTimeSec = ctx.currentTime + START_LEAD_IN_SEC;
    this.nextBeatToSchedule = 0;
    onClockStart(startTimeSec);

    this.scheduleAvailableBeats();
    this.schedulerTimer = globalThis.setInterval(() => {
      this.scheduleAvailableBeats();
    }, LOOKAHEAD_INTERVAL_MS);
  }

  /**
   * Stops lookahead scheduling and immediately silences/disconnects the beat bus
   * so any beats already scheduled inside the 120 ms lookahead horizon cannot leak.
   */
  stop(): void {
    if (this.schedulerTimer !== null) {
      globalThis.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }

    if (this.beatBusGain && this.audioContext) {
      const now = this.audioContext.currentTime;
      this.beatBusGain.gain.cancelScheduledValues(now);
      this.beatBusGain.gain.setValueAtTime(0, now);
      this.beatBusGain.disconnect();
      this.beatBusGain = null;
    }
  }

  /**
   * Plays an immediate procedural one-shot sound effect routed through masterGain
   * (independent of beatBusGain so Game Over plays cleanly after stop()).
   */
  playSfx(kind: AudioSfxKind): void {
    if (!this.audioContext || !this.masterGain) {
      return;
    }

    const ctx = this.audioContext;
    const now = ctx.currentTime;
    const dest = this.masterGain;

    switch (kind) {
      case 'hit':
        this.scheduleTwoStepTone(ctx, dest, now, {
          type: 'sine',
          firstFreq: 659.25, // E5
          secondFreq: 987.77, // B5
          stepSec: 0.04,
          durationSec: 0.095,
          peakGain: 0.24,
        });
        break;
      case 'wrong-color':
        this.scheduleWrongColorBuzz(ctx, dest, now);
        break;
      case 'too-early':
        this.scheduleSweepTone(ctx, dest, now, {
          type: 'triangle',
          startFreq: 466.16, // Bb4
          endFreq: 369.99, // F#4
          durationSec: 0.065,
          peakGain: 0.19,
        });
        break;
      case 'too-late':
        this.scheduleSweepTone(ctx, dest, now, {
          type: 'triangle',
          startFreq: 311.13, // Eb4
          endFreq: 220.0, // A3
          durationSec: 0.075,
          peakGain: 0.19,
        });
        break;
      case 'missed-green':
        this.scheduleSweepTone(ctx, dest, now, {
          type: 'sine',
          startFreq: 440.0, // A4
          endFreq: 293.66, // D4
          durationSec: 0.105,
          peakGain: 0.2,
        });
        break;
      case 'avoided-red':
        this.scheduleTwoStepTone(ctx, dest, now, {
          type: 'sine',
          firstFreq: 783.99, // G5
          secondFreq: 1046.5, // C6
          stepSec: 0.032,
          durationSec: 0.075,
          peakGain: 0.13,
        });
        break;
      case 'unlock':
        this.scheduleArpeggio(ctx, dest, now, {
          type: 'triangle',
          frequencies: [523.25, 659.25, 783.99, 1046.5], // C5 E5 G5 C6
          stepSec: 0.045,
          noteDurationSec: 0.065,
          peakGain: 0.18,
        });
        break;
      case 'bpm-up':
        this.scheduleSweepTone(ctx, dest, now, {
          type: 'sine',
          startFreq: 440.0,
          endFreq: 659.25,
          durationSec: 0.11,
          peakGain: 0.15,
        });
        break;
      case 'game-over':
        this.scheduleArpeggio(ctx, dest, now, {
          type: 'triangle',
          frequencies: [440.0, 349.23, 261.63], // A4 F4 C4
          stepSec: 0.095,
          noteDurationSec: 0.11,
          peakGain: 0.22,
        });
        break;
    }
  }

  private ensureContext(): AudioContext {
    if (!this.audioContext) {
      const ctx = this.createAudioContext();
      const master = ctx.createGain();
      master.gain.setValueAtTime(this.muted ? 0 : 1, ctx.currentTime);
      master.connect(ctx.destination);
      this.audioContext = ctx;
      this.masterGain = master;
    }
    return this.audioContext;
  }

  private scheduleAvailableBeats(): void {
    if (!this.audioContext || !this.beatBusGain || !this.clock.isRunning()) {
      return;
    }

    const now = this.audioContext.currentTime;

    // If the tab was backgrounded, skip stale beats instead of firing a burst.
    this.nextBeatToSchedule = Math.max(
      this.nextBeatToSchedule,
      Math.ceil(this.clock.getBeatPosition(now)),
    );

    const horizon = now + SCHEDULE_AHEAD_SEC;
    while (this.clock.getTimeForBeat(this.nextBeatToSchedule) <= horizon) {
      const beatIndex = this.nextBeatToSchedule;
      const timeSec = this.clock.getTimeForBeat(beatIndex);
      if (beatIndex % 2 === 0) {
        const trigger = this.getTriggerForCycle?.(beatIndex / 2) ?? null;
        this.scheduleJumpEarcon(timeSec, trigger);
      } else {
        this.scheduleLandingClick(timeSec);
      }
      this.nextBeatToSchedule += 1;
    }
  }

  private scheduleJumpEarcon(
    timeSec: number,
    trigger: TriggerType | null,
  ): void {
    if (!this.audioContext || !this.beatBusGain) {
      return;
    }

    const ctx = this.audioContext;
    const dest = this.beatBusGain;

    switch (trigger) {
      case 'tree': {
        // Warm hollow wooden knock: triangle drop 330 -> 247 Hz + subtle octave ping (<= 70 ms)
        this.scheduleSweepTone(ctx, dest, timeSec, {
          type: 'triangle',
          startFreq: 329.63, // E4
          endFreq: 246.94, // B3
          durationSec: 0.065,
          peakGain: 0.26,
        });
        this.scheduleSweepTone(ctx, dest, timeSec, {
          type: 'sine',
          startFreq: 659.25, // E5 overtone
          endFreq: 523.25,
          durationSec: 0.032,
          peakGain: 0.09,
        });
        break;
      }
      case 'other_dog': {
        // Punchy low-mid filtered bark: lowpass-filtered sawtooth 290 -> 175 Hz (<= 72 ms)
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(293.66, timeSec); // D4
        osc.frequency.exponentialRampToValueAtTime(174.61, timeSec + 0.068); // F3

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1150, timeSec);
        filter.frequency.exponentialRampToValueAtTime(480, timeSec + 0.068);

        gain.gain.setValueAtTime(GAIN_FLOOR, timeSec);
        gain.gain.linearRampToValueAtTime(0.22, timeSec + 0.005);
        gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, timeSec + 0.068);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(dest);

        osc.start(timeSec);
        osc.stop(timeSec + 0.072);
        break;
      }
      case 'person': {
        // Friendly bright two-tone fifth chime: sine C5 -> G5 (<= 76 ms)
        this.scheduleTwoStepTone(ctx, dest, timeSec, {
          type: 'sine',
          firstFreq: 523.25, // C5
          secondFreq: 783.99, // G5
          stepSec: 0.032,
          durationSec: 0.072,
          peakGain: 0.24,
        });
        break;
      }
      case 'squirrel': {
        // Quick high-pitched upward chirp: square 1175 -> 1760 -> 1397 Hz (<= 68 ms)
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'square';
        osc.frequency.setValueAtTime(1174.66, timeSec); // D6
        osc.frequency.exponentialRampToValueAtTime(1760.0, timeSec + 0.028); // A6
        osc.frequency.exponentialRampToValueAtTime(1396.91, timeSec + 0.064); // F6

        gain.gain.setValueAtTime(GAIN_FLOOR, timeSec);
        gain.gain.linearRampToValueAtTime(0.14, timeSec + 0.004);
        gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, timeSec + 0.064);

        osc.connect(gain);
        gain.connect(dest);

        osc.start(timeSec);
        osc.stop(timeSec + 0.068);
        break;
      }
      default: {
        // Neutral fallback jump click when no trigger lookup is available (<= 60 ms)
        this.scheduleStaticTone(ctx, dest, timeSec, {
          type: 'triangle',
          freq: FALLBACK_JUMP_BEAT_FREQ_HZ,
          durationSec: 0.055,
          peakGain: 0.26,
        });
        break;
      }
    }
  }

  private scheduleLandingClick(timeSec: number): void {
    if (!this.audioContext || !this.beatBusGain) {
      return;
    }

    this.scheduleStaticTone(this.audioContext, this.beatBusGain, timeSec, {
      type: 'sine',
      freq: LANDING_BEAT_FREQ_HZ,
      durationSec: 0.048,
      peakGain: 0.2,
    });
  }

  private scheduleStaticTone(
    ctx: AudioContext,
    dest: AudioNode,
    timeSec: number,
    config: {
      type: OscillatorType;
      freq: number;
      durationSec: number;
      peakGain: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = config.type;
    osc.frequency.setValueAtTime(config.freq, timeSec);

    gain.gain.setValueAtTime(GAIN_FLOOR, timeSec);
    gain.gain.linearRampToValueAtTime(config.peakGain, timeSec + 0.003);
    gain.gain.exponentialRampToValueAtTime(
      GAIN_FLOOR,
      timeSec + config.durationSec,
    );

    osc.connect(gain);
    gain.connect(dest);

    osc.start(timeSec);
    osc.stop(timeSec + config.durationSec + 0.005);
  }

  private scheduleSweepTone(
    ctx: AudioContext,
    dest: AudioNode,
    timeSec: number,
    config: {
      type: OscillatorType;
      startFreq: number;
      endFreq: number;
      durationSec: number;
      peakGain: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = config.type;
    osc.frequency.setValueAtTime(config.startFreq, timeSec);
    osc.frequency.exponentialRampToValueAtTime(
      config.endFreq,
      timeSec + config.durationSec,
    );

    gain.gain.setValueAtTime(GAIN_FLOOR, timeSec);
    gain.gain.linearRampToValueAtTime(config.peakGain, timeSec + 0.004);
    gain.gain.exponentialRampToValueAtTime(
      GAIN_FLOOR,
      timeSec + config.durationSec,
    );

    osc.connect(gain);
    gain.connect(dest);

    osc.start(timeSec);
    osc.stop(timeSec + config.durationSec + 0.004);
  }

  private scheduleTwoStepTone(
    ctx: AudioContext,
    dest: AudioNode,
    timeSec: number,
    config: {
      type: OscillatorType;
      firstFreq: number;
      secondFreq: number;
      stepSec: number;
      durationSec: number;
      peakGain: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = config.type;
    osc.frequency.setValueAtTime(config.firstFreq, timeSec);
    osc.frequency.setValueAtTime(config.secondFreq, timeSec + config.stepSec);

    gain.gain.setValueAtTime(GAIN_FLOOR, timeSec);
    gain.gain.linearRampToValueAtTime(config.peakGain, timeSec + 0.004);
    gain.gain.exponentialRampToValueAtTime(
      GAIN_FLOOR,
      timeSec + config.durationSec,
    );

    osc.connect(gain);
    gain.connect(dest);

    osc.start(timeSec);
    osc.stop(timeSec + config.durationSec + 0.004);
  }

  private scheduleWrongColorBuzz(
    ctx: AudioContext,
    dest: AudioNode,
    timeSec: number,
  ): void {
    const durationSec = 0.11;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, timeSec);
    filter.frequency.exponentialRampToValueAtTime(320, timeSec + durationSec);

    gain.gain.setValueAtTime(GAIN_FLOOR, timeSec);
    gain.gain.linearRampToValueAtTime(0.22, timeSec + 0.005);
    gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, timeSec + durationSec);

    filter.connect(gain);
    gain.connect(dest);

    for (const freq of [196.0, 185.0]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, timeSec);
      osc.frequency.exponentialRampToValueAtTime(
        freq * 0.78,
        timeSec + durationSec,
      );
      osc.connect(filter);
      osc.start(timeSec);
      osc.stop(timeSec + durationSec + 0.005);
    }
  }

  private scheduleArpeggio(
    ctx: AudioContext,
    dest: AudioNode,
    timeSec: number,
    config: {
      type: OscillatorType;
      frequencies: readonly number[];
      stepSec: number;
      noteDurationSec: number;
      peakGain: number;
    },
  ): void {
    config.frequencies.forEach((freq, index) => {
      const noteStart = timeSec + index * config.stepSec;
      this.scheduleStaticTone(ctx, dest, noteStart, {
        type: config.type,
        freq,
        durationSec: config.noteDurationSec,
        peakGain: config.peakGain,
      });
    });
  }
}
