/**
 * Converts a beat index to a timestamp in seconds relative to `startTimeSec`.
 */
export function beatToTime(beat: number, bpm: number, startTimeSec = 0): number {
  if (bpm <= 0 || !Number.isFinite(bpm)) {
    throw new RangeError(`BPM must be a positive finite number, received ${bpm}`);
  }
  return startTimeSec + (beat * 60) / bpm;
}

/**
 * Converts a timestamp in seconds to a beat index relative to `startTimeSec`.
 */
export function timeToBeat(timeSec: number, bpm: number, startTimeSec = 0): number {
  if (bpm <= 0 || !Number.isFinite(bpm)) {
    throw new RangeError(`BPM must be a positive finite number, received ${bpm}`);
  }
  return ((timeSec - startTimeSec) * bpm) / 60;
}

/**
 * Computes the effective song time in seconds from `AudioContext.currentTime`,
 * accounting for the user's audio calibration offset (in milliseconds).
 *
 * Positive `audioOffsetMs` compensates for output audio latency (sound arrives
 * later than `audioTimeSec`, so the player taps later and visuals are delayed
 * by the same amount to stay aligned with what the player hears).
 */
export function getEffectiveTime(
  audioTimeSec: number,
  songStartTimeSec: number,
  audioOffsetMs: number,
): number {
  return audioTimeSec - songStartTimeSec - audioOffsetMs / 1000;
}
