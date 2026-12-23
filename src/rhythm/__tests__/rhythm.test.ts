import { describe, expect, it } from 'vitest';
import {
  applyJudgment,
  beatToTime,
  computeNoteX,
  createBeatChart,
  createInitialScoreState,
  DEFAULT_HIT_WINDOWS,
  findCandidateNote,
  findExpiredNotes,
  getEffectiveTime,
  judgeTiming,
  timeToBeat,
  type BeatNote,
} from '../index';

describe('rhythm clock (beat-to-time & calibration offset)', () => {
  it('maps beats to seconds accurately at 120 BPM', () => {
    expect(beatToTime(0, 120)).toBe(0);
    expect(beatToTime(1, 120)).toBeCloseTo(0.5, 6);
    expect(beatToTime(4, 120)).toBeCloseTo(2.0, 6);
    expect(beatToTime(4, 120, 1.25)).toBeCloseTo(3.25, 6);
  });

  it('maps timestamps back to beat indices', () => {
    expect(timeToBeat(0, 120)).toBe(0);
    expect(timeToBeat(2.5, 120)).toBeCloseTo(5, 6);
    expect(timeToBeat(3.25, 120, 1.25)).toBeCloseTo(4, 6);
  });

  it('rejects non-positive or non-finite BPM values', () => {
    expect(() => beatToTime(1, 0)).toThrow(RangeError);
    expect(() => beatToTime(1, -120)).toThrow(RangeError);
    expect(() => timeToBeat(1, Number.NaN)).toThrow(RangeError);
  });

  it('applies positive and negative audio calibration offsets', () => {
    // Song started at t=10s, current audio time is t=12.05s, offset=+50ms -> effective=2.00s
    expect(getEffectiveTime(12.05, 10, 50)).toBeCloseTo(2.0, 6);
    // Negative offset shifts effective time forward
    expect(getEffectiveTime(12.0, 10, -40)).toBeCloseTo(2.04, 6);
    expect(getEffectiveTime(12.0, 10, 0)).toBeCloseTo(2.0, 6);
  });
});

describe('scroll positioning', () => {
  it('places a note directly at hitZoneX when effectiveSongTime equals hitTime', () => {
    expect(computeNoteX(2.0, 2.0, 180, 400)).toBe(180);
  });

  it('places upcoming notes to the right and passed notes to the left of hitZoneX', () => {
    // 0.5s before hit at 400 px/s -> 200px to the right
    expect(computeNoteX(2.5, 2.0, 180, 400)).toBeCloseTo(380, 6);
    // 0.25s after hit at 400 px/s -> 100px to the left
    expect(computeNoteX(1.75, 2.0, 180, 400)).toBeCloseTo(80, 6);
  });
});

describe('hit-window judgment & note lookup', () => {
  it('judges Perfect, Good, Miss, and out-of-window deltas symmetrically', () => {
    expect(judgeTiming(0)).toBe('Perfect');
    expect(judgeTiming(DEFAULT_HIT_WINDOWS.perfectMs)).toBe('Perfect');
    expect(judgeTiming(-DEFAULT_HIT_WINDOWS.perfectMs)).toBe('Perfect');

    expect(judgeTiming(DEFAULT_HIT_WINDOWS.perfectMs + 1)).toBe('Good');
    expect(judgeTiming(-DEFAULT_HIT_WINDOWS.goodMs)).toBe('Good');

    expect(judgeTiming(DEFAULT_HIT_WINDOWS.goodMs + 1)).toBe('Miss');
    expect(judgeTiming(-DEFAULT_HIT_WINDOWS.missMs)).toBe('Miss');

    expect(judgeTiming(DEFAULT_HIT_WINDOWS.missMs + 1)).toBeNull();
    expect(judgeTiming(-(DEFAULT_HIT_WINDOWS.missMs + 10))).toBeNull();
  });

  it('finds the earliest unjudged candidate note within the hit window', () => {
    const notes: BeatNote[] = [
      { id: 1, beat: 4, hitTime: 2.0, judged: true, judgment: 'Perfect' },
      { id: 2, beat: 6, hitTime: 3.0, judged: false },
      { id: 3, beat: 8, hitTime: 4.0, judged: false },
    ];

    const match = findCandidateNote(notes, 3.04);
    expect(match).not.toBeNull();
    expect(match?.note.id).toBe(2);
    expect(match?.deltaMs).toBeCloseTo(40, 6);

    // Too early for note 2 (3.0 - 0.5 = -500ms)
    expect(findCandidateNote(notes, 2.5)).toBeNull();
  });

  it('identifies unjudged notes whose hit window has expired', () => {
    const notes: BeatNote[] = [
      { id: 1, beat: 4, hitTime: 2.0, judged: false },
      { id: 2, beat: 5, hitTime: 2.5, judged: false },
      { id: 3, beat: 6, hitTime: 3.0, judged: false },
    ];

    const expired = findExpiredNotes(notes, 2.7);
    expect(expired.map((n) => n.id)).toEqual([1, 2]);
  });
});

describe('score and combo state', () => {
  it('accumulates score, increments combo, tracks maxCombo, and resets combo on Miss', () => {
    let state = createInitialScoreState();
    expect(state).toEqual({
      score: 0,
      combo: 0,
      maxCombo: 0,
      counts: { Perfect: 0, Good: 0, Miss: 0 },
      lastJudgment: null,
      lastDeltaMs: null,
    });

    state = applyJudgment(state, 'Perfect', -10);
    expect(state.combo).toBe(1);
    expect(state.maxCombo).toBe(1);
    expect(state.score).toBe(300);
    expect(state.counts.Perfect).toBe(1);
    expect(state.lastJudgment).toBe('Perfect');
    expect(state.lastDeltaMs).toBe(-10);

    state = applyJudgment(state, 'Good', 75);
    expect(state.combo).toBe(2);
    expect(state.maxCombo).toBe(2);
    expect(state.score).toBe(300 + 155);
    expect(state.counts.Good).toBe(1);

    state = applyJudgment(state, 'Miss', null);
    expect(state.combo).toBe(0);
    expect(state.maxCombo).toBe(2);
    expect(state.score).toBe(455);
    expect(state.counts.Miss).toBe(1);

    state = applyJudgment(state, 'Perfect', 5);
    expect(state.combo).toBe(1);
    expect(state.maxCombo).toBe(2);
    expect(state.score).toBe(755);
  });
});

describe('beat chart generation', () => {
  it('generates deterministic ordered notes starting after lead-in beats', () => {
    const chart = createBeatChart(120, 20, 4);
    expect(chart.length).toBeGreaterThan(0);
    expect(chart[0].beat).toBe(4);
    expect(chart[0].hitTime).toBeCloseTo(2.0, 6);

    for (let i = 1; i < chart.length; i += 1) {
      expect(chart[i].beat).toBeGreaterThan(chart[i - 1].beat);
      expect(chart[i].hitTime).toBeGreaterThan(chart[i - 1].hitTime);
      expect(chart[i].judged).toBe(false);
    }
  });
});
