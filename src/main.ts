import './styles.css';
import { Application, Container, Graphics, Sprite, Text } from 'pixi.js';
import { MetronomeAudio } from './audio/metronome';
import { DEFAULT_BPM } from './rhythm/beatClock';
import {
  BEHAVIOR_LABELS,
  getBehaviorColor,
  getUnlockPrerequisite,
  PROGRESSION_STEPS,
  type ProgressionStep,
  TRIGGER_LABELS,
  TRIGGER_UNLOCK_ORDER,
  TRIGGERS,
  type TriggerType,
} from './rhythm/behaviors';
import type { CubeBrainState } from './rhythm/cubeBrain';
import {
  type ActiveBoxColor,
  type BehaviorType,
  type BoxColor,
  type DeathReason,
  type GameTuningConfig,
  type JudgmentResult,
  RhythmGameEngine,
  type RunStats,
  type StreakState,
} from './rhythm/gameEngine';
import { DANGER_ZONE_THRESHOLD } from './rhythm/telemetry';
import { getRequiredElement } from './ui/dom';
import { formatSignedMs } from './ui/format';
import { loadStageIconTextures } from './ui/iconTextures';
import { initTelemetryPanel } from './ui/telemetryPanel';
import { initTunerPanel, isTextEntryFocused } from './ui/tunerPanel';

const FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

const BOX_SIZE = 96;
const BOX_RADIUS = 14;
const CUBE_ICON_SIZE = 66;
const NEXT_BADGE_WIDTH = 104;
const NEXT_BADGE_HEIGHT = 32;
const NEXT_PICTURE_WIDTH = 52;
const NEXT_PICTURE_HEIGHT = 44;
const NEXT_BADGE_RADIUS = 10;
const NEXT_ICON_SIZE = 30;
const NEXT_PREVIEW_BOTTOM_OFFSET_Y = BOX_SIZE + 34;
const MAX_JUMP_HEIGHT_PX = 132;
const BEAT_INDICATOR_OFFSET_Y = 34;
const BRAIN_HEADER_OFFSET_BELOW_BEAT_Y = 40;
const BRAIN_ROW_HEIGHT = 22;
const BRAIN_BAR_HEIGHT = 10;
const BRAIN_BAR_RADIUS = 5;
const FEEDBACK_OFFSET_BELOW_BRAIN_Y = 20;
const FEEDBACK_BOTTOM_CLEARANCE_PX = 248;
const POST_DEATH_RESTART_COOLDOWN_MS = 350;
const TELEMETRY_REFRESH_INTERVAL_MS = 100;
const UNLOCK_BANNER_DURATION_MS = 2800;
const DUAL_DRAWER_MIN_VIEWPORT_WIDTH = 1080;

const BOX_COLORS: Record<BoxColor, { fill: number; stroke: number }> = {
  neutral: { fill: 0x64748b, stroke: 0x94a3b8 },
  green: { fill: 0x22c55e, stroke: 0x86efac },
  red: { fill: 0xef4444, stroke: 0xfca5a5 },
};

const TRIGGER_COLORS: Record<
  TriggerType | 'idle',
  { fill: number; stroke: number; accent: number }
> = {
  idle: { fill: 0x334155, stroke: 0x64748b, accent: 0x94a3b8 },
  tree: { fill: 0xb45309, stroke: 0xfcd34d, accent: 0xf59e0b },
  other_dog: { fill: 0xbe185d, stroke: 0xf9a8d4, accent: 0xf472b6 },
  person: { fill: 0x0284c7, stroke: 0x7dd3fc, accent: 0x38bdf8 },
  squirrel: { fill: 0x7c3aed, stroke: 0xc4b5fd, accent: 0xa78bfa },
};

type FeedbackTone = 'neutral' | 'hit' | 'miss' | 'warn' | 'boost';

type DisplayMode = 'colors' | 'words' | 'pictures';

const DISPLAY_MODES: readonly DisplayMode[] = [
  'colors',
  'words',
  'pictures',
] as const;

const DISPLAY_MODE_LABELS: Record<DisplayMode, string> = {
  colors: 'Colors',
  words: 'Words',
  pictures: 'Pictures',
};

const START_FEEDBACK_BY_MODE: Record<DisplayMode, string> = {
  colors: 'Watch the trigger — hit Space on GREEN pup reactions!',
  words:
    'Watch the trigger — read the pup reaction and hit Space on good ones!',
  pictures:
    'Watch the pictures — hit Space when the pup reaction fits the trigger!',
};

interface HitPulse {
  active: boolean;
  elapsed: number;
  duration: number;
  color: number;
}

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

interface TriggerMeterRow {
  trigger: TriggerType;
  container: Container;
  nameLabel: Text;
  barGraphics: Graphics;
  detailLabel: Text;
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
      return 'Missed a good (green) reaction — streak depleted';
    case 'wrong-color':
      return 'Pressed on a bad (red) reaction — streak depleted';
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
        tone: 'hit',
      };
    case 'wrong-color':
      return {
        text: `BAD! ${triggerLabel} → ${behaviorLabel}${deltaPart} · ${triggerLabel} ${formatPercent(triggerBrain.greenProbability)} good (${offset})`,
        tone: 'miss',
      };
    case 'too-early':
      return { text: `TOO EARLY${deltaPart} (${offset})`, tone: 'warn' };
    case 'too-late':
      return { text: `TOO LATE${deltaPart} (${offset})`, tone: 'warn' };
    case 'duplicate':
      return { text: 'Already judged this beat', tone: 'neutral' };
  }
}

