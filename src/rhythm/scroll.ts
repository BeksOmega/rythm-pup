/**
 * Computes the horizontal screen coordinate (in pixels) for a beat-synced
 * obstacle/target scrolling from right to left toward `hitZoneX`.
 *
 * When `effectiveSongTimeSec === noteHitTimeSec`, the note is centered
 * directly at `hitZoneX`.
 */
export function computeNoteX(
  noteHitTimeSec: number,
  effectiveSongTimeSec: number,
  hitZoneX: number,
  scrollSpeedPxPerSec: number,
): number {
  return hitZoneX + (noteHitTimeSec - effectiveSongTimeSec) * scrollSpeedPxPerSec;
}
