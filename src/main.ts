import './styles.css';
import { Application, Container, Graphics, Text } from 'pixi.js';
import { MetronomeAudio } from './audio/metronome';
import { DEFAULT_BPM } from './rhythm/beatClock';
import {
  type BoxColor,
  type JudgmentResult,
  RhythmGameEngine,
} from './rhythm/gameEngine';

const FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

const BOX_SIZE = 88;
const BOX_RADIUS = 14;
const MAX_JUMP_HEIGHT_PX = 135;
const BEAT_INDICATOR_OFFSET_Y = 42;
const FEEDBACK_OFFSET_BELOW_BEAT_Y = 44;
const FEEDBACK_BOTTOM_CLEARANCE_PX = 148;

const BOX_COLORS: Record<BoxColor, { fill: number; stroke: number }> = {
  neutral: { fill: 0x64748b, stroke: 0x94a3b8 },
  green: { fill: 0x22c55e, stroke: 0x86efac },
  red: { fill: 0xef4444, stroke: 0xfca5a5 },
};

type FeedbackTone = 'neutral' | 'hit' | 'miss' | 'warn';

interface HitPulse {
  active: boolean;
  elapsed: number;
  duration: number;
  color: number;
}

function formatOffsetMs(offsetMs: number): string {
  const rounded = Math.round(offsetMs);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded} ms`;
}

function formatJudgment(result: JudgmentResult): {
  text: string;
  tone: FeedbackTone;
} {
  const offset = formatOffsetMs(result.offsetMs);
  switch (result.outcome) {
    case 'hit':
      return { text: `HIT! +1 (${offset})`, tone: 'hit' };
    case 'wrong-color':
      return { text: `WRONG COLOR — Red (${offset})`, tone: 'miss' };
    case 'too-early':
      return { text: `TOO EARLY (${offset})`, tone: 'warn' };
    case 'too-late':
      return { text: `TOO LATE (${offset})`, tone: 'warn' };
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
  const bpmSlider = getRequiredElement<HTMLInputElement>('bpm-slider');
  const bpmValue = getRequiredElement<HTMLSpanElement>('bpm-value');
  const scoreValue = getRequiredElement<HTMLSpanElement>('score-value');
  const feedbackWrap = getRequiredElement<HTMLDivElement>('feedback-wrap');
  const feedbackBadge = getRequiredElement<HTMLDivElement>('feedback-badge');
  const hudBottom = getRequiredElement<HTMLElement>('hud-bottom');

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

  const createBeatLabel = (text: string, x: number): Text => {
    const label = new Text({
      text,
      style: {
        fontFamily: FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
        fill: 0x94a3b8,
        letterSpacing: 1.2,
      },
    });
    label.anchor.set(0.5);
    label.position.set(x, 22);
    return label;
  };
  const jumpLabel = createBeatLabel('JUMP', -46);
  const landLabel = createBeatLabel('LAND', 46);

  beatIndicatorContainer.addChild(jumpDot, landDot, jumpLabel, landLabel);
  stageRoot.addChild(
    groundGraphics,
    shadowGraphics,
    pulseRingGraphics,
    boxGraphics,
    beatIndicatorContainer,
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
    feedbackWrap.style.top = `${beatIndicatorY + FEEDBACK_OFFSET_BELOW_BEAT_Y}px`;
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

  const triggerHitPulse = (color: number): void => {
    hitPulse.active = true;
    hitPulse.elapsed = 0;
    hitPulse.color = color;
  };

  const updateControlsUi = (running: boolean): void => {
    toggleBtn.textContent = running ? 'Stop' : 'Start';
    toggleBtn.classList.toggle('is-running', running);
  };

  const updateBpmReadout = (bpm: number): void => {
    bpmValue.textContent = `${Math.round(bpm)} BPM`;
  };

  bpmSlider.value = String(engine.getBpm());
  updateBpmReadout(engine.getBpm());

  // Start / Stop button (creates/resumes AudioContext inside user gesture)
  toggleBtn.addEventListener('click', () => {
    toggleBtn.blur();
    if (engine.isRunning()) {
      audio.stop();
      engine.stop();
      updateControlsUi(false);
      setFeedback('Stopped — Press Start to play again', 'neutral');
      return;
    }

    void audio.start((startTimeSec) => {
      engine.start(startTimeSec);
      scoreValue.textContent = String(engine.getScore());
      updateControlsUi(true);
      setFeedback(
        'Listen to the beat — hit Space on GREEN landings!',
        'neutral',
      );
    });
  });

  // Live BPM slider
  bpmSlider.addEventListener('input', () => {
    const requestedBpm = Number(bpmSlider.value);
    const appliedBpm = engine.setBpm(requestedBpm, audio.getCurrentTime());
    updateBpmReadout(appliedBpm);
  });

  // Spacebar input handler
  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.code !== 'Space' || !engine.isRunning()) {
      return;
    }

    event.preventDefault();
    if (event.repeat) {
      return;
    }

    const result = engine.judgePress(audio.getCurrentTime());
    scoreValue.textContent = String(result.score);

    const feedback = formatJudgment(result);
    setFeedback(feedback.text, feedback.tone);

    if (result.outcome === 'hit') {
      triggerHitPulse(BOX_COLORS.green.fill);
    } else if (result.outcome === 'wrong-color') {
      triggerHitPulse(BOX_COLORS.red.fill);
    } else if (
      result.outcome === 'too-early' ||
      result.outcome === 'too-late'
    ) {
      triggerHitPulse(0xf59e0b);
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

    // Detect missed green landings once their +120 ms window has elapsed
    const missedBeat = engine.consumeMissedGreenBeat(nowSec);
    if (missedBeat !== null) {
      setFeedback('MISSED! Green box landed', 'miss');
    }
  });
}

void bootstrap();
