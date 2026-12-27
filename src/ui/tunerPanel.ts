import {
  type BpmRampIntervalUnit,
  DEFAULT_GAME_TUNING,
  type GameTuningConfig,
} from '../rhythm/tuning';
import { getRequiredElement } from './dom';

export interface TunerPanelCallbacks {
  getTuning: () => GameTuningConfig;
  onUpdate: (partial: Partial<GameTuningConfig>) => GameTuningConfig;
  onOpen?: () => void;
}

export interface TunerPanelController {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  syncFromTuning: (tuning: GameTuningConfig) => void;
}

type NumericTuningKey = Exclude<
  keyof GameTuningConfig,
  'autoSpeedUpEnabled' | 'bpmIncreaseUnit' | 'progressiveTriggersEnabled'
>;

interface NumericBinding {
  key: NumericTuningKey;
  rangeEl: HTMLInputElement;
  numberEl: HTMLInputElement;
}

/**
 * Returns true if the user is actively focused on a text/number input field
 * where keyboard shortcuts like Space or R should not be hijacked.
 */
export function isTextEntryFocused(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return false;
  }
  if (active instanceof HTMLInputElement) {
    return (
      active.type === 'number' ||
      active.type === 'text' ||
      active.type === 'search'
    );
  }
  return active instanceof HTMLTextAreaElement || active.isContentEditable;
}

/**
 * Wires up the collapsible Balance Tuners drawer with bidirectional
 * slider <-> numeric input bindings, unit toggles, Reset Defaults,
 * and Spacebar-safe focus management.
 */
