import './styles.css';
import { Application, Container, Graphics, Sprite, Text } from 'pixi.js';
import { MetronomeAudio } from './audio/metronome';
import { DEFAULT_BPM } from './rhythm/beatClock';
import {
  BEHAVIOR_LABELS,
  type BehaviorType,
  formatNextUnlockLabel,
  formatPracticeTarget,
  getBehaviorColor,
  PROGRESSION_STEPS,
  type ProgressionStep,
  TRIGGER_LABELS,
  TRIGGERS,
  type TriggerType,
} from './rhythm/behaviors';
import type { CubeBrainState } from './rhythm/cubeBrain';
import {
  type ActiveBoxColor,
  type BoxColor,
  type DeathReason,
  type GameTuningConfig,
  type JudgmentResult,
  RhythmGameEngine,
  type RunStats,
  type StreakState,
  type TempoDirection,
} from './rhythm/gameEngine';
import {
  buildLaneNotes,
  computeBeatSquashStretch,
  computeReceptorPulse,
  LANE_VISIBLE_SLOTS,
  type LaneNoteSnapshot,
} from './rhythm/laneMotion';
import { DANGER_ZONE_THRESHOLD } from './rhythm/telemetry';
import { getRequiredElement } from './ui/dom';
import { formatSignedMs } from './ui/format';
import { loadStageIconTextures } from './ui/iconTextures';
import { initTelemetryPanel } from './ui/telemetryPanel';
import { initTunerPanel, isTextEntryFocused } from './ui/tunerPanel';

const FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

const BRAIN_BAR_HEIGHT = 8;
const BRAIN_BAR_RADIUS = 4;
const BRAIN_SECTION_HEIGHT = 58;
const POST_DEATH_RESTART_COOLDOWN_MS = 350;
const TELEMETRY_REFRESH_INTERVAL_MS = 100;
const UNLOCK_BANNER_DURATION_MS = 2800;
const DUAL_DRAWER_MIN_VIEWPORT_WIDTH = 1080;

const BOX_COLORS: Record<BoxColor, { fill: number; stroke: number }> = {
  neutral: { fill: 0x334155, stroke: 0x94a3b8 },
  green: { fill: 0x22c55e, stroke: 0x86efac },
  red: { fill: 0xef4444, stroke: 0xfca5a5 },
};

const TRIGGER_COLORS: Record<TriggerType, { fill: number; stroke: number }> = {
  tree: { fill: 0xb45309, stroke: 0xfcd34d },
  other_dog: { fill: 0xbe185d, stroke: 0xf9a8d4 },
  person: { fill: 0x0284c7, stroke: 0x7dd3fc },
  squirrel: { fill: 0x7c3aed, stroke: 0xc4b5fd },
};

const TRIGGER_SHORT_LABELS: Record<TriggerType, string> = {
  tree: 'TREE',
  other_dog: 'DOG',
  person: 'PERSON',
  squirrel: 'SQUIRREL',
};

type FeedbackTone = 'neutral' | 'hit' | 'miss' | 'warn' | 'boost' | 'relief';

const START_FEEDBACK = 'Tap the lane or Space on the beat!';

interface HitPulse {
  active: boolean;
  elapsed: number;
  duration: number;
  color: number;
}

interface JudgmentCallout {
  active: boolean;
  elapsed: number;
  duration: number;
}

type NoteOutcomeTint = 'none' | 'hit' | 'miss' | 'warn';

const NOTE_OUTCOME_COLORS: Record<Exclude<NoteOutcomeTint, 'none'>, number> = {
  hit: BOX_COLORS.green.stroke,
  miss: BOX_COLORS.red.stroke,
  warn: 0xf59e0b,
};

type BrainPulseKind = ActiveBoxColor | 'warn' | 'unlock';

const BRAIN_PULSE_COLORS: Record<BrainPulseKind, number> = {
  green: BOX_COLORS.green.stroke,
  red: BOX_COLORS.red.stroke,
  warn: 0xf59e0b,
  unlock: 0x38bdf8,
};

interface BrainPulse {
  active: boolean;
  elapsed: number;
  duration: number;
  kind: BrainPulseKind;
  intensity: number;
  trigger: TriggerType | null;
}

interface TriggerMeterCell {
  trigger: TriggerType;
  container: Container;
  nameLabel: Text;
  barGraphics: Graphics;
  detailLabel: Text;
}

interface TriggerNoteView {
  container: Container;
  bgGraphics: Graphics;
  triggerSprite: Sprite;
  renderKey: string;
}

interface LaneMetrics {
  centerX: number;
  laneWidth: number;
  laneTopY: number;
  laneBottomY: number;
  hitZoneY: number;
  pupY: number;
  slotSpacing: number;
  receptorSize: number;
  tileSize: number;
  iconSize: number;
  pupTileSize: number;
  pupIconSize: number;
}

function formatPercent(probability: number): string {
  return `${Math.round(probability * 100)}%`;
}

function formatSignedDelta(delta: number): string {
  if (delta > 0) {
    return `+${delta}`;
  }
  return String(delta);
}

function formatDeathReason(reason: DeathReason | null): string {
  switch (reason) {
    case 'missed-green':
      return 'Missed a good reaction — streak depleted';
    case 'wrong-color':
      return 'Pressed on a bad reaction — streak depleted';
    case 'off-beat':
      return 'Off-beat press — streak depleted';
    case 'tuned':
      return 'Streak fell below the tuned death threshold';
    default:
      return 'Streak dropped to the death threshold';
  }
}

function formatJudgment(result: JudgmentResult): {
  text: string;
  callout: string;
  tone: FeedbackTone;
} {
  const offset = formatSignedMs(result.offsetMs);
  const deltaPart =
    result.streakDelta !== 0
      ? ` · Streak ${formatSignedDelta(result.streakDelta)}`
      : '';
  const triggerLabel = TRIGGER_LABELS[result.trigger];
  const behaviorLabel = BEHAVIOR_LABELS[result.behavior];
  const triggerBrain = result.brain.triggers[result.trigger];

  switch (result.outcome) {
    case 'hit':
      return {
        text: `GOOD! ${triggerLabel} → ${behaviorLabel} · +1${deltaPart} · ${triggerLabel} ${formatPercent(triggerBrain.greenProbability)} (${offset})`,
        callout: 'GOOD!',
        tone: 'hit',
      };
    case 'wrong-color':
      return {
        text: `BAD! ${triggerLabel} → ${behaviorLabel}${deltaPart} · ${triggerLabel} ${formatPercent(triggerBrain.greenProbability)} good (${offset})`,
        callout: 'BAD!',
        tone: 'miss',
      };
    case 'too-early':
      return {
        text: `TOO EARLY${deltaPart} (${offset})`,
        callout: 'EARLY',
        tone: 'warn',
      };
    case 'too-late':
      return {
        text: `TOO LATE${deltaPart} (${offset})`,
        callout: 'LATE',
        tone: 'warn',
      };
    case 'duplicate':
      return {
        text: 'Already judged this beat',
        callout: '',
        tone: 'neutral',
      };
  }
}

