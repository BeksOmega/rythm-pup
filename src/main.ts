import './styles.css';
import { RhythmAudioEngine } from './audio/rhythmAudio';
import { RunnerScene } from './game/runnerScene';
import {
  applyJudgment,
  beatToTime,
  createBeatChart,
  createInitialScoreState,
  DEFAULT_HIT_WINDOWS,
  findCandidateNote,
  findExpiredNotes,
  getEffectiveTime,
  judgeTiming,
  timeToBeat,
  type BeatNote,
  type ScoreState,
} from './rhythm';

const BPM = 120;
const LEAD_IN_BEATS = 4;
const TOTAL_BEATS = 64;
const OFFSET_STORAGE_KEY = 'rythm-pup:audio-offset-ms';
const MIN_OFFSET_MS = -150;
const MAX_OFFSET_MS = 150;

type GamePhase = 'ready' | 'playing' | 'finished';

function loadSavedOffsetMs(): number {
  try {
    const raw = window.localStorage.getItem(OFFSET_STORAGE_KEY);
    if (raw === null) return 0;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(MIN_OFFSET_MS, Math.min(MAX_OFFSET_MS, parsed));
  } catch {
    return 0;
  }
}

function saveOffsetMs(offsetMs: number): void {
  try {
    window.localStorage.setItem(OFFSET_STORAGE_KEY, String(offsetMs));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function getElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

async function bootstrap(): Promise<void> {
  const stageContainer = getElement<HTMLDivElement>('stage-container');
  const scoreEl = getElement<HTMLSpanElement>('score-value');
  const comboEl = getElement<HTMLSpanElement>('combo-value');
  const beatEl = getElement<HTMLSpanElement>('beat-value');
  const offsetSlider = getElement<HTMLInputElement>('offset-slider');
  const offsetValueEl = getElement<HTMLSpanElement>('offset-value');
  const offsetMinusBtn = getElement<HTMLButtonElement>('offset-minus');
  const offsetPlusBtn = getElement<HTMLButtonElement>('offset-plus');
  const restartBtn = getElement<HTMLButtonElement>('restart-btn');
  const overlayEl = getElement<HTMLDivElement>('overlay');
  const overlayTitleEl = getElement<HTMLHeadingElement>('overlay-title');
  const overlaySubtitleEl = getElement<HTMLParagraphElement>('overlay-subtitle');
  const summaryGridEl = getElement<HTMLDivElement>('summary-grid');
  const summaryScoreEl = getElement<HTMLSpanElement>('summary-score');
  const summaryMaxComboEl = getElement<HTMLSpanElement>('summary-max-combo');
  const summaryBreakdownEl = getElement<HTMLSpanElement>('summary-breakdown');
  const startBtn = getElement<HTMLButtonElement>('start-btn');

  const audio = new RhythmAudioEngine();
  const scene = new RunnerScene();
  await scene.mount(stageContainer);

  let phase: GamePhase = 'ready';
  let audioOffsetMs = loadSavedOffsetMs();
  let songStartTimeSec = 0;
  let notes: BeatNote[] = createBeatChart(BPM, TOTAL_BEATS, LEAD_IN_BEATS);
  let scoreState: ScoreState = createInitialScoreState();
  const songEndTimeSec = beatToTime(TOTAL_BEATS + 1, BPM, 0);

  function updateOffsetUI(): void {
    offsetSlider.value = String(audioOffsetMs);
    offsetValueEl.textContent = `${audioOffsetMs > 0 ? '+' : ''}${audioOffsetMs} ms`;
  }

  function setAudioOffsetMs(nextOffset: number): void {
    audioOffsetMs = Math.max(
      MIN_OFFSET_MS,
      Math.min(MAX_OFFSET_MS, Math.round(nextOffset)),
    );
    saveOffsetMs(audioOffsetMs);
    updateOffsetUI();
  }

  function updateHud(effectiveSongTimeSec: number): void {
    scoreEl.textContent = String(scoreState.score);
    comboEl.textContent = `${scoreState.combo}x`;

    const currentBeat = Math.max(
      0,
      Math.min(TOTAL_BEATS, Math.floor(timeToBeat(effectiveSongTimeSec, BPM, 0))),
    );
    beatEl.textContent = `${currentBeat} / ${TOTAL_BEATS}`;
  }

  function showOverlay(mode: 'ready' | 'finished'): void {
    overlayEl.classList.remove('hidden');
    if (mode === 'finished') {
      overlayTitleEl.textContent = 'Run Complete!';
      overlaySubtitleEl.textContent =
        'Adjust your audio offset if notes felt early or late, then try another run.';
      summaryGridEl.classList.remove('hidden');
      summaryScoreEl.textContent = String(scoreState.score);
      summaryMaxComboEl.textContent = `${scoreState.maxCombo}x`;
      summaryBreakdownEl.textContent = `${scoreState.counts.Perfect} / ${scoreState.counts.Good} / ${scoreState.counts.Miss}`;
      startBtn.textContent = 'Tap to Restart';
    } else {
      overlayTitleEl.textContent = 'Rythm Pup';
      overlaySubtitleEl.innerHTML =
        'Tap anywhere or press <kbd>Space</kbd> as each obstacle reaches the cyan hit zone.';
      summaryGridEl.classList.add('hidden');
      startBtn.textContent = 'Tap to Start';
    }
  }

  async function startRun(): Promise<void> {
    await audio.unlock();
    scene.resetVisuals();
    notes = createBeatChart(BPM, TOTAL_BEATS, LEAD_IN_BEATS);
    scoreState = createInitialScoreState();
    songStartTimeSec = audio.start(BPM, TOTAL_BEATS);
    phase = 'playing';
    overlayEl.classList.add('hidden');
    updateHud(0);
  }

  function handleGameplayAction(): void {
    if (phase !== 'playing') {
      return;
    }

    const effectiveTime = getEffectiveTime(
      audio.currentTime,
      songStartTimeSec,
      audioOffsetMs,
    );
    const candidate = findCandidateNote(
      notes,
      effectiveTime,
      DEFAULT_HIT_WINDOWS,
    );

    if (!candidate) {
      // Allow responsive jump animation even between beats without penalizing
      scene.triggerJump(null, null);
      return;
    }

    const judgment = judgeTiming(candidate.deltaMs, DEFAULT_HIT_WINDOWS);
    if (!judgment) {
      scene.triggerJump(null, null);
      return;
    }

    candidate.note.judged = true;
    candidate.note.judgment = judgment;
    scoreState = applyJudgment(scoreState, judgment, candidate.deltaMs);
    audio.playJudgmentSfx(judgment);
    scene.triggerJump(judgment, candidate.deltaMs);
    updateHud(effectiveTime);
  }

  // Calibration controls
  updateOffsetUI();
  offsetSlider.addEventListener('input', () => {
    setAudioOffsetMs(Number.parseInt(offsetSlider.value, 10));
  });
  offsetMinusBtn.addEventListener('click', () => {
    setAudioOffsetMs(audioOffsetMs - 5);
  });
  offsetPlusBtn.addEventListener('click', () => {
    setAudioOffsetMs(audioOffsetMs + 5);
  });
  restartBtn.addEventListener('click', () => {
    void startRun();
  });

  // Start / restart overlay interactions
  startBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    void startRun();
  });
  overlayEl.addEventListener('pointerdown', (event) => {
    if (event.target === overlayEl) {
      event.stopPropagation();
      void startRun();
    }
  });

  // Primary gameplay input: pointerdown (mouse + mobile touch) & Space key
  stageContainer.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    handleGameplayAction();
  });

  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat) {
      return;
    }
    // Avoid hijacking Space when user is actively focused on a slider/button
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'BUTTON') {
      return;
    }
    event.preventDefault();
    if (phase === 'playing') {
      handleGameplayAction();
    } else {
      void startRun();
    }
  });

  // Main render & judgment loop driven by AudioContext.currentTime
  function frame(): void {
    let effectiveTime = 0;

    if (phase === 'playing') {
      effectiveTime = getEffectiveTime(
        audio.currentTime,
        songStartTimeSec,
        audioOffsetMs,
      );

      const expired = findExpiredNotes(
        notes,
        effectiveTime,
        DEFAULT_HIT_WINDOWS,
      );
      for (const note of expired) {
        note.judged = true;
        note.judgment = 'Miss';
        scoreState = applyJudgment(scoreState, 'Miss', null);
        scene.triggerJudgmentFeedback('Miss', null);
      }

      updateHud(effectiveTime);

      if (effectiveTime >= songEndTimeSec) {
        audio.stop();
        phase = 'finished';
        showOverlay('finished');
      }
    }

    scene.render({
      bpm: BPM,
      totalBeats: TOTAL_BEATS,
      effectiveSongTimeSec: effectiveTime,
      isPlaying: phase === 'playing',
      notes,
    });

    window.requestAnimationFrame(frame);
  }

  showOverlay('ready');
  updateHud(0);
  window.requestAnimationFrame(frame);
}

void bootstrap();
