import { Application, Container, Graphics, Text } from 'pixi.js';
import {
  beatToTime,
  computeNoteX,
  type BeatNote,
  type Judgment,
} from '../rhythm';

const COLORS = {
  bg: 0x131722,
  trackTop: 0x1d2333,
  trackFill: 0x252c40,
  trackLine: 0x4b5575,
  beatTick: 0x3b4461,
  beatTickMajor: 0x627099,
  hitZone: 0x38bdf8,
  runnerBody: 0xe2e8f0,
  runnerEar: 0x94a3b8,
  runnerEye: 0x0f172a,
  noteDefault: 0xf8fafc,
  noteAccent: 0x38bdf8,
  perfect: 0x34d399,
  good: 0xfbbf24,
  miss: 0xf87171,
} as const;

const JUMP_DURATION_SEC = 0.28;
const FEEDBACK_DURATION_SEC = 0.55;

export interface SceneRenderState {
  readonly bpm: number;
  readonly totalBeats: number;
  readonly effectiveSongTimeSec: number;
  readonly isPlaying: boolean;
  readonly notes: readonly BeatNote[];
}

interface NoteVisual {
  readonly container: Container;
  readonly box: Graphics;
  lastJudgedState: Judgment | 'pending';
}

/**
 * PixiJS v8 grey-box 2D rhythm runner renderer.
 * Draws the responsive ground track, beat-grid ticks, hit zone, grey-box
 * runner pup, and scrolling beat-synced obstacles.
 */
export class RunnerScene {
  private readonly app = new Application();
  private readonly worldLayer = new Container();
  private readonly trackGraphics = new Graphics();
  private readonly beatTicksGraphics = new Graphics();
  private readonly hitZoneGraphics = new Graphics();
  private readonly notesLayer = new Container();
  private readonly runnerContainer = new Container();
  private readonly runnerGraphics = new Graphics();
  private readonly hitRingGraphics = new Graphics();
  private readonly feedbackText: Text;

  private readonly noteVisuals = new Map<number, NoteVisual>();
  private resizeObserver: ResizeObserver | null = null;

  private width = 800;
  private height = 450;
  private groundY = 320;
  private hitZoneX = 180;
  private scrollSpeedPxPerSec = 420;

  // Runner animation state
  private jumpTimerSec = 0;
  private hitRingTimerSec = 0;
  private hitRingColor: number = COLORS.hitZone;
  private feedbackTimerSec = 0;
  private lastTickTimeMs = performance.now();

  constructor() {
    this.feedbackText = new Text({
      text: '',
      style: {
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 24,
        fontWeight: '800',
        fill: COLORS.perfect,
        align: 'center',
      },
    });
    this.feedbackText.anchor.set(0.5);
    this.feedbackText.alpha = 0;
  }

  async mount(container: HTMLElement): Promise<HTMLCanvasElement> {
    await this.app.init({
      resizeTo: container,
      backgroundColor: COLORS.bg,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });

    container.appendChild(this.app.canvas);

    this.worldLayer.addChild(
      this.trackGraphics,
      this.beatTicksGraphics,
      this.hitZoneGraphics,
      this.notesLayer,
      this.hitRingGraphics,
      this.runnerContainer,
      this.feedbackText,
    );
    this.runnerContainer.addChild(this.runnerGraphics);
    this.app.stage.addChild(this.worldLayer);

    this.drawRunner();
    this.updateLayout();

    this.resizeObserver = new ResizeObserver(() => {
      this.app.resize();
      this.updateLayout();
    });
    this.resizeObserver.observe(container);

    return this.app.canvas;
  }

  /**
   * Triggers a jump arc on the grey-box runner and optional hit-zone feedback.
   */
  triggerJump(judgment?: Judgment | null, deltaMs?: number | null): void {
    this.jumpTimerSec = JUMP_DURATION_SEC;
    if (judgment) {
      this.triggerJudgmentFeedback(judgment, deltaMs ?? null);
    } else {
      this.hitRingColor = COLORS.hitZone;
      this.hitRingTimerSec = 0.22;
    }
  }

  triggerJudgmentFeedback(judgment: Judgment, deltaMs: number | null): void {
    const color =
      judgment === 'Perfect'
        ? COLORS.perfect
        : judgment === 'Good'
          ? COLORS.good
          : COLORS.miss;

    this.hitRingColor = color;
    this.hitRingTimerSec = 0.28;

    const deltaLabel =
      deltaMs !== null
        ? ` (${deltaMs >= 0 ? '+' : ''}${Math.round(deltaMs)}ms)`
        : '';
    this.feedbackText.text = `${judgment.toUpperCase()}${deltaLabel}`;
    this.feedbackText.style.fill = color;
    this.feedbackText.alpha = 1;
    this.feedbackTimerSec = FEEDBACK_DURATION_SEC;
  }

