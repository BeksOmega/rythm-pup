import type { BeatClock } from '../rhythm/beatClock';

const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;
const START_LEAD_IN_SEC = 0.06;

const JUMP_BEAT_FREQ_HZ = 880;
const LANDING_BEAT_FREQ_HZ = 587.33; // D5

/**
 * Web Audio API lookahead metronome.
 *
 * Schedules crisp synthesized click pulses directly onto AudioContext.currentTime
 * using the shared BeatClock so audio beats, PixiJS animation, and input judgment
 * share a single drift-free clock.
 */
export class MetronomeAudio {
  private readonly clock: BeatClock;
  private audioContext: AudioContext | null = null;
  private schedulerTimer: number | null = null;
  private nextBeatToSchedule = 0;

  constructor(clock: BeatClock) {
    this.clock = clock;
  }

  /**
   * Returns the current AudioContext time in seconds (0 if not initialized yet).
   */
  getCurrentTime(): number {
    return this.audioContext ? this.audioContext.currentTime : 0;
  }

  /**
   * Creates/resumes the AudioContext (must be called inside a user gesture),
   * returns the scheduled startTimeSec for beat 0, and starts lookahead scheduling.
   */
  async start(onClockStart: (startTimeSec: number) => void): Promise<number> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.stopScheduler();

    const startTimeSec = ctx.currentTime + START_LEAD_IN_SEC;
    this.nextBeatToSchedule = 0;
    onClockStart(startTimeSec);

    this.scheduleAvailableBeats();
    this.schedulerTimer = window.setInterval(() => {
      this.scheduleAvailableBeats();
    }, LOOKAHEAD_INTERVAL_MS);

    return startTimeSec;
  }

  stop(): void {
    this.stopScheduler();
    this.nextBeatToSchedule = 0;
  }

  dispose(): void {
    this.stop();
    if (this.audioContext) {
      void this.audioContext.close();
      this.audioContext = null;
    }
  }

  private ensureContext(): AudioContext {
    if (!this.audioContext) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.audioContext = new AudioCtx();
    }
    return this.audioContext;
  }

  private stopScheduler(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private scheduleAvailableBeats(): void {
    if (!this.audioContext || !this.clock.isRunning()) {
      return;
    }

    const now = this.audioContext.currentTime;

    // If the tab was backgrounded, skip stale beats instead of firing a burst.
    const earliestTime = this.clock.getTimeForBeat(this.nextBeatToSchedule);
    if (earliestTime < now - 0.05) {
      this.nextBeatToSchedule = Math.max(
        this.nextBeatToSchedule,
        Math.ceil(this.clock.getBeatPosition(now)),
      );
    }

    const horizon = now + SCHEDULE_AHEAD_SEC;
    while (this.clock.getTimeForBeat(this.nextBeatToSchedule) <= horizon) {
      const beatIndex = this.nextBeatToSchedule;
      const beatTime = this.clock.getTimeForBeat(beatIndex);
      if (beatTime >= now - 0.01) {
        this.scheduleClick(beatTime, beatIndex % 2 === 0);
      }
      this.nextBeatToSchedule += 1;
    }
  }

  private scheduleClick(timeSec: number, isJumpBeat: boolean): void {
    if (!this.audioContext) {
      return;
    }

    const osc = this.audioContext.createOscillator();
    const gain = this.audioContext.createGain();

    osc.type = isJumpBeat ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(
      isJumpBeat ? JUMP_BEAT_FREQ_HZ : LANDING_BEAT_FREQ_HZ,
      timeSec,
    );

    const peakGain = isJumpBeat ? 0.28 : 0.2;
    const durationSec = 0.055;

    gain.gain.setValueAtTime(0.0001, timeSec);
    gain.gain.linearRampToValueAtTime(peakGain, timeSec + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, timeSec + durationSec);

    osc.connect(gain);
    gain.connect(this.audioContext.destination);

    osc.start(timeSec);
    osc.stop(timeSec + durationSec + 0.01);
  }
}
