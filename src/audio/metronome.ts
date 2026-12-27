import type { BeatClock } from '../rhythm/beatClock';
import type { TriggerType } from '../rhythm/behaviors';
import { getDefaultStorage, type StorageLike } from '../rhythm/telemetry';

const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;
const START_LEAD_IN_SEC = 0.06;

const FALLBACK_JUMP_BEAT_FREQ_HZ = 880;
const LANDING_BEAT_FREQ_HZ = 587.33; // D5
const GAIN_FLOOR = 0.0001;
const TONE_ATTACK_SEC = 0.004;
const TONE_STOP_PAD_SEC = 0.004;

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

interface FrequencyPoint {
  freq: number;
  atSec?: number;
  ramp?: 'set' | 'exp';
}

interface ToneSpec {
  type: OscillatorType;
  frequencies: readonly FrequencyPoint[];
  durationSec: number;
  peakGain: number;
  offsetSec?: number;
  lowpass?: {
    startFreq: number;
    endFreq: number;
  };
}

function arpeggioTones(
  type: OscillatorType,
  frequencies: readonly number[],
  stepSec: number,
  durationSec: number,
  peakGain: number,
): readonly ToneSpec[] {
  return frequencies.map((freq, index) => ({
    type,
    frequencies: [{ freq }],
    durationSec,
    peakGain,
    offsetSec: index * stepSec,
  }));
}

const TRIGGER_EARCONS: Record<TriggerType, readonly ToneSpec[]> = {
  // Warm hollow wooden knock: triangle drop 330 -> 247 Hz + subtle octave ping (<= 70 ms)
  tree: [
    {
      type: 'triangle',
      frequencies: [
        { freq: 329.63 }, // E4
        { freq: 246.94, atSec: 0.065, ramp: 'exp' }, // B3
      ],
      durationSec: 0.065,
      peakGain: 0.26,
    },
    {
      type: 'sine',
      frequencies: [
        { freq: 659.25 }, // E5 overtone
        { freq: 523.25, atSec: 0.032, ramp: 'exp' },
      ],
      durationSec: 0.032,
      peakGain: 0.09,
    },
  ],
  // Punchy low-mid filtered bark: lowpass-filtered sawtooth 294 -> 175 Hz (<= 72 ms)
  other_dog: [
    {
      type: 'sawtooth',
      frequencies: [
        { freq: 293.66 }, // D4
        { freq: 174.61, atSec: 0.068, ramp: 'exp' }, // F3
      ],
      durationSec: 0.068,
      peakGain: 0.22,
      lowpass: { startFreq: 1150, endFreq: 480 },
    },
  ],
  // Friendly bright two-tone fifth chime: sine C5 -> G5 (<= 76 ms)
  person: [
    {
      type: 'sine',
      frequencies: [
        { freq: 523.25 }, // C5
        { freq: 783.99, atSec: 0.032, ramp: 'set' }, // G5
      ],
      durationSec: 0.072,
      peakGain: 0.24,
    },
  ],
  // Quick high-pitched upward chirp: square 1175 -> 1760 -> 1397 Hz (<= 68 ms)
  squirrel: [
    {
      type: 'square',
      frequencies: [
        { freq: 1174.66 }, // D6
        { freq: 1760.0, atSec: 0.028, ramp: 'exp' }, // A6
        { freq: 1396.91, atSec: 0.064, ramp: 'exp' }, // F6
      ],
      durationSec: 0.064,
      peakGain: 0.14,
    },
  ],
};

const FALLBACK_JUMP_TONE: ToneSpec = {
  type: 'triangle',
  frequencies: [{ freq: FALLBACK_JUMP_BEAT_FREQ_HZ }],
  durationSec: 0.055,
  peakGain: 0.26,
};

const LANDING_CLICK_TONE: ToneSpec = {
  type: 'sine',
  frequencies: [{ freq: LANDING_BEAT_FREQ_HZ }],
  durationSec: 0.048,
  peakGain: 0.2,
};

