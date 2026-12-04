import {
  getFirmwarePreset,
  getProfile,
  getViewportForProfile,
  type DriveMode,
  type FirmwareId,
  type HardwareProfile,
  type ProfileId,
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
}

const TOP_BAR_H = 54;
const CHROME_BAR_H = 66;
const DOCK_H = 76;
const BEZEL_PAD = 26;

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

  // mcu2-mcu3 or custom profile2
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

function buildCarSvg(profile: HardwareProfile, isDriving: boolean): string {
  const laneColor = isDriving ? '#3b82f6' : '#475569';
  if (profile.chromeStyle === 'cybertruck') {
    return `<svg class="ts-car-svg" viewBox="0 0 360 440" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <line x1="65" y1="30" x2="25" y2="420" stroke="${laneColor}" stroke-width="4" stroke-dasharray="16 14" opacity="0.7"/>
      <line x1="295" y1="30" x2="335" y2="420" stroke="${laneColor}" stroke-width="4" stroke-dasharray="16 14" opacity="0.7"/>
      <polygon points="180,62 246,112 240,348 180,370 120,348 114,112" fill="#3a424d" stroke="#8d99a8" stroke-width="3"/>
      <polygon points="180,96 226,138 222,202 138,202 134,138" fill="#12171f" stroke="#22d3ee" stroke-width="1.5"/>
      <polygon points="140,214 220,214 216,326 144,326" fill="#232931" stroke="#64748b" stroke-width="1.5"/>
      <line x1="126" y1="108" x2="234" y2="108" stroke="#e6edf7" stroke-width="4"/>
      <line x1="130" y1="348" x2="230" y2="348" stroke="#e31937" stroke-width="5"/>
      <text x="180" y="278" text-anchor="middle" fill="#9aa7bc" font-family="monospace" font-size="14" font-weight="700">${profile.carLabel}</text>
    </svg>`;
  }

  return `<svg class="ts-car-svg" viewBox="0 0 360 440" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M 78 24 L 22 420" stroke="${laneColor}" stroke-width="4" stroke-dasharray="18 14" opacity="0.75"/>
    <path d="M 282 24 L 338 420" stroke="${laneColor}" stroke-width="4" stroke-dasharray="18 14" opacity="0.75"/>
    <ellipse cx="180" cy="222" rx="74" ry="154" fill="rgba(59,130,246,0.08)"/>
    <rect x="114" y="68" width="132" height="296" rx="54" fill="#2d394c" stroke="#687c9b" stroke-width="3"/>
    <path d="M132 138 Q180 112 228 138 L220 202 Q180 192 140 202 Z" fill="#101620" stroke="#3b82f6" stroke-width="1.5"/>
    <path d="M140 212 Q180 205 220 212 L214 298 Q180 314 146 298 Z" fill="#182130" stroke="#475569" stroke-width="1.5"/>
    <rect x="128" y="80" width="28" height="7" rx="3" fill="#e6edf7" opacity="0.9"/>
    <rect x="204" y="80" width="28" height="7" rx="3" fill="#e6edf7" opacity="0.9"/>
    <rect x="132" y="346" width="32" height="6" rx="3" fill="#e31937"/>
    <rect x="196" y="346" width="32" height="6" rx="3" fill="#e31937"/>
    <text x="180" y="264" text-anchor="middle" fill="#9aa7bc" font-family="monospace" font-size="15" font-weight="700">${profile.carLabel}</text>
  </svg>`;
}

interface RenderedPane {
  descriptor: PaneDescriptor;
  slotEl: HTMLDivElement;
  unitEl: HTMLDivElement;
  iframeEl: HTMLIFrameElement;
  addrInputEl: HTMLInputElement;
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

    // Update themes, glare, address bar, media player, and iframe sources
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

