import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_MUTE_STORAGE_KEY,
  type AudioSfxKind,
  MetronomeAudio,
} from '../audio/metronome';
import { BeatClock } from '../rhythm/beatClock';
import type { TriggerType } from '../rhythm/behaviors';
import { RhythmGameEngine } from '../rhythm/gameEngine';
import type { StorageLike } from '../rhythm/telemetry';
import { createSequenceRandom } from './helpers';

interface ParamCall {
  method:
    | 'setValueAtTime'
    | 'linearRampToValueAtTime'
    | 'exponentialRampToValueAtTime'
    | 'cancelScheduledValues';
  value?: number;
  time: number;
}

class FakeAudioParam {
  value = 1;
  readonly calls: ParamCall[] = [];

  setValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ method: 'setValueAtTime', value, time });
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ method: 'linearRampToValueAtTime', value, time });
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ method: 'exponentialRampToValueAtTime', value, time });
    return this;
  }

  cancelScheduledValues(time: number): this {
    this.calls.push({ method: 'cancelScheduledValues', time });
    return this;
  }
}

class FakeAudioNode {
  readonly connections: FakeAudioNode[] = [];
  disconnected = false;

  connect(dest: FakeAudioNode): FakeAudioNode {
    this.connections.push(dest);
    return dest;
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeGainNode extends FakeAudioNode {
  readonly gain = new FakeAudioParam();
}

class FakeBiquadFilterNode extends FakeAudioNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new FakeAudioParam();
}

class FakeOscillatorNode extends FakeAudioNode {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam();
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class FakeAudioContext {
  currentTime = 1.0;
  state: AudioContextState = 'running';
  readonly destination = new FakeAudioNode();
  readonly gains: FakeGainNode[] = [];
  readonly oscillators: FakeOscillatorNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;

  createGain(): GainNode {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node as unknown as GainNode;
  }

  createOscillator(): OscillatorNode {
    const node = new FakeOscillatorNode();
    this.oscillators.push(node);
    return node as unknown as OscillatorNode;
  }

  createBiquadFilter(): BiquadFilterNode {
    const node = new FakeBiquadFilterNode();
    this.filters.push(node);
    return node as unknown as BiquadFilterNode;
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
  }

  async suspend(): Promise<void> {
    this.suspendCalls += 1;
    this.state = 'suspended';
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
  }
}

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

function reachesTarget(node: FakeAudioNode, target: FakeAudioNode): boolean {
  const visited = new Set<FakeAudioNode>();
  const stack: FakeAudioNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || visited.has(current)) {
      continue;
    }
    if (current === target) {
      return true;
    }
    visited.add(current);
    for (const next of current.connections) {
      stack.push(next);
    }
  }
  return false;
}