export function initTunerPanel(
  callbacks: TunerPanelCallbacks,
): TunerPanelController {
  const panel = getRequiredElement<HTMLElement>('tuner-panel');
  const toggleBtn = getRequiredElement<HTMLButtonElement>('tuner-toggle-btn');
  const closeBtn = getRequiredElement<HTMLButtonElement>('tuner-close-btn');
  const resetBtn = getRequiredElement<HTMLButtonElement>('tuner-reset-btn');
  const progressiveTriggersCheckbox = getRequiredElement<HTMLInputElement>(
    'tune-progressive-triggers',
  );
  const autoSpeedUpCheckbox =
    getRequiredElement<HTMLInputElement>('tune-auto-speed-up');
  const unitBeatsBtn = getRequiredElement<HTMLButtonElement>('tune-unit-beats');
  const unitSecondsBtn =
    getRequiredElement<HTMLButtonElement>('tune-unit-seconds');

  const bindings: NumericBinding[] = [
    {
      key: 'triggerUnlockThresholdPct',
      rangeEl: getRequiredElement<HTMLInputElement>(
        'tune-unlock-threshold-range',
      ),
      numberEl: getRequiredElement<HTMLInputElement>(
        'tune-unlock-threshold-num',
      ),
    },
    {
      key: 'startingBpm',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-starting-bpm-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-starting-bpm-num'),
    },
    {
      key: 'bpmIncreaseAmount',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-bpm-step-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-bpm-step-num'),
    },
    {
      key: 'bpmIncreaseInterval',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-bpm-interval-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-bpm-interval-num'),
    },
    {
      key: 'maxBpm',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-max-bpm-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-max-bpm-num'),
    },
    {
      key: 'unlockReliefBpm',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-unlock-relief-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-unlock-relief-num'),
    },
    {
      key: 'unlockBreatherCycles',
      rangeEl: getRequiredElement<HTMLInputElement>(
        'tune-breather-cycles-range',
      ),
      numberEl: getRequiredElement<HTMLInputElement>(
        'tune-breather-cycles-num',
      ),
    },
    {
      key: 'startingStreak',
      rangeEl: getRequiredElement<HTMLInputElement>(
        'tune-starting-streak-range',
      ),
      numberEl: getRequiredElement<HTMLInputElement>(
        'tune-starting-streak-num',
      ),
    },
    {
      key: 'maxStreak',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-max-streak-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-max-streak-num'),
    },
    {
      key: 'deathThreshold',
      rangeEl: getRequiredElement<HTMLInputElement>(
        'tune-death-threshold-range',
      ),
      numberEl: getRequiredElement<HTMLInputElement>(
        'tune-death-threshold-num',
      ),
    },
    {
      key: 'greenHitGain',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-green-gain-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-green-gain-num'),
    },
    {
      key: 'redAvoidGain',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-red-avoid-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-red-avoid-num'),
    },
    {
      key: 'missedGreenPenalty',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-missed-green-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-missed-green-num'),
    },
    {
      key: 'redHitPenalty',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-red-hit-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-red-hit-num'),
    },
    {
      key: 'offBeatPenalty',
      rangeEl: getRequiredElement<HTMLInputElement>('tune-off-beat-range'),
      numberEl: getRequiredElement<HTMLInputElement>('tune-off-beat-num'),
    },
  ];

  const bindingByKey = new Map<NumericTuningKey, NumericBinding>(
    bindings.map((b) => [b.key, b]),
  );

  let openState = false;

  const setOpen = (next: boolean): void => {
    openState = next;
    panel.classList.toggle('is-open', openState);
    panel.setAttribute('aria-hidden', String(!openState));
    toggleBtn.setAttribute('aria-expanded', String(openState));
    toggleBtn.classList.toggle('is-active', openState);
    if (openState) {
      callbacks.onOpen?.();
    }
  };

  const syncFromTuning = (tuning: GameTuningConfig): void => {
    progressiveTriggersCheckbox.checked = tuning.progressiveTriggersEnabled;
    autoSpeedUpCheckbox.checked = tuning.autoSpeedUpEnabled;
    unitBeatsBtn.classList.toggle(
      'is-active',
      tuning.bpmIncreaseUnit === 'beats',
    );
    unitSecondsBtn.classList.toggle(
      'is-active',
      tuning.bpmIncreaseUnit === 'seconds',
    );

    // Keep dynamic bounds aligned with maxStreak and deathThreshold
    const startingStreakBinding = bindingByKey.get('startingStreak');
    if (startingStreakBinding) {
      const minStart = String(tuning.deathThreshold + 1);
      const maxStart = String(tuning.maxStreak);
      startingStreakBinding.rangeEl.min = minStart;
      startingStreakBinding.rangeEl.max = maxStart;
      startingStreakBinding.numberEl.min = minStart;
      startingStreakBinding.numberEl.max = maxStart;
    }

    const deathBinding = bindingByKey.get('deathThreshold');
    if (deathBinding) {
      const maxDeath = String(Math.max(0, tuning.maxStreak - 1));
      deathBinding.rangeEl.max = maxDeath;
      deathBinding.numberEl.max = maxDeath;
    }

    for (const binding of bindings) {
      const strVal = String(tuning[binding.key]);
      binding.rangeEl.value = strVal;
      // Avoid overwriting an actively typed numeric value unless it's unfocused
      if (document.activeElement !== binding.numberEl) {
        binding.numberEl.value = strVal;
      }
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

  resetBtn.addEventListener('click', () => {
    resetBtn.blur();
    const updated = callbacks.onUpdate(DEFAULT_GAME_TUNING);
    syncFromTuning(updated);
  });

  progressiveTriggersCheckbox.addEventListener('change', () => {
    progressiveTriggersCheckbox.blur();
    const updated = callbacks.onUpdate({
      progressiveTriggersEnabled: progressiveTriggersCheckbox.checked,
    });
    syncFromTuning(updated);
  });

  autoSpeedUpCheckbox.addEventListener('change', () => {
    autoSpeedUpCheckbox.blur();
    const updated = callbacks.onUpdate({
      autoSpeedUpEnabled: autoSpeedUpCheckbox.checked,
    });
    syncFromTuning(updated);
  });

  const handleUnitClick = (
    unit: BpmRampIntervalUnit,
    btn: HTMLButtonElement,
  ) => {
    btn.blur();
    const updated = callbacks.onUpdate({ bpmIncreaseUnit: unit });
    syncFromTuning(updated);
  };

  unitBeatsBtn.addEventListener('click', () =>
    handleUnitClick('beats', unitBeatsBtn),
  );
  unitSecondsBtn.addEventListener('click', () =>
    handleUnitClick('seconds', unitSecondsBtn),
  );

  for (const binding of bindings) {
    binding.rangeEl.addEventListener('input', () => {
      const numericVal = Number(binding.rangeEl.value);
      const updated = callbacks.onUpdate({ [binding.key]: numericVal });
      syncFromTuning(updated);
    });

    // Blur range input after drag finishes so Spacebar returns to gameplay immediately
    binding.rangeEl.addEventListener('change', () => {
      binding.rangeEl.blur();
    });

    binding.numberEl.addEventListener('change', () => {
      const parsed = binding.numberEl.valueAsNumber;
      const updated = Number.isFinite(parsed)
        ? callbacks.onUpdate({ [binding.key]: parsed })
        : callbacks.getTuning();
      binding.numberEl.blur();
      syncFromTuning(updated);
    });

    binding.numberEl.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        binding.numberEl.blur();
      }
    });
  }

  syncFromTuning(callbacks.getTuning());

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => openState,
    syncFromTuning,
  };
}
