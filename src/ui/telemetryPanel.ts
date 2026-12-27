import {
  BEHAVIOR_LABELS,
  formatLockedTriggerLabel,
  formatNextUnlockLabel,
  PROGRESSION_STEPS,
  TRIGGER_LABELS,
  TRIGGERS,
  type TriggerType,
} from '../rhythm/behaviors';
import type { DeathReason } from '../rhythm/gameEngine';
import type {
  BpmBandStats,
  BrainContextSnapshot,
  CompletedRunRecord,
  TelemetryExportPayload,
  TelemetrySnapshot,
  TriggerTelemetrySnapshot,
} from '../rhythm/telemetry';
import type { GameTuningConfig } from '../rhythm/tuning';
import { getRequiredElement } from './dom';
import { formatSignedMs } from './format';

export interface TelemetryPanelCallbacks {
  getTelemetry: () => TelemetrySnapshot;
  getRunHistory: () => CompletedRunRecord[];
  getExportPayload: () => TelemetryExportPayload;
  onClearHistory: () => void;
  onOpen?: () => void;
}

export interface TelemetryPanelController {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  render: () => void;
}

function formatRate(rate: number | null): string {
  if (rate === null) {
    return '—';
  }
  return `${Math.round(rate * 100)}%`;
}

function formatMs(value: number | null): string {
  if (value === null) {
    return '—';
  }
  return `${Math.round(value)} ms`;
}

function formatSignedNumber(value: number | null, decimals = 1): string {
  if (value === null) {
    return '—';
  }
  const fixed = value.toFixed(decimals);
  return value > 0 ? `+${fixed}` : fixed;
}

function formatBpm(bpm: number | null): string {
  if (bpm === null) {
    return '—';
  }
  return `${Math.round(bpm)} BPM`;
}

function formatDeathCauseShort(reason: DeathReason | null): string {
  switch (reason) {
    case 'missed-green':
      return 'Missed Green';
    case 'wrong-color':
      return 'Hit Red';
    case 'off-beat':
      return 'Off-Beat';
    case 'tuned':
      return 'Tuned Threshold';
    default:
      return '—';
  }
}

function formatTimingBias(meanOffsetMs: number | null): string {
  if (meanOffsetMs === null) {
    return 'No hits yet';
  }
  if (meanOffsetMs <= -8) {
    return 'Trending early';
  }
  if (meanOffsetMs >= 8) {
    return 'Trending late';
  }
  return 'Centered';
}