  resetVisuals(): void {
    for (const visual of this.noteVisuals.values()) {
      visual.container.destroy({ children: true });
    }
    this.noteVisuals.clear();
    this.jumpTimerSec = 0;
    this.hitRingTimerSec = 0;
    this.feedbackTimerSec = 0;
    this.feedbackText.alpha = 0;
  }

  render(state: SceneRenderState): void {
    const nowMs = performance.now();
    const dtSec = Math.min((nowMs - this.lastTickTimeMs) / 1000, 0.05);
    this.lastTickTimeMs = nowMs;

    this.drawBeatTicks(state);
    this.syncNotes(state);
    this.updateRunner(state, dtSec);
    this.updateHitRing(dtSec);
    this.updateFeedbackText(dtSec);
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.resetVisuals();
    this.app.destroy(true, { children: true });
  }

  private updateLayout(): void {
    this.width = Math.max(this.app.screen.width, 320);
    this.height = Math.max(this.app.screen.height, 320);

    // Keep track comfortably framed below HUD on both desktop and mobile portrait
    this.groundY = Math.round(this.height * 0.68);
    this.hitZoneX = Math.round(Math.max(88, Math.min(this.width * 0.24, 240)));
    // Scale scroll speed gently with viewport width so mobile still has ~1.3s sight-read
    const visibleLeadPx = this.width - this.hitZoneX;
    this.scrollSpeedPxPerSec = Math.max(260, Math.min(visibleLeadPx / 1.45, 520));

    this.drawTrack();
    this.drawHitZone();
    this.runnerContainer.x = this.hitZoneX;
    this.runnerContainer.y = this.groundY;
    this.feedbackText.style.fontSize = this.width < 520 ? 20 : 24;
    this.feedbackText.x = Math.max(124, this.hitZoneX + 12);
    this.feedbackText.y = this.groundY - 120;
  }

  private drawTrack(): void {
    const g = this.trackGraphics;
    g.clear();

    // Subtle horizon lane backdrop
    g.rect(0, this.groundY - 96, this.width, 96).fill({
      color: COLORS.trackTop,
      alpha: 0.42,
    });

    // Solid ground strip
    g.rect(0, this.groundY, this.width, this.height - this.groundY).fill(
      COLORS.trackFill,
    );

    // Crisp ground top rail
    g.rect(0, this.groundY - 2, this.width, 4).fill(COLORS.trackLine);
  }

  private drawHitZone(): void {
    const g = this.hitZoneGraphics;
    g.clear();

    // Vertical guide beam
    g.rect(this.hitZoneX - 2, this.groundY - 108, 4, 112).fill({
      color: COLORS.hitZone,
      alpha: 0.25,
    });

    // Ground target pad
    g.roundRect(this.hitZoneX - 26, this.groundY - 8, 52, 16, 8)
      .fill({ color: COLORS.hitZone, alpha: 0.22 })
      .stroke({ width: 2, color: COLORS.hitZone, alpha: 0.9 });
  }

  private drawRunner(): void {
    const g = this.runnerGraphics;
    g.clear();

    // Grey-box "Pup" silhouette (anchored with feet at y = 0)
    // Legs
    g.roundRect(-16, -12, 8, 12, 3).fill(COLORS.runnerEar);
    g.roundRect(8, -12, 8, 12, 3).fill(COLORS.runnerEar);
    // Tail
    g.roundRect(-28, -34, 10, 6, 3).fill(COLORS.runnerEar);
    // Body
    g.roundRect(-20, -44, 40, 34, 8).fill(COLORS.runnerBody);
    // Floppy ears
    g.roundRect(-14, -56, 10, 14, 4).fill(COLORS.runnerEar);
    g.roundRect(4, -56, 10, 14, 4).fill(COLORS.runnerEar);
    // Eye + nose
    g.circle(10, -32, 3).fill(COLORS.runnerEye);
    g.roundRect(17, -28, 5, 4, 2).fill(COLORS.runnerEye);
  }

  private drawBeatTicks(state: SceneRenderState): void {
    const g = this.beatTicksGraphics;
    g.clear();

    const effectiveTime = state.isPlaying ? state.effectiveSongTimeSec : 0;
    for (let beat = 0; beat <= state.totalBeats; beat += 1) {
      const beatTimeSec = beatToTime(beat, state.bpm, 0);
      const x = computeNoteX(
        beatTimeSec,
        effectiveTime,
        this.hitZoneX,
        this.scrollSpeedPxPerSec,
      );

      if (x < -40 || x > this.width + 40) {
        continue;
      }

      const isDownbeat = beat % 4 === 0;
      g.rect(x - 1, this.groundY + 6, 2, isDownbeat ? 26 : 14).fill({
        color: isDownbeat ? COLORS.beatTickMajor : COLORS.beatTick,
        alpha: isDownbeat ? 0.9 : 0.65,
      });
    }
  }

