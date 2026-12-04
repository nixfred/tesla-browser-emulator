import {
  getFirmwarePreset,
  getProfile,
  getViewportForProfile,
  HARDWARE_PROFILES,
  type DriveMode,
  type FirmwareId,
  type ProfileId,
  type ThemeMode,
} from '../../worker/profiles';
import type { InspectResponsePayload } from '../../worker/inspect';
import { InspectorController } from './inspector';
import { computeScorecard } from './scorecard';
import { exportPngScreenshot } from './screenshot';
import { encodeCustomHeaders, StageController } from './stage';
import type {
  AppState,
  BridgeTelemetry,
  ComparePreset,
  TransportMode,
} from './types';
import { initWheelSimulator, renderWheelStatus, type WheelAction } from './wheel-sim';

const HISTORY_STORAGE_KEY = 'tesla_emu_history';
let consoleSeq = 1;

function normalizeInputUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'tesla://start-page') return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function recordRecentHistory(url: string): void {
  if (!url) return;
  try {
    const prev = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
    const list: string[] = Array.isArray(prev) ? prev.filter((x) => typeof x === 'string' && x !== url) : [];
    list.unshift(url);
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    // ignore storage errors
  }
}

function createInitialState(): AppState {
  const params = new URLSearchParams(location.search);
  const profile = getProfile(params.get('profile'));
  const profile2 = getProfile(params.get('profile2') || 'm3-mcu3');
  const mode: DriveMode = params.get('mode') === 'parked' ? 'parked' : 'driving';
  const theme: ThemeMode = params.get('theme') === 'light' ? 'light' : 'dark';
  const transport: TransportMode = params.get('proxy') === '0' ? 'direct' : 'proxy';
  const fwId: FirmwareId = getFirmwarePreset(params.get('fw') || profile.defaultFirmware).id;
  const compare = params.get('compare') === '1' || params.get('compare') === 'true';
  const cmpPresetParam = params.get('comparePreset');
  const comparePreset: ComparePreset =
    cmpPresetParam === 'day-night' || cmpPresetParam === 'mcu2-mcu3'
      ? cmpPresetParam
      : 'driving-parked';
  const rawUrl = params.get('url') || '';
  const url = normalizeInputUrl(rawUrl);

  return {
    url,
    profileId: profile.id,
    mode,
    theme,
    transport,
    fwId,
    customUa: params.get('ua') || '',
    customHeaders: [],
    customViewport: null,
    compare,
    comparePreset,
    profile2Id: profile2.id,
    audits: {
      touchCursor: true,
      noHover: true,
      tapAudit: false,
      glare: false,
      atomLag: false,
      bezel: true,
    },
    activeTab: 'score',
    history: [url],
    historyIndex: 0,
    media: {
      supported: true,
      metadata: null,
      playbackState: 'none',
      handlers: [],
      volume: 80,
    },
    telemetry: null,
    inspect: null,
    inspectLoading: false,
    inspectError: null,
    scorecard: null,
    consoleEntries: [],
    consoleFilter: 'all',
    lastScalePct: 100,
  };
}

function buildDeepLink(state: AppState, host: 'canonical' | 'short' | 'current'): string {
  const origin =
    host === 'short'
      ? 'https://tb.nixfred.com'
      : host === 'canonical'
        ? 'https://teslabrowser.nixfred.com'
        : location.origin;

  const params = new URLSearchParams();
  if (state.url) params.set('url', state.url);
  if (state.profileId !== 'm3-mcu2') params.set('profile', state.profileId);
  else if (state.url) params.set('profile', state.profileId);
  if (state.mode !== 'driving') params.set('mode', state.mode);
  if (state.theme !== 'dark') params.set('theme', state.theme);
  if (state.transport === 'direct') params.set('proxy', '0');
  const defaultFw = getProfile(state.profileId).defaultFirmware;
  if (state.fwId !== defaultFw) params.set('fw', state.fwId);
  if (state.fwId === 'custom' && state.customUa) params.set('ua', state.customUa);
  if (state.compare) {
    params.set('compare', '1');
    if (state.comparePreset !== 'driving-parked') params.set('comparePreset', state.comparePreset);
    if (state.comparePreset === 'mcu2-mcu3') params.set('profile2', state.profile2Id);
  }
  const qs = params.toString();
  return qs ? `${origin}/?${qs}` : `${origin}/`;
}

