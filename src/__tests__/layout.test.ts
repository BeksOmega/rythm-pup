import { describe, expect, it } from 'vitest';
import { computeStageLayout } from '../layout';

describe('computeStageLayout', () => {
  it('centers the stage and clamps sizing for desktop viewports', () => {
    const layout = computeStageLayout(1280, 800);

    expect(layout.centerX).toBe(640);
    expect(layout.centerY).toBe(400);
    expect(layout.cardWidth).toBe(420);
    expect(layout.cardHeight).toBe(176);
    expect(layout.titleFontSize).toBe(40);
    expect(layout.subtitleFontSize).toBe(16);
  });

  it('scales cleanly for narrow mobile viewports', () => {
    const layout = computeStageLayout(390, 844);

    expect(layout.centerX).toBe(195);
    expect(layout.centerY).toBe(422);
    expect(layout.cardWidth).toBe(342);
    expect(layout.cardWidth).toBeLessThan(390);
    expect(layout.titleFontSize).toBeGreaterThanOrEqual(26);
    expect(layout.subtitleFontSize).toBeGreaterThanOrEqual(13);
  });
});
