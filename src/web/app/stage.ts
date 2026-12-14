import {
  getFirmwarePreset,
  getProfile,
  getViewportForProfile,
  type DriveMode,
  type FirmwareId,
  type HardwareProfile,
  type ThemeMode,
} from '../../worker/profiles';
import type { AppState, CustomHeaderRow, MediaBridgeState } from './types';
import type { WheelAction } from './wheel-sim';

export interface PaneDescriptor {
  paneId: 'primary' | 'compare';
  label: string;
  profile: HardwareProfile;
  mode: DriveMode;
  theme: ThemeMode;
  fwId: FirmwareId;
}

export interface StageCallbacks {
  onNavigate: (url: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onReload: () => void;
  onGoHome: () => void;
  onWheelAction: (action: WheelAction) => void;
  onScaleChanged: (scalePct: number) => void;
  onModeToggle: (mode: DriveMode) => void;
  onCarControl: (control: 'lock' | 'frunk' | 'trunk' | 'charge' | 'tempUp' | 'tempDown' | 'like' | 'openDetect') => void;
}

const RIGHT_TOP_H = 46;
const CHROME_BAR_H = 58;
const DOCK_H = 76;
const BEZEL_PAD = 14;

export function encodeCustomHeaders(rows: CustomHeaderRow[]): string {
  const obj: Record<string, string> = {};
  for (const r of rows) {
    const k = r.key.trim();
    const v = r.value.trim();
    if (k && v) obj[k] = v;
  }
  if (Object.keys(obj).length === 0) return '';
  try {
    return btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

export function buildIframeSrc(state: AppState, pane: PaneDescriptor): string {
  if (!state.url) {
    return `/start?theme=${encodeURIComponent(pane.theme)}`;
  }
  if (state.transport === 'direct') {
    return state.url;
  }
  const params = new URLSearchParams();
  params.set('url', state.url);
  params.set('fw', pane.fwId);
  params.set('theme', pane.theme);
  params.set('profile', pane.profile.id);
  params.set('pane', pane.paneId);
  if (pane.fwId === 'custom' && state.customUa.trim()) {
    params.set('ua', state.customUa.trim());
  }
  const hdrB64 = encodeCustomHeaders(state.customHeaders);
  if (hdrB64) {
    params.set('headers', hdrB64);
  }
  if (state.geoSpoof) {
    params.set('geo', `${state.geoSpoof.lat},${state.geoSpoof.lng}`);
    params.set('tz', state.geoSpoof.tz);
  }
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(location.origin)) {
    params.set('po', location.origin);
  }
  return `/api/proxy?${params.toString()}`;
}

export function getActivePanes(state: AppState): PaneDescriptor[] {
  const p1 = getProfile(state.profileId);
  const primary: PaneDescriptor = {
    paneId: 'primary',
    label: state.compare ? 'Pane 1' : p1.shortName,
    profile: p1,
    mode: state.mode,
    theme: state.theme,
    fwId: state.fwId,
  };

  if (!state.compare) return [primary];

  if (state.comparePreset === 'driving-parked') {
    const altMode: DriveMode = state.mode === 'driving' ? 'parked' : 'driving';
    return [
      { ...primary, label: `${p1.shortName} · ${state.mode.toUpperCase()}` },
      {
        paneId: 'compare',
        label: `${p1.shortName} · ${altMode.toUpperCase()}`,
        profile: p1,
        mode: altMode,
        theme: state.theme,
        fwId: state.fwId,
      },
    ];
  }

  if (state.comparePreset === 'day-night') {
    const altTheme: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
    return [
      { ...primary, label: `${p1.shortName} · ${state.theme === 'dark' ? 'NIGHT' : 'DAY'}` },
      {
        paneId: 'compare',
        label: `${p1.shortName} · ${altTheme === 'dark' ? 'NIGHT' : 'DAY'}`,
        profile: p1,
        mode: state.mode,
        theme: altTheme,
        fwId: state.fwId,
      },
    ];
  }

  const p2 = getProfile(state.profile2Id);
  const fw2: FirmwareId = p2.id === 'm3-mcu3' ? 'tesla-2026-mcu3' : p2.defaultFirmware;
  return [
    { ...primary, label: `${p1.shortName} · ${getFirmwarePreset(state.fwId).shortLabel}` },
    {
      paneId: 'compare',
      label: `${p2.shortName} · ${getFirmwarePreset(fw2).shortLabel}`,
      profile: p2,
      mode: state.mode,
      theme: state.theme,
      fwId: fw2,
    },
  ];
}

function buildDockAppsHtml(): string {
  const dayNum = new Date().getDate();
  return `
    <button type="button" class="ts-app-icon" data-dock-url="https://abetterrouteplanner.com" title="Navigation (ABRP)">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#2c313b"/><path d="M22 9L33 34L22 28L11 34Z" fill="#e6edf7"/><path d="M22 9L33 34L22 28Z" fill="#ef4444"/></svg>
    </button>
    <button type="button" class="ts-app-icon" data-dock-act="openDetect" title="Car Detection &amp; Vehicle Fingerprint">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#16a34a"/><path d="M16.5 13c1.2 0 2.1.9 2.4 2.1l.6 2.8c.2.9-.2 1.9-1 2.4l-1.3.9c1.3 2.5 3.3 4.5 5.8 5.8l.9-1.3c.5-.8 1.5-1.2 2.4-1l2.8.6c1.2.3 2.1 1.2 2.1 2.4v2.3c0 1.4-1.2 2.5-2.6 2.4-9-.6-16.2-7.8-16.8-16.8-.1-1.4 1-2.6 2.4-2.6h2.3z" fill="#ffffff"/></svg>
    </button>
    <button type="button" class="ts-app-icon" data-dock-url="https://www.weather.gov" title="Calendar &amp; Weather">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#f8fafc"/><path d="M0 10a10 10 0 0 1 10-10h24a10 10 0 0 1 10 10v4H0z" fill="#dc2626"/><text x="22" y="33" text-anchor="middle" fill="#111827" font-family="Inter,sans-serif" font-size="19" font-weight="800">${dayNum}</text></svg>
    </button>
    <button type="button" class="ts-app-icon active" data-dock-act="home" title="Tesla Browser (Active)">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#2563eb"/><circle cx="22" cy="22" r="11" fill="none" stroke="#ffffff" stroke-width="2.4"/><ellipse cx="22" cy="22" rx="5.2" ry="11" fill="none" stroke="#ffffff" stroke-width="2"/><line x1="11" y1="22" x2="33" y2="22" stroke="#ffffff" stroke-width="2"/></svg>
    </button>
    <button type="button" class="ts-app-icon" data-dock-url="https://radio.nixfred.com" title="NIX/FM Tesla Radio">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#10b981"/><path d="M13 18.5c5.8-2.2 12.6-1.8 18 .9M14.5 23.8c4.8-1.6 10.4-1.3 15 .8M16.5 29c3.7-1.1 8-0.9 11.5.7" fill="none" stroke="#04150e" stroke-width="3" stroke-linecap="round"/></svg>
    </button>
    <button type="button" class="ts-app-icon" data-dock-url="https://www.youtube.com" title="Theater / YouTube">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#232730"/><path d="M17 14l14 8-14 8z" fill="#f97316"/><circle cx="30" cy="14" r="3" fill="#38bdf8"/></svg>
    </button>
    <button type="button" class="ts-app-icon" data-dock-act="home" title="All Apps / Speed Dial">
      <svg width="42" height="42" viewBox="0 0 44 44"><rect width="44" height="44" rx="10" fill="#1c2028" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/><circle cx="15" cy="22" r="2.6" fill="#e5e7eb"/><circle cx="22" cy="22" r="2.6" fill="#e5e7eb"/><circle cx="29" cy="22" r="2.6" fill="#e5e7eb"/></svg>
    </button>
  `;
}

interface RenderedPane {
  descriptor: PaneDescriptor;
  slotEl: HTMLDivElement;
  unitEl: HTMLDivElement;
  iframeEl: HTMLIFrameElement;
  addrInputEl: HTMLInputElement | null;
  glareEl: HTMLDivElement;
  outerW: number;
  outerH: number;
  lastIframeSrc: string;
}

export class StageController {
  private readonly container: HTMLElement;
  private readonly callbacks: StageCallbacks;
  private panes: RenderedPane[] = [];
  private lastLayoutKey = '';
  private resizeObserver: ResizeObserver;
  private clockTimer: ReturnType<typeof setInterval>;

  constructor(container: HTMLElement, callbacks: StageCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.resizeObserver = new ResizeObserver(() => this.rescaleAll());
    this.resizeObserver.observe(this.container);
    this.clockTimer = setInterval(() => this.updateClocks(), 15_000);
  }

  getPrimaryIframe(): HTMLIFrameElement | null {
    return this.panes[0]?.iframeEl ?? null;
  }

  getAllIframes(): HTMLIFrameElement[] {
    return this.panes.map((p) => p.iframeEl);
  }

  render(state: AppState, forceReloadIframes = false): void {
    const active = getActivePanes(state);
    const layoutKey = JSON.stringify({
      compare: state.compare,
      bezel: state.audits.bezel,
      customVp: state.customViewport,
      panes: active.map((p) => ({
        id: p.paneId,
        profile: p.profile.id,
        mode: p.mode,
      })),
    });

    if (layoutKey !== this.lastLayoutKey) {
      this.rebuildDom(state, active);
      this.lastLayoutKey = layoutKey;
      forceReloadIframes = true;
    }

    for (let i = 0; i < this.panes.length; i++) {
      const rp = this.panes[i];
      const desc = active[i];
      if (!desc) continue;
      rp.descriptor = desc;

      const screenEl = rp.unitEl.querySelector<HTMLElement>('.tesla-screen');
      if (screenEl) {
        screenEl.dataset.theme = desc.theme;
      }

      rp.glareEl.classList.toggle('active', state.audits.glare);

      if (rp.addrInputEl && document.activeElement !== rp.addrInputEl) {
        rp.addrInputEl.value = state.url || 'tesla://start-page';
      }

      const backBtn = rp.unitEl.querySelector<HTMLButtonElement>('[data-nav="back"]');
      const fwdBtn = rp.unitEl.querySelector<HTMLButtonElement>('[data-nav="forward"]');
      if (backBtn) backBtn.disabled = state.historyIndex <= 0;
      if (fwdBtn) fwdBtn.disabled = state.historyIndex >= state.history.length - 1;

      const nextSrc = buildIframeSrc(state, desc);
      if (forceReloadIframes || rp.lastIframeSrc !== nextSrc) {
        rp.lastIframeSrc = nextSrc;
        rp.iframeEl.src = nextSrc;
      } else {
        this.pushLiveSettingsToIframe(rp.iframeEl, desc.theme, state);
      }
    }

    this.updateCarUi(state);
    this.updateMediaDisplays(state.media, state.carUi.likedTrack);
    this.rescaleAll();
  }

  reloadAll(state: AppState): void {
    for (const rp of this.panes) {
      const src = buildIframeSrc(state, rp.descriptor);
      rp.lastIframeSrc = src;
      rp.iframeEl.src = 'about:blank';
      setTimeout(() => {
        rp.iframeEl.src = src;
      }, 20);
    }
  }

  pushLiveSettingsToAll(state: AppState): void {
    for (const rp of this.panes) {
      rp.glareEl.classList.toggle('active', state.audits.glare);
      this.pushLiveSettingsToIframe(rp.iframeEl, rp.descriptor.theme, state);
    }
  }

  sendWheelAction(action: WheelAction): void {
    for (const rp of this.panes) {
      try {
        rp.iframeEl.contentWindow?.postMessage(
          { source: 'tesla-host', type: 'tesla:wheel-action', action },
          '*'
        );
      } catch {
        // ignore cross-origin direct mode
      }
    }
  }

  updateAddressBars(url: string): void {
    for (const rp of this.panes) {
      if (rp.addrInputEl && document.activeElement !== rp.addrInputEl) {
        rp.addrInputEl.value = url || 'tesla://start-page';
      }
    }
  }

  updateCarUi(state: AppState): void {
    const ui = state.carUi;
    for (const rp of this.panes) {
      const lockBtn = rp.unitEl.querySelector<HTMLElement>('[data-car-ctrl="lock"]');
      if (lockBtn) {
        lockBtn.classList.toggle('active', !ui.locked);
        const iconSlot = lockBtn.querySelector<HTMLElement>('[data-lock-icon]');
        if (iconSlot) {
          iconSlot.innerHTML = ui.locked
            ? '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zm-7-3a2 2 0 1 1 4 0v3h-4V7z"/></svg>'
            : '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M17 10h-7V7a2 2 0 1 1 4 0h2a4 4 0 0 0-8 0v3H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z"/></svg>';
        }
      }

      const frunkBtn = rp.unitEl.querySelector<HTMLElement>('[data-car-ctrl="frunk"]');
      if (frunkBtn) {
        frunkBtn.classList.toggle('active-warn', ui.frunkOpen);
        const sm = frunkBtn.querySelector('.ts-callout-sm');
        if (sm) sm.textContent = ui.frunkOpen ? 'Close' : 'Open';
      }

      const trunkBtn = rp.unitEl.querySelector<HTMLElement>('[data-car-ctrl="trunk"]');
      if (trunkBtn) {
        trunkBtn.classList.toggle('active-warn', ui.trunkOpen);
        const sm = trunkBtn.querySelector('.ts-callout-sm');
        if (sm) sm.textContent = ui.trunkOpen ? 'Close' : 'Open';
      }

      const chargeBtn = rp.unitEl.querySelector<HTMLElement>('[data-car-ctrl="charge"]');
      if (chargeBtn) chargeBtn.classList.toggle('active', ui.charging);

      const battFill = rp.unitEl.querySelector<HTMLElement>('.ts-batt-fill');
      if (battFill) battFill.classList.toggle('charging', ui.charging);

      const tempEl = rp.unitEl.querySelector<HTMLElement>('.ts-temp-num');
      if (tempEl) tempEl.textContent = String(ui.cabinTemp);

      const likeBtn = rp.unitEl.querySelector<HTMLElement>('[data-car-ctrl="like"]');
      if (likeBtn) likeBtn.classList.toggle('liked', ui.likedTrack);
    }
  }

  updateMediaDisplays(media: MediaBridgeState, liked = false): void {
    const title = media.metadata?.title || 'MediaSession Ready';
    const artist =
      media.metadata?.artist ||
      (media.handlers.length > 0
        ? `Connected (${media.handlers.length} handlers)`
        : 'Load NIX/FM for live audio');
    const isPlaying = media.playbackState === 'playing';
    const playSvg = isPlaying
      ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
      : '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>';

    for (const rp of this.panes) {
      const titleEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-title');
      const artistEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-artist');
      const artEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-art');
      const playEl = rp.unitEl.querySelector<HTMLElement>('[data-mp-play]');
      const eqEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-eq');
      const volEl = rp.unitEl.querySelector<HTMLElement>('.ts-dock-vol-val');
      const likeEl = rp.unitEl.querySelector<HTMLElement>('[data-car-ctrl="like"]');

      if (titleEl) titleEl.textContent = title;
      if (artistEl) artistEl.textContent = artist;
      if (playEl) playEl.innerHTML = playSvg;
      if (eqEl) eqEl.classList.toggle('playing', isPlaying || media.handlers.length > 0);
      if (volEl) volEl.textContent = `${media.volume}%`;
      if (likeEl) likeEl.classList.toggle('liked', liked);

      if (artEl) {
        if (media.metadata?.artwork && /^https?:\/\//i.test(media.metadata.artwork)) {
          const proxiedArt = `/api/asset?url=${encodeURIComponent(media.metadata.artwork)}`;
          artEl.innerHTML = `<img src="${escapeAttr(proxiedArt)}" alt="" onerror="this.parentElement.textContent='ON AIR'" />`;
        } else {
          artEl.textContent = media.handlers.length > 0 ? 'ON AIR' : 'MEDIA';
        }
      }
    }
  }

  private pushLiveSettingsToIframe(
    iframe: HTMLIFrameElement,
    theme: ThemeMode,
    state: AppState
  ): void {
    iframe.style.colorScheme = theme === 'dark' ? 'only dark' : 'only light';
    try {
      iframe.contentWindow?.postMessage(
        { source: 'tesla-host', type: 'tesla:set-theme', theme },
        '*'
      );
      iframe.contentWindow?.postMessage(
        {
          source: 'tesla-host',
          type: 'tesla:set-audits',
          touchCursor: state.audits.touchCursor,
          noHover: state.audits.noHover,
          tapAudit: state.audits.tapAudit,
          atomLag: state.audits.atomLag,
        },
        '*'
      );
      iframe.contentWindow?.postMessage(
        {
          source: 'tesla-host',
          type: 'tesla:set-geo',
          geo: state.geoSpoof,
        },
        '*'
      );
    } catch {
      // ignore cross-origin direct mode
    }
  }

  private rebuildDom(state: AppState, active: PaneDescriptor[]): void {
    this.container.innerHTML = '';
    this.panes = [];

    for (const desc of active) {
      const vp = getViewportForProfile(desc.profile, desc.mode, state.customViewport);
      const isVertical = desc.profile.orientation === 'portrait';
      const isTheater = desc.mode === 'theater';
      const showStrip = desc.profile.hasDrivingStrip && desc.mode === 'driving';
      const bezelPad = state.audits.bezel ? BEZEL_PAD : 0;

      const stripW = showStrip && !isVertical ? Math.max(540, desc.profile.panel.width - vp.width) : 0;
      const stripH =
        showStrip && isVertical
          ? Math.max(460, desc.profile.panel.height - vp.height - RIGHT_TOP_H - CHROME_BAR_H - DOCK_H)
          : 0;

      const chromeH = isTheater ? 0 : RIGHT_TOP_H + CHROME_BAR_H;
      const dockH = isTheater ? 0 : DOCK_H;
      const screenW = vp.width + stripW;
      const screenH = stripH + chromeH + vp.height + dockH;
      const outerW = screenW + bezelPad * 2;
      const outerH = screenH + bezelPad * 2;

      const slotEl = document.createElement('div');
      slotEl.className = 'tesla-slot';

      const unitEl = document.createElement('div');
      unitEl.className = `tesla-unit style-${desc.profile.chromeStyle}${state.audits.bezel ? '' : ' no-bezel'}`;
      unitEl.style.width = `${outerW}px`;
      unitEl.style.height = `${outerH}px`;

      const nowTime = formatClock();
      const gearHtml = `
        <button type="button" data-gear-mode="parked" class="${desc.mode === 'parked' ? 'gear-active' : ''}" title="Switch to Parked Fullscreen">P</button>
        <button type="button" data-gear-mode="driving" title="Reverse">R</button>
        <button type="button" data-gear-mode="driving" title="Neutral">N</button>
        <button type="button" data-gear-mode="driving" class="${desc.mode === 'driving' ? 'gear-active' : ''}" title="Driving Split-Screen">D</button>
      `;

      const stripHtml = showStrip
        ? `<div class="ts-drive-strip" style="${isVertical ? `height:${stripH}px;flex:none;` : `width:${stripW}px;flex:none;`}">
            ${
              !isVertical
                ? `<div class="ts-card-top">
                    <div class="ts-gears">${gearHtml}</div>
                    <div class="ts-batt">
                      <span>68%</span>
                      <span class="ts-batt-icon"><span class="ts-batt-fill"></span></span>
                    </div>
                  </div>
                  <div class="ts-drive-hud">
                    <div class="ts-speed-inline">
                      <span class="ts-speed-num">65</span>
                      <span class="ts-speed-unit">MPH</span>
                    </div>
                    <div class="ts-ap-wheel" title="Autopilot Active">
                      <span class="ts-ap-dot">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M5 10.5h14M12 10.5v10"/></svg>
                      </span>
                    </div>
                  </div>`
                : ''
            }

            <div class="ts-car-stage">
              <button type="button" class="ts-callout ts-co-lock" data-car-ctrl="lock" title="Toggle Vehicle Lock">
                <span data-lock-icon>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zm-7-3a2 2 0 1 1 4 0v3h-4V7z"/></svg>
                </span>
                <span class="ts-callout-line"></span>
              </button>

              <button type="button" class="ts-callout ts-co-frunk" data-car-ctrl="frunk" title="Toggle Frunk">
                <span class="ts-callout-sm">Open</span>
                <span class="ts-callout-lg">Frunk</span>
                <span class="ts-callout-line"></span>
              </button>

              <button type="button" class="ts-callout ts-co-trunk" data-car-ctrl="trunk" title="Toggle Trunk">
                <span class="ts-callout-sm">Open</span>
                <span class="ts-callout-lg">${desc.profile.id === 'cybertruck' ? 'Tonneau' : 'Trunk'}</span>
                <span class="ts-callout-line"></span>
              </button>

              <button type="button" class="ts-callout ts-co-charge" data-car-ctrl="charge" title="Toggle Charge Port">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg>
              </button>

              <img class="ts-car-photo" src="${escapeAttr(desc.profile.carImage)}" alt="${escapeAttr(desc.profile.shortName)}" draggable="false" />
              <div class="ts-car-model-chip">${escapeHtml(desc.profile.shortName)} · ${escapeHtml(desc.profile.mcuTier)}</div>
            </div>

            <div class="ts-mini-player">
              <div class="ts-mp-top">
                <div class="ts-mp-art">MEDIA</div>
                <div class="ts-mp-meta">
                  <div class="ts-mp-title">MediaSession Ready</div>
                  <div class="ts-mp-artist-row">
                    <span class="ts-mp-eq"><span style="height:6px"></span><span style="height:12px"></span><span style="height:8px"></span></span>
                    <div class="ts-mp-artist">Load NIX/FM for live audio</div>
                  </div>
                </div>
                <div class="ts-mp-aux" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/></svg>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
                </div>
              </div>
              <div class="ts-mp-controls">
                <button type="button" class="ts-mp-icon-btn" data-mp-act="previoustrack" title="Previous Track / Channel">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="5" width="2.6" height="14" rx="1"/><path d="M19 5.5v13L8.5 12z"/></svg>
                </button>
                <button type="button" class="ts-mp-icon-btn" data-mp-act="playpause" data-mp-play="1" title="Play / Pause">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>
                </button>
                <button type="button" class="ts-mp-icon-btn" data-mp-act="nexttrack" title="Next Track / Channel">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5.5v13L15.5 12z"/><rect x="17.4" y="5" width="2.6" height="14" rx="1"/></svg>
                </button>
                <button type="button" class="ts-mp-icon-btn" data-car-ctrl="like" title="Favorite Track">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>
                </button>
                <button type="button" class="ts-mp-icon-btn" data-car-ctrl="openDetect" title="Audio &amp; Car Telemetry">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><circle cx="9" cy="7" r="2" fill="currentColor"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="currentColor"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="11" cy="17" r="2" fill="currentColor"/></svg>
                </button>
                <button type="button" class="ts-mp-icon-btn" data-nav="home" title="Browse / Speed Dial">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
                </button>
              </div>
              <div class="ts-mp-dots" aria-hidden="true"><span></span><span></span><span></span></div>
            </div>
          </div>`
        : '';

      unitEl.innerHTML = isTheater
        ? `
        <div class="tesla-screen ts-theater-mode" data-theme="${desc.theme}">
          <div class="ts-body">
            <div class="ts-browser-pane" style="width:${vp.width}px;height:${vp.height}px;position:relative;">
              <div class="ts-theater-bar">
                <span class="ts-theater-badge">THEATER &middot; ${vp.width}&times;${vp.height}</span>
                <button type="button" class="ts-theater-btn" data-gear-mode="parked" title="Exit Theater to Parked Fullscreen">PARKED</button>
                <button type="button" class="ts-theater-btn" data-gear-mode="driving" title="Exit Theater to Driving Split-Screen">DRIVING</button>
              </div>
              <div class="ts-viewport-wrap" style="width:${vp.width}px;height:${vp.height}px;">
                <iframe
                  class="tesla-iframe"
                  style="width:${vp.width}px;height:${vp.height}px;color-scheme:${desc.theme === 'dark' ? 'only dark' : 'only light'};"
                  sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-presentation"
                  allow="autoplay; fullscreen"
                  referrerpolicy="no-referrer"
                  title="Tesla Theater Viewport (${escapeAttr(desc.profile.shortName)})"
                ></iframe>
                <div class="ts-glare-overlay${state.audits.glare ? ' active' : ''}"></div>
              </div>
            </div>
          </div>
        </div>
      `
        : `
        <div class="tesla-screen" data-theme="${desc.theme}">
          <div class="ts-body${isVertical ? ' layout-vertical' : ''}">
            ${stripHtml}
            <div class="ts-browser-pane" style="width:${vp.width}px;height:${RIGHT_TOP_H + CHROME_BAR_H + vp.height}px;">
              <div class="ts-right-top">
                <div class="ts-rt-left">
                  ${!showStrip && desc.profile.chromeStyle !== 'rear' ? `<div class="ts-gears" style="font-size:18px;">${gearHtml}</div>` : ''}
                  ${desc.profile.chromeStyle === 'rear' ? '<span class="ts-sb-pill">REAR PASSENGER DISPLAY</span>' : ''}
                  <span class="ts-clock">${nowTime}</span>
                  <span>68&deg;F</span>
                  <span>Nix</span>
                  ${state.compare ? `<span class="ts-sb-pill">${escapeHtml(desc.label)}</span>` : ''}
                </div>
                <div class="ts-rt-right">
                  <span>LTE</span>
                  <span>BT</span>
                  <span class="ts-airbag-pill">PASSENGER AIRBAG OFF</span>
                </div>
              </div>

              <div class="ts-browser-bar">
                <button type="button" class="ts-nav-btn" data-nav="back" title="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
                <button type="button" class="ts-nav-btn" data-nav="forward" title="Forward"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
                <button type="button" class="ts-nav-btn" data-nav="reload" title="Reload"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg></button>
                <button type="button" class="ts-nav-btn" data-nav="home" title="Tesla Speed Dial Start Page"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg></button>
                <form class="ts-addr-form">
                  <span class="ts-lock" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>
                  <input class="ts-addr-input" type="text" autocomplete="off" spellcheck="false" aria-label="Tesla Browser URL" value="${escapeAttr(state.url || 'tesla://start-page')}" />
                  <button type="submit" class="ts-go-btn">GO</button>
                </form>
                <span class="ts-vp-badge">${vp.width}&times;${vp.height}</span>
                <button
                  type="button"
                  class="ts-parked-btn${desc.mode === 'parked' ? ' active' : ''}"
                  data-gear-mode="${desc.mode === 'parked' ? 'driving' : 'parked'}"
                  title="${desc.mode === 'parked' ? 'Return to Driving Split-Screen' : 'Switch to Parked Fullscreen'}"
                >
                  ${
                    desc.mode === 'parked'
                      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg><span>DRIVING</span>'
                      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg><span>PARKED</span>'
                  }
                </button>
              </div>

              <div class="ts-viewport-wrap" style="width:${vp.width}px;height:${vp.height}px;">
                <iframe
                  class="tesla-iframe"
                  style="width:${vp.width}px;height:${vp.height}px;color-scheme:${desc.theme === 'dark' ? 'only dark' : 'only light'};"
                  sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-presentation"
                  allow="autoplay; fullscreen"
                  referrerpolicy="no-referrer"
                  title="Tesla Emulated Viewport (${escapeAttr(desc.profile.shortName)})"
                ></iframe>
                <div class="ts-glare-overlay${state.audits.glare ? ' active' : ''}"></div>
              </div>
            </div>
          </div>

          <div class="ts-dock">
            <button type="button" class="ts-dock-car-btn" data-car-ctrl="openDetect" title="Vehicle Controls &amp; Car Detection">
              <svg width="34" height="24" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
                <path d="M4 16h28l-2-6-4-5H10l-4 5-2 6z"/><path d="M6 16v3h4v-3M26 16v3h4v-3"/><line x1="9" y1="12" x2="27" y2="12"/>
              </svg>
            </button>

            <div class="ts-dock-stepper">
              <button type="button" class="ts-step-arrow" data-car-ctrl="tempDown" title="Cooler"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg></button>
              <span class="ts-temp-num">${state.carUi.cabinTemp}</span>
              <button type="button" class="ts-step-arrow" data-car-ctrl="tempUp" title="Warmer"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg></button>
            </div>

            <div class="ts-dock-apps">${buildDockAppsHtml()}</div>

            <div class="ts-dock-vol">
              <button type="button" class="ts-step-arrow" data-mp-act="voldown" title="Volume Down"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg></button>
              <span class="ts-vol-icon-wrap">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/></svg>
                <span class="ts-dock-vol-val">${state.media.volume}%</span>
              </span>
              <button type="button" class="ts-step-arrow" data-mp-act="volup" title="Volume Up"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg></button>
            </div>
          </div>
        </div>
      `;

      const iframeEl = unitEl.querySelector<HTMLIFrameElement>('.tesla-iframe')!;
      const addrInputEl = unitEl.querySelector<HTMLInputElement>('.ts-addr-input');
      const addrForm = unitEl.querySelector<HTMLFormElement>('.ts-addr-form');
      const glareEl = unitEl.querySelector<HTMLDivElement>('.ts-glare-overlay')!;

      if (addrForm && addrInputEl) {
        addrForm.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const raw = addrInputEl.value.trim();
          if (!raw || raw === 'tesla://start-page') {
            this.callbacks.onGoHome();
          } else {
            this.callbacks.onNavigate(raw);
          }
        });

        addrInputEl.addEventListener('focus', () => addrInputEl.select());
      }

      unitEl.querySelectorAll('[data-nav="back"]').forEach((el) => el.addEventListener('click', () => this.callbacks.onGoBack()));
      unitEl.querySelectorAll('[data-nav="forward"]').forEach((el) => el.addEventListener('click', () => this.callbacks.onGoForward()));
      unitEl.querySelectorAll('[data-nav="reload"]').forEach((el) => el.addEventListener('click', () => this.callbacks.onReload()));
      unitEl.querySelectorAll('[data-nav="home"]').forEach((el) => el.addEventListener('click', () => this.callbacks.onGoHome()));

      unitEl.querySelectorAll<HTMLButtonElement>('[data-mp-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.mpAct as WheelAction | undefined;
          if (act) this.callbacks.onWheelAction(act);
        });
      });

      unitEl.querySelectorAll<HTMLButtonElement>('[data-gear-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const m = btn.dataset.gearMode as DriveMode | undefined;
          if (m) this.callbacks.onModeToggle(m);
        });
      });

      unitEl.querySelectorAll<HTMLButtonElement>('[data-car-ctrl]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const c = btn.dataset.carCtrl as Parameters<StageCallbacks['onCarControl']>[0] | undefined;
          if (c) this.callbacks.onCarControl(c);
        });
      });

      unitEl.querySelectorAll<HTMLButtonElement>('[data-dock-url]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = btn.dataset.dockUrl;
          if (u) this.callbacks.onNavigate(u);
        });
      });

      unitEl.querySelectorAll<HTMLButtonElement>('[data-dock-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.dataset.dockAct === 'home') this.callbacks.onGoHome();
          else if (btn.dataset.dockAct === 'openDetect') this.callbacks.onCarControl('openDetect');
        });
      });

      iframeEl.addEventListener('load', () => {
        this.pushLiveSettingsToIframe(iframeEl, desc.theme, state);
      });

      slotEl.appendChild(unitEl);
      this.container.appendChild(slotEl);

      this.panes.push({
        descriptor: desc,
        slotEl,
        unitEl,
        iframeEl,
        addrInputEl,
        glareEl,
        outerW,
        outerH,
        lastIframeSrc: '',
      });
    }
  }

  private rescaleAll(): void {
    if (this.panes.length === 0) return;
    const padX = 20;
    const padY = 14;
    const gap = this.panes.length > 1 ? 14 : 0;
    const availW = Math.max(200, this.container.clientWidth - padX);
    const availH = Math.max(160, this.container.clientHeight - padY);
    const perPaneW = this.panes.length > 1 ? (availW - gap) / 2 : availW;

    // Use one shared scale across Compare panes so tap targets stay comparable 1:1
    let sharedScale = 1;
    for (const rp of this.panes) {
      const s = Math.min(perPaneW / rp.outerW, availH / rp.outerH, 1);
      sharedScale = Math.min(sharedScale, s);
    }
    const clamped = Math.max(0.12, sharedScale);

    for (const rp of this.panes) {
      rp.slotEl.style.width = `${Math.floor(rp.outerW * clamped)}px`;
      rp.slotEl.style.height = `${Math.floor(rp.outerH * clamped)}px`;
      rp.unitEl.style.transform = `scale(${clamped})`;
    }

    this.callbacks.onScaleChanged(Math.round(clamped * 100));
  }

  private updateClocks(): void {
    const t = formatClock();
    this.container.querySelectorAll<HTMLElement>('.ts-clock').forEach((el) => {
      el.textContent = t;
    });
  }
}

function formatClock(): string {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