const SFX_TONES: Record<AudioSfxKind, readonly ToneSpec[]> = {
  hit: [
    {
      type: 'sine',
      frequencies: [
        { freq: 659.25 }, // E5
        { freq: 987.77, atSec: 0.04, ramp: 'set' }, // B5
      ],
      durationSec: 0.095,
      peakGain: 0.24,
    },
  ],
  'wrong-color': [196.0, 185.0].map((freq) => ({
    type: 'sawtooth',
    frequencies: [{ freq }, { freq: freq * 0.78, atSec: 0.11, ramp: 'exp' }],
    durationSec: 0.11,
    peakGain: 0.11,
    lowpass: { startFreq: 900, endFreq: 320 },
  })),
  'too-early': [
    {
      type: 'triangle',
      frequencies: [
        { freq: 466.16 }, // Bb4
        { freq: 369.99, atSec: 0.065, ramp: 'exp' }, // F#4
      ],
      durationSec: 0.065,
      peakGain: 0.19,
    },
  ],
  'too-late': [
    {
      type: 'triangle',
      frequencies: [
        { freq: 311.13 }, // Eb4
        { freq: 220.0, atSec: 0.075, ramp: 'exp' }, // A3
      ],
      durationSec: 0.075,
      peakGain: 0.19,
    },
  ],
  'missed-green': [
    {
      type: 'sine',
      frequencies: [
        { freq: 440.0 }, // A4
        { freq: 293.66, atSec: 0.105, ramp: 'exp' }, // D4
      ],
      durationSec: 0.105,
      peakGain: 0.2,
    },
  ],
  'avoided-red': [
    {
      type: 'sine',
      frequencies: [
        { freq: 783.99 }, // G5
        { freq: 1046.5, atSec: 0.032, ramp: 'set' }, // C6
      ],
      durationSec: 0.075,
      peakGain: 0.13,
    },
  ],
  unlock: arpeggioTones(
    'triangle',
    [523.25, 659.25, 783.99, 1046.5], // C5 E5 G5 C6
    0.045,
    0.065,
    0.18,
  ),
  'bpm-up': [
    {
      type: 'sine',
      frequencies: [
        { freq: 440.0 },
        { freq: 659.25, atSec: 0.11, ramp: 'exp' },
      ],
      durationSec: 0.11,
      peakGain: 0.15,
    },
  ],
  'game-over': arpeggioTones(
    'triangle',
    [440.0, 349.23, 261.63], // A4 F4 C4
    0.095,
    0.11,
    0.22,
  ),
};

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
      options.storage === undefined ? getDefaultStorage() : options.storage;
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
   * Stops lookahead scheduling and disconnects the beat bus so any beats
   * already scheduled inside the 120 ms lookahead horizon cannot leak.
   */
  stop(): void {
    if (this.schedulerTimer !== null) {
      globalThis.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }

    this.beatBusGain?.disconnect();
    this.beatBusGain = null;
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

    for (const tone of SFX_TONES[kind]) {
      this.scheduleTone(ctx, dest, now, tone);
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

    const tones = trigger ? TRIGGER_EARCONS[trigger] : [FALLBACK_JUMP_TONE];
    for (const tone of tones) {
      this.scheduleTone(this.audioContext, this.beatBusGain, timeSec, tone);
    }
  }

  private scheduleLandingClick(timeSec: number): void {
    if (!this.audioContext || !this.beatBusGain) {
      return;
    }

    this.scheduleTone(
      this.audioContext,
      this.beatBusGain,
      timeSec,
      LANDING_CLICK_TONE,
    );
  }

  private scheduleTone(
    ctx: AudioContext,
    dest: AudioNode,
    baseTimeSec: number,
    spec: ToneSpec,
  ): void {
    const startSec = baseTimeSec + (spec.offsetSec ?? 0);
    const endSec = startSec + spec.durationSec;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = spec.type;
    for (const point of spec.frequencies) {
      const pointTime = startSec + (point.atSec ?? 0);
      if (point.ramp === 'exp') {
        osc.frequency.exponentialRampToValueAtTime(point.freq, pointTime);
      } else {
        osc.frequency.setValueAtTime(point.freq, pointTime);
      }
    }

    gain.gain.setValueAtTime(GAIN_FLOOR, startSec);
    gain.gain.linearRampToValueAtTime(
      spec.peakGain,
      startSec + TONE_ATTACK_SEC,
    );
    gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, endSec);

    if (spec.lowpass) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(spec.lowpass.startFreq, startSec);
      filter.frequency.exponentialRampToValueAtTime(
        spec.lowpass.endFreq,
        endSec,
      );
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(dest);
    osc.start(startSec);
    osc.stop(endSec + TONE_STOP_PAD_SEC);
  }
}