describe('MetronomeAudio', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('toggles and persists mute state via master GainNode without suspending AudioContext', async () => {
    const storage = createMemoryStorage();
    const fakeCtx = new FakeAudioContext();
    const clock = new BeatClock(120);

    const audio = new MetronomeAudio(clock, {
      storage,
      createAudioContext: () => fakeCtx as unknown as AudioContext,
    });

    expect(audio.isMuted()).toBe(false);

    await audio.start((startTimeSec) => {
      clock.start(startTimeSec);
    });

    const masterGain = fakeCtx.gains[0];
    expect(masterGain).toBeDefined();
    expect(masterGain?.connections).toContain(fakeCtx.destination);
    expect(masterGain?.gain.value).toBe(1);

    // Muting sets masterGain to 0, persists to storage, and never suspends/closes AudioContext
    expect(audio.toggleMuted()).toBe(true);
    expect(audio.isMuted()).toBe(true);
    expect(storage.store.get(AUDIO_MUTE_STORAGE_KEY)).toBe('true');
    expect(masterGain?.gain.value).toBe(0);
    expect(fakeCtx.suspendCalls).toBe(0);
    expect(fakeCtx.closeCalls).toBe(0);
    expect(fakeCtx.state).toBe('running');

    // Unmuting restores masterGain to 1
    audio.setMuted(false);
    expect(audio.isMuted()).toBe(false);
    expect(storage.store.get(AUDIO_MUTE_STORAGE_KEY)).toBe('false');
    expect(masterGain?.gain.value).toBe(1);
    expect(fakeCtx.suspendCalls).toBe(0);

    audio.stop();

    // Reloading with persisted mute = true initializes masterGain at 0
    audio.setMuted(true);
    const reloadedCtx = new FakeAudioContext();
    const reloadedAudio = new MetronomeAudio(new BeatClock(120), {
      storage,
      createAudioContext: () => reloadedCtx as unknown as AudioContext,
    });
    expect(reloadedAudio.isMuted()).toBe(true);
    await reloadedAudio.start(() => {});
    expect(reloadedCtx.gains[0]?.gain.value).toBe(0);
    expect(reloadedCtx.suspendCalls).toBe(0);
    reloadedAudio.stop();
  });

  it('tears down beatBusGain cleanly on stop() while keeping masterGain active for Game Over SFX', async () => {
    const fakeCtx = new FakeAudioContext();
    const clock = new BeatClock(120);
    const audio = new MetronomeAudio(clock, {
      storage: null,
      createAudioContext: () => fakeCtx as unknown as AudioContext,
      getTriggerForCycle: () => 'tree',
    });

    await audio.start((startTimeSec) => {
      clock.start(startTimeSec);
    });

    const masterGain = fakeCtx.gains[0];
    const firstBeatBus = fakeCtx.gains[1];
    expect(masterGain).toBeDefined();
    expect(firstBeatBus).toBeDefined();
    expect(firstBeatBus?.connections).toContain(masterGain);

    // Beat 0 was scheduled on firstBeatBus
    expect(fakeCtx.oscillators.length).toBeGreaterThan(0);
    for (const osc of fakeCtx.oscillators) {
      expect(reachesTarget(osc, firstBeatBus as FakeAudioNode)).toBe(true);
    }

    // Stop silences and disconnects beatBusGain and halts interval scheduling
    const oscCountBeforeStop = fakeCtx.oscillators.length;
    audio.stop();
    expect(firstBeatBus?.gain.value).toBe(0);
    expect(firstBeatBus?.disconnected).toBe(true);

    // Advancing time after stop schedules zero additional metronome clicks
    fakeCtx.currentTime += 1.0;
    vi.advanceTimersByTime(200);
    expect(fakeCtx.oscillators.length).toBe(oscCountBeforeStop);

    // Game Over SFX still plays via masterGain (not the torn-down beatBusGain)
    audio.playSfx('game-over');
    const gameOverOscs = fakeCtx.oscillators.slice(oscCountBeforeStop);
    expect(gameOverOscs.length).toBe(3);
    for (const osc of gameOverOscs) {
      expect(reachesTarget(osc, masterGain as FakeAudioNode)).toBe(true);
      expect(reachesTarget(osc, firstBeatBus as FakeAudioNode)).toBe(false);
    }

    // Restarting creates a fresh beatBusGain connected to masterGain
    const gainCountBeforeRestart = fakeCtx.gains.length;
    await audio.start((startTimeSec) => {
      clock.start(startTimeSec);
    });
    const secondBeatBus = fakeCtx.gains[gainCountBeforeRestart];
    expect(secondBeatBus).toBeDefined();
    expect(secondBeatBus).not.toBe(firstBeatBus);
    expect(secondBeatBus?.disconnected).toBe(false);
    expect(secondBeatBus?.connections).toContain(masterGain);

    audio.stop();
  });

  it('dispatches four distinct sub-80 ms earcons on even jump beats and a neutral click on odd landing beats', async () => {
    const triggersByCycle: readonly TriggerType[] = [
      'tree',
      'other_dog',
      'person',
      'squirrel',
    ];
    const queriedCycles: number[] = [];
    const fakeCtx = new FakeAudioContext();
    const clock = new BeatClock(120); // 0.5s per beat

    const audio = new MetronomeAudio(clock, {
      storage: null,
      createAudioContext: () => fakeCtx as unknown as AudioContext,
      getTriggerForCycle: (cycleIndex) => {
        queriedCycles.push(cycleIndex);
        return triggersByCycle[cycleIndex] ?? null;
      },
    });

    await audio.start((startTimeSec) => {
      clock.start(startTimeSec);
    });

    // Collect oscillators grouped by beat timestamp across 4 full cycles (beats 0..7)
    // Beat 0 is already scheduled at startTimeSec = 1.06
    for (let step = 0; step < 160; step += 1) {
      fakeCtx.currentTime += 0.025;
      vi.advanceTimersByTime(25);
    }

    audio.stop();

    // Even jump beats 0, 2, 4, 6 queried cycles 0, 1, 2, 3
    expect(queriedCycles.slice(0, 4)).toEqual([0, 1, 2, 3]);

    const getOscsForBeat = (beatIndex: number): FakeOscillatorNode[] => {
      const beatTime = clock.getTimeForBeat(beatIndex);
      return fakeCtx.oscillators.filter(
        (osc) =>
          osc.startedAt !== null && Math.abs(osc.startedAt - beatTime) < 1e-4,
      );
    };

    const treeOscs = getOscsForBeat(0);
    const dogOscs = getOscsForBeat(2);
    const personOscs = getOscsForBeat(4);
    const squirrelOscs = getOscsForBeat(6);
    const landingOscs = getOscsForBeat(1);

    // Every trigger earcon synthesizes at least one oscillator and finishes within 80 ms
    for (const group of [treeOscs, dogOscs, personOscs, squirrelOscs]) {
      expect(group.length).toBeGreaterThan(0);
      for (const osc of group) {
        expect(osc.startedAt).not.toBeNull();
        expect(osc.stoppedAt).not.toBeNull();
        const durationSec = (osc.stoppedAt ?? 0) - (osc.startedAt ?? 0);
        expect(durationSec).toBeGreaterThan(0);
        expect(durationSec).toBeLessThanOrEqual(0.08 + 1e-6);
      }
    }

    // Distinct signatures across the four triggers
    expect(treeOscs.length).toBe(2);
    expect(treeOscs[0]?.type).toBe('triangle');
    expect(dogOscs[0]?.type).toBe('sawtooth');
    expect(fakeCtx.filters.length).toBeGreaterThan(0);
    expect(personOscs[0]?.type).toBe('sine');
    expect(personOscs[0]?.frequency.calls.length).toBeGreaterThanOrEqual(2);
    expect(squirrelOscs[0]?.type).toBe('square');

    // Distinct starting pitches across triggers
    const startFreqs = [treeOscs, dogOscs, personOscs, squirrelOscs].map(
      (group) => group[0]?.frequency.calls[0]?.value,
    );
    expect(new Set(startFreqs).size).toBe(4);

    // Odd landing beat click is a single neutral 587.33 Hz sine pulse
    expect(landingOscs.length).toBe(1);
    expect(landingOscs[0]?.type).toBe('sine');
    expect(landingOscs[0]?.frequency.calls[0]?.value).toBeCloseTo(587.33, 2);
  });

  it('triggers all judgment and milestone SFX cleanly through masterGain and safely no-ops before start()', async () => {
    const fakeCtx = new FakeAudioContext();
    const clock = new BeatClock(120);
    const audio = new MetronomeAudio(clock, {
      storage: null,
      createAudioContext: () => fakeCtx as unknown as AudioContext,
    });

    // Safe no-op before start() initializes AudioContext
    expect(() => audio.playSfx('hit')).not.toThrow();
    expect(fakeCtx.oscillators.length).toBe(0);

    await audio.start((startTimeSec) => {
      clock.start(startTimeSec);
    });

    const masterGain = fakeCtx.gains[0];
    expect(masterGain).toBeDefined();

    const shortSfx: readonly AudioSfxKind[] = [
      'hit',
      'wrong-color',
      'too-early',
      'too-late',
      'missed-green',
      'avoided-red',
      'bpm-up',
    ];

    for (const kind of shortSfx) {
      const beforeCount = fakeCtx.oscillators.length;
      audio.playSfx(kind);
      const added = fakeCtx.oscillators.slice(beforeCount);
      expect(added.length).toBeGreaterThan(0);
      for (const osc of added) {
        expect(reachesTarget(osc, masterGain as FakeAudioNode)).toBe(true);
        const durationSec = (osc.stoppedAt ?? 0) - (osc.startedAt ?? 0);
        expect(durationSec).toBeGreaterThan(0);
        expect(durationSec).toBeLessThanOrEqual(0.12 + 1e-6);
      }
    }

    // Unlock and game-over play multi-note arpeggios routed through masterGain
    const beforeUnlock = fakeCtx.oscillators.length;
    audio.playSfx('unlock');
    const unlockOscs = fakeCtx.oscillators.slice(beforeUnlock);
    expect(unlockOscs.length).toBe(4);
    for (const osc of unlockOscs) {
      expect(reachesTarget(osc, masterGain as FakeAudioNode)).toBe(true);
    }

    const beforeGameOver = fakeCtx.oscillators.length;
    audio.playSfx('game-over');
    const gameOverOscs = fakeCtx.oscillators.slice(beforeGameOver);
    expect(gameOverOscs.length).toBe(3);
    for (const osc of gameOverOscs) {
      expect(reachesTarget(osc, masterGain as FakeAudioNode)).toBe(true);
    }

    audio.stop();
  });
});

