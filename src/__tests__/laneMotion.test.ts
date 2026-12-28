import { describe, expect, it } from 'vitest';
import { RhythmGameEngine } from '../rhythm/gameEngine';
import {
  buildLaneNotes,
  computeBeatSquashStretch,
  computeReceptorPulse,
  computeSteppedSlotOffset,
} from '../rhythm/laneMotion';
import { createSequenceRandom } from './helpers';

describe('Vertical lane chunked stepping & squash-and-stretch', () => {
  it('holds steady during the read window and snaps to 1 by the end of the beat', () => {
    expect(computeSteppedSlotOffset(0)).toBe(0);
    expect(computeSteppedSlotOffset(0.5)).toBe(0);
    expect(computeSteppedSlotOffset(0.75)).toBe(0);

    const midHop = computeSteppedSlotOffset(0.88);
    expect(midHop).toBeGreaterThan(0.3);
    expect(midHop).toBeLessThan(0.7);

    expect(computeSteppedSlotOffset(1)).toBe(1);
  });

  it('squashes on beat impact, accents hit beats more strongly, and stretches during the pre-beat hop', () => {
    const hitImpact = computeBeatSquashStretch(0, true);
    const prepImpact = computeBeatSquashStretch(0, false);

    expect(hitImpact.scaleX).toBeGreaterThan(1.15);
    expect(hitImpact.scaleY).toBeLessThan(0.85);
    expect(hitImpact.scaleX).toBeGreaterThan(prepImpact.scaleX);
    expect(hitImpact.scaleY).toBeLessThan(prepImpact.scaleY);

    const midHold = computeBeatSquashStretch(0.6, true);
    expect(midHold.scaleX).toBeCloseTo(1, 2);
    expect(midHold.scaleY).toBeCloseTo(1, 2);

    const midHop = computeBeatSquashStretch(0.88, true);
    expect(midHop.scaleY).toBeGreaterThan(1);
    expect(midHop.scaleX).toBeLessThan(1);
  });

  it('brightens the hit-zone receptor glow when approaching and landing on the hit beat', () => {
    const prepMid = computeReceptorPulse(0.5, false, true);
    const preHitHop = computeReceptorPulse(0.95, false, true);
    const hitImpact = computeReceptorPulse(0, true, false);

    expect(preHitHop.glowAlpha).toBeGreaterThan(prepMid.glowAlpha);
    expect(hitImpact.glowAlpha).toBeGreaterThan(preHitHop.glowAlpha);
  });

  it('steps trigger notes cleanly from slot 3 -> 2 -> 1 -> 0 and fades out in place without discontinuities', () => {
    // 120 BPM = 0.5s per beat
    const engine = new RhythmGameEngine({
      initialBpm: 120,
      random: createSequenceRandom([0.0, 0.1, 0.3, 0.9, 0.6, 0.1]),
      tuning: { progressiveTriggersEnabled: false },
    });

    // Idle returns no lane notes
    expect(buildLaneNotes(engine.getVisualState(0))).toEqual([]);

    engine.start(0);

    // Beat 0 (even, hold): active trigger at slot 1, upcoming trigger at slot 3
    const beat0Hold = buildLaneNotes(engine.getVisualState(0.1));
    expect(beat0Hold.find((n) => n.kind === 'active')).toMatchObject({
      cycleIndex: 0,
      slotPos: 1,
      trigger: 'tree',
      inHitZone: false,
    });
    expect(beat0Hold.find((n) => n.kind === 'upcoming')).toMatchObject({
      cycleIndex: 1,
      slotPos: 3,
      trigger: 'other_dog',
    });

    // Beat 0 -> Beat 1 boundary: active lands seamlessly at slot 0, upcoming lands at slot 2
    const beat0End = buildLaneNotes(engine.getVisualState(0.499));
    const beat1Start = buildLaneNotes(engine.getVisualState(0.5));
    expect(beat0End.find((n) => n.kind === 'active')?.slotPos).toBeCloseTo(
      0,
      2,
    );
    expect(beat1Start.find((n) => n.kind === 'active')).toMatchObject({
      cycleIndex: 0,
      slotPos: 0,
      inHitZone: true,
    });
    expect(beat1Start.find((n) => n.kind === 'upcoming')).toMatchObject({
      cycleIndex: 1,
      slotPos: 2,
      trigger: 'other_dog',
    });

    // Beat 1 end -> Beat 2 start: active stays at slot 0 while fading out (never crossing over the anchored pup)
    const beat1End = buildLaneNotes(engine.getVisualState(0.999));
    expect(beat1End.find((n) => n.kind === 'active')).toMatchObject({
      cycleIndex: 0,
      slotPos: 0,
    });
    expect(beat1End.find((n) => n.kind === 'upcoming')?.slotPos).toBeCloseTo(
      1,
      2,
    );

    const beat2Start = buildLaneNotes(engine.getVisualState(1.0));
    expect(beat2Start.find((n) => n.kind === 'exiting')).toMatchObject({
      cycleIndex: 0,
      slotPos: 0,
      trigger: 'tree',
      inHitZone: false,
    });
    expect(beat2Start.find((n) => n.kind === 'active')).toMatchObject({
      cycleIndex: 1,
      slotPos: 1,
      trigger: 'other_dog',
    });
  });
});
