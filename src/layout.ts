export interface StageLayout {
  centerX: number;
  centerY: number;
  cardWidth: number;
  cardHeight: number;
  titleFontSize: number;
  subtitleFontSize: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function computeStageLayout(width: number, height: number): StageLayout {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const cardWidth = Math.round(clamp(safeWidth - 48, 240, 420));
  const cardHeight = Math.round(clamp(safeHeight * 0.24, 128, 176));
  const titleFontSize = Math.round(clamp(cardWidth * 0.1, 26, 40));
  const subtitleFontSize = Math.round(clamp(cardWidth * 0.04, 13, 16));

  return {
    centerX: safeWidth / 2,
    centerY: safeHeight / 2,
    cardWidth,
    cardHeight,
    titleFontSize,
    subtitleFontSize,
  };
}