function syncBrowserUrl(state: AppState): void {
  try {
    const next = buildDeepLink(state, 'current');
    const urlObj = new URL(next);
    history.replaceState(null, '', `${urlObj.pathname}${urlObj.search}`);
  } catch {
    // ignore
  }
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function showToast(msg: string): void {
  const el = document.getElementById('toastEl');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

async function copyToClipboard(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(label);
  }
}

function bootstrap(): void {
  const state = createInitialState();

  const profileSelect = document.getElementById('profileSelect') as unknown as HTMLSelectElement;
  const profile2Select = document.getElementById('profile2Select') as unknown as HTMLSelectElement;
  const stageCanvas = document.getElementById('stageCanvas')!;
  const inspectorBody = document.getElementById('inspectorBody')!;
  const compareBar = document.getElementById('compareBar')!;
  const compareBtn = document.getElementById('compareBtn')!;
  const stageTelemetryEl = document.getElementById('stageTelemetry')!;
  const auditSummaryChip = document.getElementById('auditSummaryChip')!;

  // Populate hardware profile dropdowns (all 6 profiles)
  for (const p of HARDWARE_PROFILES) {
    const opt1 = document.createElement('option');
    opt1.value = p.id;
    opt1.textContent = p.name;
    profileSelect.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = p.id;
    opt2.textContent = p.shortName;
    profile2Select.appendChild(opt2);
  }

  let inspectAbort: AbortController | null = null;

  async function runInspect(runDiff = true): Promise<void> {
    if (!state.url) {
      state.inspect = null;
      state.inspectError = null;
      state.inspectLoading = false;
      inspector.render(state);
      return;
    }

    inspectAbort?.abort();
    inspectAbort = new AbortController();
    state.inspectLoading = true;
    state.inspectError = null;
    inspector.render(state);

    const params = new URLSearchParams();
    params.set('url', state.url);
    params.set('fw', state.fwId);
    params.set('diff', runDiff ? '1' : '0');
    if (state.fwId === 'custom' && state.customUa) params.set('ua', state.customUa);
    const hdrB64 = encodeCustomHeaders(state.customHeaders);
    if (hdrB64) params.set('headers', hdrB64);

    try {
      const res = await fetch(`/api/inspect?${params.toString()}`, { signal: inspectAbort.signal });
      const data = (await res.json()) as { ok?: boolean; error?: string } & Partial<InspectResponsePayload>;
      if (!res.ok || !data.ok) {
        state.inspect = null;
        state.inspectError = data.error || `HTTP ${res.status}`;
      } else {
        state.inspect = data as InspectResponsePayload;
        state.inspectError = null;
        if (state.telemetry) {
          state.scorecard = computeScorecard(state.telemetry, state.inspect, state.profileId, state.fwId);
        }
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      state.inspectError = err instanceof Error ? err.message : 'Inspect failed';
    } finally {
      state.inspectLoading = false;
      renderAllMeta();
      inspector.render(state);
    }
  }

  function renderAllMeta(): void {
    profileSelect.value = state.profileId;
    profile2Select.value = state.profile2Id;

    document.getElementById('modeDrivingBtn')?.classList.toggle('active', state.mode === 'driving');
    document.getElementById('modeParkedBtn')?.classList.toggle('active', state.mode === 'parked');
    document.getElementById('themeDarkBtn')?.classList.toggle('active', state.theme === 'dark');
    document.getElementById('themeLightBtn')?.classList.toggle('active', state.theme === 'light');
    document.getElementById('modeProxyBtn')?.classList.toggle('active', state.transport === 'proxy');
    document.getElementById('modeDirectBtn')?.classList.toggle('active', state.transport === 'direct');

    compareBtn.classList.toggle('active', state.compare);
    compareBar.classList.toggle('hidden', !state.compare);
    compareBar.querySelectorAll<HTMLButtonElement>('[data-cmp-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cmpPreset === state.comparePreset);
    });

    // Audit buttons
    const auditIds: Array<[keyof AppState['audits'], string]> = [
      ['touchCursor', 'togTouchCursor'],
      ['noHover', 'togNoHover'],
      ['tapAudit', 'togTapAudit'],
      ['glare', 'togGlare'],
      ['atomLag', 'togAtomLag'],
      ['bezel', 'togBezel'],
    ];
    for (const [key, id] of auditIds) {
      document.getElementById(id)?.classList.toggle('on', state.audits[key]);
    }

    const profile = getProfile(state.profileId);
    const vp = getViewportForProfile(profile, state.mode, state.customViewport);
    const fw = getFirmwarePreset(state.fwId);
    auditSummaryChip.textContent = profile.strictAtom ? 'Atom Strict' : 'Ryzen 60fps';

    let statusPart = 'Start Page';
    if (state.url) {
      if (state.transport === 'direct') {
        statusPart = 'Direct Iframe';
      } else if (state.inspect) {
        const adapted = state.inspect.diff?.adaptedForTesla ? ' · Tesla UI Detected' : '';
        statusPart = `Proxy: ${state.inspect.tesla.status} OK${adapted}`;
      } else if (state.telemetry?.proxyMeta) {
        statusPart = `Proxy: ${state.telemetry.proxyMeta.status} OK`;
      } else {
        statusPart = 'Proxy Loading...';
      }
    }

    stageTelemetryEl.textContent = `Viewport: ${vp.width}×${vp.height} (Scale ${state.lastScalePct}%) | UA: ${fw.shortLabel} | ${statusPart}`;
    renderWheelStatus(state.media);
    syncBrowserUrl(state);
  }

  function navigateTo(rawUrl: string, pushHistory = true): void {
    const nextUrl = normalizeInputUrl(rawUrl);
    state.url = nextUrl;
    state.telemetry = null;
    state.scorecard = null;
    state.inspect = null;
    state.inspectError = null;
    state.media = {
      supported: true,
      metadata: null,
      playbackState: 'none',
      handlers: [],
      volume: state.media.volume,
    };

    if (pushHistory) {
      if (state.history[state.historyIndex] !== nextUrl) {
        state.history = state.history.slice(0, state.historyIndex + 1);
        state.history.push(nextUrl);
        state.historyIndex = state.history.length - 1;
      }
    }
    if (nextUrl) recordRecentHistory(nextUrl);

    stage.render(state, true);
    renderAllMeta();
    inspector.render(state);

    if (nextUrl && state.transport === 'proxy') {
      void runInspect(true);
    }
  }

  const stage = new StageController(stageCanvas, {
    onNavigate: (u) => navigateTo(u, true),
    onGoBack: () => {
      if (state.historyIndex > 0) {
        state.historyIndex--;
        navigateTo(state.history[state.historyIndex], false);
      }
    },
    onGoForward: () => {
      if (state.historyIndex < state.history.length - 1) {
        state.historyIndex++;
        navigateTo(state.history[state.historyIndex], false);
      }
    },
    onReload: () => {
      stage.reloadAll(state);
      if (state.url && state.transport === 'proxy') void runInspect(true);
    },
    onGoHome: () => navigateTo('', true),
    onWheelAction: (act) => handleWheelAction(act),
    onScaleChanged: (pct) => {
      if (state.lastScalePct !== pct) {
        state.lastScalePct = pct;
        renderAllMeta();
      }
    },
  });

  const inspector = new InspectorController(inspectorBody, {
    onSelectTab: (tab) => {
      state.activeTab = tab;
      inspector.render(state);
    },
    onRunDiffInspect: () => {
      void runInspect(true);
    },
    onApplyUaConfig: (fwId, customUa, customHeaders, customViewport) => {
      state.fwId = fwId;
      state.customUa = customUa;
      state.customHeaders = customHeaders;
      state.customViewport = customViewport;
      stage.render(state, true);
      renderAllMeta();
      if (state.url && state.transport === 'proxy') void runInspect(true);
      showToast('UA & viewport settings applied');
    },
    onCopyText: (txt, lbl) => {
      void copyToClipboard(txt, lbl);
    },
    onClearConsole: () => {
      state.consoleEntries = [];
      inspector.render(state);
    },
    onSetConsoleFilter: (f) => {
      state.consoleFilter = f;
      inspector.render(state);
    },
  });

  function handleWheelAction(action: WheelAction): void {
    if (action === 'volup') {
      state.media.volume = Math.min(100, state.media.volume + 10);
    } else if (action === 'voldown') {
      state.media.volume = Math.max(0, state.media.volume - 10);
    }
    stage.sendWheelAction(action);
    stage.updateMediaDisplays(state.media);
    renderWheelStatus(state.media);
  }

  initWheelSimulator(handleWheelAction);

  // ---------------- TOP BAR EVENT WIRING ----------------
  profileSelect.addEventListener('change', () => {
    const nextProfile = getProfile(profileSelect.value);
    const prevDefaultFw = getProfile(state.profileId).defaultFirmware;
    state.profileId = nextProfile.id;
    // Automatically track MCU default firmware unless user explicitly picked custom/another preset
    if (state.fwId === prevDefaultFw) {
      state.fwId = nextProfile.defaultFirmware;
    }
    stage.render(state, false);
    renderAllMeta();
    inspector.render(state);
  });

  profile2Select.addEventListener('change', () => {
    state.profile2Id = getProfile(profile2Select.value).id;
    state.comparePreset = 'mcu2-mcu3';
    stage.render(state, false);
    renderAllMeta();
  });

  document.getElementById('modeDrivingBtn')?.addEventListener('click', () => {
    state.mode = 'driving';
    stage.render(state, false);
    renderAllMeta();
  });
  document.getElementById('modeParkedBtn')?.addEventListener('click', () => {
    state.mode = 'parked';
    stage.render(state, false);
    renderAllMeta();
  });

  document.getElementById('themeDarkBtn')?.addEventListener('click', () => {
    state.theme = 'dark';
    stage.render(state, false);
    renderAllMeta();
  });
  document.getElementById('themeLightBtn')?.addEventListener('click', () => {
    state.theme = 'light';
    stage.render(state, false);
    renderAllMeta();
  });

  document.getElementById('modeProxyBtn')?.addEventListener('click', () => {
    if (state.transport === 'proxy') return;
    state.transport = 'proxy';
    stage.render(state, true);
    renderAllMeta();
    inspector.render(state);
    if (state.url) void runInspect(true);
  });
  document.getElementById('modeDirectBtn')?.addEventListener('click', () => {
    if (state.transport === 'direct') return;
    state.transport = 'direct';
    state.scorecard = null;
    stage.render(state, true);
    renderAllMeta();
    inspector.render(state);
    showToast('Direct iframe mode (no proxy / no UA spoof)');
  });

  compareBtn.addEventListener('click', () => {
    state.compare = !state.compare;
    stage.render(state, false);
    renderAllMeta();
  });

  compareBar.querySelectorAll<HTMLButtonElement>('[data-cmp-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.cmpPreset as ComparePreset;
      state.comparePreset = preset;
      if (preset === 'mcu2-mcu3') {
        state.profileId = 'm3-mcu2';
        state.fwId = 'tesla-2026-mcu2';
        state.profile2Id = 'm3-mcu3';
      }
      stage.render(state, false);
      renderAllMeta();
    });
  });

  // Audit Toggle Buttons
  document.querySelectorAll<HTMLButtonElement>('[data-audit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.audit as keyof AppState['audits'];
      state.audits[key] = !state.audits[key];
      if (key === 'bezel') {
        stage.render(state, false);
      } else {
        stage.pushLiveSettingsToAll(state);
      }
      renderAllMeta();
    });
  });

  // Grade pill jumps straight to Scorecard tab
  document.getElementById('gradePill')?.addEventListener('click', () => {
    state.activeTab = 'score';
    inspector.render(state);
  });

  // Popovers (PNG Shot & Copy Link)
  const pngPopover = document.getElementById('pngPopover')!;
  const linkPopover = document.getElementById('linkPopover')!;

  function closePopovers(): void {
    pngPopover.classList.add('hidden');
    linkPopover.classList.add('hidden');
  }

  document.getElementById('pngBtn')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const wasHidden = pngPopover.classList.contains('hidden');
    closePopovers();
    if (wasHidden) pngPopover.classList.remove('hidden');
  });

  document.getElementById('copyLinkBtn')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const wasHidden = linkPopover.classList.contains('hidden');
    closePopovers();
    if (wasHidden) linkPopover.classList.remove('hidden');
  });

  document.addEventListener('click', (ev) => {
    const target = ev.target as Element;
    if (!target.closest('.popover-anchor')) {
      closePopovers();
    }
  });

  document.getElementById('pngDownloadBtn')?.addEventListener('click', async () => {
    const includeBezel = (document.getElementById('pngIncludeBezel') as HTMLInputElement).checked;
    const includeBadge = (document.getElementById('pngIncludeBadge') as HTMLInputElement).checked;
    closePopovers();
    showToast('Rendering PNG screenshot...');
    const res = await exportPngScreenshot(state, stage.getPrimaryIframe(), {
      includeBezel,
      includeBadge,
    });
    if (res.ok) {
      showToast(res.note ? `Saved ${res.filename} (${res.note})` : `Saved ${res.filename}`);
    } else {
      showToast(res.note || 'PNG export failed');
    }
  });

  document.getElementById('copyCanonicalBtn')?.addEventListener('click', () => {
    closePopovers();
    void copyToClipboard(buildDeepLink(state, 'canonical'), 'Copied teslabrowser.nixfred.com link');
  });

  document.getElementById('copyShortBtn')?.addEventListener('click', () => {
    closePopovers();
    void copyToClipboard(buildDeepLink(state, 'short'), 'Copied short tb.nixfred.com link');
  });

  // About Modal
  const aboutModal = document.getElementById('aboutModal')!;
  document.getElementById('aboutBtn')?.addEventListener('click', () => aboutModal.classList.remove('hidden'));
  document.getElementById('closeAboutBtn')?.addEventListener('click', () => aboutModal.classList.add('hidden'));
  aboutModal.addEventListener('click', (ev) => {
    if (ev.target === aboutModal) aboutModal.classList.add('hidden');
  });

  // ---------------- IFRAME POSTMESSAGE BRIDGE ----------------
  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;

    // Start Page messages
    if (msg.source === 'tesla-start') {
      if (msg.type === 'tesla:navigate' && typeof msg.url === 'string') {
        navigateTo(msg.url, true);
      } else if (msg.type === 'tesla:apply-preset' && msg.preset) {
        const pr = msg.preset as Record<string, unknown>;
        if (typeof pr.profile === 'string') {
          state.profileId = getProfile(pr.profile).id;
          state.fwId = getProfile(pr.profile).defaultFirmware;
        }
        if (pr.mode === 'driving' || pr.mode === 'parked') state.mode = pr.mode;
        if (pr.theme === 'dark' || pr.theme === 'light') state.theme = pr.theme;
        state.compare = Boolean(pr.compare);
        if (
          pr.comparePreset === 'driving-parked' ||
          pr.comparePreset === 'day-night' ||
          pr.comparePreset === 'mcu2-mcu3'
        ) {
          state.comparePreset = pr.comparePreset;
        }
        if (typeof pr.url === 'string') {
          navigateTo(pr.url, true);
        } else {
          stage.render(state, false);
          renderAllMeta();
        }
      }
      return;
    }

    // Tesla Bridge Shim messages
    if (msg.source !== 'tesla-bridge') return;
    const isPrimary = !msg.paneId || msg.paneId === 'primary';

    switch (msg.type) {
      case 'tesla:ready':
        if (isPrimary && typeof msg.finalUrl === 'string') {
          state.url = msg.finalUrl;
          stage.updateAddressBars(msg.finalUrl);
          renderAllMeta();
        }
        break;

      case 'tesla:navigate':
        if (typeof msg.url === 'string') {
          navigateTo(msg.url, true);
        }
        break;

      case 'tesla:url-changed':
        if (isPrimary && typeof msg.url === 'string') {
          state.url = msg.url;
          stage.updateAddressBars(msg.url);
          syncBrowserUrl(state);
        }
        break;

      case 'tesla:media-state':
        if (isPrimary) {
          state.media = {
            supported: Boolean(msg.supported),
            metadata: msg.metadata ?? null,
            playbackState: String(msg.playbackState || 'none'),
            handlers: Array.isArray(msg.handlers) ? msg.handlers : [],
            volume: typeof msg.volume === 'number' ? msg.volume : state.media.volume,
          };
          stage.updateMediaDisplays(state.media);
          renderWheelStatus(state.media);
          if (state.telemetry) {
            state.telemetry.media.registeredHandlers = state.media.handlers;
            state.telemetry.media.hasMetadata = Boolean(state.media.metadata?.title || state.media.metadata?.artist);
            state.telemetry.media.metadata = state.media.metadata;
            state.telemetry.media.playbackState = state.media.playbackState;
            state.scorecard = computeScorecard(state.telemetry, state.inspect, state.profileId, state.fwId);
            inspector.render(state);
          }
        }
        break;

      case 'tesla:wheel-ack':
        if (isPrimary) {
          state.consoleEntries.push({
            id: consoleSeq++,
            level: 'info',
            text: `[Wheel Sim] ${msg.action} -> ${msg.handledBy}`,
            ts: Date.now(),
            paneId: 'primary',
          });
          if (state.consoleEntries.length > 200) state.consoleEntries.shift();
          inspector.render(state);
        }
        break;

      case 'tesla:console': {
        const level =
          msg.level === 'error' || msg.level === 'warn' || msg.level === 'info' ? msg.level : 'log';
        const args = Array.isArray(msg.args) ? msg.args.join(' ') : String(msg.args ?? '');
        state.consoleEntries.push({
          id: consoleSeq++,
          level,
          text: args,
          ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
          paneId: String(msg.paneId || 'primary'),
        });
        if (state.consoleEntries.length > 200) state.consoleEntries.shift();
        if (state.activeTab === 'console') {
          inspector.render(state);
        } else {
          const cntEl = document.getElementById('consoleCount');
          if (cntEl) cntEl.textContent = String(state.consoleEntries.length);
        }
        break;
      }

      case 'tesla:telemetry':
        if (isPrimary && msg.data) {
          state.telemetry = msg.data as BridgeTelemetry;
          state.scorecard = computeScorecard(state.telemetry, state.inspect, state.profileId, state.fwId);
          renderAllMeta();
          inspector.render(state);
        }
        break;
    }
  });

  // Initial render
  stage.render(state, true);
  renderAllMeta();
  inspector.render(state);
  if (state.url && state.transport === 'proxy') {
    void runInspect(true);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
