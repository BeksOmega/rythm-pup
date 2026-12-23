import { beatToTime } from './clock';
import type { BeatNote } from './types';

/**
 * Generates a deterministic grey-box beat chart starting after `leadInBeats`.
 * Uses a repeating 8-beat phrase with clear on-beat obstacles and brief
 * breathing room so players can feel the groove immediately.
 */
export function createBeatChart(
  bpm: number,
  totalBeats: number,
  leadInBeats = 4,
): BeatNote[] {
  // Repeating 8-beat phrase pattern (1 = obstacle on beat, 0 = rest beat)
  const phrasePattern = [1, 0, 1, 0, 1, 1, 1, 0] as const;
  const notes: BeatNote[] = [];
  let id = 1;

  for (let beat = leadInBeats; beat < totalBeats; beat += 1) {
    const step = (beat - leadInBeats) % phrasePattern.length;
    if (phrasePattern[step] === 1) {
      notes.push({
        id,
        beat,
        hitTime: beatToTime(beat, bpm, 0),
        judged: false,
      });
      id += 1;
    }
  }

  return notes;
}
