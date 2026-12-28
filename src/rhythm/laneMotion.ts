import type { BehaviorType, TriggerType } from './behaviors';
import type { VisualState } from './gameEngine';

/** Number of discrete beat slots visible above the hit zone receptor (slots 3, 2, 1; slot 0 is Hit Zone). */
export const LANE_VISIBLE_SLOTS = 3;

/** Fraction of each beat during which notes stay locked in their discrete slot before hopping down. */
const STEP_HOLD_END = 0.76;

/** Fraction of the even beat over which the previous cycle fades out below the hit zone. */
const EXIT_FADE_END = 0.42;

interface SquashStretchScale {
  readonly scaleX: number;
  readonly scaleY: number;
}

interface ReceptorPulseState {
  readonly scaleX: number;
  readonly scaleY: number;
  readonly glowAlpha: number;
}

export interface LaneNoteSnapshot {
  readonly kind: 'upcoming' | 'active' | 'exiting';
  readonly cycleIndex: number;
  /**
   * Continuous slot position in beat units above the hit zone:
   * 3 = top spawn, 2 = mid-high, 1 = get-ready cue, 0 = Hit Zone, -1 = exited below hit zone.
   */
  readonly slotPos: number;
  readonly trigger: TriggerType;
  readonly behavior: BehaviorType | null;
  readonly alpha: number;
  readonly inHitZone: boolean;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Computes the chunked downward step progress within a single beat in [0, 1].
 * Holds at 0 for the first 76% of the beat so icons sit stationary and legible
 * in discrete slots, then snaps briskly to 1 over the final 24% so each sprite
 * lands squarely on the next slot right at beatPhase = 0 of the following beat.
 */
export function computeSteppedSlotOffset(beatPhase: number): number {
  const phase = clamp01(beatPhase);
  if (phase <= STEP_HOLD_END) {
    return 0;
  }
  const hopT = (phase - STEP_HOLD_END) / (1 - STEP_HOLD_END);
  return easeInOutCubic(hopT);
}

/**
 * Computes volume-preserving beat-synced squash-and-stretch scale factors:
 * - Impact squash right on the beat (phase = 0), stronger on accented hit beats
 * - Elastic rebound into a brief vertical stretch, settling cleanly to (1, 1)
 * - Subtle vertical anticipation stretch during the downward chunk hop (phase > 0.76)
 */
export function computeBeatSquashStretch(
  beatPhase: number,
  accented: boolean,
): SquashStretchScale {
  const phase = clamp01(beatPhase);

  if (phase > STEP_HOLD_END) {
    const hopT = (phase - STEP_HOLD_END) / (1 - STEP_HOLD_END);
    const stretchArc = Math.sin(hopT * Math.PI);
    const stretchAmount = (accented ? 0.11 : 0.08) * stretchArc;
    return {
      scaleX: 1 - stretchAmount * 0.75,
      scaleY: 1 + stretchAmount,
    };
  }

  // Damped elastic squash on beat impact (phase = 0)
  const amplitude = accented ? 0.24 : 0.14;
  const decay = Math.exp(-phase * 11.5);
  const wave = Math.cos(phase * Math.PI * 4.4);
  const delta = amplitude * decay * wave;

  return {
    scaleX: 1 + delta,
    scaleY: 1 - delta * 0.88,
  };
}

/**
 * Computes the Hit Zone receptor squash-and-stretch and glow alpha synced to the beat.
 * Glows strongest when an active note is hopping into or sitting on the hit beat.
 */
export function computeReceptorPulse(
  beatPhase: number,
  isLandingBeat: boolean,
  isJumpBeat: boolean,
): ReceptorPulseState {
  const phase = clamp01(beatPhase);
  const isPreHitHop = isJumpBeat && phase > STEP_HOLD_END;
  const scale = computeBeatSquashStretch(phase, isLandingBeat);

  let glowAlpha = 0.22;
  if (isLandingBeat) {
    glowAlpha = 0.45 + 0.55 * Math.exp(-phase * 5);
  } else if (isPreHitHop) {
    const hopT = (phase - STEP_HOLD_END) / (1 - STEP_HOLD_END);
    glowAlpha = 0.25 + 0.55 * hopT;
  } else if (isJumpBeat) {
    glowAlpha = 0.22 + 0.18 * Math.exp(-phase * 6);
  }

  return {
    scaleX: 1 + (scale.scaleX - 1) * 0.45,
    scaleY: 1 + (scale.scaleY - 1) * 0.65,
    glowAlpha,
  };
}

/**
 * Converts the engine's current VisualState into discrete beat-stepped notes
 * streaming vertically down the rhythm lane.
 */
export function buildLaneNotes(state: VisualState): LaneNoteSnapshot[] {
  if (
    state.cycleIndex < 0 ||
    state.trigger === null ||
    state.behavior === null
  ) {
    return [];
  }

  const stepOffset = computeSteppedSlotOffset(state.beatPhase);
  const notes: LaneNoteSnapshot[] = [];

  if (
    state.isJumpBeat &&
    state.previousCycle !== null &&
    state.beatPhase < EXIT_FADE_END
  ) {
    const fadeProgress = state.beatPhase / EXIT_FADE_END;
    notes.push({
      kind: 'exiting',
      cycleIndex: state.cycleIndex - 1,
      slotPos: -1 - fadeProgress * 0.18,
      trigger: state.previousCycle.trigger,
      behavior: state.previousCycle.behavior,
      alpha: 0.65 * (1 - fadeProgress),
      inHitZone: false,
    });
  }

  const activeBaseSlot = state.isJumpBeat ? 1 : 0;
  const activeSlotPos = activeBaseSlot - stepOffset;
  const activeAlpha =
    state.isLandingBeat && stepOffset > 0 ? 1 - stepOffset * 0.35 : 1;

  notes.push({
    kind: 'active',
    cycleIndex: state.cycleIndex,
    slotPos: activeSlotPos,
    trigger: state.trigger,
    behavior: state.behavior,
    alpha: activeAlpha,
    inHitZone: state.isLandingBeat && stepOffset < 0.35,
  });

  if (state.nextTrigger !== null) {
    const upcomingBaseSlot = state.isJumpBeat ? 3 : 2;
    const upcomingSlotPos = upcomingBaseSlot - stepOffset;
    const fadeInAlpha =
      state.isJumpBeat && state.beatPhase < 0.2
        ? 0.45 + (state.beatPhase / 0.2) * 0.35
        : 0.8;
    notes.push({
      kind: 'upcoming',
      cycleIndex: state.cycleIndex + 1,
      slotPos: upcomingSlotPos,
      trigger: state.nextTrigger,
      behavior: null,
      alpha: fadeInAlpha,
      inHitZone: false,
    });
  }

  return notes;
}