function formatTuningSummary(tuning: GameTuningConfig): string {
  const ramp = tuning.autoSpeedUpEnabled
    ? `${tuning.startingBpm}→${tuning.maxBpm} (+${tuning.bpmIncreaseAmount}/${tuning.bpmIncreaseInterval}${tuning.bpmIncreaseUnit === 'beats' ? 'b' : 's'})`
    : `${tuning.startingBpm} BPM manual`;
  return `${ramp} · +${tuning.greenHitGain}/+${tuning.redAvoidGain} / -${tuning.missedGreenPenalty}/-${tuning.redHitPenalty}/-${tuning.offBeatPenalty}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy fallback
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function renderBpmBands(
  tbody: HTMLTableSectionElement,
  bands: readonly BpmBandStats[],
): void {
  const fragment = document.createDocumentFragment();
  for (const band of bands) {
    const tr = document.createElement('tr');
    if (band.totalBeats === 0 && band.offBeatPresses === 0) {
      tr.className = 'is-empty-band';
    }

    const labelTd = document.createElement('td');
    labelTd.className = 'tel-band-label';
    labelTd.textContent = band.label;

    const beatsTd = document.createElement('td');
    beatsTd.className = 'tel-num';
    beatsTd.textContent = String(band.totalBeats);

    const greenTd = document.createElement('td');
    greenTd.className = 'tel-num tel-green';
    greenTd.textContent =
      band.totalGreenBeats > 0
        ? `${formatRate(band.greenHitRate)} (${band.greenHits}/${band.totalGreenBeats})`
        : '—';

    const redTd = document.createElement('td');
    redTd.className = 'tel-num tel-red';
    redTd.textContent =
      band.totalRedBeats > 0
        ? `${formatRate(band.redAvoidRate)} (${band.redAvoids}/${band.totalRedBeats})`
        : '—';

    tr.append(labelTd, beatsTd, greenTd, redTd);
    fragment.appendChild(tr);
  }
  tbody.replaceChildren(fragment);
}

function formatUnlockSummary(brainContext: BrainContextSnapshot): string {
  if (!brainContext.progressiveTriggersEnabled) {
    return `All ${brainContext.totalSteps} steps active (Progressive Off)`;
  }
  const stepText = `Step ${brainContext.unlockedStepCount}/${brainContext.totalSteps}`;
  const next = brainContext.nextUnlockStep;
  if (!next) {
    return `${stepText} · All unlocked`;
  }
  const nextLabel = formatNextUnlockLabel(next);
  if (
    brainContext.stepPracticeRequired > 0 &&
    brainContext.stepPracticeCount < brainContext.stepPracticeRequired
  ) {
    const currentStep = PROGRESSION_STEPS[brainContext.unlockedStepCount - 1];
    const practiceTarget =
      currentStep?.kind === 'behavior'
        ? `${BEHAVIOR_LABELS[currentStep.behaviors[0]]} `
        : '';
    return `${stepText} · Practice ${practiceTarget}${brainContext.stepPracticeCount}/${brainContext.stepPracticeRequired} · Next: ${nextLabel}`;
  }
  return `${stepText} · Next: ${nextLabel}`;
}

function renderTriggerBreakdown(
  container: HTMLDivElement,
  triggers: Record<TriggerType, TriggerTelemetrySnapshot>,
  thresholdPct: number,
): void {
  const fragment = document.createDocumentFragment();
  for (const trigger of TRIGGERS) {
    const info = triggers[trigger];
    const greenPct = Math.round(info.greenProbability * 100);
    const redPct = 100 - greenPct;

    const card = document.createElement('div');
    card.className = info.unlocked
      ? 'tel-trigger-card'
      : 'tel-trigger-card is-locked';

    const head = document.createElement('div');
    head.className = 'tel-trigger-head';

    const name = document.createElement('span');
    name.className = 'tel-trigger-name';
    name.textContent = TRIGGER_LABELS[trigger];

    if (info.unlocked) {
      const unlockedBehaviorCount = info.behaviors.filter(
        (b) => b.unlocked,
      ).length;
      const prob = document.createElement('span');
      prob.className = 'tel-trigger-prob';
      prob.textContent = `G ${greenPct}% / R ${redPct}% · ${unlockedBehaviorCount}/${info.behaviors.length} (${info.spawnedCount}x)`;
      head.append(name, prob);
    } else {
      const badge = document.createElement('span');
      badge.className = 'tel-lock-badge';
      badge.textContent = formatLockedTriggerLabel(trigger, thresholdPct);
      head.append(name, badge);
    }

    const bar = document.createElement('div');
    bar.className = info.unlocked ? 'tel-split-bar' : 'tel-split-bar is-locked';
    if (info.unlocked) {
      const fill = document.createElement('div');
      fill.className = 'tel-split-bar-green';
      fill.style.width = `${greenPct}%`;
      bar.appendChild(fill);
    }

    const chips = document.createElement('div');
    chips.className = 'tel-trigger-behaviors';
    for (const entry of info.behaviors) {
      const chip = document.createElement('span');
      if (entry.unlocked) {
        chip.className = `tel-behavior-chip ${entry.color === 'green' ? 'is-green' : 'is-red'}`;
        const pct = Math.round(entry.probability * 100);
        chip.textContent = `${BEHAVIOR_LABELS[entry.behavior]} ${pct}%`;
      } else {
        chip.className = 'tel-behavior-chip is-locked';
        chip.textContent = `${BEHAVIOR_LABELS[entry.behavior]} LOCKED`;
      }
      chips.appendChild(chip);
    }

    card.append(head, bar, chips);
    fragment.appendChild(card);
  }
  container.replaceChildren(fragment);
}

function renderRunHistory(
  listEl: HTMLDivElement,
  countEl: HTMLSpanElement,
  clearBtn: HTMLButtonElement,
  history: readonly CompletedRunRecord[],
): void {
  countEl.textContent = `${history.length} saved`;
  clearBtn.disabled = history.length === 0;

  if (history.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'tel-empty-state';
    empty.textContent =
      'No completed runs yet. Finish a run to compare presets and copy JSON.';
    listEl.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const run of history) {
    const item = document.createElement('article');
    item.className = 'tel-history-item';

    const topRow = document.createElement('div');
    topRow.className = 'tel-history-head';

    const title = document.createElement('span');
    title.className = 'tel-history-title';
    title.textContent = `Run #${run.id} · ${run.beatsSurvived}b (${run.durationSec.toFixed(1)}s)`;

    const cause = document.createElement('span');
    cause.className = 'tel-history-cause';
    cause.textContent = formatDeathCauseShort(run.deathReason);

    topRow.append(title, cause);

    const metricsRow = document.createElement('div');
    metricsRow.className = 'tel-history-metrics';

    const peakSpan = document.createElement('span');
    peakSpan.textContent = `Peak ${Math.round(run.peakBpm)} BPM`;

    const greenSpan = document.createElement('span');
    greenSpan.className = 'tel-green';
    greenSpan.textContent = `G ${formatRate(run.greenHitRate)}`;

    const redSpan = document.createElement('span');
    redSpan.className = 'tel-red';
    redSpan.textContent = `R ${formatRate(run.redAvoidRate)}`;

    const offsetSpan = document.createElement('span');
    offsetSpan.textContent = `Avg ${formatSignedMs(run.meanOffsetMs)}`;

    metricsRow.append(peakSpan, greenSpan, redSpan, offsetSpan);

    const tuningRow = document.createElement('div');
    tuningRow.className = 'tel-history-tuning';
    tuningRow.textContent = formatTuningSummary(run.tuning);

    item.append(topRow, metricsRow, tuningRow);
    fragment.appendChild(item);
  }
  listEl.replaceChildren(fragment);
}