describe('RhythmGameEngine.getTriggerForCycle', () => {
  it('returns read-only cycle triggers for lead-in, active, and upcoming cycles without side effects', () => {
    // All triggers enabled: cycle 0 -> tree (0.0), behavior sniff (0.1), nextTrigger -> other_dog (0.3)
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.1, 0.3, 0.9, 0.6]),
      tuning: { progressiveTriggersEnabled: false },
    });

    // Idle returns null
    expect(engine.getTriggerForCycle(0)).toBeNull();

    engine.start(10.0);

    // During lead-in before beat 0, cycle 0 trigger is already known without spawning any box
    expect(engine.getTriggerForCycle(0)).toBe('tree');
    expect(engine.getTriggerForCycle(-1)).toBeNull();
    expect(engine.getTriggerForCycle(1.5)).toBeNull();
    expect(engine.getTelemetry().brainContext.triggers.tree.spawnedCount).toBe(
      0,
    );

    // Beat 0 creates cycle 0 (tree) and pre-rolls cycle 1 (other_dog)
    const state0 = engine.getVisualState(10.0);
    expect(state0.trigger).toBe('tree');
    expect(state0.nextTrigger).toBe('other_dog');

    // Read-only lookup matches active cycle 0 and upcoming cycle 1
    expect(engine.getTriggerForCycle(0)).toBe('tree');
    expect(engine.getTriggerForCycle(1)).toBe('other_dog');
    expect(engine.getTriggerForCycle(2)).toBeNull();
    expect(
      engine.getTelemetry().brainContext.triggers.other_dog.spawnedCount,
    ).toBe(0);

    // Beat 2 materializes cycle 1 with the exact trigger predicted by getTriggerForCycle(1)
    const state1 = engine.getVisualState(11.0);
    expect(state1.trigger).toBe('other_dog');

    engine.stop();
    expect(engine.getTriggerForCycle(0)).toBeNull();
  });
});
