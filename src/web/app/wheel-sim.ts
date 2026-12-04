import type { MediaBridgeState } from './types';

export type WheelAction =
  | 'previoustrack'
  | 'playpause'
  | 'nexttrack'
  | 'voldown'
  | 'volup'
  | 'click';

export function initWheelSimulator(onAction: (action: WheelAction) => void): void {
  document.querySelectorAll<HTMLButtonElement>('[data-wheel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.wheel as WheelAction | undefined;
      if (action) onAction(action);
    });
  });

  // Global steering-wheel keyboard shortcuts ([ = Prev, Space = Play/Pause, ] = Next)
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
