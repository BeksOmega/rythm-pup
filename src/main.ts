import './styles.css';
import { Application, Container, Graphics, Text } from 'pixi.js';
import { MetronomeAudio } from './audio/metronome';
import { DEFAULT_BPM } from './rhythm/beatClock';
import {
  type ActiveBoxColor,
  type BoxColor,
  type DeathReason,
  type GameTuningConfig,
  type JudgmentResult,
  RhythmGameEngine,
  type RunStats,
  type StreakState,
} from './rhythm/gameEngine';
import { initTelemetryPanel } from './ui/telemetryPanel';
import { initTunerPanel, isTextEntryFocused } from './ui/tunerPanel';

const FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

const BOX_SIZE = 88;
const BOX_RADIUS = 14;
const MAX_JUMP_HEIGHT_PX = 135;
const BEAT_INDICATOR_OFFSET_Y = 38;
const BRAIN_METER_OFFSET_BELOW_BEAT_Y = 54;
const FEEDBACK_OFFSET_BELOW_BRAIN_Y = 34;
const FEEDBACK_BOTTOM_CLEARANCE_PX = 186;
const BRAIN_METER_HEIGHT = 12;
const BRAIN_METER_RADIUS = 6;
const POST_DEATH_RESTART_COOLDOWN_MS = 350;
const TELEMETRY_REFRESH_INTERVAL_MS = 100;
const DUAL_DRAWER_MIN_VIEWPORT_WIDTH = 1080;

const BOX_COLORS: Record<BoxColor, { fill: number; stroke: number }> = {
  neutral: { fill: 0x64748b, stroke: 0x94a3b8 },
  green: { fill: 0x22c55e, stroke: 0x86efac },
  red: { fill: 0xef4444, stroke: 0xfca5a5 },
};

type FeedbackTone = 'neutral' | 'hit' | 'miss' | 'warn' | 'boost';

interface HitPulse {
  active: boolean;
  elapsed: number;
  duration: number;
  color: number;
}

type BrainPulseKind = ActiveBoxColor | 'warn';

const BRAIN_PULSE_COLORS: Record<BrainPulseKind, number> = {
  green: BOX_COLORS.green.stroke,
  red: BOX_COLORS.red.stroke,
  warn: 0xf59e0b,
};

interface BrainPulse {
  active: boolean;
  elapsed: number;
  duration: number;
  kind: BrainPulseKind;
  intensity: number;
}

