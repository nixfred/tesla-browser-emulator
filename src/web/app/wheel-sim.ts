import type { MediaBridgeState } from './types';

export type WheelAction =
  | 'previoustrack'
  | 'playpause'
  | 'nexttrack'
  | 'seekbackward'
  | 'seekforward'
  | 'voldown'
  | 'volup'
  | 'click';

export function initWheelSimulator(onAction: (action: WheelAction) => void): void {
  document.querySelectorAll<HTMLButtonElement>('[data-wheel]').forEach((btn) => {
    const longAction = btn.dataset.wheelLong as WheelAction | undefined;
    if (longAction) {
      let holdTimer: ReturnType<typeof setTimeout> | null = null;
      let firedLong = false;
      const startHold = () => {
        firedLong = false;
        holdTimer = setTimeout(() => {
          firedLong = true;
          onAction(longAction);
        }, 450);
      };
      const cancelHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
      };
      btn.addEventListener('pointerdown', startHold);
      btn.addEventListener('pointerup', cancelHold);
      btn.addEventListener('pointerleave', cancelHold);
      btn.addEventListener('pointercancel', cancelHold);
      btn.addEventListener('click', () => {
        if (firedLong) {
          firedLong = false;
          return;
        }
        const action = btn.dataset.wheel as WheelAction | undefined;
        if (action) onAction(action);
      });
    } else {
      btn.addEventListener('click', () => {
        const action = btn.dataset.wheel as WheelAction | undefined;
        if (action) onAction(action);
      });
    }
  });

  // Global MCU steering-wheel keyboard shortcuts:
  // [ / ] = Prev/Next, , / . = -10s/+10s seek, - / = = Vol-/Vol+, Space = Play/Pause
  window.addEventListener('keydown', (ev) => {
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

    if (ev.key === '[') {
      ev.preventDefault();
      onAction('previoustrack');
    } else if (ev.key === ']') {
      ev.preventDefault();
      onAction('nexttrack');
    } else if (ev.key === ',') {
      ev.preventDefault();
      onAction('seekbackward');
    } else if (ev.key === '.') {
      ev.preventDefault();
      onAction('seekforward');
    } else if (ev.key === '-') {
      ev.preventDefault();
      onAction('voldown');
    } else if (ev.key === '=') {
      ev.preventDefault();
      onAction('volup');
    } else if (ev.code === 'Space' && active?.tagName !== 'BUTTON') {
      ev.preventDefault();
      onAction('playpause');
    }
  });
}

export function renderWheelStatus(media: MediaBridgeState): void {
  const chip = document.getElementById('mediaSessionChip');
  const volEl = document.getElementById('wheelVolReadout');
  const playBtn = document.getElementById('wheelPlayBtn');

  if (chip) {
    const active = media.handlers.length > 0 || Boolean(media.metadata?.title);
    chip.classList.toggle('live', active);
    chip.textContent = active
      ? `Active (${media.handlers.length || 1})`
      : 'Standby';
  }
  if (volEl) {
    volEl.textContent = `${media.volume}%`;
  }
  if (playBtn) {
    playBtn.textContent = media.playbackState === 'playing' ? 'Pause ||' : 'Play / Pause';
  }
}
