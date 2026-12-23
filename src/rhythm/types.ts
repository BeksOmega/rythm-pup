export type Judgment = 'Perfect' | 'Good' | 'Miss';

export interface BeatNote {
  readonly id: number;
  readonly beat: number;
  readonly hitTime: number;
  judged: boolean;
  judgment?: Judgment;
}

export interface HitWindows {
  readonly perfectMs: number;
  readonly goodMs: number;
  readonly missMs: number;
}

export interface ScoreState {
  readonly score: number;
  readonly combo: number;
  readonly maxCombo: number;
  readonly counts: Readonly<Record<Judgment, number>>;
  readonly lastJudgment: Judgment | null;
  readonly lastDeltaMs: number | null;
}

export interface TrackConfig {
  readonly bpm: number;
  readonly leadInBeats: number;
  readonly totalBeats: number;
  readonly scrollSpeedPxPerSec: number;
  readonly hitZoneX: number;
}