function formatOffsetMs(offsetMs: number): string {
  const rounded = Math.round(offsetMs);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded} ms`;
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
      return 'Missed a green beat — streak depleted';
    case 'wrong-color':
      return 'Pressed on a red box — streak depleted';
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
  const offset = formatOffsetMs(result.offsetMs);
  const deltaPart =
    result.streakDelta !== 0
      ? ` · Streak ${formatSignedDelta(result.streakDelta)}`
      : '';
  switch (result.outcome) {
    case 'hit':
      return {
        text: `HIT! +1${deltaPart} · GREEN ${formatPercent(result.brain.greenProbability)} (${offset})`,
        tone: 'hit',
      };
    case 'wrong-color':
      return {
        text: `WRONG COLOR${deltaPart} · RED ${formatPercent(result.brain.redProbability)} (${offset})`,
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

function getRequiredElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

async function bootstrap(): Promise<void> {
  const appContainer = getRequiredElement<HTMLDivElement>('app');
  const toggleBtn = getRequiredElement<HTMLButtonElement>('toggle-btn');
  const resetBrainBtn =
    getRequiredElement<HTMLButtonElement>('reset-brain-btn');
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
  await app.init({
    background: '#131722',
    antialias: true,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    resizeTo: appContainer,
  });

  appContainer.appendChild(app.canvas);

  // Stage containers
  const stageRoot = new Container();
  const groundGraphics = new Graphics();
  const shadowGraphics = new Graphics();
  const pulseRingGraphics = new Graphics();
  const boxGraphics = new Graphics();
  const beatIndicatorContainer = new Container();
  const jumpDot = new Graphics();
  const landDot = new Graphics();

  const createLabel = (
    text: string,
    options: {
      fill?: number;
      fontSize?: number;
      letterSpacing?: number;
      anchorX?: number;
    } = {},
  ): Text => {
    const label = new Text({
      text,
      style: {
        fontFamily: FONT_FAMILY,
        fontSize: options.fontSize ?? 11,
        fontWeight: '700',
        fill: options.fill ?? 0x94a3b8,
        letterSpacing: options.letterSpacing ?? 1.2,
      },
    });
    label.anchor.set(options.anchorX ?? 0.5, 0.5);
    return label;
  };
  const jumpLabel = createLabel('JUMP');
  jumpLabel.position.set(-46, 22);
  const landLabel = createLabel('LAND');
  landLabel.position.set(46, 22);

  beatIndicatorContainer.addChild(jumpDot, landDot, jumpLabel, landLabel);

  // Cube brain learned tendency meter
  const brainMeterContainer = new Container();
  const brainBarGraphics = new Graphics();
  const brainGreenLabel = createLabel('GREEN 50%', {
    fill: 0x86efac,
    letterSpacing: 0.6,
    anchorX: 0,
  });
  const brainTitleLabel = createLabel('CUBE BRAIN', {
    fontSize: 10,
  });
  const brainRedLabel = createLabel('50% RED', {
    fill: 0xfca5a5,
    letterSpacing: 0.6,
    anchorX: 1,
  });

  brainMeterContainer.addChild(
    brainBarGraphics,
    brainGreenLabel,
    brainTitleLabel,
    brainRedLabel,
  );

  stageRoot.addChild(
    groundGraphics,
    shadowGraphics,
    pulseRingGraphics,
    boxGraphics,
    beatIndicatorContainer,
    brainMeterContainer,
  );
  app.stage.addChild(stageRoot);

  let renderedBoxColor: BoxColor | null = null;
  const drawBox = (color: BoxColor): void => {
    if (renderedBoxColor === color) {
      return;
    }
    renderedBoxColor = color;
    const palette = BOX_COLORS[color];
    boxGraphics
      .clear()
      .roundRect(-BOX_SIZE / 2, -BOX_SIZE, BOX_SIZE, BOX_SIZE, BOX_RADIUS)
      .fill({ color: palette.fill })
      .stroke({ width: 3, color: palette.stroke, alpha: 0.9 });
  };

  let groundY = 0;
  let brainMeterWidth = 260;

  const layoutStage = (width: number, height: number): void => {
    const maxGroundY = Math.max(
      BOX_SIZE + MAX_JUMP_HEIGHT_PX + 12,
      hudBottom.getBoundingClientRect().top - FEEDBACK_BOTTOM_CLEARANCE_PX,
    );
    groundY = Math.round(Math.min(height * 0.55, maxGroundY));
    const centerX = width / 2;

    const lineWidth = Math.min(520, Math.max(240, width * 0.68));
    groundGraphics
      .clear()
      .moveTo(centerX - lineWidth / 2, groundY)
      .lineTo(centerX + lineWidth / 2, groundY)
      .stroke({ width: 3, color: 0x334155 });

    // Subtle center landing marker on the ground line
    groundGraphics
      .roundRect(centerX - 48, groundY - 2, 96, 4, 2)
      .fill({ color: 0x475569 });

    boxGraphics.position.x = centerX;
    shadowGraphics.position.set(centerX, groundY + 4);
    pulseRingGraphics.position.x = centerX;

    const beatIndicatorY = groundY + BEAT_INDICATOR_OFFSET_Y;
    beatIndicatorContainer.position.set(centerX, beatIndicatorY);

    brainMeterWidth = Math.round(Math.min(300, Math.max(256, width - 48)));
    const brainMeterY = beatIndicatorY + BRAIN_METER_OFFSET_BELOW_BEAT_Y;
    brainMeterContainer.position.set(centerX, brainMeterY);
    brainGreenLabel.position.set(-brainMeterWidth / 2, -12);
    brainTitleLabel.position.set(0, -12);
    brainRedLabel.position.set(brainMeterWidth / 2, -12);

    feedbackWrap.style.top = `${brainMeterY + FEEDBACK_OFFSET_BELOW_BRAIN_Y}px`;
  };

  drawBox('neutral');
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
  };

  let displayedGreenProb = engine.getBrainState().greenProbability;
  let bpmFlashTimeout: number | null = null;
  let diedAtPerfMs = 0;
  let lastTelemetryRenderMs = 0;

  const triggerHitPulse = (color: number): void => {
    hitPulse.active = true;
    hitPulse.elapsed = 0;
    hitPulse.color = color;
  };

  const triggerBrainPulse = (kind: BrainPulseKind, intensity = 1): void => {
    brainPulse.active = true;
    brainPulse.elapsed = 0;
    brainPulse.kind = kind;
    brainPulse.intensity = intensity;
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
    greenProb: number,
    pulseStrength: number,
    pulseKind: BrainPulseKind,
  ): void => {
    const halfW = brainMeterWidth / 2;
    const barY = 6;
    const greenWidth = brainMeterWidth * greenProb;
    const splitX = -halfW + greenWidth;

    brainBarGraphics.clear();

    // Base track (red right half fills full rounded bar underneath)
    brainBarGraphics
      .roundRect(
        -halfW,
        barY - BRAIN_METER_HEIGHT / 2,
        brainMeterWidth,
        BRAIN_METER_HEIGHT,
        BRAIN_METER_RADIUS,
      )
      .fill({ color: BOX_COLORS.red.fill, alpha: 0.85 });

    // Green left segment with rounded left corners and flat inner edge at splitX
    brainBarGraphics
      .roundRect(
        -halfW,
        barY - BRAIN_METER_HEIGHT / 2,
        BRAIN_METER_RADIUS * 2,
        BRAIN_METER_HEIGHT,
        BRAIN_METER_RADIUS,
      )
      .rect(
        -halfW + BRAIN_METER_RADIUS,
        barY - BRAIN_METER_HEIGHT / 2,
        greenWidth - BRAIN_METER_RADIUS,
        BRAIN_METER_HEIGHT,
      )
      .fill({ color: BOX_COLORS.green.fill, alpha: 0.9 });

    // Track outline (pulses in the reinforced color or warn tone on missed green)
    const strokeColor =
      pulseStrength > 0 ? BRAIN_PULSE_COLORS[pulseKind] : 0x475569;
    const strokeWidth = 1.5 + pulseStrength * 1.5;
    brainBarGraphics
      .roundRect(
        -halfW,
        barY - BRAIN_METER_HEIGHT / 2,
        brainMeterWidth,
        BRAIN_METER_HEIGHT,
        BRAIN_METER_RADIUS,
      )
      .stroke({ width: strokeWidth, color: strokeColor, alpha: 0.9 });

    // Center 50/50 neutral tick mark
    brainBarGraphics
      .moveTo(0, barY - BRAIN_METER_HEIGHT / 2 - 2)
      .lineTo(0, barY + BRAIN_METER_HEIGHT / 2 + 2)
      .stroke({ width: 1.5, color: 0x94a3b8, alpha: 0.65 });

    // Learned tendency marker pill at the green/red split point
    brainBarGraphics
      .roundRect(
        splitX - 2.5,
        barY - BRAIN_METER_HEIGHT / 2 - 3,
        5,
        BRAIN_METER_HEIGHT + 6,
        2.5,
      )
      .fill({ color: 0xf8fafc });

    const greenPct = Math.round(greenProb * 100);
    const redPct = 100 - greenPct;
    brainGreenLabel.text = `GREEN ${greenPct}%`;
    brainRedLabel.text = `${redPct}% RED`;

    const pulseScale = 1 + pulseStrength * 0.16;
    brainGreenLabel.scale.set(pulseKind === 'green' ? pulseScale : 1);
    brainRedLabel.scale.set(pulseKind === 'red' ? pulseScale : 1);
  };

  renderBrainMeter(displayedGreenProb, 0, 'green');

  const updateControlsUi = (running: boolean): void => {
    toggleBtn.textContent = running ? 'Stop' : 'Start';
    toggleBtn.classList.toggle('is-running', running);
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

    const isDanger = streak.normalized <= 0.25;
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
    void audio.start((startTimeSec) => {
      engine.start(startTimeSec);
      scoreValue.textContent = String(engine.getScore());
      updateBpmReadout(engine.getBpm());
      updateStreakUi(engine.getStreakState());
      updateControlsUi(true);
      telemetryPanel.render();
      setFeedback(
        'Listen to the beat — hit Space on GREEN landings!',
        'neutral',
      );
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
      const updated = engine.updateTuning(partial, audio.getCurrentTime());
      updateBpmReadout(engine.getBpm());
      updateRampTag(updated);
      updateStreakUi(engine.getStreakState());
      if (engine.getStatus() === 'dead' && gameOverOverlay.hidden) {
        showGameOver(engine.getRunStats(audio.getCurrentTime()));
      } else if (telemetryPanel.isOpen()) {
        telemetryPanel.render();
      }
      return updated;
    },
    onReset: () => {
      const updated = engine.resetTuning(audio.getCurrentTime());
      updateBpmReadout(engine.getBpm());
      updateRampTag(updated);
      updateStreakUi(engine.getStreakState());
      if (telemetryPanel.isOpen()) {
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
  updateStreakUi(engine.getStreakState());

  // Start / Stop button (creates/resumes AudioContext inside user gesture)
  toggleBtn.addEventListener('click', () => {
    toggleBtn.blur();
    if (engine.isRunning()) {
      audio.stop();
      engine.stop();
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

  // Reset Brain button (returns cube tendency to neutral 50/50)
  resetBrainBtn.addEventListener('click', () => {
    resetBrainBtn.blur();
    engine.resetBrain();
    if (telemetryPanel.isOpen()) {
      telemetryPanel.render();
    }
    setFeedback('Brain reset — back to 50% Green / 50% Red', 'neutral');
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
      (event.code === 'Space' || event.code === 'KeyR')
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
      triggerBrainPulse('green');
      triggerHitPulse(BOX_COLORS.green.fill);
    } else if (result.outcome === 'wrong-color') {
      triggerBrainPulse('red');
      triggerHitPulse(BOX_COLORS.red.fill);
    } else if (
      result.outcome === 'too-early' ||
      result.outcome === 'too-late'
    ) {
      triggerHitPulse(0xf59e0b);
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

    drawBox(state.boxColor);

    const jumpOffsetPx = state.jumpHeight * MAX_JUMP_HEIGHT_PX;
    boxGraphics.position.y = groundY - jumpOffsetPx;

    // Ground shadow scales inversely with jump height
    const shadowScale = 1 - state.jumpHeight * 0.48;
    const shadowAlpha = 0.35 * (1 - state.jumpHeight * 0.55);
    shadowGraphics
      .clear()
      .ellipse(0, 0, BOX_SIZE * 0.46 * shadowScale, 8 * shadowScale)
      .fill({ color: 0x020617, alpha: shadowAlpha });

    // Two-beat visual metronome indicator (JUMP / LAND)
    const jumpRadius = state.isJumpBeat ? 9 + state.beatPulse * 4 : 7;
    const landRadius = state.isLandingBeat ? 9 + state.beatPulse * 4 : 7;

    const jumpFill = state.isJumpBeat
      ? BOX_COLORS[state.boxColor].fill
      : 0x334155;
    const landFill = state.isLandingBeat
      ? BOX_COLORS[state.boxColor].fill
      : 0x334155;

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
        pulseRingGraphics.position.y = boxGraphics.position.y - BOX_SIZE / 2;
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
    if (tick.missedGreenBeat !== null) {
      const greenPct = formatPercent(engine.getBrainState().greenProbability);
      const penalty = engine.getTuning().missedGreenPenalty;
      const penaltyText = penalty > 0 ? ` · Streak -${penalty}` : '';
      setFeedback(
        `MISSED! Green box landed${penaltyText} · GREEN ${greenPct}`,
        'miss',
      );
      triggerBrainPulse('warn', 0.65);
      updateStreakUi(tick.streak);
    } else if (tick.avoidedRedBeat !== null && tick.avoidedRedDelta > 0) {
      updateStreakUi(tick.streak);
      setFeedback(`Nice avoid! Streak +${tick.avoidedRedDelta}`, 'hit');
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
        tick.bpmChanged ||
        nowPerfMs - lastTelemetryRenderMs >= TELEMETRY_REFRESH_INTERVAL_MS
      ) {
        telemetryPanel.render();
        lastTelemetryRenderMs = nowPerfMs;
      }
    }

    // Smoothly animate cube brain tendency meter and reinforcement/miss pulse
    const targetGreenProb = engine.getBrainState().greenProbability;
    const lerpFactor = Math.min(1, (ticker.deltaMS / 1000) * 14);
    displayedGreenProb += (targetGreenProb - displayedGreenProb) * lerpFactor;
    if (Math.abs(targetGreenProb - displayedGreenProb) < 0.0005) {
      displayedGreenProb = targetGreenProb;
    }

    let brainPulseStrength = 0;
    if (brainPulse.active) {
      brainPulse.elapsed += ticker.deltaMS / 1000;
      const t = brainPulse.elapsed / brainPulse.duration;
      if (t >= 1) {
        brainPulse.active = false;
      } else {
        brainPulseStrength = (1 - t) * brainPulse.intensity;
      }
    }
    renderBrainMeter(displayedGreenProb, brainPulseStrength, brainPulse.kind);
  });
}

void bootstrap();