async function bootstrap(): Promise<void> {
  const appContainer = getRequiredElement<HTMLDivElement>('app');
  const toggleBtn = getRequiredElement<HTMLButtonElement>('toggle-btn');
  const resetBrainBtn =
    getRequiredElement<HTMLButtonElement>('reset-brain-btn');
  const displayModeToggleBtn = getRequiredElement<HTMLButtonElement>(
    'display-mode-toggle-btn',
  );
  const progressiveTriggersToggleBtn = getRequiredElement<HTMLButtonElement>(
    'progressive-triggers-toggle-btn',
  );
  const unlockBanner = getRequiredElement<HTMLDivElement>('unlock-banner');
  const unlockBannerEyebrow = getRequiredElement<HTMLSpanElement>(
    'unlock-banner-eyebrow',
  );
  const unlockBannerTitle = getRequiredElement<HTMLSpanElement>(
    'unlock-banner-title',
  );
  const unlockBannerSub =
    getRequiredElement<HTMLSpanElement>('unlock-banner-sub');
  const instructionsCue =
    getRequiredElement<HTMLSpanElement>('instructions-cue');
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
  const feedbackWrap = getRequiredElement<HTMLDivElement>('feedback-wrap');
  const feedbackBadge = getRequiredElement<HTMLDivElement>('feedback-badge');
  const hudTop = document.querySelector<HTMLElement>('.hud-top');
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
  const audio = new MetronomeAudio(engine.clock);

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
        letterSpacing: options.letterSpacing ?? 1.2,
      },
    });
    label.anchor.set(options.anchorX ?? 0.5, 0.5);
    return label;
  };

  // Stage containers
  const stageRoot = new Container();
  const groundGraphics = new Graphics();
  const triggerShadowGraphics = new Graphics();
  const pupShadowGraphics = new Graphics();
  const pulseRingGraphics = new Graphics();

  // Trigger Cube (left)
  const triggerContainer = new Container();
  const triggerBoxGraphics = new Graphics();
  const triggerEyebrowLabel = createLabel('TRIGGER', {
    fontSize: 10,
    fill: 0x94a3b8,
  });
  triggerEyebrowLabel.position.set(0, -BOX_SIZE - 14);
  const triggerNameLabel = createLabel('READY', {
    fontSize: 14,
    fontWeight: '800',
    fill: 0xf8fafc,
    letterSpacing: 0.8,
  });
  triggerNameLabel.style.align = 'center';
  triggerNameLabel.style.lineHeight = 16;
  triggerNameLabel.position.set(0, -BOX_SIZE / 2);
  const triggerIconSprite = new Sprite(iconTextures.triggers.person);
  triggerIconSprite.anchor.set(0.5);
  triggerIconSprite.position.set(0, -BOX_SIZE / 2);
  triggerIconSprite.width = CUBE_ICON_SIZE;
  triggerIconSprite.height = CUBE_ICON_SIZE;
  triggerIconSprite.visible = false;
  triggerContainer.addChild(
    triggerBoxGraphics,
    triggerEyebrowLabel,
    triggerNameLabel,
    triggerIconSprite,
  );

  // Next Trigger preview (compact badge centered above Trigger Cube)
  const nextTriggerContainer = new Container();
  const nextTriggerBoxGraphics = new Graphics();
  const nextTriggerEyebrowLabel = createLabel('NEXT', {
    fontSize: 9,
    fill: 0x94a3b8,
    letterSpacing: 1.4,
  });
  const nextTriggerNameLabel = createLabel('', {
    fontSize: 11,
    fontWeight: '800',
    fill: 0xf8fafc,
    letterSpacing: 0.9,
  });
  const nextTriggerIconSprite = new Sprite(iconTextures.triggers.tree);
  nextTriggerIconSprite.anchor.set(0.5);
  nextTriggerIconSprite.width = NEXT_ICON_SIZE;
  nextTriggerIconSprite.height = NEXT_ICON_SIZE;
  nextTriggerIconSprite.visible = false;
  nextTriggerContainer.visible = false;
  nextTriggerContainer.addChild(
    nextTriggerBoxGraphics,
    nextTriggerEyebrowLabel,
    nextTriggerNameLabel,
    nextTriggerIconSprite,
  );

  // Connector arrow between Trigger Cube and Pup Cube
  const connectorLabel = createLabel('→', {
    fontSize: 22,
    fontWeight: '800',
    fill: 0x64748b,
    letterSpacing: 0,
  });

  // Pup Cube (right)
  const pupContainer = new Container();
  const boxGraphics = new Graphics();
  const pupEyebrowLabel = createLabel('PUP', {
    fontSize: 10,
    fill: 0x94a3b8,
  });
  pupEyebrowLabel.position.set(0, -BOX_SIZE - 14);
  const pupBehaviorLabel = createLabel('PUP', {
    fontSize: 15,
    fontWeight: '800',
    fill: 0xf8fafc,
    letterSpacing: 0.8,
  });
  pupBehaviorLabel.position.set(0, -BOX_SIZE / 2 - 7);
  const pupCueLabel = createLabel('IDLE', {
    fontSize: 10,
    fontWeight: '700',
    fill: 0xe2e8f0,
    letterSpacing: 1.1,
  });
  pupCueLabel.position.set(0, -BOX_SIZE / 2 + 14);
  const pupIconSprite = new Sprite(iconTextures.behaviors.wag);
  pupIconSprite.anchor.set(0.5);
  pupIconSprite.position.set(0, -BOX_SIZE / 2);
  pupIconSprite.width = CUBE_ICON_SIZE;
  pupIconSprite.height = CUBE_ICON_SIZE;
  pupIconSprite.visible = false;
  pupContainer.addChild(
    boxGraphics,
    pupEyebrowLabel,
    pupBehaviorLabel,
    pupCueLabel,
    pupIconSprite,
  );

  // Two-beat visual metronome indicator
  const beatIndicatorContainer = new Container();
  const jumpDot = new Graphics();
  const landDot = new Graphics();
  const jumpLabel = createLabel('JUMP');
  jumpLabel.position.set(-46, 22);
  const landLabel = createLabel('LAND');
  landLabel.position.set(46, 22);
  beatIndicatorContainer.addChild(jumpDot, landDot, jumpLabel, landLabel);

  // Per-trigger Cube Brain learned tendency breakdown
  const brainMeterContainer = new Container();
  const brainTitleLabel = createLabel('PUP BRAIN BY TRIGGER', {
    fontSize: 10,
    fill: 0x94a3b8,
  });
  brainTitleLabel.position.set(0, 0);
  brainMeterContainer.addChild(brainTitleLabel);

  const triggerRows: TriggerMeterRow[] = TRIGGER_UNLOCK_ORDER.map(
    (trigger, index) => {
      const rowContainer = new Container();
      rowContainer.position.set(0, 16 + index * BRAIN_ROW_HEIGHT);

      const nameLabel = createLabel(TRIGGER_LABELS[trigger].toUpperCase(), {
        fontSize: 11,
        fontWeight: '700',
        fill: 0x94a3b8,
        letterSpacing: 0.8,
        anchorX: 0,
      });
      const barGraphics = new Graphics();
      const detailLabel = createLabel('50% GOOD', {
        fontSize: 10,
        fontWeight: '600',
        fill: 0xcbd5e1,
        letterSpacing: 0.4,
        anchorX: 0,
      });

      rowContainer.addChild(nameLabel, barGraphics, detailLabel);
      brainMeterContainer.addChild(rowContainer);
      return {
        trigger,
        container: rowContainer,
        nameLabel,
        barGraphics,
        detailLabel,
      };
    },
  );

  stageRoot.addChild(
    groundGraphics,
    triggerShadowGraphics,
    pupShadowGraphics,
    pulseRingGraphics,
    nextTriggerContainer,
    triggerContainer,
    connectorLabel,
    pupContainer,
    beatIndicatorContainer,
    brainMeterContainer,
  );
  app.stage.addChild(stageRoot);

  let renderedBoxColor: BoxColor | null = null;
  const drawPupBox = (color: BoxColor): void => {
    if (renderedBoxColor === color) {
      return;
    }
    renderedBoxColor = color;
    const palette = BOX_COLORS[color];
    boxGraphics
      .clear()
      .roundRect(-BOX_SIZE / 2, -BOX_SIZE, BOX_SIZE, BOX_SIZE, BOX_RADIUS)
      .fill({ color: palette.fill })
      .stroke({ width: 3, color: palette.stroke, alpha: 0.92 });
  };

  let renderedTrigger: TriggerType | 'idle' | null = null;
  let renderedTriggerMode: DisplayMode | null = null;
  const drawTriggerBox = (
    trigger: TriggerType | null,
    mode: DisplayMode,
  ): void => {
    const key = trigger ?? 'idle';
    if (renderedTrigger === key && renderedTriggerMode === mode) {
      return;
    }
    const palette = TRIGGER_COLORS[key];
    if (renderedTrigger !== key) {
      triggerBoxGraphics
        .clear()
        .roundRect(-BOX_SIZE / 2, -BOX_SIZE, BOX_SIZE, BOX_SIZE, BOX_RADIUS)
        .fill({ color: palette.fill })
        .stroke({ width: 3, color: palette.stroke, alpha: 0.92 });
      triggerEyebrowLabel.style.fill = palette.stroke;
    }
    renderedTrigger = key;
    renderedTriggerMode = mode;

    if (mode === 'pictures' && trigger !== null) {
      triggerIconSprite.texture = iconTextures.triggers[trigger];
      triggerIconSprite.visible = true;
      triggerNameLabel.visible = false;
      return;
    }
    triggerIconSprite.visible = false;
    triggerNameLabel.visible = true;
    triggerNameLabel.text = trigger
      ? trigger === 'other_dog'
        ? 'OTHER\nDOG'
        : TRIGGER_LABELS[trigger].toUpperCase()
      : 'READY';
  };

  let renderedNextTrigger: TriggerType | null | undefined;
  let renderedNextTriggerMode: DisplayMode | null = null;
  const drawNextTriggerPreview = (
    nextTrigger: TriggerType | null,
    mode: DisplayMode,
  ): void => {
    if (
      renderedNextTrigger === nextTrigger &&
      renderedNextTriggerMode === mode
    ) {
      return;
    }
    renderedNextTrigger = nextTrigger;
    renderedNextTriggerMode = mode;

    if (nextTrigger === null) {
      nextTriggerContainer.visible = false;
      return;
    }

    nextTriggerContainer.visible = true;
    const palette = TRIGGER_COLORS[nextTrigger];

    if (mode === 'pictures') {
      nextTriggerBoxGraphics
        .clear()
        .roundRect(
          -NEXT_PICTURE_WIDTH / 2,
          -NEXT_PICTURE_HEIGHT,
          NEXT_PICTURE_WIDTH,
          NEXT_PICTURE_HEIGHT,
          NEXT_BADGE_RADIUS,
        )
        .fill({ color: 0x1e293b, alpha: 0.92 })
        .roundRect(
          -NEXT_PICTURE_WIDTH / 2,
          -NEXT_PICTURE_HEIGHT,
          NEXT_PICTURE_WIDTH,
          NEXT_PICTURE_HEIGHT,
          NEXT_BADGE_RADIUS,
        )
        .fill({ color: palette.fill, alpha: 0.28 })
        .stroke({ width: 1.8, color: palette.stroke, alpha: 0.9 });
      nextTriggerEyebrowLabel.position.set(0, -NEXT_PICTURE_HEIGHT - 11);
      nextTriggerIconSprite.texture = iconTextures.triggers[nextTrigger];
      nextTriggerIconSprite.position.set(0, -NEXT_PICTURE_HEIGHT / 2);
      nextTriggerIconSprite.visible = true;
      nextTriggerNameLabel.visible = false;
      return;
    }

    nextTriggerBoxGraphics
      .clear()
      .roundRect(
        -NEXT_BADGE_WIDTH / 2,
        -NEXT_BADGE_HEIGHT,
        NEXT_BADGE_WIDTH,
        NEXT_BADGE_HEIGHT,
        NEXT_BADGE_RADIUS,
      )
      .fill({ color: 0x1e293b, alpha: 0.92 })
      .roundRect(
        -NEXT_BADGE_WIDTH / 2,
        -NEXT_BADGE_HEIGHT,
        NEXT_BADGE_WIDTH,
        NEXT_BADGE_HEIGHT,
        NEXT_BADGE_RADIUS,
      )
      .fill({ color: palette.fill, alpha: 0.26 })
      .stroke({ width: 1.8, color: palette.accent, alpha: 0.95 });
    nextTriggerEyebrowLabel.position.set(0, -NEXT_BADGE_HEIGHT - 11);
    nextTriggerNameLabel.text = TRIGGER_LABELS[nextTrigger].toUpperCase();
    nextTriggerNameLabel.style.fill = palette.stroke;
    nextTriggerNameLabel.position.set(0, -NEXT_BADGE_HEIGHT / 2);
    nextTriggerNameLabel.visible = true;
    nextTriggerIconSprite.visible = false;
  };

  let renderedBehavior: BehaviorType | null | undefined;
  let renderedCueColor: BoxColor | null = null;
  let renderedDisplayMode: DisplayMode | null = null;
  const updatePupContent = (
    behavior: BehaviorType | null,
    color: BoxColor,
    mode: DisplayMode,
  ): void => {
    if (
      renderedBehavior === behavior &&
      renderedCueColor === color &&
      renderedDisplayMode === mode
    ) {
      return;
    }
    renderedBehavior = behavior;
    renderedCueColor = color;
    renderedDisplayMode = mode;

    if (mode === 'pictures' && behavior !== null) {
      pupIconSprite.texture = iconTextures.behaviors[behavior];
      pupIconSprite.visible = true;
      pupBehaviorLabel.visible = false;
      pupCueLabel.visible = false;
      return;
    }

    pupIconSprite.visible = false;
    pupBehaviorLabel.visible = true;
    pupBehaviorLabel.text = behavior ? BEHAVIOR_LABELS[behavior] : 'PUP';
    if (mode === 'words' && behavior !== null) {
      pupCueLabel.visible = false;
      pupBehaviorLabel.position.y = -BOX_SIZE / 2;
      return;
    }
    pupCueLabel.visible = true;
    pupBehaviorLabel.position.y = -BOX_SIZE / 2 - 7;
    if (color === 'green') {
      pupCueLabel.text = 'GOOD';
      pupCueLabel.style.fill = 0xdcfce7;
    } else if (color === 'red') {
      pupCueLabel.text = 'BAD';
      pupCueLabel.style.fill = 0xfee2e2;
    } else {
      pupCueLabel.text = 'IDLE';
      pupCueLabel.style.fill = 0xe2e8f0;
    }
  };

  let groundY = 0;
  let effectiveMaxJumpHeightPx = MAX_JUMP_HEIGHT_PX;
  let brainPanelWidth = 380;
  let brainBarWidth = 120;
  let brainBarStartX = -110;
  let brainDetailStartX = 20;
  let showCompactBrainDetail = false;

  const layoutStage = (width: number, height: number): void => {
    showCompactBrainDetail = width < 520;
    const hudTopBottom = hudTop?.getBoundingClientRect().bottom ?? 0;
    const beatIndicatorOffsetY = showCompactBrainDetail
      ? 24
      : BEAT_INDICATOR_OFFSET_Y;
    const brainHeaderOffsetY = showCompactBrainDetail
      ? 36
      : BRAIN_HEADER_OFFSET_BELOW_BEAT_Y;
    const brainRowHeight = showCompactBrainDetail ? 19 : BRAIN_ROW_HEIGHT;
    const feedbackOffsetY = showCompactBrainDetail
      ? 10
      : FEEDBACK_OFFSET_BELOW_BRAIN_Y;
    const bottomClearancePx = showCompactBrainDetail
      ? 216
      : FEEDBACK_BOTTOM_CLEARANCE_PX;

    const minGroundY = showCompactBrainDetail
      ? hudTopBottom + BOX_SIZE + 26
      : BOX_SIZE + MAX_JUMP_HEIGHT_PX + 24;
    const maxGroundY = Math.max(
      minGroundY,
      hudBottom.getBoundingClientRect().top - bottomClearancePx,
    );
    groundY = Math.round(Math.min(height * 0.5, maxGroundY));
    effectiveMaxJumpHeightPx = Math.min(
      MAX_JUMP_HEIGHT_PX,
      Math.max(52, groundY - hudTopBottom - BOX_SIZE - 26),
    );
    const centerX = width / 2;

    const cubeOffset = Math.round(Math.min(96, Math.max(72, width * 0.12)));
    const triggerX = centerX - cubeOffset;
    const pupX = centerX + cubeOffset;

    const lineWidth = Math.min(540, Math.max(280, width * 0.68));
    groundGraphics
      .clear()
      .moveTo(centerX - lineWidth / 2, groundY)
      .lineTo(centerX + lineWidth / 2, groundY)
      .stroke({ width: 3, color: 0x334155 });

    // Subtle ground markers under Trigger and Pup cubes
    groundGraphics
      .roundRect(triggerX - 48, groundY - 2, 96, 4, 2)
      .fill({ color: 0x475569 })
      .roundRect(pupX - 48, groundY - 2, 96, 4, 2)
      .fill({ color: 0x475569 });

    triggerContainer.position.set(triggerX, groundY);
    const nextPreviewTopIfAbove =
      groundY - NEXT_PREVIEW_BOTTOM_OFFSET_Y - NEXT_PICTURE_HEIGHT - 18;
    if (nextPreviewTopIfAbove >= hudTopBottom + 8) {
      nextTriggerContainer.scale.set(1);
      nextTriggerContainer.position.set(
        triggerX,
        groundY - NEXT_PREVIEW_BOTTOM_OFFSET_Y,
      );
    } else {
      const sideScale = width < 480 ? 0.78 : 0.9;
      const sideHalfWidth = (NEXT_BADGE_WIDTH * sideScale) / 2;
      const sideX = Math.max(
        sideHalfWidth + 6,
        triggerX - BOX_SIZE / 2 - 10 - sideHalfWidth,
      );
      nextTriggerContainer.scale.set(sideScale);
      nextTriggerContainer.position.set(
        sideX,
        groundY - BOX_SIZE / 2 + NEXT_BADGE_HEIGHT / 2,
      );
    }
    triggerShadowGraphics
      .clear()
      .ellipse(0, 0, BOX_SIZE * 0.44, 7)
      .fill({ color: 0x020617, alpha: 0.32 });
    triggerShadowGraphics.position.set(triggerX, groundY + 4);

    connectorLabel.position.set(centerX, groundY - BOX_SIZE / 2);

    pupContainer.position.x = pupX;
    pupShadowGraphics.position.set(pupX, groundY + 4);
    pulseRingGraphics.position.x = pupX;

    const beatIndicatorY = groundY + beatIndicatorOffsetY;
    beatIndicatorContainer.position.set(centerX, beatIndicatorY);

    brainPanelWidth = showCompactBrainDetail
      ? Math.round(Math.min(328, Math.max(280, width - 20)))
      : Math.round(Math.min(468, Math.max(388, width - 48)));
    const halfPanel = brainPanelWidth / 2;
    const nameColWidth = showCompactBrainDetail ? 82 : 90;
    brainBarWidth = showCompactBrainDetail ? 92 : 112;
    brainBarStartX = -halfPanel + nameColWidth;
    brainDetailStartX =
      brainBarStartX + brainBarWidth + (showCompactBrainDetail ? 8 : 10);

    const brainHeaderY = beatIndicatorY + brainHeaderOffsetY;
    brainMeterContainer.position.set(centerX, brainHeaderY);
    for (let i = 0; i < triggerRows.length; i += 1) {
      const row = triggerRows[i];
      if (!row) {
        continue;
      }
      row.container.position.set(0, 16 + i * brainRowHeight);
      row.nameLabel.style.fontSize = showCompactBrainDetail ? 10 : 11;
      row.detailLabel.style.fontSize = showCompactBrainDetail ? 9.5 : 10;
      row.nameLabel.position.set(-halfPanel, 0);
      row.detailLabel.position.set(brainDetailStartX, 0);
    }

    const brainBottomY =
      brainHeaderY + 16 + (TRIGGERS.length - 1) * brainRowHeight + 10;
    feedbackWrap.style.top = `${brainBottomY + feedbackOffsetY}px`;
  };

  let displayMode: DisplayMode = 'colors';

  drawTriggerBox(null, displayMode);
  drawNextTriggerPreview(null, displayMode);
  drawPupBox('neutral');
  updatePupContent(null, 'neutral', displayMode);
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
    unlockBanner.classList.remove(
      'is-tree',
      'is-other-dog',
      'is-person',
      'is-squirrel',
    );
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
      const unlockedBehavior = step.behaviors[0] ?? 'pee';
      const behaviorLabel = BEHAVIOR_LABELS[unlockedBehavior];
      const behaviorColor = getBehaviorColor(step.trigger, unlockedBehavior);
      unlockBannerEyebrow.textContent = 'New Behavior Unlocked';
      unlockBannerTitle.textContent = `${triggerLabel} → ${behaviorLabel}!`;
      if (step.step === PROGRESSION_STEPS.length) {
        unlockBannerSub.textContent = `${behaviorColor === 'green' ? 'Good' : 'Bad'} reaction · All ${PROGRESSION_STEPS.length} steps unlocked!`;
      } else {
        unlockBannerSub.textContent =
          behaviorColor === 'green'
            ? 'Good reaction — hit Space on the beat!'
            : 'Bad reaction — hold Space and avoid!';
      }
    }

    unlockBanner.classList.remove(
      'is-tree',
      'is-other-dog',
      'is-person',
      'is-squirrel',
    );
    if (step.trigger === 'tree') {
      unlockBanner.classList.add('is-tree');
    } else if (step.trigger === 'other_dog') {
      unlockBanner.classList.add('is-other-dog');
    } else if (step.trigger === 'person') {
      unlockBanner.classList.add('is-person');
    } else if (step.trigger === 'squirrel') {
      unlockBanner.classList.add('is-squirrel');
    }
    // Restart entrance animation cleanly if triggered back-to-back
    unlockBanner.hidden = true;
    void unlockBanner.offsetWidth;
    unlockBanner.hidden = false;

    if (unlockBannerTimeout !== null) {
      window.clearTimeout(unlockBannerTimeout);
    }
    unlockBannerTimeout = window.setTimeout(() => {
      unlockBanner.hidden = true;
      unlockBannerTimeout = null;
    }, UNLOCK_BANNER_DURATION_MS);
  };

  const triggerHitPulse = (color: number): void => {
    hitPulse.active = true;
    hitPulse.elapsed = 0;
    hitPulse.color = color;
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

  const triggerBpmFlash = (): void => {
    hudBpmCard.classList.add('is-ramping');
    if (bpmFlashTimeout !== null) {
      window.clearTimeout(bpmFlashTimeout);
    }
    bpmFlashTimeout = window.setTimeout(() => {
      hudBpmCard.classList.remove('is-ramping');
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
    const thresholdPct = Math.round(brainState.triggerUnlockThreshold * 100);
    const nextStep = brainState.nextUnlockStep;
    if (!brainState.progressiveTriggersEnabled) {
      brainTitleLabel.text = showCompactBrainDetail
        ? 'PUP BRAIN · ALL ACTIVE'
        : 'PUP BRAIN BY TRIGGER · ALL ACTIVE';
    } else if (nextStep) {
      const nextTag =
        nextStep.kind === 'trigger'
          ? TRIGGER_LABELS[nextStep.trigger].toUpperCase()
          : `${TRIGGER_LABELS[nextStep.trigger].toUpperCase()} + ${BEHAVIOR_LABELS[nextStep.behaviors[0] ?? 'pee']}`;
      const showPractice =
        brainState.stepPracticeRequired > 0 &&
        brainState.stepPracticeCount < brainState.stepPracticeRequired;
      if (showCompactBrainDetail) {
        brainTitleLabel.text = showPractice
          ? `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} (${brainState.stepPracticeCount}/${brainState.stepPracticeRequired})`
          : `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps}`;
      } else {
        brainTitleLabel.text = showPractice
          ? `PUP BRAIN · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} · PRACTICE ${brainState.stepPracticeCount}/${brainState.stepPracticeRequired} · NEXT: ${nextTag}`
          : `PUP BRAIN BY TRIGGER · STEP ${brainState.unlockedStepCount}/${brainState.totalSteps} · NEXT: ${nextTag}`;
      }
    } else {
      brainTitleLabel.text = showCompactBrainDetail
        ? `PUP BRAIN · ${brainState.totalSteps}/${brainState.totalSteps}`
        : `PUP BRAIN BY TRIGGER · ALL ${brainState.totalSteps} STEPS UNLOCKED`;
    }

    for (let rowIndex = 0; rowIndex < triggerRows.length; rowIndex += 1) {
      const row = triggerRows[rowIndex];
      if (!row) {
        continue;
      }
      const trigger = row.trigger;
      const triggerState = brainState.triggers[trigger];
      const isUnlocked = triggerState.unlocked;
      const greenProb = displayedGreenProbByTrigger[trigger];
      const isActive = isUnlocked && activeTrigger === trigger;
      const rowPulse = pulseTrigger === trigger ? pulseStrength : 0;

      const barTop = -BRAIN_BAR_HEIGHT / 2;
      row.barGraphics.clear();

      if (!isUnlocked) {
        row.container.alpha = 0.5;
        row.nameLabel.style.fill = 0x64748b;
        row.barGraphics
          .roundRect(
            brainBarStartX,
            barTop,
            brainBarWidth,
            BRAIN_BAR_HEIGHT,
            BRAIN_BAR_RADIUS,
          )
          .fill({ color: 0x1e293b, alpha: 0.9 })
          .stroke({ width: 1.1, color: 0x475569, alpha: 0.75 });

        const prereq = getUnlockPrerequisite(trigger);
        row.detailLabel.text = prereq
          ? `LOCKED · ${TRIGGER_LABELS[prereq]} ${thresholdPct}%`
          : 'LOCKED';
        row.detailLabel.style.fill = 0x94a3b8;
        continue;
      }

      row.container.alpha = 1;
      row.nameLabel.style.fill = isActive
        ? TRIGGER_COLORS[trigger].stroke
        : 0x94a3b8;

      const greenWidth = brainBarWidth * greenProb;
      const splitX = brainBarStartX + greenWidth;

      // Base track (red right half)
      row.barGraphics
        .roundRect(
          brainBarStartX,
          barTop,
          brainBarWidth,
          BRAIN_BAR_HEIGHT,
          BRAIN_BAR_RADIUS,
        )
        .fill({ color: BOX_COLORS.red.fill, alpha: isActive ? 0.9 : 0.72 });

      // Green left segment
      row.barGraphics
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

      // Track outline
      const strokeColor =
        rowPulse > 0
          ? BRAIN_PULSE_COLORS[pulseKind]
          : isActive
            ? TRIGGER_COLORS[trigger].stroke
            : 0x475569;
      const strokeWidth = (isActive ? 1.6 : 1.1) + rowPulse * 1.4;
      row.barGraphics
        .roundRect(
          brainBarStartX,
          barTop,
          brainBarWidth,
          BRAIN_BAR_HEIGHT,
          BRAIN_BAR_RADIUS,
        )
        .stroke({ width: strokeWidth, color: strokeColor, alpha: 0.9 });

      // Center 50/50 tick
      const midX = brainBarStartX + brainBarWidth / 2;
      row.barGraphics
        .moveTo(midX, barTop - 2)
        .lineTo(midX, barTop + BRAIN_BAR_HEIGHT + 2)
        .stroke({ width: 1.2, color: 0x94a3b8, alpha: 0.65 });

      // Subtle unlock threshold tick on the trigger currently gating the next step
      if (
        brainState.progressiveTriggersEnabled &&
        nextStep?.masteryTrigger === trigger
      ) {
        const thresholdX =
          brainBarStartX + brainBarWidth * brainState.triggerUnlockThreshold;
        row.barGraphics
          .moveTo(thresholdX, barTop - 3)
          .lineTo(thresholdX, barTop + BRAIN_BAR_HEIGHT + 3)
          .stroke({ width: 1.8, color: 0xfde047, alpha: 0.95 });
      }

      // Learned tendency marker pill
      row.barGraphics
        .roundRect(splitX - 2, barTop - 2.5, 4, BRAIN_BAR_HEIGHT + 5, 2)
        .fill({ color: 0xf8fafc });

      const greenPct = Math.round(greenProb * 100);
      const unlockedBehaviorCount = triggerState.behaviors.filter(
        (b) => b.unlocked,
      ).length;
      if (showCompactBrainDetail) {
        row.detailLabel.text = `${greenPct}% · ${unlockedBehaviorCount}/${triggerState.behaviors.length}`;
      } else {
        const behaviorSummary = triggerState.behaviors
          .map((b) =>
            b.unlocked
              ? `${b.behavior} ${Math.round(b.probability * 100)}%`
              : `+${b.behavior}`,
          )
          .join(' · ');
        row.detailLabel.text = `${greenPct}% · ${behaviorSummary}`;
      }
      row.detailLabel.style.fill = isActive ? 0xf8fafc : 0x94a3b8;
    }
  };

  renderBrainMeter(initialBrain, null, 0, 'green', null);

  const updateControlsUi = (running: boolean): void => {
    toggleBtn.textContent = running ? 'Stop' : 'Start';
    toggleBtn.classList.toggle('is-running', running);
  };

  const updateDisplayModeUi = (): void => {
    const label = DISPLAY_MODE_LABELS[displayMode];
    const showPupColors = displayMode === 'colors';
    displayModeToggleBtn.textContent = `Display: ${label}`;
    displayModeToggleBtn.setAttribute(
      'aria-label',
      `Display mode: ${label}. Click to switch.`,
    );
    displayModeToggleBtn.classList.toggle('is-active', !showPupColors);
    instructionsCue.textContent = showPupColors
      ? 'GREEN'
      : 'good for the trigger';
    instructionsCue.classList.toggle('text-green', showPupColors);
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

  const updateBpmReadout = (bpm: number): void => {
    const rounded = Math.round(bpm);
    bpmValue.textContent = `${rounded} BPM`;
    bpmSlider.value = String(rounded);
    hudBpmValue.textContent = String(rounded);
  };

  const updateRampTag = (tuning: GameTuningConfig): void => {
    if (!tuning.autoSpeedUpEnabled) {
      hudBpmRampTag.textContent = 'MANUAL';
      hudBpmRampTag.classList.add('is-off');
      return;
    }
    const unitSuffix = tuning.bpmIncreaseUnit === 'beats' ? 'b' : 's';
    hudBpmRampTag.textContent = `+${tuning.bpmIncreaseAmount} / ${tuning.bpmIncreaseInterval}${unitSuffix}`;
    hudBpmRampTag.classList.remove('is-off');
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
    void audio.start((startTimeSec) => {
      engine.start(startTimeSec);
      scoreValue.textContent = String(engine.getScore());
      updateBpmReadout(engine.getBpm());
      updateStreakUi(engine.getStreakState());
      updateControlsUi(true);
      telemetryPanel.render();
      setFeedback(START_FEEDBACK_BY_MODE[displayMode], 'neutral');
    });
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

  const tunerPanel = initTunerPanel({
    getTuning: () => engine.getTuning(),
    onUpdate: (partial) => {
      const beforeStepCount = engine.getBrainState().unlockedStepCount;
      const updated = engine.updateTuning(partial, audio.getCurrentTime());
      const afterBrain = engine.getBrainState();
      updateBpmReadout(engine.getBpm());
      updateRampTag(updated);
      updateProgressiveTriggersUi(updated);
      updateStreakUi(engine.getStreakState());
      if (
        updated.progressiveTriggersEnabled &&
        engine.isRunning() &&
        afterBrain.unlockedStepCount > beforeStepCount
      ) {
        const latestStep = PROGRESSION_STEPS[afterBrain.unlockedStepCount - 1];
        if (latestStep) {
          showUnlockBanner(latestStep);
          triggerBrainPulse('unlock', latestStep.trigger, 1.15);
        }
      }
      if (engine.getStatus() === 'dead' && gameOverOverlay.hidden) {
        showGameOver(engine.getRunStats(audio.getCurrentTime()));
      } else if (telemetryPanel.isOpen()) {
        telemetryPanel.render();
      }
      return updated;
    },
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
  updateDisplayModeUi();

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

  // Cycle display mode: Colors -> Words -> Pictures
  displayModeToggleBtn.addEventListener('click', () => {
    displayModeToggleBtn.blur();
    const nextIndex =
      (DISPLAY_MODES.indexOf(displayMode) + 1) % DISPLAY_MODES.length;
    displayMode = DISPLAY_MODES[nextIndex] ?? 'colors';
    updateDisplayModeUi();
  });

  // Toggle Progressive Triggers (On <-> All Triggers)
  progressiveTriggersToggleBtn.addEventListener('click', () => {
    progressiveTriggersToggleBtn.blur();
    const nextEnabled = !engine.getTuning().progressiveTriggersEnabled;
    const updated = engine.updateTuning(
      { progressiveTriggersEnabled: nextEnabled },
      audio.getCurrentTime(),
    );
    updateProgressiveTriggersUi(updated);
    tunerPanel.syncFromTuning(updated);
    if (!nextEnabled) {
      hideUnlockBanner();
    }
    if (telemetryPanel.isOpen()) {
      telemetryPanel.render();
    }
    setFeedback(
      nextEnabled
        ? `Progressive Triggers ON — unlock at ${updated.triggerUnlockThresholdPct}% mastery`
        : 'All Triggers active — Tree, Other Dog, Person, and Squirrel enabled',
      'neutral',
    );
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

    const result = engine.judgePress(audio.getCurrentTime());
    scoreValue.textContent = String(result.score);
    updateStreakUi(result.streak);

    const feedback = formatJudgment(result);
    setFeedback(feedback.text, feedback.tone);

    if (result.outcome === 'hit') {
      triggerBrainPulse('green', result.trigger);
      triggerHitPulse(BOX_COLORS.green.fill);
    } else if (result.outcome === 'wrong-color') {
      triggerBrainPulse('red', result.trigger);
      triggerHitPulse(BOX_COLORS.red.fill);
    } else if (
      result.outcome === 'too-early' ||
      result.outcome === 'too-late'
    ) {
      triggerHitPulse(0xf59e0b);
    }

    if (result.unlockedSteps.length > 0) {
      const latestUnlocked =
        result.unlockedSteps[result.unlockedSteps.length - 1];
      if (latestUnlocked) {
        showUnlockBanner(latestUnlocked);
        triggerBrainPulse('unlock', latestUnlocked.trigger, 1.15);
      }
    }

    if (result.justDied) {
      showGameOver(engine.getRunStats(audio.getCurrentTime()));
    } else if (telemetryPanel.isOpen()) {
      telemetryPanel.render();
      lastTelemetryRenderMs = performance.now();
    }
  });

  // Per-frame render loop synchronized to AudioContext.currentTime
  app.ticker.add((ticker) => {
    const nowSec = audio.getCurrentTime();
    const state = engine.getVisualState(nowSec);

    const showPupColors = displayMode === 'colors';
    const displayBoxColor: BoxColor = showPupColors
      ? state.boxColor
      : 'neutral';
    drawTriggerBox(state.trigger, displayMode);
    drawNextTriggerPreview(state.nextTrigger, displayMode);
    drawPupBox(displayBoxColor);
    updatePupContent(state.behavior, state.boxColor, displayMode);

    // Subtle pulse on the trigger cube at the start of each jump beat
    const triggerScale = state.isJumpBeat ? 1 + state.beatPulse * 0.05 : 1;
    triggerContainer.scale.set(triggerScale);

    const jumpOffsetPx = state.jumpHeight * effectiveMaxJumpHeightPx;
    pupContainer.position.y = groundY - jumpOffsetPx;

    // Ground shadow scales inversely with jump height
    const shadowScale = 1 - state.jumpHeight * 0.48;
    const shadowAlpha = 0.35 * (1 - state.jumpHeight * 0.55);
    pupShadowGraphics
      .clear()
      .ellipse(0, 0, BOX_SIZE * 0.46 * shadowScale, 8 * shadowScale)
      .fill({ color: 0x020617, alpha: shadowAlpha });

    // Two-beat visual metronome indicator (JUMP / LAND)
    const jumpRadius = state.isJumpBeat ? 9 + state.beatPulse * 4 : 7;
    const landRadius = state.isLandingBeat ? 9 + state.beatPulse * 4 : 7;

    const activeDotFill = showPupColors
      ? BOX_COLORS[state.boxColor].fill
      : BOX_COLORS.neutral.stroke;
    const jumpFill = state.isJumpBeat ? activeDotFill : 0x334155;
    const landFill = state.isLandingBeat ? activeDotFill : 0x334155;

    jumpDot
      .clear()
      .circle(-46, 0, jumpRadius)
      .fill({ color: jumpFill, alpha: state.isJumpBeat ? 1 : 0.65 });

    landDot
      .clear()
      .circle(46, 0, landRadius)
      .fill({ color: landFill, alpha: state.isLandingBeat ? 1 : 0.65 });

    // Expanding feedback ring on Spacebar press
    pulseRingGraphics.clear();
    if (hitPulse.active) {
      hitPulse.elapsed += ticker.deltaMS / 1000;
      const t = hitPulse.elapsed / hitPulse.duration;
      if (t >= 1) {
        hitPulse.active = false;
      } else {
        const ringSize = BOX_SIZE + t * 54;
        const alpha = (1 - t) * 0.85;
        pulseRingGraphics.position.y = pupContainer.position.y - BOX_SIZE / 2;
        pulseRingGraphics
          .roundRect(
            -ringSize / 2,
            -ringSize / 2,
            ringSize,
            ringSize,
            BOX_RADIUS + t * 8,
          )
          .stroke({ width: 3, color: hitPulse.color, alpha });
      }
    }

    // Advance time-driven mechanics: missed greens, avoided reds, BPM ramp-up, death
    const tick = engine.update(nowSec);
    if (tick.missedGreenBeat !== null && tick.missedTrigger !== null) {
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
      triggerBrainPulse('warn', tick.missedTrigger, 0.65);
      updateStreakUi(tick.streak);
    } else if (tick.avoidedRedBeat !== null && tick.avoidedRedDelta > 0) {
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

    if (tick.unlockedSteps.length > 0) {
      const latestUnlocked = tick.unlockedSteps[tick.unlockedSteps.length - 1];
      if (latestUnlocked) {
        showUnlockBanner(latestUnlocked);
        triggerBrainPulse('unlock', latestUnlocked.trigger, 1.15);
      }
    }

    if (tick.bpmChanged) {
      updateBpmReadout(tick.currentBpm);
      triggerBpmFlash();
      if (tick.missedGreenBeat === null) {
        setFeedback(`SPEED UP! ${Math.round(tick.currentBpm)} BPM`, 'boost');
      }
    }

    if (tick.justDied) {
      showGameOver(tick.stats);
    } else if (telemetryPanel.isOpen() && engine.isRunning()) {
      const nowPerfMs = performance.now();
      if (
        tick.missedGreenBeat !== null ||
        tick.avoidedRedBeat !== null ||
        tick.unlockedSteps.length > 0 ||
        tick.bpmChanged ||
        nowPerfMs - lastTelemetryRenderMs >= TELEMETRY_REFRESH_INTERVAL_MS
      ) {
        telemetryPanel.render();
        lastTelemetryRenderMs = nowPerfMs;
      }
    }

    // Smoothly animate per-trigger cube brain tendency meters and reinforcement/miss pulse
    const brainState = engine.getBrainState();
    const lerpFactor = Math.min(1, (ticker.deltaMS / 1000) * 14);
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
      brainPulse.elapsed += ticker.deltaMS / 1000;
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
