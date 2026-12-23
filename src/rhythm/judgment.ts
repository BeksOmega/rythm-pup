import type { BeatNote, HitWindows, Judgment } from './types';

export const DEFAULT_HIT_WINDOWS: HitWindows = {
  perfectMs: 55,
  goodMs: 120,
  missMs: 165,
};

/**
 * Judges a player's input timing delta (in milliseconds, where negative is
 * early and positive is late) against the configured hit windows.
 *
 * Returns `null` if the input is outside the outer miss window so tapping in
 * empty space does not prematurely penalize a distant upcoming note.
 */
export function judgeTiming(
  deltaMs: number,
  windows: HitWindows = DEFAULT_HIT_WINDOWS,
): Judgment | null {
  const absDelta = Math.abs(deltaMs);
  if (absDelta <= windows.perfectMs) {
    return 'Perfect';
  }
  if (absDelta <= windows.goodMs) {
    return 'Good';
  }
  if (absDelta <= windows.missMs) {
    return 'Miss';
  }
  return null;
}

export interface CandidateNoteMatch {
  readonly note: BeatNote;
  readonly deltaMs: number;
}

/**
 * Finds the earliest unjudged note currently within the outer hit window.
 */
export function findCandidateNote(
  notes: readonly BeatNote[],
  effectiveSongTimeSec: number,
  windows: HitWindows = DEFAULT_HIT_WINDOWS,
): CandidateNoteMatch | null {
  for (const note of notes) {
    if (note.judged) {
      continue;
    }
    const deltaMs = (effectiveSongTimeSec - note.hitTime) * 1000;
    if (Math.abs(deltaMs) <= windows.missMs) {
      return { note, deltaMs };
    }
    // Notes are ordered by hitTime; if this note is still too far in the future,
    // subsequent notes will also be out of range.
    if (deltaMs < -windows.missMs) {
      break;
    }
  }
  return null;
}

/**
 * Returns all unjudged notes whose hit window has already expired (missed
 * without player input).
 */
export function findExpiredNotes(
  notes: readonly BeatNote[],
  effectiveSongTimeSec: number,
  windows: HitWindows = DEFAULT_HIT_WINDOWS,
): BeatNote[] {
  const expired: BeatNote[] = [];
  for (const note of notes) {
    if (note.judged) {
      continue;
    }
    const deltaMs = (effectiveSongTimeSec - note.hitTime) * 1000;
    if (deltaMs > windows.missMs) {
      expired.push(note);
    } else {
      break;
    }
  }
  return expired;
}