  private syncNotes(state: SceneRenderState): void {
    const effectiveTime = state.isPlaying ? state.effectiveSongTimeSec : 0;

    for (const note of state.notes) {
      const x = computeNoteX(
        note.hitTime,
        effectiveTime,
        this.hitZoneX,
        this.scrollSpeedPxPerSec,
      );

      const isVisible = x >= -80 && x <= this.width + 80;
      let visual = this.noteVisuals.get(note.id);

      if (!isVisible) {
        if (visual) {
          visual.container.visible = false;
        }
        continue;
      }

      if (!visual) {
        const container = new Container();
        const box = new Graphics();
        container.addChild(box);
        this.notesLayer.addChild(container);
        visual = { container, box, lastJudgedState: 'pending' };
        this.noteVisuals.set(note.id, visual);
        this.redrawNoteBox(visual.box, 'pending');
      }

      const desiredState: Judgment | 'pending' = note.judged
        ? (note.judgment ?? 'Miss')
        : 'pending';
      if (visual.lastJudgedState !== desiredState) {
        this.redrawNoteBox(visual.box, desiredState);
        visual.lastJudgedState = desiredState;
      }

      visual.container.visible = true;
      visual.container.x = x;
      visual.container.y = this.groundY;

      if (desiredState === 'Perfect' || desiredState === 'Good') {
        visual.container.alpha = 0.25;
        visual.container.scale.set(1.15, 0.7);
      } else if (desiredState === 'Miss') {
        visual.container.alpha = 0.45;
        visual.container.scale.set(1, 1);
      } else {
        visual.container.alpha = 1;
        visual.container.scale.set(1, 1);
      }
    }
  }

  private redrawNoteBox(g: Graphics, state: Judgment | 'pending'): void {
    g.clear();
    const fill =
      state === 'Perfect'
        ? COLORS.perfect
        : state === 'Good'
          ? COLORS.good
          : state === 'Miss'
            ? COLORS.miss
            : COLORS.noteDefault;

    const stroke = state === 'pending' ? COLORS.noteAccent : fill;
    g.roundRect(-14, -40, 28, 40, 6)
      .fill(fill)
      .stroke({ width: 2.5, color: stroke });

    // Inner grey-box chevron stripe
    g.rect(-6, -30, 12, 6).fill({ color: COLORS.bg, alpha: 0.45 });
  }

  private updateRunner(state: SceneRenderState, dtSec: number): void {
    let jumpOffsetY = 0;
    let scaleX = 1;
    let scaleY = 1;

    if (this.jumpTimerSec > 0) {
      this.jumpTimerSec = Math.max(0, this.jumpTimerSec - dtSec);
      const progress = 1 - this.jumpTimerSec / JUMP_DURATION_SEC;
      // Parabolic jump arc peaking at 76px
      jumpOffsetY = Math.sin(progress * Math.PI) * 76;
      scaleX = 0.92 + Math.abs(progress - 0.5) * 0.2;
      scaleY = 1.12 - Math.abs(progress - 0.5) * 0.2;
    } else if (state.isPlaying) {
      // Subtle beat-synced run bob
      const beatPhase =
        ((state.effectiveSongTimeSec * state.bpm) / 60) % 1;
      const normalizedPhase = beatPhase < 0 ? beatPhase + 1 : beatPhase;
      jumpOffsetY = Math.abs(Math.sin(normalizedPhase * Math.PI)) * 6;
    }

    this.runnerContainer.x = this.hitZoneX;
    this.runnerContainer.y = this.groundY - jumpOffsetY;
    this.runnerContainer.scale.set(scaleX, scaleY);
  }

  private updateHitRing(dtSec: number): void {
    const g = this.hitRingGraphics;
    g.clear();
    if (this.hitRingTimerSec <= 0) {
      return;
    }

    this.hitRingTimerSec = Math.max(0, this.hitRingTimerSec - dtSec);
    const t = 1 - this.hitRingTimerSec / 0.28;
    const radius = 18 + t * 44;
    const alpha = Math.max(0, 1 - t);

    g.circle(this.hitZoneX, this.groundY - 20, radius).stroke({
      width: 3,
      color: this.hitRingColor,
      alpha,
    });
  }

  private updateFeedbackText(dtSec: number): void {
    if (this.feedbackTimerSec <= 0) {
      this.feedbackText.alpha = 0;
      return;
    }

    this.feedbackTimerSec = Math.max(0, this.feedbackTimerSec - dtSec);
    const progress = 1 - this.feedbackTimerSec / FEEDBACK_DURATION_SEC;
    this.feedbackText.y = this.groundY - 110 - progress * 24;
    this.feedbackText.alpha = Math.max(0, 1 - progress * 1.15);
  }
}