      if (document.activeElement !== rp.addrInputEl) {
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
        // Push live theme + audit toggles without reloading the iframe
        this.pushLiveSettingsToIframe(rp.iframeEl, desc.theme, state);
      }
    }

    this.updateMediaDisplays(state.media);
    this.rescaleAll();
  }

  reloadAll(state: AppState): void {
    for (const rp of this.panes) {
      const src = buildIframeSrc(state, rp.descriptor);
      rp.lastIframeSrc = src;
      // Bust iframe cache cleanly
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

  requestTelemetry(): void {
    for (const rp of this.panes) {
      try {
        rp.iframeEl.contentWindow?.postMessage(
          { source: 'tesla-host', type: 'tesla:request-telemetry' },
          '*'
        );
      } catch {
        // ignore
      }
    }
  }

  updateAddressBars(url: string): void {
    for (const rp of this.panes) {
      if (document.activeElement !== rp.addrInputEl) {
        rp.addrInputEl.value = url || 'tesla://start-page';
      }
    }
  }

  updateMediaDisplays(media: MediaBridgeState): void {
    const title = media.metadata?.title || 'MediaSession Standby';
    const artist =
      media.metadata?.artist ||
      (media.handlers.length > 0
        ? `Ready (${media.handlers.join(', ')})`
        : 'Load NIX/FM to test wheel controls');
    const playLabel = media.playbackState === 'playing' ? '||' : '>';

    for (const rp of this.panes) {
      const titleEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-title');
      const artistEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-artist');
      const artEl = rp.unitEl.querySelector<HTMLElement>('.ts-mp-art');
      const playEl = rp.unitEl.querySelector<HTMLElement>('[data-mp-play]');
      const volEl = rp.unitEl.querySelector<HTMLElement>('.ts-dock-vol-val');

      if (titleEl) titleEl.textContent = title;
      if (artistEl) artistEl.textContent = artist;
      if (playEl) playEl.textContent = playLabel;
      if (volEl) volEl.textContent = `${media.volume}%`;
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
      const showStrip = desc.profile.hasDrivingStrip && desc.mode === 'driving';
      const bezelPad = state.audits.bezel ? BEZEL_PAD : 0;

      const stripW = showStrip && !isVertical ? Math.max(460, desc.profile.panel.width - vp.width) : 0;
      const stripH =
        showStrip && isVertical
          ? Math.max(420, desc.profile.panel.height - vp.height - TOP_BAR_H - CHROME_BAR_H - DOCK_H)
          : 0;

      const screenW = vp.width + stripW;
      const screenH = TOP_BAR_H + stripH + CHROME_BAR_H + vp.height + DOCK_H;
      const outerW = screenW + bezelPad * 2;
      const outerH = screenH + bezelPad * 2;

      const slotEl = document.createElement('div');
      slotEl.className = 'tesla-slot';

      const unitEl = document.createElement('div');
      unitEl.className = `tesla-unit style-${desc.profile.chromeStyle}${state.audits.bezel ? '' : ' no-bezel'}`;
      unitEl.style.width = `${outerW}px`;
      unitEl.style.height = `${outerH}px`;

      const nowTime = formatClock();
      const gearHtml =
        desc.mode === 'driving'
          ? '<span>P</span><span>R</span><span>N</span><span class="gear-active">D</span>'
          : '<span class="gear-active">P</span><span>R</span><span>N</span><span>D</span>';

      const stripHtml = showStrip
        ? `<div class="ts-drive-strip" style="${isVertical ? `height:${stripH}px;flex:none;` : `width:${stripW}px;flex:none;`}">
            <div class="ts-speed-block">
              <span class="ts-speed-num">${desc.mode === 'driving' ? '65' : '0'}</span>
              <span class="ts-speed-unit">MPH</span>
              <span class="ts-ap-badge">AP</span>
            </div>
            <div class="ts-car-stage">${buildCarSvg(desc.profile, desc.mode === 'driving')}</div>
            <div class="ts-mini-player">
              <div class="ts-mp-top">
                <div class="ts-mp-art">MEDIA</div>
                <div class="ts-mp-meta">
                  <div class="ts-mp-title">MediaSession Standby</div>
                  <div class="ts-mp-artist">Tesla In-Car Audio</div>
                </div>
                <span class="ts-mp-src">MS</span>
              </div>
              <div class="ts-mp-controls">
                <button type="button" class="ts-mp-btn" data-mp-act="previoustrack" title="Previous">&laquo;</button>
                <button type="button" class="ts-mp-btn" data-mp-act="playpause" data-mp-play="1" title="Play/Pause">&gt;</button>
                <button type="button" class="ts-mp-btn" data-mp-act="nexttrack" title="Next">&raquo;</button>
              </div>
            </div>
          </div>`
        : '';

      unitEl.innerHTML = `
        <div class="tesla-screen" data-theme="${desc.theme}">
          <div class="ts-statusbar">
            <div class="ts-sb-left">
              ${desc.profile.chromeStyle !== 'rear' ? `<div class="ts-gears">${gearHtml}</div>` : '<span class="ts-sb-pill">REAR DISPLAY</span>'}
              <div class="ts-batt">
                <span class="ts-batt-icon"><span class="ts-batt-fill"></span></span>
                <span>78% · 248 mi</span>
              </div>
            </div>
            <div class="ts-sb-center">
              <span class="ts-clock">${nowTime}</span>
              <span>68&deg;F</span>
              ${state.compare ? `<span class="ts-sb-pill">${escapeHtml(desc.label)}</span>` : ''}
            </div>
            <div class="ts-sb-right">
              <span>LTE</span>
              <span>BT</span>
              <span>Nix</span>
            </div>
          </div>

          <div class="ts-body${isVertical ? ' layout-vertical' : ''}">
            ${stripHtml}
            <div class="ts-browser-pane" style="width:${vp.width}px;height:${CHROME_BAR_H + vp.height}px;">
              <div class="ts-browser-bar">
                <button type="button" class="ts-nav-btn" data-nav="back" title="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
                <button type="button" class="ts-nav-btn" data-nav="forward" title="Forward"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
                <button type="button" class="ts-nav-btn" data-nav="reload" title="Reload"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg></button>
                <button type="button" class="ts-nav-btn" data-nav="home" title="Tesla Speed Dial Start Page"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg></button>
                <form class="ts-addr-form">
                  <span class="ts-lock" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>
                  <input class="ts-addr-input" type="text" autocomplete="off" spellcheck="false" aria-label="Tesla Browser URL" value="${escapeAttr(state.url || 'tesla://start-page')}" />
                  <button type="submit" class="ts-go-btn">GO</button>
                </form>
                <span class="ts-vp-badge">${vp.width}&times;${vp.height}</span>
              </div>
              <div class="ts-viewport-wrap" style="width:${vp.width}px;height:${vp.height}px;">
                <iframe
                  class="tesla-iframe"
                  style="width:${vp.width}px;height:${vp.height}px;"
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
            <div class="ts-dock-climate"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17h14v-5l-2-5H7l-2 5v5z"/><circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/></svg><span>68&deg;</span></div>
            <div class="ts-dock-apps">
              <span class="ts-dock-icon">NAV</span>
              <span class="ts-dock-icon active">WEB</span>
              <span class="ts-dock-icon">FM</span>
              <span class="ts-dock-icon">CALL</span>
              <span class="ts-dock-icon">APPS</span>
            </div>
            <div class="ts-dock-vol">
              <span>68&deg;</span>
              <span>VOL <strong class="ts-dock-vol-val">${state.media.volume}%</strong></span>
            </div>
          </div>
        </div>
      `;

      const iframeEl = unitEl.querySelector<HTMLIFrameElement>('.tesla-iframe')!;
      const addrInputEl = unitEl.querySelector<HTMLInputElement>('.ts-addr-input')!;
      const addrForm = unitEl.querySelector<HTMLFormElement>('.ts-addr-form')!;
      const glareEl = unitEl.querySelector<HTMLDivElement>('.ts-glare-overlay')!;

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

      unitEl.querySelector('[data-nav="back"]')?.addEventListener('click', () => this.callbacks.onGoBack());
      unitEl.querySelector('[data-nav="forward"]')?.addEventListener('click', () => this.callbacks.onGoForward());
      unitEl.querySelector('[data-nav="reload"]')?.addEventListener('click', () => this.callbacks.onReload());
      unitEl.querySelector('[data-nav="home"]')?.addEventListener('click', () => this.callbacks.onGoHome());

      unitEl.querySelectorAll<HTMLButtonElement>('[data-mp-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.mpAct as WheelAction | undefined;
          if (act) this.callbacks.onWheelAction(act);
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
    const padX = 24;
    const padY = 18;
    const gap = this.panes.length > 1 ? 14 : 0;
    const availW = Math.max(200, this.container.clientWidth - padX);
    const availH = Math.max(160, this.container.clientHeight - padY);
    const perPaneW = this.panes.length > 1 ? (availW - gap) / 2 : availW;

    let primaryScale = 1;
    for (let i = 0; i < this.panes.length; i++) {
      const rp = this.panes[i];
      const s = Math.min(perPaneW / rp.outerW, availH / rp.outerH, 1);
      const clamped = Math.max(0.12, s);
      rp.slotEl.style.width = `${Math.floor(rp.outerW * clamped)}px`;
      rp.slotEl.style.height = `${Math.floor(rp.outerH * clamped)}px`;
      rp.unitEl.style.transform = `scale(${clamped})`;
      if (i === 0) primaryScale = clamped;
    }

    this.callbacks.onScaleChanged(Math.round(primaryScale * 100));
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