/**
 * Wires up the collapsible left-side Run Telemetry drawer with live metrics,
 * BPM-bucketed breakdown, Cube Brain context, Run History, Copy JSON export,
 * and Spacebar-safe focus management.
 */
export function initTelemetryPanel(
  callbacks: TelemetryPanelCallbacks,
): TelemetryPanelController {
  const panel = getRequiredElement<HTMLElement>('telemetry-panel');
  const toggleBtn = getRequiredElement<HTMLButtonElement>(
    'telemetry-toggle-btn',
  );
  const closeBtn = getRequiredElement<HTMLButtonElement>('telemetry-close-btn');
  const copyJsonBtn = getRequiredElement<HTMLButtonElement>(
    'telemetry-copy-json-btn',
  );
  const clearHistoryBtn = getRequiredElement<HTMLButtonElement>(
    'telemetry-clear-history-btn',
  );

  // KPI strip
  const kpiGreen = getRequiredElement<HTMLSpanElement>('tel-kpi-green');
  const kpiGreenSub = getRequiredElement<HTMLSpanElement>('tel-kpi-green-sub');
  const kpiRed = getRequiredElement<HTMLSpanElement>('tel-kpi-red');
  const kpiRedSub = getRequiredElement<HTMLSpanElement>('tel-kpi-red-sub');
  const kpiOffset = getRequiredElement<HTMLSpanElement>('tel-kpi-offset');
  const kpiOffsetSub =
    getRequiredElement<HTMLSpanElement>('tel-kpi-offset-sub');
  const kpiNetDelta = getRequiredElement<HTMLSpanElement>('tel-kpi-net-delta');
  const kpiNetDeltaSub = getRequiredElement<HTMLSpanElement>(
    'tel-kpi-net-delta-sub',
  );

  // Action breakdown
  const greenDetail = getRequiredElement<HTMLSpanElement>('tel-green-detail');
  const redDetail = getRequiredElement<HTMLSpanElement>('tel-red-detail');
  const offBeatDetail =
    getRequiredElement<HTMLSpanElement>('tel-offbeat-detail');
  const netDeltaDetail = getRequiredElement<HTMLSpanElement>(
    'tel-net-delta-detail',
  );

  // Timing accuracy
  const meanOffsetEl = getRequiredElement<HTMLSpanElement>('tel-mean-offset');
  const stdDevEl = getRequiredElement<HTMLSpanElement>('tel-stddev-offset');
  const p90El = getRequiredElement<HTMLSpanElement>('tel-p90-offset');
  const lastOffsetEl = getRequiredElement<HTMLSpanElement>('tel-last-offset');
  const timingSamplesEl =
    getRequiredElement<HTMLSpanElement>('tel-timing-samples');

  // BPM bands
  const bpmFirstMissEl =
    getRequiredElement<HTMLSpanElement>('tel-bpm-first-miss');
  const bpmDeathEl = getRequiredElement<HTMLSpanElement>('tel-bpm-death');
  const bpmBandsBody =
    getRequiredElement<HTMLTableSectionElement>('tel-bpm-bands-body');

  // Streak & recovery
  const dangerPctEl = getRequiredElement<HTMLSpanElement>('tel-danger-pct');
  const dangerDropsEl = getRequiredElement<HTMLSpanElement>('tel-danger-drops');
  const recoveriesEl = getRequiredElement<HTMLSpanElement>('tel-recoveries');
  const deathCauseEl = getRequiredElement<HTMLSpanElement>('tel-death-cause');

  // Cube brain context
  const brainProbText = getRequiredElement<HTMLSpanElement>(
    'tel-brain-prob-text',
  );
  const brainSpawnText = getRequiredElement<HTMLSpanElement>(
    'tel-brain-spawn-text',
  );
  const brainProbBar = getRequiredElement<HTMLDivElement>('tel-brain-prob-bar');
  const brainSpawnBar = getRequiredElement<HTMLDivElement>(
    'tel-brain-spawn-bar',
  );
  const brainUnlockSummaryEl = getRequiredElement<HTMLSpanElement>(
    'tel-brain-unlock-summary',
  );
  const brainTriggersEl =
    getRequiredElement<HTMLDivElement>('tel-brain-triggers');

  // Run history
  const historyCountEl =
    getRequiredElement<HTMLSpanElement>('tel-history-count');
  const historyListEl = getRequiredElement<HTMLDivElement>('tel-history-list');

  let openState = false;
  let copyFeedbackTimeout: number | null = null;
  let renderedRunId: number | null | undefined;

  const render = (): void => {
    const snapshot = callbacks.getTelemetry();
    const history = callbacks.getRunHistory();
    const { actions, timing, bpmBands, streakDynamics, brainContext } =
      snapshot;

    // KPI summary strip
    kpiGreen.textContent = formatRate(actions.greenHitRate);
    kpiGreenSub.textContent = `${actions.greenHits}/${actions.totalGreenBeats} green`;

    kpiRed.textContent = formatRate(actions.redAvoidRate);
    kpiRedSub.textContent = `${actions.redAvoids}/${actions.totalRedBeats} red`;

    kpiOffset.textContent = formatSignedMs(timing.meanOffsetMs);
    kpiOffsetSub.textContent =
      timing.lastHitOffsetMs !== null
        ? `Last: ${formatSignedMs(timing.lastHitOffsetMs)}`
        : 'No hits yet';

    kpiNetDelta.textContent = formatSignedNumber(
      actions.netStreakDeltaPer10Beats,
      1,
    );
    kpiNetDeltaSub.textContent = `Off-beat ${formatRate(actions.offBeatRate)}`;

    // Action & Mistake Breakdown
    greenDetail.textContent = `${actions.greenHits} hit · ${actions.missedGreens} miss (${formatRate(actions.greenHitRate)})`;
    redDetail.textContent = `${actions.redAvoids} avoid · ${actions.redHits} hit (${formatRate(actions.redAvoidRate)})`;
    offBeatDetail.textContent = `${actions.offBeatPresses} / ${actions.totalPresses} (${formatRate(actions.offBeatRate)})`;
    netDeltaDetail.textContent = `${formatSignedNumber(actions.netStreakDeltaPer10Beats, 1)} / 10b (total ${formatSignedNumber(actions.cumulativeStreakDelta, 0)})`;

    // Timing Accuracy
    meanOffsetEl.textContent = `${formatSignedMs(timing.meanOffsetMs)} (${formatTimingBias(timing.meanOffsetMs)})`;
    stdDevEl.textContent = formatMs(timing.stdDevMs);
    p90El.textContent = formatMs(timing.p90AbsOffsetMs);
    lastOffsetEl.textContent = formatSignedMs(timing.lastHitOffsetMs);
    timingSamplesEl.textContent = String(timing.sampleCount);

    // BPM-Bucketed Performance
    bpmFirstMissEl.textContent = formatBpm(snapshot.bpmAtFirstMiss);
    bpmDeathEl.textContent = formatBpm(snapshot.bpmAtDeath);
    renderBpmBands(bpmBandsBody, bpmBands);

    // Streak & Recovery Dynamics
    const dangerPct = Math.round(streakDynamics.dangerZoneRatio * 100);
    dangerPctEl.textContent = `${dangerPct}% (${streakDynamics.dangerZoneTimeSec.toFixed(1)}s)`;
    dangerDropsEl.textContent = String(streakDynamics.dangerDrops);
    recoveriesEl.textContent = String(streakDynamics.recoveries);
    deathCauseEl.textContent = formatDeathCauseShort(
      streakDynamics.deathReason,
    );

    // Cube Brain Context
    const probGreenPct = Math.round(brainContext.greenProbability * 100);
    const probRedPct = 100 - probGreenPct;
    brainProbText.textContent = `G ${probGreenPct}% / R ${probRedPct}%`;
    brainProbBar.style.width = `${probGreenPct}%`;

    if (brainContext.totalSpawnedBoxes > 0) {
      const actualGreenPct = Math.round(
        (brainContext.actualGreenRate ?? 0) * 100,
      );
      const actualRedPct = 100 - actualGreenPct;
      brainSpawnText.textContent = `G ${brainContext.spawnedGreenCount} (${actualGreenPct}%) / R ${brainContext.spawnedRedCount} (${actualRedPct}%)`;
      brainSpawnBar.style.width = `${actualGreenPct}%`;
    } else {
      brainSpawnText.textContent = 'No boxes spawned yet';
      brainSpawnBar.style.width = '50%';
    }
    brainUnlockSummaryEl.textContent = formatUnlockSummary(brainContext);
    renderTriggerBreakdown(
      brainTriggersEl,
      brainContext.triggers,
      Math.round(brainContext.triggerUnlockThreshold * 100),
    );

    // Run History (only rebuild DOM when history changes)
    const latestRunId = history[0]?.id ?? null;
    if (latestRunId !== renderedRunId) {
      renderedRunId = latestRunId;
      renderRunHistory(historyListEl, historyCountEl, clearHistoryBtn, history);
    }
  };

  const setOpen = (next: boolean): void => {
    openState = next;
    panel.classList.toggle('is-open', openState);
    panel.setAttribute('aria-hidden', String(!openState));
    toggleBtn.setAttribute('aria-expanded', String(openState));
    toggleBtn.classList.toggle('is-active', openState);
    if (openState) {
      callbacks.onOpen?.();
      render();
    }
  };

  toggleBtn.addEventListener('click', () => {
    toggleBtn.blur();
    setOpen(!openState);
  });

  closeBtn.addEventListener('click', () => {
    closeBtn.blur();
    setOpen(false);
  });

  copyJsonBtn.addEventListener('click', () => {
    copyJsonBtn.blur();
    const payload = callbacks.getExportPayload();
    const json = JSON.stringify(payload, null, 2);
    void copyTextToClipboard(json).then((copied) => {
      copyJsonBtn.textContent = copied ? 'Copied!' : 'Copy Failed';
      copyJsonBtn.classList.toggle('is-copied', copied);
      if (copyFeedbackTimeout !== null) {
        window.clearTimeout(copyFeedbackTimeout);
      }
      copyFeedbackTimeout = window.setTimeout(() => {
        copyJsonBtn.textContent = 'Copy JSON';
        copyJsonBtn.classList.remove('is-copied');
        copyFeedbackTimeout = null;
      }, 1800);
    });
  });

  clearHistoryBtn.addEventListener('click', () => {
    clearHistoryBtn.blur();
    callbacks.onClearHistory();
    render();
  });

  // Ensure clicking <summary> elements never leaves focus that hijacks Spacebar
  const summaries = panel.querySelectorAll('summary');
  for (const summary of summaries) {
    summary.addEventListener('click', () => {
      summary.blur();
    });
  }

  render();

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => openState,
    render,
  };
}
