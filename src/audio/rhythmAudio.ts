import { beatToTime, type Judgment } from '../rhythm';

interface WebkitWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.14;
const START_LEAD_SEC = 0.08;

/**
 * Web Audio API clock and synthesizer for beat clicks, bass pulses, and
 * hit-judgment feedback. Uses `AudioContext.currentTime` as the master clock.
 */
export class RhythmAudioEngine {
  private ctx: AudioContext | null = null;
  private schedulerId: number | null = null;
  private nextBeatIndex = 0;
  private totalBeats = 0;
  private bpm = 120;
  private songStartTimeSec = 0;
  private running = false;

  /**
   * Lazily initializes and unlocks the AudioContext on a user gesture
   * (tap, click, or keypress) to comply with desktop & mobile autoplay rules.
   */
  async unlock(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
      if (!AudioCtor) {
        throw new Error('Web Audio API is not supported in this browser.');
      }
      this.ctx = new AudioCtor();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    // Play a 1-sample silent buffer to guarantee unlock on iOS Safari.
    const buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.ctx.destination);
    source.start(0);

    return this.ctx;
  }

  get currentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /**
   * Starts the beat clock and lookahead synth scheduler.
   * Returns the `AudioContext.currentTime` timestamp corresponding to beat 0.
   */
  start(bpm: number, totalBeats: number): number {
    if (!this.ctx) {
      throw new Error('AudioContext must be unlocked before starting.');
    }
    this.stop();

    this.bpm = bpm;
    this.totalBeats = totalBeats;
    this.nextBeatIndex = 0;
    this.songStartTimeSec = this.ctx.currentTime + START_LEAD_SEC;
    this.running = true;

    this.scheduleAvailableBeats();
    this.schedulerId = window.setInterval(() => {
      this.scheduleAvailableBeats();
    }, LOOKAHEAD_MS);

    return this.songStartTimeSec;
  }

  stop(): void {
    this.running = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  /**
   * Plays an immediate synthesized tone for player hit feedback.
   */
  playJudgmentSfx(judgment: Judgment): void {
    if (!this.ctx || this.ctx.state !== 'running') {
      return;
    }

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    if (judgment === 'Perfect') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(784, now);
      osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.07);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    } else if (judgment === 'Good') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      gain.gain.setValueAtTime(0.13, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.12);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    }

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private scheduleAvailableBeats(): void {
    if (!this.running || !this.ctx) {
      return;
    }

    const horizon = this.ctx.currentTime + SCHEDULE_AHEAD_SEC;
    while (this.nextBeatIndex < this.totalBeats) {
      const beatTime = beatToTime(
        this.nextBeatIndex,
        this.bpm,
        this.songStartTimeSec,
      );
      if (beatTime > horizon) {
        break;
      }
      this.scheduleBeatSound(this.nextBeatIndex, beatTime);
      this.nextBeatIndex += 1;
    }
  }

  private scheduleBeatSound(beatIndex: number, timeSec: number): void {
    if (!this.ctx) {
      return;
    }

    const isDownbeat = beatIndex % 4 === 0;

    // 1. Punchy synthesized kick / bass pulse on every beat
    const bassOsc = this.ctx.createOscillator();
    const bassGain = this.ctx.createGain();
    bassOsc.type = 'sine';
    bassOsc.frequency.setValueAtTime(isDownbeat ? 155 : 130, timeSec);
    bassOsc.frequency.exponentialRampToValueAtTime(46, timeSec + 0.11);

    bassGain.gain.setValueAtTime(isDownbeat ? 0.38 : 0.28, timeSec);
    bassGain.gain.exponentialRampToValueAtTime(0.001, timeSec + 0.14);

    bassOsc.connect(bassGain);
    bassGain.connect(this.ctx.destination);
    bassOsc.start(timeSec);
    bassOsc.stop(timeSec + 0.15);

    // 2. Crisp metronome click layered on top (accented on downbeats)
    const clickOsc = this.ctx.createOscillator();
    const clickGain = this.ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(isDownbeat ? 1320 : 880, timeSec);

    clickGain.gain.setValueAtTime(isDownbeat ? 0.16 : 0.09, timeSec);
    clickGain.gain.exponentialRampToValueAtTime(0.001, timeSec + 0.045);

    clickOsc.connect(clickGain);
    clickGain.connect(this.ctx.destination);
    clickOsc.start(timeSec);
    clickOsc.stop(timeSec + 0.05);
  }
}