async function bootstrap(): Promise<void> {
  const appContainer = getRequiredElement<HTMLElement>('app');
  const toggleBtn = getRequiredElement<HTMLButtonElement>('toggle-btn');
  const resetBrainBtn =
    getRequiredElement<HTMLButtonElement>('reset-brain-btn');
  const progressiveTriggersToggleBtn = getRequiredElement<HTMLButtonElement>(
    'progressive-triggers-toggle-btn',
  );
  const muteToggleBtn =
    getRequiredElement<HTMLButtonElement>('mute-toggle-btn');
  const unlockBanner = getRequiredElement<HTMLDivElement>('unlock-banner');
  const unlockBannerEyebrow = getRequiredElement<HTMLSpanElement>(
    'unlock-banner-eyebrow',
  );
  const unlockBannerTitle = getRequiredElement<HTMLSpanElement>(
    'unlock-banner-title',
  );
  const unlockBannerSub =
    getRequiredElement<HTMLSpanElement>('unlock-banner-sub');
  const bpmSlider = getRequiredElement<HTMLInputElement>('bpm-slider');
  const bpmValue = getRequiredElement<HTMLSpanElement>('bpm-value');
  const hudBpmCard = getRequiredElement<HTMLDivElement>('hud-bpm-card');
  const hudBpmValue = getRequiredElement<HTMLSpanElement>('hud-bpm-value');
  const hudBpmRampTag = getRequiredElement<HTMLSpanElement>('hud-bpm-ramp-tag');
  const hudStreakCard = getRequiredElement<HTMLDivElement>('hud-streak-card');
  const streakValue = getRequiredElement<HTMLSpanElement>('streak-value');
  const streakCombo = getRequiredElement<HTMLSpanElement>('streak-combo');
  const streakBarFill = getRequiredElement<HTMLDivElement>('streak-bar-fill');
  const scoreValue = getRequiredElement<HTMLSpanElement>('score-value');
  const feedbackBadge = getRequiredElement<HTMLDivElement>('feedback-badge');
  const hudTop = getRequiredElement<HTMLElement>('hud-top');
  const hudBottom = getRequiredElement<HTMLElement>('hud-bottom');

  const gameOverOverlay =
    getRequiredElement<HTMLDivElement>('gameover-overlay');
  const gameOverReason =
    getRequiredElement<HTMLParagraphElement>('gameover-reason');
  const gameOverScore = getRequiredElement<HTMLSpanElement>('gameover-score');
  const gameOverPeakBpm =
    getRequiredElement<HTMLSpanElement>('gameover-peak-bpm');
  const gameOverBestCombo = getRequiredElement<HTMLSpanElement>(
    'gameover-best-combo',
  );
  const gameOverSurvived =
    getRequiredElement<HTMLSpanElement>('gameover-survived');
  const restartBtn = getRequiredElement<HTMLButtonElement>('restart-btn');
  const gameOverTelemetryBtn = getRequiredElement<HTMLButtonElement>(
    'gameover-telemetry-btn',
  );
  const gameOverTunerBtn =
    getRequiredElement<HTMLButtonElement>('gameover-tuner-btn');

  const engine = new RhythmGameEngine({ initialBpm: DEFAULT_BPM });
  const audio = new MetronomeAudio(engine.clock, {
    getTriggerForCycle: (cycleIndex) => engine.getTriggerForCycle(cycleIndex),
  });

  const app = new Application();
  const [, iconTextures] = await Promise.all([
    app.init({
      background: '#131722',
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      resizeTo: appContainer,
    }),
    loadStageIconTextures(),
  ]);

  appContainer.appendChild(app.canvas);

  const createLabel = (
    text: string,
    options: {
      fill?: number;
      fontSize?: number;
      letterSpacing?: number;
      anchorX?: number;
      fontWeight?: '600' | '700' | '800';
    } = {},
  ): Text => {
    const label = new Text({
      text,
      style: {
        fontFamily: FONT_FAMILY,
        fontSize: options.fontSize ?? 11,
        fontWeight: options.fontWeight ?? '700',
        fill: options.fill ?? 0x94a3b8,
        letterSpacing: options.letterSpacing ?? 1.0,
      },
    });
    label.anchor.set(options.anchorX ?? 0.5, 0.5);
    return label;
  };

  // Stage root & vertical rhythm highway layers
  const stageRoot = new Container();
  const laneTrackGraphics = new Graphics();
  const slotLabelsContainer = new Container();
  const slotStepLabels: Text[] = [];
  for (let slot = LANE_VISIBLE_SLOTS; slot >= 1; slot -= 1) {
    const label = createLabel(String(slot), {
      fontSize: 11,
      fontWeight: '800',
      fill: 0x475569,
      letterSpacing: 0,
    });
    slotStepLabels.push(label);
    slotLabelsContainer.addChild(label);
  }

  // Hit Zone Receptor (Slot 0)
  const receptorContainer = new Container();
  const receptorGlowGraphics = new Graphics();
  const receptorFrameGraphics = new Graphics();
  const receptorLeftChevron = createLabel('▸', {
    fontSize: 18,
    fontWeight: '800',
    fill: 0x38bdf8,
    letterSpacing: 0,
  });
  const receptorRightChevron = createLabel('◂', {
    fontSize: 18,
    fontWeight: '800',
    fill: 0x38bdf8,
    letterSpacing: 0,
  });
  receptorContainer.addChild(
    receptorGlowGraphics,
    receptorFrameGraphics,
    receptorLeftChevron,
    receptorRightChevron,
  );

  const idlePromptLabel = createLabel('PRESS START · TAP OR SPACE ON BEAT', {
    fontSize: 11,
    fontWeight: '800',
    fill: 0x94a3b8,
    letterSpacing: 1.0,
  });

  // Anchored Pup at the bottom of the lane (stays fixed beneath the Hit Zone)
  const pupConnectorLabel = createLabel('↓', {
    fontSize: 15,
    fontWeight: '800',
    fill: 0x64748b,
    letterSpacing: 0,
  });
  const pupSideLabel = createLabel('PUP', {
    fontSize: 10,
    fontWeight: '800',
    fill: 0x94a3b8,
    letterSpacing: 1.1,
    anchorX: 0,
  });
  const pupContainer = new Container();
  const pupBgGraphics = new Graphics();
  const pupBehaviorSprite = new Sprite(iconTextures.behaviors.sniff);
  pupBehaviorSprite.anchor.set(0.5);
  pupBehaviorSprite.visible = false;
  const pupIdleLabel = createLabel('?', {
    fontSize: 22,
    fontWeight: '800',
    fill: 0x64748b,
    letterSpacing: 0,
  });
  pupContainer.addChild(pupBgGraphics, pupBehaviorSprite, pupIdleLabel);
  let pupRenderKey = '';

  // Beat cadence indicator directly under the Anchored Pup
  const beatIndicatorContainer = new Container();
  const prepDot = new Graphics();
  const hitDot = new Graphics();
  const prepLabel = createLabel('READY', {
    fontSize: 9,
    fontWeight: '800',
    fill: 0x64748b,
    letterSpacing: 1.1,
  });
  prepLabel.position.set(-44, 0);
  const hitLabel = createLabel('HIT!', {
    fontSize: 9,
    fontWeight: '800',
    fill: 0x64748b,
    letterSpacing: 1.1,
  });
  hitLabel.position.set(44, 0);
  beatIndicatorContainer.addChild(prepDot, hitDot, prepLabel, hitLabel);

  // Expanding hit feedback ring & floating callout at the Hit Zone
  const pulseRingGraphics = new Graphics();
  const judgmentCalloutLabel = new Text({
    text: '',
    style: {
      fontFamily: FONT_FAMILY,
      fontSize: 16,
      fontWeight: '800',
      fill: 0xf8fafc,
      letterSpacing: 1.2,
      stroke: { color: 0x0b1120, width: 4 },
    },
  });
  judgmentCalloutLabel.anchor.set(0.5);
  judgmentCalloutLabel.visible = false;

  // Reusable streaming trigger tiles (exiting, active, upcoming)
  const createTriggerNote = (): TriggerNoteView => {
    const container = new Container();
    const bgGraphics = new Graphics();
    const triggerSprite = new Sprite(iconTextures.triggers.tree);
    triggerSprite.anchor.set(0.5);
    container.addChild(bgGraphics, triggerSprite);
    container.visible = false;
    return {
      container,
      bgGraphics,
      triggerSprite,
      renderKey: '',
    };
  };

  const noteCards: Record<LaneNoteSnapshot['kind'], TriggerNoteView> = {
    exiting: createTriggerNote(),
    active: createTriggerNote(),
    upcoming: createTriggerNote(),
  };

  // Compact 2x2 Pup Brain progression strip below the lane
  const brainMeterContainer = new Container();
  const brainTitleLabel = createLabel('PUP BRAIN', {
    fontSize: 10,
    fill: 0x94a3b8,
  });
  brainTitleLabel.position.set(0, 0);
  brainMeterContainer.addChild(brainTitleLabel);

  const triggerCells: TriggerMeterCell[] = TRIGGERS.map((trigger) => {
    const cellContainer = new Container();
    const nameLabel = createLabel(TRIGGER_SHORT_LABELS[trigger], {
      fontSize: 9.5,
      fontWeight: '800',
      fill: 0x94a3b8,
      letterSpacing: 0.6,
      anchorX: 0,
    });
    const barGraphics = new Graphics();
    const detailLabel = createLabel('50%', {
      fontSize: 9.5,
      fontWeight: '700',
      fill: 0xcbd5e1,
      letterSpacing: 0.3,
      anchorX: 1,
    });
    cellContainer.addChild(nameLabel, barGraphics, detailLabel);
    brainMeterContainer.addChild(cellContainer);
    return {
      trigger,
      container: cellContainer,
      nameLabel,
      barGraphics,
      detailLabel,
    };
  });

  stageRoot.addChild(
    laneTrackGraphics,
    slotLabelsContainer,
    receptorContainer,
    pupConnectorLabel,
    pupSideLabel,
    pupContainer,
    noteCards.exiting.container,
    noteCards.upcoming.container,
    noteCards.active.container,
    idlePromptLabel,
    pulseRingGraphics,
    judgmentCalloutLabel,
    beatIndicatorContainer,
    brainMeterContainer,
  );
  app.stage.addChild(stageRoot);

  let metrics: LaneMetrics = {
    centerX: 200,
    laneWidth: 300,
    laneTopY: 80,
    laneBottomY: 560,
    hitZoneY: 410,
    pupY: 500,
    slotSpacing: 92,
    receptorSize: 72,
    tileSize: 58,
    iconSize: 42,
    pupTileSize: 62,
    pupIconSize: 44,
  };
  let brainCellWidth = 148;
  let brainBarStartX = 52;
  let brainBarWidth = 60;
  let showCompactBrainHeader = false;

  const slotToY = (slotPos: number): number =>
    metrics.hitZoneY - slotPos * metrics.slotSpacing;

  const drawReceptorFrame = (): void => {
    const size = metrics.receptorSize;
    const radius = 16;

    receptorFrameGraphics
      .clear()
      .roundRect(-size / 2, -size / 2, size, size, radius)
      .fill({ color: 0x0f172a, alpha: 0.84 })
      .stroke({ width: 2.5, color: 0x38bdf8, alpha: 0.88 });

    receptorGlowGraphics
      .clear()
      .roundRect(-size / 2 - 4, -size / 2 - 4, size + 8, size + 8, radius + 3)
      .fill({ color: 0x38bdf8, alpha: 0.16 })
      .stroke({ width: 3, color: 0x7dd3fc, alpha: 0.9 });

    receptorLeftChevron.position.set(-size / 2 - 14, 0);
    receptorRightChevron.position.set(size / 2 + 14, 0);
  };

  const renderAnchoredPup = (
    behavior: BehaviorType | null,
    isLandingBeat: boolean,
    outcomeTint: NoteOutcomeTint,
  ): void => {
    const key = [
      behavior ?? 'idle',
      isLandingBeat ? '1' : '0',
      outcomeTint,
      metrics.pupTileSize,
    ].join('|');

    if (pupRenderKey === key) {
      return;
    }
    pupRenderKey = key;

    const tileSize = metrics.pupTileSize;
    const iconSize = metrics.pupIconSize;
    const tileRadius = 13;

    // Keep the pup tile fill neutral so players always judge by the picture, not green/red color
    let borderColor =
      behavior === null
        ? 0x475569
        : isLandingBeat
          ? 0xe2e8f0
          : BOX_COLORS.neutral.stroke;
    let borderWidth = isLandingBeat ? 2.8 : 2.2;
    if (outcomeTint !== 'none') {
      borderColor = NOTE_OUTCOME_COLORS[outcomeTint];
      borderWidth = 3;
    }

    pupBgGraphics
      .clear()
      .roundRect(
        -tileSize / 2 - 5,
        -tileSize / 2 - 5,
        tileSize + 10,
        tileSize + 10,
        tileRadius + 3,
      )
      .fill({ color: 0x0f172a, alpha: 0.9 })
      .stroke({ width: 1.5, color: 0x334155, alpha: 0.95 })
      .roundRect(-tileSize / 2, -tileSize / 2, tileSize, tileSize, tileRadius)
      .fill({
        color: behavior === null ? 0x1e293b : BOX_COLORS.neutral.fill,
        alpha: behavior === null ? 0.8 : 1,
      })
      .stroke({ width: borderWidth, color: borderColor, alpha: 0.95 });

    if (behavior !== null) {
      pupBehaviorSprite.texture = iconTextures.behaviors[behavior];
      pupBehaviorSprite.width = iconSize;
      pupBehaviorSprite.height = iconSize;
      pupBehaviorSprite.visible = true;
      pupIdleLabel.visible = false;
    } else {
      pupBehaviorSprite.visible = false;
      pupIdleLabel.visible = true;
    }
  };

  const renderTriggerNote = (
    card: TriggerNoteView,
    note: LaneNoteSnapshot,
    outcomeTint: NoteOutcomeTint,
  ): void => {
    const isUpcoming = note.kind === 'upcoming';
    const key = [
      note.kind,
      note.trigger,
      note.inHitZone ? '1' : '0',
      outcomeTint,
      metrics.tileSize,
    ].join('|');

    if (card.renderKey === key) {
      return;
    }
    card.renderKey = key;

    const tileSize = isUpcoming
      ? Math.round(metrics.tileSize * 0.84)
      : metrics.tileSize;
    const iconSize = Math.round(tileSize * 0.72);
    const tileRadius = isUpcoming ? 11 : 13;
    const triggerPalette = TRIGGER_COLORS[note.trigger];

    let borderColor = note.inHitZone ? 0xf8fafc : triggerPalette.stroke;
    let borderWidth = note.inHitZone ? 3 : 2.2;
    if (outcomeTint !== 'none') {
      borderColor = NOTE_OUTCOME_COLORS[outcomeTint];
      borderWidth = 3.2;
    }

    card.bgGraphics
      .clear()
      .roundRect(-tileSize / 2, -tileSize / 2, tileSize, tileSize, tileRadius)
      .fill({ color: triggerPalette.fill, alpha: isUpcoming ? 0.9 : 1 })
      .stroke({ width: borderWidth, color: borderColor, alpha: 0.96 });

    card.triggerSprite.texture = iconTextures.triggers[note.trigger];
    card.triggerSprite.width = iconSize;
    card.triggerSprite.height = iconSize;
  };

  const layoutStage = (width: number, height: number): void => {
    showCompactBrainHeader = width < 520;
    const hudTopBottom = Math.max(56, hudTop.getBoundingClientRect().bottom);
    const hudBottomTop = Math.min(
      height - 96,
      hudBottom.getBoundingClientRect().top,
    );

    const centerX = Math.round(width / 2);
    const laneWidth = Math.round(Math.min(320, Math.max(256, width - 32)));
    const laneTopY = Math.round(hudTopBottom + 8);
    const laneBottomY = Math.round(
      Math.max(laneTopY + 250, hudBottomTop - BRAIN_SECTION_HEIGHT - 10),
    );
    const laneHeight = laneBottomY - laneTopY;

    const tileSize = Math.round(Math.min(62, Math.max(44, laneHeight * 0.115)));
    const pupTileSize = Math.round(Math.min(68, Math.max(48, tileSize + 4)));
    const receptorSize = tileSize + 14;
    const iconSize = Math.round(tileSize * 0.72);
    const pupIconSize = Math.round(pupTileSize * 0.72);

    const beatIndicatorY = laneBottomY - 12;
    const pupY = Math.round(beatIndicatorY - 18 - pupTileSize / 2);
    const connectorGap = Math.round(
      Math.min(28, Math.max(20, laneHeight * 0.048)),
    );
    const hitZoneY = Math.round(
      pupY - pupTileSize / 2 - connectorGap - receptorSize / 2,
    );
    const pupConnectorY = Math.round(
      (hitZoneY + receptorSize / 2 + pupY - pupTileSize / 2) / 2,
    );

    const availableForSlots = hitZoneY - laneTopY;
    const slotSpacing = Math.min(
      112,
      Math.max(
        52,
        (availableForSlots - tileSize * 0.5 - 14) / LANE_VISIBLE_SLOTS,
      ),
    );

    metrics = {
      centerX,
      laneWidth,
      laneTopY,
      laneBottomY,
      hitZoneY,
      pupY,
      slotSpacing,
      receptorSize,
      tileSize,
      iconSize,
      pupTileSize,
      pupIconSize,
    };

    // Draw vertical rhythm highway & discrete beat-slot station rails
    const leftX = centerX - laneWidth / 2;
    const rightX = centerX + laneWidth / 2;
    laneTrackGraphics
      .clear()
      .roundRect(leftX, laneTopY, laneWidth, laneHeight, 18)
      .fill({ color: 0x0b1120, alpha: 0.72 })
      .stroke({ width: 1.5, color: 0x1e293b, alpha: 0.95 });

    // Subtle vertical center rail leading from spawn into the Hit Zone
    laneTrackGraphics
      .moveTo(centerX, laneTopY + 14)
      .lineTo(centerX, hitZoneY - receptorSize / 2 - 4)
      .stroke({ width: 2, color: 0x1e293b, alpha: 0.8 });

    // Horizontal beat-slot guide stations (Slots 3, 2, 1)
    for (let slot = LANE_VISIBLE_SLOTS; slot >= 1; slot -= 1) {
      const y = slotToY(slot);
      const isCueSlot = slot === 1;
      laneTrackGraphics
        .moveTo(leftX + 26, y)
        .lineTo(rightX - 26, y)
        .stroke({
          width: isCueSlot ? 1.8 : 1.2,
          color: isCueSlot ? 0x334155 : 0x1e293b,
          alpha: isCueSlot ? 0.9 : 0.75,
        });

      const label = slotStepLabels[LANE_VISIBLE_SLOTS - slot];
      if (label) {
        label.position.set(leftX + 13, y);
        label.style.fill = isCueSlot ? 0x64748b : 0x334155;
      }
    }

    // Receptor, Anchored Pup, idle prompt & beat cadence indicator
    receptorContainer.position.set(centerX, hitZoneY);
    drawReceptorFrame();
    pupConnectorLabel.position.set(centerX, pupConnectorY);
    pupSideLabel.position.set(leftX + 16, pupY);
    pupContainer.position.set(centerX, pupY);
    idlePromptLabel.position.set(centerX, slotToY(1.5));
    pulseRingGraphics.position.set(centerX, hitZoneY);
    beatIndicatorContainer.position.set(centerX, beatIndicatorY);

    // Invalidate render caches so sprites resize cleanly
    noteCards.exiting.renderKey = '';
    noteCards.active.renderKey = '';
    noteCards.upcoming.renderKey = '';
    pupRenderKey = '';

    // Compact 2x2 Pup Brain strip directly under the lane
    const brainStripWidth = Math.round(
      Math.min(368, Math.max(284, width - 20)),
    );
    const colGap = 14;
    brainCellWidth = Math.floor((brainStripWidth - colGap) / 2);
    brainBarStartX = 58;
    brainBarWidth = Math.max(36, brainCellWidth - brainBarStartX - 34);

    brainMeterContainer.position.set(centerX, laneBottomY + 12);
    const halfStrip = brainStripWidth / 2;
    for (let i = 0; i < triggerCells.length; i += 1) {
      const cell = triggerCells[i];
      if (!cell) {
        continue;
      }
      const col = i % 2;
      const row = Math.floor(i / 2);
      const cellX = -halfStrip + col * (brainCellWidth + colGap);
      const cellY = 17 + row * 20;
      cell.container.position.set(cellX, cellY);
      cell.nameLabel.position.set(0, 0);
      cell.detailLabel.position.set(brainCellWidth, 0);
    }
  };

  layoutStage(app.screen.width, app.screen.height);
  app.renderer.on('resize', layoutStage);

  const setFeedback = (text: string, tone: FeedbackTone): void => {
    feedbackBadge.textContent = text;
    feedbackBadge.className = `feedback-badge feedback-${tone}`;
  };

  const hitPulse: HitPulse = {
    active: false,
    elapsed: 0,
    duration: 0.28,
    color: BOX_COLORS.green.fill,
  };

  const judgmentCallout: JudgmentCallout = {
    active: false,
    elapsed: 0,
    duration: 0.45,
  };

  const brainPulse: BrainPulse = {
    active: false,
    elapsed: 0,
    duration: 0.35,
    kind: 'green',
    intensity: 1,
    trigger: null,
  };

  const initialBrain = engine.getBrainState();
  const displayedGreenProbByTrigger: Record<TriggerType, number> = {
    tree: initialBrain.triggers.tree.greenProbability,
    other_dog: initialBrain.triggers.other_dog.greenProbability,
    person: initialBrain.triggers.person.greenProbability,
    squirrel: initialBrain.triggers.squirrel.greenProbability,
  };
  let lastJudgedCycleIndex = -1;
  let lastJudgedTint: NoteOutcomeTint = 'none';
  let receptorTapFlash = 0;
  let bpmFlashTimeout: number | null = null;
  let unlockBannerTimeout: number | null = null;
  let diedAtPerfMs = 0;
  let lastTelemetryRenderMs = 0;

  const hideUnlockBanner = (): void => {
    if (unlockBannerTimeout !== null) {
      window.clearTimeout(unlockBannerTimeout);
      unlockBannerTimeout = null;
    }
    unlockBanner.hidden = true;
  };

  const showUnlockBanner = (step: ProgressionStep): void => {
    const triggerLabel = TRIGGER_LABELS[step.trigger].toUpperCase();
    if (step.kind === 'trigger') {
      const starterList = step.behaviors
        .map((b) => BEHAVIOR_LABELS[b])
        .join(' & ');
      unlockBannerEyebrow.textContent = 'New Trigger Unlocked';
      unlockBannerTitle.textContent = `${triggerLabel}!`;
      unlockBannerSub.textContent = `Starts with ${starterList}`;
    } else {
      const unlockedBehavior = step.behaviors[0];
      const behaviorLabel = BEHAVIOR_LABELS[unlockedBehavior];
      const behaviorColor = getBehaviorColor(step.trigger, unlockedBehavior);
      unlockBannerEyebrow.textContent = 'New Behavior Unlocked';
      unlockBannerTitle.textContent = `${triggerLabel} → ${behaviorLabel}!`;
      if (step.step === PROGRESSION_STEPS.length) {
        unlockBannerSub.textContent = `${behaviorColor === 'green' ? 'Good' : 'Bad'} reaction · All ${PROGRESSION_STEPS.length} steps unlocked!`;
      } else {
        unlockBannerSub.textContent =
          behaviorColor === 'green'
            ? 'Good reaction — tap or hit Space on the beat!'
            : 'Bad reaction — let the beat pass!';
      }
    }

    unlockBanner.dataset.trigger = step.trigger;
    // Restart entrance animation cleanly if triggered back-to-back
    hideUnlockBanner();
    void unlockBanner.offsetWidth;
    unlockBanner.hidden = false;
    unlockBannerTimeout = window.setTimeout(
      hideUnlockBanner,
      UNLOCK_BANNER_DURATION_MS,
    );
    triggerBrainPulse('unlock', step.trigger, 1.15);
    audio.playSfx('unlock');
  };

  const triggerHitPulse = (color: number): void => {
    hitPulse.active = true;
    hitPulse.elapsed = 0;
    hitPulse.color = color;
  };

  const triggerJudgmentCallout = (text: string, color: number): void => {
    if (!text) {
      return;
    }
    judgmentCalloutLabel.text = text;
    judgmentCalloutLabel.style.fill = color;
    judgmentCalloutLabel.visible = true;
    judgmentCallout.active = true;
    judgmentCallout.elapsed = 0;
  };

  const triggerBrainPulse = (
    kind: BrainPulseKind,
    trigger: TriggerType,
    intensity = 1,
  ): void => {
    brainPulse.active = true;
    brainPulse.elapsed = 0;
    brainPulse.kind = kind;
    brainPulse.intensity = intensity;
    brainPulse.trigger = trigger;
  };

  const triggerBpmFlash = (direction: TempoDirection = 'increased'): void => {
    const flashClass = direction === 'eased' ? 'is-easing' : 'is-ramping';
    hudBpmCard.classList.remove('is-ramping', 'is-easing');
    hudBpmCard.classList.add(flashClass);
    if (bpmFlashTimeout !== null) {
      window.clearTimeout(bpmFlashTimeout);
    }
    bpmFlashTimeout = window.setTimeout(() => {
      hudBpmCard.classList.remove('is-ramping', 'is-easing');
      bpmFlashTimeout = null;
    }, 650);
  };

  const renderBrainMeter = (
    brainState: CubeBrainState,
    activeTrigger: TriggerType | null,
    pulseStrength: number,
    pulseKind: BrainPulseKind,
    pulseTrigger: TriggerType | null,
  ): void => {
    const nextStep = brainState.nextUnlockStep;
    if (!brainState.progressiveTriggersEnabled) {
      brainTitleLabel.text = 'PUP BRAIN · ALL TRIGGERS ACTIVE';
    } else if (nextStep) {
      const nextTag = formatNextUnlockLabel(nextStep).toUpperCase();
      const showPractice =
        brainState.stepPracticeRequired > 0 &&
        brainState.stepPracticeCount < brainState.stepPracticeRequired;
      if (showCompactBrainHeader) {
        brainTitleLabel.text = showPractice
          ? `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} (${brainState.stepPracticeCount}/${brainState.stepPracticeRequired})`
          : `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} · NEXT: ${nextTag}`;
      } else {
        const practiceLabel = `PRACTICE ${formatPracticeTarget(brainState.unlockedStepCount)}${brainState.stepPracticeCount}/${brainState.stepPracticeRequired}`;
        brainTitleLabel.text = showPractice
          ? `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} · ${practiceLabel}`
          : `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} · NEXT: ${nextTag}`;
      }
    } else {
      brainTitleLabel.text = `PUP BRAIN · ALL ${brainState.totalSteps} STEPS UNLOCKED`;
    }

    for (const cell of triggerCells) {
      const trigger = cell.trigger;
      const triggerState = brainState.triggers[trigger];
      const isUnlocked = triggerState.unlocked;
      const greenProb = displayedGreenProbByTrigger[trigger];
      const isActive = isUnlocked && activeTrigger === trigger;
      const cellPulse = pulseTrigger === trigger ? pulseStrength : 0;

      const barTop = -BRAIN_BAR_HEIGHT / 2;
      cell.barGraphics.clear();

      if (!isUnlocked) {
        cell.container.alpha = 0.45;
        cell.nameLabel.style.fill = 0x64748b;
        cell.barGraphics
          .roundRect(
            brainBarStartX,
            barTop,
            brainBarWidth,
            BRAIN_BAR_HEIGHT,
            BRAIN_BAR_RADIUS,
          )
          .fill({ color: 0x1e293b, alpha: 0.9 })
          .stroke({ width: 1, color: 0x475569, alpha: 0.75 });
        cell.detailLabel.text = 'LOCK';
        cell.detailLabel.style.fill = 0x64748b;
        continue;
      }

      cell.container.alpha = 1;
      cell.nameLabel.style.fill = isActive
        ? TRIGGER_COLORS[trigger].stroke
        : 0x94a3b8;

      const greenWidth = brainBarWidth * greenProb;
      const splitX = brainBarStartX + greenWidth;

      cell.barGraphics
        .roundRect(
          brainBarStartX,
          barTop,
          brainBarWidth,
          BRAIN_BAR_HEIGHT,
          BRAIN_BAR_RADIUS,
        )
        .fill({ color: BOX_COLORS.red.fill, alpha: isActive ? 0.9 : 0.72 });

      cell.barGraphics
        .roundRect(
          brainBarStartX,
          barTop,
          BRAIN_BAR_RADIUS * 2,
          BRAIN_BAR_HEIGHT,
          BRAIN_BAR_RADIUS,
        )
        .rect(
          brainBarStartX + BRAIN_BAR_RADIUS,
          barTop,
          Math.max(0, greenWidth - BRAIN_BAR_RADIUS),
          BRAIN_BAR_HEIGHT,
        )
        .fill({ color: BOX_COLORS.green.fill, alpha: isActive ? 0.95 : 0.78 });

      const strokeColor =
        cellPulse > 0
          ? BRAIN_PULSE_COLORS[pulseKind]
          : isActive
            ? TRIGGER_COLORS[trigger].stroke
            : 0x475569;
      const strokeWidth = (isActive ? 1.5 : 1) + cellPulse * 1.2;
      cell.barGraphics
        .roundRect(
          brainBarStartX,
          barTop,
          brainBarWidth,
          BRAIN_BAR_HEIGHT,
          BRAIN_BAR_RADIUS,
        )
        .stroke({ width: strokeWidth, color: strokeColor, alpha: 0.9 });

      const midX = brainBarStartX + brainBarWidth / 2;
      cell.barGraphics
        .moveTo(midX, barTop - 1.5)
        .lineTo(midX, barTop + BRAIN_BAR_HEIGHT + 1.5)
        .stroke({ width: 1, color: 0x94a3b8, alpha: 0.6 });

      if (
        brainState.progressiveTriggersEnabled &&
        nextStep?.masteryTrigger === trigger
      ) {
        const thresholdX =
          brainBarStartX + brainBarWidth * brainState.triggerUnlockThreshold;
        cell.barGraphics
          .moveTo(thresholdX, barTop - 2.5)
          .lineTo(thresholdX, barTop + BRAIN_BAR_HEIGHT + 2.5)
          .stroke({ width: 1.6, color: 0xfde047, alpha: 0.95 });
      }

      cell.barGraphics
        .roundRect(splitX - 1.5, barTop - 2, 3, BRAIN_BAR_HEIGHT + 4, 1.5)
        .fill({ color: 0xf8fafc });

      cell.detailLabel.text = `${Math.round(greenProb * 100)}%`;
      cell.detailLabel.style.fill = isActive ? 0xf8fafc : 0x94a3b8;
    }
  };

  renderBrainMeter(initialBrain, null, 0, 'green', null);

  const updateControlsUi = (running: boolean): void => {
    toggleBtn.textContent = running ? 'Stop' : 'Start';
    toggleBtn.classList.toggle('is-running', running);
  };

  const updateProgressiveTriggersUi = (tuning: GameTuningConfig): void => {
    const enabled = tuning.progressiveTriggersEnabled;
    progressiveTriggersToggleBtn.textContent = enabled
      ? 'Progressive: On'
      : 'All Triggers';
    progressiveTriggersToggleBtn.setAttribute(
      'aria-label',
      enabled
        ? 'Progressive Triggers: On. Click to switch to All Triggers.'
        : 'All Triggers active. Click to switch to Progressive Triggers.',
    );
    progressiveTriggersToggleBtn.classList.toggle('is-active', enabled);
  };

  const updateMuteUi = (): void => {
    const muted = audio.isMuted();
    muteToggleBtn.textContent = muted ? 'Sound: Off' : 'Sound: On';
    muteToggleBtn.classList.toggle('is-muted', muted);
  };

  const updateBpmReadout = (bpm: number): void => {
    const rounded = Math.round(bpm);
    bpmValue.textContent = `${rounded} BPM`;
    bpmSlider.value = String(rounded);
    hudBpmValue.textContent = String(rounded);
  };

  const updateRampTag = (
    tuning: GameTuningConfig,
    inBreather = false,
    stepBpmCeiling: number | null = null,
  ): void => {
    hudBpmRampTag.classList.remove('is-off', 'is-breather', 'is-capped');
    if (!tuning.autoSpeedUpEnabled) {
      hudBpmRampTag.textContent = 'MANUAL';
      hudBpmRampTag.classList.add('is-off');
      return;
    }
    if (engine.isRunning() && inBreather) {
      hudBpmRampTag.textContent = 'BREATHER';
      hudBpmRampTag.classList.add('is-breather');
      return;
    }
    if (
      engine.isRunning() &&
      stepBpmCeiling !== null &&
      engine.getBpm() >= stepBpmCeiling
    ) {
      hudBpmRampTag.textContent = `CAP ${Math.round(stepBpmCeiling)}`;
      hudBpmRampTag.classList.add('is-capped');
      return;
    }
    const unitSuffix = tuning.bpmIncreaseUnit === 'beats' ? 'b' : 's';
    hudBpmRampTag.textContent = `+${tuning.bpmIncreaseAmount} / ${tuning.bpmIncreaseInterval}${unitSuffix}`;
  };

  const updateStreakUi = (streak: StreakState): void => {
    streakValue.textContent = `${streak.value} / ${streak.max}`;
    streakCombo.textContent = `${streak.combo}x combo`;
    const widthPct = Math.round(streak.normalized * 100);
    streakBarFill.style.width = `${widthPct}%`;

    const track = streakBarFill.parentElement;
    if (track) {
      track.setAttribute('aria-valuemin', String(streak.deathThreshold));
      track.setAttribute('aria-valuemax', String(streak.max));
      track.setAttribute('aria-valuenow', String(streak.value));
    }

    const isDanger = streak.normalized <= DANGER_ZONE_THRESHOLD;
    const isCaution = !isDanger && streak.normalized < 0.5;
    streakBarFill.classList.toggle('is-healthy', !isDanger && !isCaution);
    streakBarFill.classList.toggle('is-caution', isCaution);
    streakBarFill.classList.toggle('is-danger', isDanger);
    hudStreakCard.classList.toggle('is-danger', isDanger);
  };

  const hideGameOver = (): void => {
    gameOverOverlay.hidden = true;
  };

  const showGameOver = (stats: RunStats): void => {
    audio.stop();
    audio.playSfx('game-over');
    hideUnlockBanner();
    diedAtPerfMs = performance.now();
    updateControlsUi(false);

    gameOverReason.textContent = formatDeathReason(stats.deathReason);
    gameOverScore.textContent = String(stats.score);
    gameOverPeakBpm.textContent = `${Math.round(stats.peakBpm)} BPM`;
    gameOverBestCombo.textContent = `${stats.bestCombo}x`;
    gameOverSurvived.textContent = `${stats.beatsSurvived}b · ${stats.survivalTimeSec.toFixed(1)}s`;
    gameOverOverlay.hidden = false;
    telemetryPanel.render();
  };

  const startRun = (): void => {
    hideGameOver();
    hideUnlockBanner();
    lastJudgedCycleIndex = -1;
    lastJudgedTint = 'none';
    void audio.start((startTimeSec) => {
      engine.start(startTimeSec);
      scoreValue.textContent = String(engine.getScore());
      updateBpmReadout(engine.getBpm());
      updateStreakUi(engine.getStreakState());
      updateControlsUi(true);
      telemetryPanel.render();
      setFeedback(START_FEEDBACK, 'neutral');
    });
  };

  const handleActionPress = (): void => {
    if (!engine.isRunning()) {
      return;
    }

    receptorTapFlash = 1;
    const result = engine.judgePress(audio.getCurrentTime());
    scoreValue.textContent = String(result.score);
    updateStreakUi(result.streak);

    const feedback = formatJudgment(result);
    setFeedback(feedback.text, feedback.tone);

    if (result.outcome !== 'duplicate') {
      audio.playSfx(result.outcome);
    }

    const judgedCycle = (result.targetBeat - 1) / 2;
    if (result.outcome === 'hit') {
      lastJudgedCycleIndex = judgedCycle;
      lastJudgedTint = 'hit';
      triggerBrainPulse('green', result.trigger);
      triggerHitPulse(BOX_COLORS.green.fill);
      triggerJudgmentCallout(feedback.callout, BOX_COLORS.green.stroke);
    } else if (result.outcome === 'wrong-color') {
      lastJudgedCycleIndex = judgedCycle;
      lastJudgedTint = 'miss';
      triggerBrainPulse('red', result.trigger);
      triggerHitPulse(BOX_COLORS.red.fill);
      triggerJudgmentCallout(feedback.callout, BOX_COLORS.red.stroke);
    } else if (
      result.outcome === 'too-early' ||
      result.outcome === 'too-late'
    ) {
      triggerHitPulse(0xf59e0b);
      triggerJudgmentCallout(feedback.callout, 0xfde68a);
    }

    if (result.unlockedStep) {
      showUnlockBanner(result.unlockedStep);
    }

    if (result.justDied) {
      showGameOver(engine.getRunStats(audio.getCurrentTime()));
    } else if (telemetryPanel.isOpen()) {
      telemetryPanel.render();
      lastTelemetryRenderMs = performance.now();
    }
  };

  const telemetryPanel = initTelemetryPanel({
    getTelemetry: () => engine.getTelemetry(),
    getRunHistory: () => engine.getRunHistory(),
    getExportPayload: () => engine.getTelemetryExportPayload(),
    onClearHistory: () => {
      engine.clearRunHistory();
    },
    onOpen: () => {
      if (
        window.innerWidth < DUAL_DRAWER_MIN_VIEWPORT_WIDTH &&
        tunerPanel.isOpen()
      ) {
        tunerPanel.close();
      }
    },
  });

  const applyTuning = (
    partial: Partial<GameTuningConfig>,
  ): GameTuningConfig => {
    const beforeStepCount = engine.getBrainState().unlockedStepCount;
    const updated = engine.updateTuning(partial, audio.getCurrentTime());
    const afterBrain = engine.getBrainState();
    updateBpmReadout(engine.getBpm());
    updateRampTag(updated);
    updateProgressiveTriggersUi(updated);
    updateStreakUi(engine.getStreakState());
    if (!updated.progressiveTriggersEnabled) {
      hideUnlockBanner();
    } else if (
      engine.isRunning() &&
      afterBrain.unlockedStepCount > beforeStepCount
    ) {
      const latestStep = PROGRESSION_STEPS[afterBrain.unlockedStepCount - 1];
      if (latestStep) {
        showUnlockBanner(latestStep);
      }
    }
    if (engine.getStatus() === 'dead' && gameOverOverlay.hidden) {
      showGameOver(engine.getRunStats(audio.getCurrentTime()));
    } else if (telemetryPanel.isOpen()) {
      telemetryPanel.render();
    }
    return updated;
  };

  const tunerPanel = initTunerPanel({
    getTuning: () => engine.getTuning(),
    onUpdate: applyTuning,
    onOpen: () => {
      if (
        window.innerWidth < DUAL_DRAWER_MIN_VIEWPORT_WIDTH &&
        telemetryPanel.isOpen()
      ) {
        telemetryPanel.close();
      }
    },
  });

  updateBpmReadout(engine.getBpm());
  updateRampTag(engine.getTuning());
  updateProgressiveTriggersUi(engine.getTuning());
  updateStreakUi(engine.getStreakState());
  updateMuteUi();

  // Start / Stop button (creates/resumes AudioContext inside user gesture)
  toggleBtn.addEventListener('click', () => {
    toggleBtn.blur();
    if (engine.isRunning()) {
      audio.stop();
      engine.stop();
      hideUnlockBanner();
      updateBpmReadout(engine.getBpm());
      hideGameOver();
      updateControlsUi(false);
      setFeedback('Stopped — Press Start to play again', 'neutral');
      return;
    }

    startRun();
  });

  // Game Over actions
  restartBtn.addEventListener('click', () => {
    restartBtn.blur();
    startRun();
  });

  gameOverTelemetryBtn.addEventListener('click', () => {
    gameOverTelemetryBtn.blur();
    telemetryPanel.open();
  });

  gameOverTunerBtn.addEventListener('click', () => {
    gameOverTunerBtn.blur();
    tunerPanel.open();
  });

  // Reset Brain button (returns all triggers to neutral 50/50 and resets unlock progression)
  resetBrainBtn.addEventListener('click', () => {
    resetBrainBtn.blur();
    engine.resetBrain();
    hideUnlockBanner();
    if (telemetryPanel.isOpen()) {
      telemetryPanel.render();
    }
    const resetMessage = engine.getTuning().progressiveTriggersEnabled
      ? 'Brain reset — back to Step 1 (Tree: SNIFF & BARK, 50/50)'
      : 'Brain reset — all triggers back to 50% Good / 50% Bad';
    setFeedback(resetMessage, 'neutral');
  });

  // Toggle Progressive Triggers (On <-> All Triggers)
  progressiveTriggersToggleBtn.addEventListener('click', () => {
    progressiveTriggersToggleBtn.blur();
    const nextEnabled = !engine.getTuning().progressiveTriggersEnabled;
    const updated = applyTuning({ progressiveTriggersEnabled: nextEnabled });
    tunerPanel.syncFromTuning(updated);
    setFeedback(
      nextEnabled
        ? `Progressive Triggers ON — unlock at ${updated.triggerUnlockThresholdPct}% mastery`
        : 'All Triggers active — Tree, Other Dog, Person, and Squirrel enabled',
      'neutral',
    );
  });

  // Toggle Mute (silences master GainNode without suspending AudioContext)
  muteToggleBtn.addEventListener('click', () => {
    muteToggleBtn.blur();
    audio.toggleMuted();
    updateMuteUi();
  });

  // Live BPM slider
  bpmSlider.addEventListener('input', () => {
    const requestedBpm = Number(bpmSlider.value);
    const appliedBpm = engine.setBpm(requestedBpm, audio.getCurrentTime());
    updateBpmReadout(appliedBpm);
    tunerPanel.syncFromTuning(engine.getTuning());
  });

  bpmSlider.addEventListener('change', () => {
    bpmSlider.blur();
  });

  // Zero-latency tap / pointer input directly on the vertical stage
  appContainer.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    if (!engine.isRunning()) {
      return;
    }
    event.preventDefault();
    handleActionPress();
  });

  // Keyboard input handler (Space for gameplay, Space/R for restart on Game Over, Esc closes drawers)
  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (
      event.code === 'Escape' &&
      (tunerPanel.isOpen() || telemetryPanel.isOpen())
    ) {
      tunerPanel.close();
      telemetryPanel.close();
      return;
    }

    if (isTextEntryFocused()) {
      return;
    }

    if (
      engine.getStatus() === 'dead' &&
      (event.code === 'Space' ||
        (event.code === 'KeyR' && !event.ctrlKey && !event.metaKey))
    ) {
      event.preventDefault();
      if (
        event.repeat ||
        performance.now() - diedAtPerfMs < POST_DEATH_RESTART_COOLDOWN_MS
      ) {
        return;
      }
      startRun();
      return;
    }

    if (event.code !== 'Space' || !engine.isRunning()) {
      return;
    }

    event.preventDefault();
    if (event.repeat) {
      return;
    }

    handleActionPress();
  });

  // Per-frame render loop synchronized to AudioContext.currentTime
  app.ticker.add((ticker) => {
    const deltaSec = ticker.deltaMS / 1000;
    const nowSec = audio.getCurrentTime();
    const state = engine.getVisualState(nowSec);
    const laneNotes = buildLaneNotes(state);

    // Hide all cards first, then show and animate active lane notes
    noteCards.exiting.container.visible = false;
    noteCards.active.container.visible = false;
    noteCards.upcoming.container.visible = false;

    const isRunningVisual = laneNotes.length > 0;
    idlePromptLabel.visible = !isRunningVisual;

    if (receptorTapFlash > 0) {
      receptorTapFlash = Math.max(0, receptorTapFlash - deltaSec * 6.5);
    }

    // Beat-synced squash-and-stretch on the Hit Zone receptor and Anchored Pup
    const activeOutcomeTint: NoteOutcomeTint =
      isRunningVisual && state.cycleIndex === lastJudgedCycleIndex
        ? lastJudgedTint
        : 'none';
    renderAnchoredPup(
      isRunningVisual ? state.behavior : null,
      isRunningVisual && state.isLandingBeat,
      activeOutcomeTint,
    );

    if (isRunningVisual) {
      const receptorPulse = computeReceptorPulse(
        state.beatPhase,
        state.isLandingBeat,
        state.isJumpBeat,
      );
      const tapScaleBoost = receptorTapFlash * 0.06;
      receptorContainer.scale.set(
        receptorPulse.scaleX + tapScaleBoost,
        receptorPulse.scaleY - tapScaleBoost * 0.6,
      );
      receptorGlowGraphics.alpha = Math.min(
        1,
        receptorPulse.glowAlpha + receptorTapFlash * 0.45,
      );
      const chevronColor = state.isLandingBeat ? 0xf8fafc : 0x38bdf8;
      receptorLeftChevron.style.fill = chevronColor;
      receptorRightChevron.style.fill = chevronColor;

      const pupSquash = computeBeatSquashStretch(
        state.beatPhase,
        state.isLandingBeat,
      );
      pupContainer.scale.set(
        pupSquash.scaleX + tapScaleBoost,
        pupSquash.scaleY - tapScaleBoost * 0.6,
      );
      pupConnectorLabel.style.fill = state.isLandingBeat ? 0x7dd3fc : 0x475569;
      pupSideLabel.style.fill = state.isLandingBeat ? 0xe2e8f0 : 0x94a3b8;
    } else {
      receptorContainer.scale.set(1, 1);
      receptorGlowGraphics.alpha = 0.18;
      receptorLeftChevron.style.fill = 0x475569;
      receptorRightChevron.style.fill = 0x475569;
      pupContainer.scale.set(1, 1);
      pupConnectorLabel.style.fill = 0x334155;
      pupSideLabel.style.fill = 0x475569;
    }

    // Render streaming vertical trigger tiles with chunked stepping & beat squash-and-stretch
    for (const note of laneNotes) {
      const card = noteCards[note.kind];
      const outcomeTint: NoteOutcomeTint =
        note.cycleIndex === lastJudgedCycleIndex ? lastJudgedTint : 'none';
      renderTriggerNote(card, note, outcomeTint);

      card.container.visible = true;
      card.container.position.set(metrics.centerX, slotToY(note.slotPos));
      card.container.alpha = note.alpha;

      const accented = note.kind === 'active' && state.isLandingBeat;
      const squash = computeBeatSquashStretch(state.beatPhase, accented);
      const exitScale =
        note.kind === 'exiting' ? 0.86 + 0.14 * (note.alpha / 0.45) : 1;
      card.container.scale.set(
        squash.scaleX * exitScale,
        squash.scaleY * exitScale,
      );
    }

    // Two-beat cadence indicator (READY / HIT!) under the Anchored Pup
    const prepRadius = state.isJumpBeat ? 5.5 + state.beatPulse * 2.5 : 4.2;
    const hitRadius = state.isLandingBeat ? 6 + state.beatPulse * 3 : 4.2;
    prepDot
      .clear()
      .circle(-72, 0, prepRadius)
      .fill({
        color: state.isJumpBeat ? 0x94a3b8 : 0x334155,
        alpha: state.isJumpBeat ? 1 : 0.6,
      });
    hitDot
      .clear()
      .circle(72, 0, hitRadius)
      .fill({
        color: state.isLandingBeat ? 0x38bdf8 : 0x334155,
        alpha: state.isLandingBeat ? 1 : 0.6,
      });
    prepLabel.style.fill = state.isJumpBeat ? 0xe2e8f0 : 0x475569;
    hitLabel.style.fill = state.isLandingBeat ? 0x7dd3fc : 0x475569;

    // Expanding feedback ring on tap / Spacebar press
    pulseRingGraphics.clear();
    if (hitPulse.active) {
      hitPulse.elapsed += deltaSec;
      const t = hitPulse.elapsed / hitPulse.duration;
      if (t >= 1) {
        hitPulse.active = false;
      } else {
        const ringSize = metrics.receptorSize + t * 38;
        const alpha = (1 - t) * 0.85;
        pulseRingGraphics
          .roundRect(
            -ringSize / 2,
            -ringSize / 2,
            ringSize,
            ringSize,
            16 + t * 8,
          )
          .stroke({ width: 3, color: hitPulse.color, alpha });
      }
    }

    // Floating judgment callout above Hit Zone rim (never obscures incoming triggers or anchored pup)
    if (judgmentCallout.active) {
      judgmentCallout.elapsed += deltaSec;
      const t = judgmentCallout.elapsed / judgmentCallout.duration;
      if (t >= 1) {
        judgmentCallout.active = false;
        judgmentCalloutLabel.visible = false;
      } else {
        judgmentCalloutLabel.position.set(
          metrics.centerX,
          metrics.hitZoneY - metrics.receptorSize / 2 - 14 - t * 10,
        );
        judgmentCalloutLabel.alpha = 1 - t * t;
        const popScale = t < 0.2 ? 0.9 + (t / 0.2) * 0.18 : 1.08 - t * 0.1;
        judgmentCalloutLabel.scale.set(popScale);
      }
    }

    // Advance time-driven mechanics: missed greens, avoided reds, BPM ramp-up, death
    const tick = engine.update(nowSec);
    if (tick.missedGreenBeat !== null && tick.missedTrigger !== null) {
      audio.playSfx('missed-green');
      const missedCycle = (tick.missedGreenBeat - 1) / 2;
      lastJudgedCycleIndex = missedCycle;
      lastJudgedTint = 'miss';
      const triggerLabel = TRIGGER_LABELS[tick.missedTrigger];
      const behaviorLabel = tick.missedBehavior
        ? BEHAVIOR_LABELS[tick.missedBehavior]
        : 'GOOD';
      const greenPct = formatPercent(
        engine.getBrainState().triggers[tick.missedTrigger].greenProbability,
      );
      const penalty = engine.getTuning().missedGreenPenalty;
      const penaltyText = penalty > 0 ? ` · Streak -${penalty}` : '';
      setFeedback(
        `MISSED! ${triggerLabel} → ${behaviorLabel}${penaltyText} · ${triggerLabel} ${greenPct}`,
        'miss',
      );
      triggerJudgmentCallout('MISS', BOX_COLORS.red.stroke);
      triggerBrainPulse('warn', tick.missedTrigger, 0.65);
      updateStreakUi(tick.streak);
    } else if (tick.avoidedRedBeat !== null) {
      audio.playSfx('avoided-red');
      if (tick.avoidedRedDelta > 0) {
        updateStreakUi(tick.streak);
        const context =
          tick.avoidedTrigger && tick.avoidedBehavior
            ? ` ${TRIGGER_LABELS[tick.avoidedTrigger]} → ${BEHAVIOR_LABELS[tick.avoidedBehavior]} ·`
            : '';
        setFeedback(
          `Nice avoid!${context} Streak +${tick.avoidedRedDelta}`,
          'hit',
        );
      }
    }

    if (tick.unlockedStep) {
      showUnlockBanner(tick.unlockedStep);
    }

    updateRampTag(engine.getTuning(), tick.inBreather, tick.stepBpmCeiling);

    if (tick.bpmChanged) {
      audio.playSfx('bpm-up');
      updateBpmReadout(tick.currentBpm);
      triggerBpmFlash(tick.tempoDirection);
      if (tick.missedGreenBeat === null) {
        if (tick.tempoDirection === 'eased') {
          setFeedback(
            `BREATHER · ${Math.round(tick.currentBpm)} BPM`,
            'relief',
          );
        } else {
          setFeedback(`SPEED UP! ${Math.round(tick.currentBpm)} BPM`, 'boost');
        }
      }
    }

    if (tick.justDied) {
      showGameOver(tick.stats);
    } else if (telemetryPanel.isOpen() && engine.isRunning()) {
      const nowPerfMs = performance.now();
      if (
        tick.missedGreenBeat !== null ||
        tick.avoidedRedBeat !== null ||
        tick.unlockedStep !== null ||
        tick.bpmChanged ||
        nowPerfMs - lastTelemetryRenderMs >= TELEMETRY_REFRESH_INTERVAL_MS
      ) {
        telemetryPanel.render();
        lastTelemetryRenderMs = nowPerfMs;
      }
    }

    // Smoothly animate per-trigger cube brain tendency meters and reinforcement/miss pulse
    const brainState = engine.getBrainState();
    const lerpFactor = Math.min(1, deltaSec * 14);
    for (const trigger of TRIGGERS) {
      const target = brainState.triggers[trigger].greenProbability;
      let current = displayedGreenProbByTrigger[trigger];
      current += (target - current) * lerpFactor;
      if (Math.abs(target - current) < 0.0005) {
        current = target;
      }
      displayedGreenProbByTrigger[trigger] = current;
    }

    let brainPulseStrength = 0;
    if (brainPulse.active) {
      brainPulse.elapsed += deltaSec;
      const t = brainPulse.elapsed / brainPulse.duration;
      if (t >= 1) {
        brainPulse.active = false;
        brainPulse.trigger = null;
      } else {
        brainPulseStrength = (1 - t) * brainPulse.intensity;
      }
    }
    renderBrainMeter(
      brainState,
      state.trigger,
      brainPulseStrength,
      brainPulse.kind,
      brainPulse.trigger,
    );
  });
}

void bootstrap();
