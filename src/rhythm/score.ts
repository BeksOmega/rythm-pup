import type { Judgment, ScoreState } from './types';

export function createInitialScoreState(): ScoreState {
  return {
    score: 0,
    combo: 0,
    maxCombo: 0,
    counts: {
      Perfect: 0,
      Good: 0,
      Miss: 0,
    },
    lastJudgment: null,
    lastDeltaMs: null,
  };
}

/**
 * Pure state transition applying a judgment to the current score and combo.
 */
export function applyJudgment(
  state: ScoreState,
  judgment: Judgment,
  deltaMs: number | null = null,
): ScoreState {
  const counts = {
    ...state.counts,
    [judgment]: state.counts[judgment] + 1,
  };

  if (judgment === 'Miss') {
    return {
      score: state.score,
      combo: 0,
      maxCombo: state.maxCombo,
      counts,
      lastJudgment: judgment,
      lastDeltaMs: deltaMs,
    };
  }

  const nextCombo = state.combo + 1;
  const maxCombo = Math.max(state.maxCombo, nextCombo);
  const points =
    judgment === 'Perfect'
      ? 300 + (nextCombo - 1) * 10
      : 150 + (nextCombo - 1) * 5;

  return {
    score: state.score + points,
    combo: nextCombo,
    maxCombo,
    counts,
    lastJudgment: judgment,
    lastDeltaMs: deltaMs,
  };
}
