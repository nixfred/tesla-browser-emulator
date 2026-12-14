/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Tesla Browser Emulator — Injected Same-Origin Bridge Shim
 * Executes synchronously at the top of <head> inside every /api/proxy page.
 * Works identically across Chrome, Brave, and Firefox with zero extensions.
 */
(() => {
  const win = window as any;
  if (win.__TESLA_SHIM_LOADED__) return;
  win.__TESLA_SHIM_LOADED__ = true;

  interface ShimConfig {
    finalUrl: string;
    proxyOrigin: string;
    fwId: string;
    fwLabel: string;
    ua: string;
    customUa: string;
    customHeadersB64: string;
    platform: string;
    vendor: string;
    chromiumMajor: string | null;
    teslaYear: string | null;
    theme: 'dark' | 'light';
    profileId: string;
    paneId: string;
    geo?: { lat: number; lng: number; tz: string } | null;
    hardware?: {
      panelWidth: number;
      panelHeight: number;
      cores: number;
      memoryGb: number;
      gpuVendor: string;
      gpuRenderer: string;
      mcuTier: string;
    };
    meta: {
      status: number;
      hops: number;
      frameBlockedUpstream: boolean;
      hasVaryUserAgent: boolean;
      signals: string[];
      contentBytes: number;
    };
  }

  const cfg: ShimConfig = win.__TESLA_EMU_CONFIG__ || {
    finalUrl: location.href,
    proxyOrigin: location.origin,
    fwId: 'tesla-2026-mcu2',
    fwLabel: 'Tesla/2026.2.6 (MCU2 Atom)',
    ua: navigator.userAgent,
    customUa: '',
    customHeadersB64: '',
    platform: 'Linux x86_64',
    vendor: 'Google Inc.',
    chromiumMajor: '114',
    teslaYear: '2026',
    theme: 'dark',
    profileId: 'm3-mcu2',
    paneId: 'primary',
    meta: {
      status: 200,
      hops: 1,
      frameBlockedUpstream: false,
      hasVaryUserAgent: false,
      signals: [],
      contentBytes: 0,
    },
  };

  let virtualUrl = cfg.finalUrl;
  let currentTheme: 'dark' | 'light' = cfg.theme === 'light' ? 'light' : 'dark';
  let touchCursorEnabled = true;
  let noHoverEnabled = true;
  let tapAuditEnabled = false;
  let atomLagEnabled = false;

  function postToHost(type: string, payload: Record<string, unknown> = {}): void {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: 'tesla-bridge', type, paneId: cfg.paneId, ...payload }, '*');
      }
    } catch {
      // ignore cross-context failures
    }
  }

  // =========================================================================
  // 1. NAVIGATOR & USER-AGENT SPOOFING (Chrome, Brave, Firefox)
  // =========================================================================
  function defineNavigatorProp(prop: string, value: unknown): void {
    try {
      Object.defineProperty(Navigator.prototype, prop, {
        get: () => value,
        configurable: true,
      });
    } catch {
      try {
        Object.defineProperty(navigator, prop, {
          get: () => value,
          configurable: true,
        });
      } catch {
        // non-configurable in some environments
      }
    }
  }

  defineNavigatorProp('userAgent', cfg.ua);
  defineNavigatorProp('platform', cfg.platform || 'Linux x86_64');
  defineNavigatorProp('maxTouchPoints', 10);
  defineNavigatorProp('vendor', cfg.vendor ?? 'Google Inc.');

  // Hardware & Display Fingerprint Spoofing (so sites accurately detect the emulated Tesla model & MCU)
  const hw = cfg.hardware || {
    panelWidth: 1920,
    panelHeight: 1200,
    cores: 4,
    memoryGb: 4,
    gpuVendor: 'Intel Open Source Technology Center',
    gpuRenderer: 'Mesa Intel(R) HD Graphics 505 (APL)',
    mcuTier: 'MCU2',
  };
  defineNavigatorProp('hardwareConcurrency', hw.cores);
  defineNavigatorProp('deviceMemory', hw.memoryGb);

  function defineScreenProp(prop: string, value: number): void {
    try {
      Object.defineProperty(Screen.prototype, prop, { get: () => value, configurable: true });
    } catch {
      try {
        Object.defineProperty(window.screen, prop, { get: () => value, configurable: true });
      } catch {
        // ignore non-configurable
      }
    }
  }
  defineScreenProp('width', hw.panelWidth);
  defineScreenProp('height', hw.panelHeight);
  defineScreenProp('availWidth', hw.panelWidth);
  defineScreenProp('availHeight', hw.panelHeight);

  // Spoof WebGL UNMASKED_VENDOR_WEBGL (0x9245) & UNMASKED_RENDERER_WEBGL (0x9246)
  for (const GlCtor of [win.WebGLRenderingContext, win.WebGL2RenderingContext]) {
    if (!GlCtor || !GlCtor.prototype || !GlCtor.prototype.getParameter) continue;
    const origGetParam = GlCtor.prototype.getParameter;
    GlCtor.prototype.getParameter = function (this: any, pname: number) {
      if (pname === 0x9245) return hw.gpuVendor;
      if (pname === 0x9246) return hw.gpuRenderer;
      return origGetParam.call(this, pname);
    };
  }

  if (cfg.chromiumMajor) {
    const brands = [
      { brand: 'Chromium', version: cfg.chromiumMajor },
      ...(cfg.teslaYear ? [{ brand: 'Tesla', version: cfg.teslaYear }] : []),
    ];
    const uaData = {
      brands,
      mobile: false,
      platform: 'Linux',
      getHighEntropyValues: async (_hints?: string[]) => ({
        architecture: 'x86',
        bitness: '64',
        brands,
        fullVersionList: brands,
        mobile: false,
        model: '',
        platform: 'Linux',
        platformVersion: '5.15.0',
        uaFullVersion: `${cfg.chromiumMajor}.0.0.0`,
      }),
      toJSON: () => ({ brands, mobile: false, platform: 'Linux' }),
    };
    defineNavigatorProp('userAgentData', uaData);
  }

  // =========================================================================
  // 2. PROXY-AWARE FETCH / XHR & SAFE HISTORY BRIDGING
  // =========================================================================
  const targetOrigin = (() => {
    try {
      return new URL(cfg.finalUrl).origin;
    } catch {
      return '';
    }
  })();

  function getProxyOrigin(): string {
    return window.location.origin && window.location.origin !== 'null'
      ? window.location.origin
      : cfg.proxyOrigin;
  }

  function buildAssetProxyUrl(absTarget: string): string {
    const params = new URLSearchParams();
    params.set('url', absTarget);
    params.set('fw', cfg.fwId);
    if (cfg.fwId === 'custom' && cfg.customUa) params.set('ua', cfg.customUa);
    if (cfg.customHeadersB64) params.set('headers', cfg.customHeadersB64);
    return `${getProxyOrigin()}/api/asset?${params.toString()}`;
  }

  function isLiveMediaStreamUrl(u: string): boolean {
    return /\.(mp3|aac|ogg|m3u8|mp4|webm|flac|wav)(\?|$)/i.test(u) || /\/stream/i.test(u);
  }

  let activeGeo: { lat: number; lng: number; tz: string } | null = cfg.geo ?? null;

  // =========================================================================
  // 1b. PINNED GPS & TIMEZONE SPOOFING
  // =========================================================================
  const NativeDateTimeFormat = Intl.DateTimeFormat;
  const nativeGetTimezoneOffset = Date.prototype.getTimezoneOffset;

  function computeTzOffsetMinutes(date: Date, tz: string): number | null {
    try {
      const parts = new NativeDateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(date);
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
      return Math.round((date.getTime() - asUtc) / 60000);
    } catch {
      return null;
    }
  }

  try {
    const PatchedDTF = function (this: any, locales?: any, options?: Intl.DateTimeFormatOptions) {
      if (activeGeo?.tz && (!options || !options.timeZone)) {
        const merged = { ...(options || {}), timeZone: activeGeo.tz };
        return new NativeDateTimeFormat(locales, merged);
      }
      return new NativeDateTimeFormat(locales, options);
    } as unknown as typeof Intl.DateTimeFormat;
    (PatchedDTF as any).prototype = NativeDateTimeFormat.prototype;
    PatchedDTF.supportedLocalesOf = NativeDateTimeFormat.supportedLocalesOf.bind(NativeDateTimeFormat);
    (Intl as any).DateTimeFormat = PatchedDTF;

    Date.prototype.getTimezoneOffset = function (this: Date): number {
      if (activeGeo?.tz) {
        const off = computeTzOffsetMinutes(this, activeGeo.tz);
        if (off !== null) return off;
      }
      return nativeGetTimezoneOffset.call(this);
    };
  } catch {
    // ignore if Intl/Date frozen
  }

  function makeGeoPosition(lat: number, lng: number): GeolocationPosition {
    const coords = {
      latitude: lat,
      longitude: lng,
      altitude: null,
      accuracy: 15,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON() {
        return { latitude: lat, longitude: lng, accuracy: 15 };
      },
    };
    return {
      coords: coords as GeolocationCoordinates,
      timestamp: Date.now(),
      toJSON() {
        return { coords: coords.toJSON(), timestamp: this.timestamp };
      },
    } as GeolocationPosition;
  }

  try {
    const nativeGeo = navigator.geolocation;
    if (nativeGeo) {
      const origGetPos = nativeGeo.getCurrentPosition?.bind(nativeGeo);
      const origWatchPos = nativeGeo.watchPosition?.bind(nativeGeo);
      const origClearWatch = nativeGeo.clearWatch?.bind(nativeGeo);
      let nextWatchId = 9000;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        get: () => ({
          getCurrentPosition(success: PositionCallback, error?: PositionErrorCallback | null, opts?: PositionOptions) {
            if (activeGeo) {
              setTimeout(() => success(makeGeoPosition(activeGeo!.lat, activeGeo!.lng)), 20);
              return;
            }
            origGetPos?.(success, error, opts);
          },
          watchPosition(success: PositionCallback, error?: PositionErrorCallback | null, opts?: PositionOptions) {
            if (activeGeo) {
              const id = ++nextWatchId;
              setTimeout(() => success(makeGeoPosition(activeGeo!.lat, activeGeo!.lng)), 20);
              return id;
            }
            return origWatchPos ? origWatchPos(success, error, opts) : 0;
          },
          clearWatch(id: number) {
            if (id >= 9000) return;
            origClearWatch?.(id);
          },
        }),
      });
    }
  } catch {
    // ignore geolocation patch error
  }

  function reportNetEscape(kind: 'fetch' | 'xhr' | 'ws', method: string, url: string, reason: string): void {
    postToHost('tesla:net-escape', {
      kind,
      method: method.toUpperCase(),
      url: url.slice(0, 260),
      reason,
      ts: Date.now(),
    });
  }

  function rewriteRequestUrl(rawInput: string, method: string, kind: 'fetch' | 'xhr' = 'fetch'): string {
    const upperMethod = (method || 'GET').toUpperCase();
    const proxyOrigin = getProxyOrigin();
    if (!rawInput || rawInput.startsWith('data:') || rawInput.startsWith('blob:')) {
      return rawInput;
    }

    // Never double-proxy emulator routes
    if (
      rawInput.startsWith('/api/proxy') ||
      rawInput.startsWith('/api/asset') ||
      rawInput.startsWith('/api/inspect') ||
      rawInput.startsWith('/api/health') ||
      rawInput.startsWith(`${proxyOrigin}/api/`)
    ) {
      return rawInput;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawInput, virtualUrl);
    } catch {
      return rawInput;
    }

    // If URL accidentally resolved to proxyOrigin (e.g. via location.origin + '/api/...'), remap to target origin
    if (resolved.origin === proxyOrigin && targetOrigin && !resolved.pathname.startsWith('/api/proxy')) {
      resolved = new URL(`${resolved.pathname}${resolved.search}${resolved.hash}`, targetOrigin);
    }

    const fullStr = resolved.toString();
    const isHttp = resolved.protocol === 'http:' || resolved.protocol === 'https:';
    const isGetOrHead = upperMethod === 'GET' || upperMethod === 'HEAD';
    const isSameTarget = resolved.origin === targetOrigin;
    const isStream = isLiveMediaStreamUrl(fullStr);

    // Only GET/HEAD go through /api/asset; leave live media streams and POST/PUT direct
    if (isGetOrHead && isHttp && isSameTarget && !isStream) {
      return buildAssetProxyUrl(fullStr);
    }

    if (isHttp) {
      const reason = !isGetOrHead
        ? `method:${upperMethod}`
        : !isSameTarget
          ? 'cross-origin'
          : isStream
            ? 'live-stream'
            : 'direct';
      reportNetEscape(kind, upperMethod, fullStr, reason);
    }
    return fullStr;
  }

  const nativeFetch = window.fetch.bind(window);
  win.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
      const method =
        init?.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET');
      if (typeof input === 'string') {
        const nextUrl = rewriteRequestUrl(input, method);
        return nativeFetch(nextUrl, init);
      }
      if (input instanceof URL) {
        const nextUrl = rewriteRequestUrl(input.toString(), method);
        return nativeFetch(nextUrl, init);
      }
      if (typeof Request !== 'undefined' && input instanceof Request) {
        const nextUrl = rewriteRequestUrl(input.url, method);
        if (nextUrl !== input.url) {
          return nativeFetch(new Request(nextUrl, input), init);
        }
      }
    } catch {
      // fall back to native fetch
    }
    return nativeFetch(input, init);
  };

  const nativeXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ) {
    const rewritten = rewriteRequestUrl(String(url), method, 'xhr');
    return nativeXhrOpen.call(this, method, rewritten, async ?? true, username ?? null, password ?? null);
  } as typeof XMLHttpRequest.prototype.open;

  // Remap WebSockets accidentally resolved against proxyOrigin -> targetOrigin,
  // and auto-request Direct iframe mode when an embeddable site opens live WebSockets.
  const NativeWebSocket = win.WebSocket;
  let requestedDirectForWs = false;
  if (typeof NativeWebSocket === 'function') {
    const WrappedWebSocket = function (url: string | URL, protocols?: string | string[]): WebSocket {
      let nextUrl = String(url);
      try {
        const proxyHost = new URL(getProxyOrigin()).host;
        const parsed = new URL(nextUrl, virtualUrl);
        if (parsed.host === proxyHost && targetOrigin) {
          const targetParsed = new URL(targetOrigin);
          parsed.protocol = targetParsed.protocol === 'https:' ? 'wss:' : 'ws:';
          parsed.host = targetParsed.host;
          nextUrl = parsed.toString();
        } else if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
          nextUrl = parsed.toString();
        }
      } catch {
        // leave nextUrl as-is
      }
      reportNetEscape('ws', 'WS', nextUrl, 'websocket');
      if (!requestedDirectForWs && !cfg.meta?.frameBlockedUpstream) {
        requestedDirectForWs = true;
        postToHost('tesla:request-direct', { reason: 'WebSocket connection detected on embeddable site' });
      }
      return protocols !== undefined ? new NativeWebSocket(nextUrl, protocols) : new NativeWebSocket(nextUrl);
    } as unknown as typeof WebSocket;
    WrappedWebSocket.prototype = NativeWebSocket.prototype;
    Object.defineProperty(WrappedWebSocket, 'CONNECTING', { value: NativeWebSocket.CONNECTING });
    Object.defineProperty(WrappedWebSocket, 'OPEN', { value: NativeWebSocket.OPEN });
    Object.defineProperty(WrappedWebSocket, 'CLOSING', { value: NativeWebSocket.CLOSING });
    Object.defineProperty(WrappedWebSocket, 'CLOSED', { value: NativeWebSocket.CLOSED });
    win.WebSocket = WrappedWebSocket;
  }

  // Keep SPA pushState/replaceState from corrupting /api/proxy or throwing SecurityError
  const wrapHistory = (fnName: 'pushState' | 'replaceState') => {
    const orig = history[fnName]?.bind(history);
    history[fnName] = function (_data: unknown, _unused: string, url?: string | URL | null) {
      if (url != null) {
        try {
          virtualUrl = new URL(String(url), virtualUrl).toString();
          postToHost('tesla:url-changed', { url: virtualUrl });
        } catch {
          // ignore malformed SPA route
        }
        return;
      }
      try {
        orig?.(_data, _unused);
      } catch {
        // ignore
      }
    };
  };
  wrapHistory('pushState');
  wrapHistory('replaceState');

  // =========================================================================
  // 3. DAY / NIGHT PREFERS-COLOR-SCHEME EMULATION
  // =========================================================================
  interface TrackedMql {
    query: string;
    evaluate: () => boolean;
    mql: any;
    listeners: Set<(ev: any) => void>;
  }
  const trackedColorMqls: TrackedMql[] = [];
  const nativeMatchMedia = window.matchMedia ? window.matchMedia.bind(window) : null;

  function evalColorSchemeQuery(query: string): boolean {
    // Evaluate each comma-separated media query list item independently
    const parts = query.split(',');
    for (const rawPart of parts) {
      let part = rawPart.trim();
      const negated = /^not\s+/i.test(part);
      if (negated) part = part.replace(/^not\s+/i, '').trim();

      let colorMatches = true;
      const stripped = part.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_m, scheme: string) => {
        if (scheme.toLowerCase() !== currentTheme) colorMatches = false;
        return 'all';
      });
      // Clean up dangling "all and" / "and all"
      const remainder = stripped
        .replace(/\ball\s+and\s+/gi, '')
        .replace(/\s+and\s+all\b/gi, '')
        .trim();

      let restMatches = true;
      if (remainder && remainder.toLowerCase() !== 'all' && nativeMatchMedia) {
        try {
          restMatches = nativeMatchMedia(remainder).matches;
        } catch {
          restMatches = true;
        }
      }
      const partResult = colorMatches && restMatches;
      if (negated ? !partResult : partResult) return true;
    }
    return false;
  }

  function applyThemeToDom(): void {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.teslaTheme = currentTheme;
    root.style.colorScheme = currentTheme === 'dark' ? 'only dark' : 'only light';
    for (const item of trackedColorMqls) {
      const matches = item.evaluate();
      if (item.mql.matches !== matches) {
        item.mql.matches = matches;
        const ev = { matches, media: item.query, type: 'change' };
        if (typeof item.mql.onchange === 'function') {
          try {
            item.mql.onchange(ev);
          } catch {
            // ignore
          }
        }
        for (const fn of item.listeners) {
          try {
            fn(ev);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  if (nativeMatchMedia) {
    window.matchMedia = function (query: string): MediaQueryList {
      const hasColorScheme = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/i.test(query);
      if (!hasColorScheme) {
        return nativeMatchMedia(query);
      }
      const listeners = new Set<(ev: any) => void>();
      const evaluate = () => evalColorSchemeQuery(query);
      const synthetic: any = {
        media: query,
        matches: evaluate(),
        onchange: null,
        addEventListener: (_type: string, fn: (ev: any) => void) => listeners.add(fn),
        removeEventListener: (_type: string, fn: (ev: any) => void) => listeners.delete(fn),
        addListener: (fn: (ev: any) => void) => listeners.add(fn),
        removeListener: (fn: (ev: any) => void) => listeners.delete(fn),
        dispatchEvent: () => true,
      };
      trackedColorMqls.push({ query, evaluate, mql: synthetic, listeners });
      return synthetic as MediaQueryList;
    };
  }

  // =========================================================================
  // 4. MEDIASESSION INTERCEPTION & STEERING-WHEEL SIMULATOR
  // =========================================================================
  const actionHandlers = new Map<string, (details?: any) => void>();
  let currentMetadata: {
    title: string;
    artist: string;
    album: string;
    artwork: string;
  } | null = null;
  let currentPlaybackState: string = 'none';
  let currentVolume = 0.8;

  if (typeof win.MediaMetadata === 'undefined') {
    win.MediaMetadata = class MediaMetadataPolyfill {
      title: string;
      artist: string;
      album: string;
      artwork: Array<{ src: string; sizes?: string; type?: string }>;
      constructor(init: any = {}) {
        this.title = init.title || '';
        this.artist = init.artist || '';
        this.album = init.album || '';
        this.artwork = Array.isArray(init.artwork) ? init.artwork : [];
      }
    };
  }

  function extractArtwork(md: any): string {
    if (!md || !Array.isArray(md.artwork) || md.artwork.length === 0) return '';
    const last = md.artwork[md.artwork.length - 1];
    const src = last?.src || '';
    if (!src) return '';
    try {
      return new URL(src, virtualUrl).toString();
    } catch {
      return src;
    }
  }

  function broadcastMediaState(): void {
    postToHost('tesla:media-state', {
      supported: 'mediaSession' in navigator,
      metadata: currentMetadata,
      playbackState: currentPlaybackState,
      handlers: Array.from(actionHandlers.keys()),
      volume: Math.round(currentVolume * 100),
    });
  }

  function syncMetadataFrom(md: any): void {
    if (!md) {
      currentMetadata = null;
    } else {
      currentMetadata = {
        title: String(md.title || ''),
        artist: String(md.artist || ''),
        album: String(md.album || ''),
        artwork: extractArtwork(md),
      };
    }
    broadcastMediaState();
  }

  // Patch MediaSession.prototype (or polyfill navigator.mediaSession)
  const msProto = typeof win.MediaSession !== 'undefined' ? win.MediaSession.prototype : null;
  if (msProto && 'mediaSession' in navigator) {
    const origSetHandler = msProto.setActionHandler;
    if (typeof origSetHandler === 'function') {
      msProto.setActionHandler = function (action: string, handler: any) {
        if (typeof handler === 'function') {
          actionHandlers.set(action, handler);
        } else {
          actionHandlers.delete(action);
        }
        broadcastMediaState();
        try {
          return origSetHandler.call(this, action, handler);
        } catch {
          return undefined;
        }
      };
    }

    const mdDesc = Object.getOwnPropertyDescriptor(msProto, 'metadata');
    if (mdDesc && mdDesc.configurable) {
      Object.defineProperty(msProto, 'metadata', {
        get() {
          return mdDesc.get ? mdDesc.get.call(this) : currentMetadata;
        },
        set(val: any) {
          syncMetadataFrom(val);
          try {
            mdDesc.set?.call(this, val);
          } catch {
            // ignore
          }
        },
        configurable: true,
      });
    }

    const pbDesc = Object.getOwnPropertyDescriptor(msProto, 'playbackState');
    if (pbDesc && pbDesc.configurable) {
      Object.defineProperty(msProto, 'playbackState', {
        get() {
          return pbDesc.get ? pbDesc.get.call(this) : currentPlaybackState;
        },
        set(val: string) {
          currentPlaybackState = String(val || 'none');
          broadcastMediaState();
          try {
            pbDesc.set?.call(this, val);
          } catch {
            // ignore
          }
        },
        configurable: true,
      });
    }
  } else {
    let polyMeta: any = null;
    let polyState = 'none';
    defineNavigatorProp('mediaSession', {
      get metadata() {
        return polyMeta;
      },
      set metadata(v: any) {
        polyMeta = v;
        syncMetadataFrom(v);
      },
      get playbackState() {
        return polyState;
      },
      set playbackState(v: string) {
        polyState = v;
        currentPlaybackState = v;
        broadcastMediaState();
      },
      setActionHandler(action: string, handler: any) {
        if (typeof handler === 'function') actionHandlers.set(action, handler);
        else actionHandlers.delete(action);
        broadcastMediaState();
      },
      setPositionState() {},
    });
  }

  // Periodic safety poll for MediaSession metadata in case an engine bypasses prototype setter
  let lastMetaSig = '';
  setInterval(() => {
    try {
      const ms = (navigator as any).mediaSession;
      if (!ms) return;
      const md = ms.metadata;
      const pb = ms.playbackState || currentPlaybackState;
      const sig = JSON.stringify([md?.title, md?.artist, md?.album, pb, actionHandlers.size]);
      if (sig !== lastMetaSig) {
        lastMetaSig = sig;
        if (md) {
          currentMetadata = {
            title: String(md.title || ''),
            artist: String(md.artist || ''),
            album: String(md.album || ''),
            artwork: extractArtwork(md),
          };
        }
        if (pb) currentPlaybackState = pb;
        broadcastMediaState();
      }
    } catch {
      // ignore
    }
  }, 1500);

  function getMediaElements(): HTMLMediaElement[] {
    return Array.from(document.querySelectorAll('audio, video')) as HTMLMediaElement[];
  }

  function dispatchSyntheticMediaKey(key: string): void {
    try {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      (document.activeElement || document.body || window).dispatchEvent(ev);
    } catch {
      // ignore
    }
  }

  function handleWheelAction(action: string): void {
    const mediaEls = getMediaElements();
    let handledBy = 'synthetic-key';

    if (action === 'volup' || action === 'voldown') {
      const delta = action === 'volup' ? 0.1 : -0.1;
      currentVolume = Math.max(0, Math.min(1, Math.round((currentVolume + delta) * 10) / 10));
      for (const el of mediaEls) {
        try {
          el.volume = currentVolume;
        } catch {
          // ignore
        }
      }
      handledBy = mediaEls.length > 0 ? 'media-element-volume' : 'virtual-volume';
      broadcastMediaState();
      postToHost('tesla:wheel-ack', { action, handledBy, volume: Math.round(currentVolume * 100) });
      return;
    }

    if (action === 'playpause') {
      const anyPlaying =
        currentPlaybackState === 'playing' || mediaEls.some((m) => !m.paused && !m.ended);
      const want = anyPlaying ? 'pause' : 'play';
      const handler = actionHandlers.get(want);
      if (handler) {
        try {
          handler({ action: want });
          handledBy = `mediaSession:${want}`;
        } catch (err) {
          postToHost('tesla:console', {
            level: 'error',
            args: [`MediaSession ${want} error:`, String(err)],
            ts: Date.now(),
          });
        }
      } else if (mediaEls.length > 0) {
        const target = mediaEls[0];
        try {
          if (anyPlaying) {
            target.pause();
            currentPlaybackState = 'paused';
          } else {
            void target.play();
            currentPlaybackState = 'playing';
          }
          handledBy = `html-media:${want}`;
        } catch {
          // ignore autoplay error
        }
      }
      if (handledBy === 'synthetic-key') {
        dispatchSyntheticMediaKey('MediaPlayPause');
      }
      broadcastMediaState();
      postToHost('tesla:wheel-ack', { action, handledBy, playbackState: currentPlaybackState });
      return;
    }

    if (action === 'previoustrack' || action === 'nexttrack' || action === 'play' || action === 'pause' || action === 'stop') {
      const handler = actionHandlers.get(action);
      if (handler) {
        try {
          handler({ action });
          handledBy = `mediaSession:${action}`;
        } catch (err) {
          postToHost('tesla:console', {
            level: 'error',
            args: [`MediaSession ${action} error:`, String(err)],
            ts: Date.now(),
          });
        }
      }
      if (handledBy === 'synthetic-key') {
        const keyMap: Record<string, string> = {
          previoustrack: 'MediaTrackPrevious',
          nexttrack: 'MediaTrackNext',
          play: 'MediaPlayPause',
          pause: 'MediaPlayPause',
          stop: 'MediaStop',
        };
        dispatchSyntheticMediaKey(keyMap[action] || 'Enter');
      }
      setTimeout(() => {
        broadcastMediaState();
        scheduleTelemetry(250);
      }, 200);
      postToHost('tesla:wheel-ack', { action, handledBy });
      return;
    }

    if (action === 'seekbackward' || action === 'seekforward') {
      const offset = 10;
      const handler = actionHandlers.get(action);
      if (handler) {
        try {
          handler({ action, seekOffset: offset });
          handledBy = `mediaSession:${action}`;
        } catch (err) {
          postToHost('tesla:console', {
            level: 'error',
            args: [`MediaSession ${action} error:`, String(err)],
            ts: Date.now(),
          });
        }
      } else if (mediaEls.length > 0) {
        const target = mediaEls[0];
        try {
          const delta = action === 'seekforward' ? offset : -offset;
          const dur = Number.isFinite(target.duration) ? target.duration : Infinity;
          target.currentTime = Math.max(0, Math.min(dur, (target.currentTime || 0) + delta));
          handledBy = `html-media:${action}`;
        } catch {
          // ignore seek error on live streams
        }
      }
      broadcastMediaState();
      postToHost('tesla:wheel-ack', { action, handledBy });
      return;
    }

    if (action === 'click') {
      dispatchSyntheticMediaKey('Enter');
      postToHost('tesla:wheel-ack', { action, handledBy: 'synthetic-enter' });
    }
  }

  // =========================================================================
  // 5. CONSOLE CAPTURE, WEBGL TRACKER & LONG TASK OBSERVER
  // =========================================================================
  let webglContexts = 0;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (
    this: HTMLCanvasElement,
    contextId: string,
    options?: any
  ) {
    if (
      contextId === 'webgl' ||
      contextId === 'webgl2' ||
      contextId === 'experimental-webgl'
    ) {
      webglContexts++;
    }
    return origGetContext.call(this, contextId as any, options);
  } as typeof HTMLCanvasElement.prototype.getContext;

  function safeFormatArg(arg: unknown): string {
    if (typeof arg === 'string') return arg.slice(0, 500);
    if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
    try {
      return JSON.stringify(arg).slice(0, 500);
    } catch {
      return String(arg).slice(0, 500);
    }
  }

  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const orig = console[level]?.bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        postToHost('tesla:console', {
          level,
          args: args.slice(0, 6).map(safeFormatArg),
          ts: Date.now(),
        });
      } catch {
        // ignore
      }
      orig?.(...args);
    };
  }

  window.addEventListener('error', (ev) => {
    postToHost('tesla:console', {
      level: 'error',
      args: [ev.message || 'Uncaught script error', ev.filename ? `${ev.filename}:${ev.lineno}` : ''],
      ts: Date.now(),
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    postToHost('tesla:console', {
      level: 'error',
      args: ['Unhandled Promise rejection:', safeFormatArg(ev.reason)],
      ts: Date.now(),
    });
  });

  let longTaskCount = 0;
  let maxLongTaskMs = 0;
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration >= 50) {
            longTaskCount++;
            if (entry.duration > maxLongTaskMs) maxLongTaskMs = Math.round(entry.duration);
          }
        }
      });
      po.observe({ entryTypes: ['longtask'] });
    }
  } catch {
    // Firefox does not implement longtask observer
  }

  // FPS sampler
  let currentFps = 60;
  let rafFrames = 0;
  let rafWindowStart = performance.now();
  function fpsTick(now: number): void {
    rafFrames++;
    if (now - rafWindowStart >= 1000) {
      currentFps = Math.round((rafFrames * 1000) / (now - rafWindowStart));
      rafFrames = 0;
      rafWindowStart = now;
      updateAtomHud();
    }
    requestAnimationFrame(fpsTick);
  }
  requestAnimationFrame(fpsTick);

  // =========================================================================
  // 6. AUTOMOTIVE OVERLAYS (Touch Cursor, No-Hover, 60px Tap Audit, Atom Lag)
  // =========================================================================
  let overlayStyleEl: HTMLStyleElement | null = null;
  let touchReticleEl: HTMLDivElement | null = null;
  let tapOverlayRoot: HTMLDivElement | null = null;
  let atomHudEl: HTMLDivElement | null = null;

  function ensureOverlayUi(): void {
    if (!document.head || !document.body) return;
    if (!overlayStyleEl) {
      overlayStyleEl = document.createElement('style');
      overlayStyleEl.setAttribute('data-tesla-emu-ui', '1');
      overlayStyleEl.textContent = `
        html.tesla-touch-cursor, html.tesla-touch-cursor * { cursor: none !important; }
        #__tesla_reticle {
          position: fixed; z-index: 2147483647; pointer-events: none;
          width: 44px; height: 44px; margin-left: -22px; margin-top: -22px;
          border-radius: 50%;
          border: 2px solid rgba(34, 211, 238, 0.85);
          background: rgba(34, 211, 238, 0.16);
          box-shadow: 0 0 14px rgba(34, 211, 238, 0.35), inset 0 0 0 2px rgba(255,255,255,0.28);
          transform: translate3d(-100px, -100px, 0) scale(1);
          transition: transform 60ms ease-out, background 100ms ease;
          display: none;
        }
        #__tesla_reticle.active { display: block; }
        #__tesla_reticle.pressed {
          background: rgba(227, 25, 55, 0.32);
          border-color: rgba(255, 107, 129, 0.95);
        }
        #__tesla_tap_root {
          position: fixed; inset: 0; z-index: 2147483645; pointer-events: none; overflow: hidden;
        }
        .__tesla_tap_box {
          position: fixed; pointer-events: none; box-sizing: border-box; border-radius: 4px;
        }
        .__tesla_tap_lbl {
          position: absolute; top: -15px; left: 0; font-family: ui-monospace, monospace;
          font-size: 9px; font-weight: 700; line-height: 1; padding: 2px 4px; border-radius: 3px;
          white-space: nowrap; color: #05080f;
        }
        #__tesla_atom_hud {
          position: fixed; top: 8px; right: 8px; z-index: 2147483646; pointer-events: none;
          background: rgba(7, 10, 15, 0.88); color: #fbbf24; border: 1px solid rgba(251, 191, 36, 0.55);
          border-radius: 6px; padding: 4px 8px; font-family: ui-monospace, monospace; font-size: 11px;
          font-weight: 700; display: none; box-shadow: 0 4px 12px rgba(0,0,0,0.45);
        }
        #__tesla_atom_hud.active { display: block; }
        .__tesla_lag_pulse {
          position: fixed; z-index: 2147483647; pointer-events: none;
          width: 48px; height: 48px; margin: -24px 0 0 -24px; border-radius: 50%;
          border: 2px solid #fbbf24; background: rgba(251, 191, 36, 0.22);
          animation: __tesla_lag_ring 140ms ease-out forwards;
        }
        @keyframes __tesla_lag_ring {
          from { transform: scale(0.5); opacity: 1; }
          to { transform: scale(1.35); opacity: 0; }
        }
      `;
      document.head.appendChild(overlayStyleEl);
    }

    if (!touchReticleEl) {
      touchReticleEl = document.createElement('div');
      touchReticleEl.id = '__tesla_reticle';
      touchReticleEl.setAttribute('data-tesla-emu-ui', '1');
      document.body.appendChild(touchReticleEl);
    }

    if (!tapOverlayRoot) {
      tapOverlayRoot = document.createElement('div');
      tapOverlayRoot.id = '__tesla_tap_root';
      tapOverlayRoot.setAttribute('data-tesla-emu-ui', '1');
      document.body.appendChild(tapOverlayRoot);
    }

    if (!atomHudEl) {
      atomHudEl = document.createElement('div');
      atomHudEl.id = '__tesla_atom_hud';
      atomHudEl.setAttribute('data-tesla-emu-ui', '1');
      document.body.appendChild(atomHudEl);
    }
  }

  function updateAtomHud(): void {
    if (!atomHudEl) return;
    atomHudEl.classList.toggle('active', atomLagEnabled);
    if (atomLagEnabled) {
      const displayFps = Math.min(30, currentFps);
      atomHudEl.textContent = `ATOM MCU2 SIM · 120ms LAG · ${displayFps}fps`;
    }
  }

  function applyTouchCursorState(): void {
    ensureOverlayUi();
    document.documentElement?.classList.toggle('tesla-touch-cursor', touchCursorEnabled);
    if (touchReticleEl) {
      touchReticleEl.classList.toggle('active', touchCursorEnabled);
    }
  }

  // Track pointer for 44px touch cursor
  window.addEventListener(
    'pointermove',
    (ev) => {
      if (!touchCursorEnabled || !touchReticleEl) return;
      touchReticleEl.style.transform = `translate3d(${ev.clientX}px, ${ev.clientY}px, 0)`;
    },
    { passive: true }
  );
  window.addEventListener(
    'pointerdown',
    () => {
      if (touchReticleEl) touchReticleEl.classList.add('pressed');
    },
    { passive: true }
  );
  window.addEventListener(
    'pointerup',
    () => {
      if (touchReticleEl) touchReticleEl.classList.remove('pressed');
    },
    { passive: true }
  );

  // No-Hover Mode: cleanly neutralize/restore CSS :hover rules across same-origin stylesheets
  const modifiedHoverRules = new Map<CSSStyleRule, string>();
  let totalHoverRulesDetected = 0;

  function walkCssRules(rules: CSSRuleList, cb: (rule: CSSStyleRule) => void): void {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule instanceof CSSStyleRule) {
        cb(rule);
      } else if ('cssRules' in rule && (rule as any).cssRules) {
        try {
          walkCssRules((rule as any).cssRules, cb);
        } catch {
          // ignore
        }
      }
    }
  }

  function applyNoHoverMode(): void {
    let hoverCount = 0;
    if (noHoverEnabled) {
      for (let i = 0; i < document.styleSheets.length; i++) {
        const sheet = document.styleSheets[i];
        if ((sheet.ownerNode as Element | null)?.getAttribute('data-tesla-emu-ui')) continue;
        try {
          const rules = sheet.cssRules;
          if (!rules) continue;
          walkCssRules(rules, (rule) => {
            if (rule.selectorText && rule.selectorText.includes(':hover')) {
              hoverCount++;
              if (!modifiedHoverRules.has(rule)) {
                modifiedHoverRules.set(rule, rule.selectorText);
                rule.selectorText = rule.selectorText.replace(/:hover\b/g, '.__tesla_no_hover__');
              }
            } else if (modifiedHoverRules.has(rule)) {
              hoverCount++;
            }
          });
        } catch {
          // cross-origin stylesheet (only in Direct mode)
        }
      }
      totalHoverRulesDetected = hoverCount;
    } else {
      for (const [rule, origSelector] of modifiedHoverRules.entries()) {
        try {
          rule.selectorText = origSelector;
        } catch {
          // ignore
        }
      }
      totalHoverRulesDetected = modifiedHoverRules.size;
      modifiedHoverRules.clear();
    }
  }

  // MCU2 Atom 120ms tap lag simulation
  let bypassingAtomLag = false;
  document.addEventListener(
    'click',
    (ev) => {
      if (!atomLagEnabled || bypassingAtomLag || !ev.isTrusted) return;
      const target = ev.target as HTMLElement | null;
      if (!target || target.closest('[data-tesla-emu-ui]')) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();

      ensureOverlayUi();
      const pulse = document.createElement('div');
      pulse.className = '__tesla_lag_pulse';
      pulse.setAttribute('data-tesla-emu-ui', '1');
      pulse.style.left = `${ev.clientX}px`;
      pulse.style.top = `${ev.clientY}px`;
      document.body?.appendChild(pulse);
      setTimeout(() => pulse.remove(), 160);

      setTimeout(() => {
        bypassingAtomLag = true;
        try {
          target.click();
        } finally {
          bypassingAtomLag = false;
        }
      }, 120);
    },
    true
  );

  // =========================================================================
  // 7. NAVIGATION INTERCEPTION (Keep links & GET forms inside proxy)
  // =========================================================================
  document.addEventListener('click', (ev) => {
    if (ev.defaultPrevented) return;
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
    const target = ev.target as Element | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor || anchor.hasAttribute('download')) return;

    const rawHref = anchor.getAttribute('href') || '';
    if (
      !rawHref ||
      rawHref.startsWith('#') ||
      rawHref.startsWith('javascript:') ||
      rawHref.startsWith('mailto:') ||
      rawHref.startsWith('tel:')
    ) {
      return;
    }

    try {
      const resolved = new URL(rawHref, virtualUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      // Ignore pure hash change on same URL
      const curr = new URL(virtualUrl);
      if (
        resolved.origin === curr.origin &&
        resolved.pathname === curr.pathname &&
        resolved.search === curr.search &&
        resolved.hash
      ) {
        return;
      }
      ev.preventDefault();
      postToHost('tesla:navigate', { url: resolved.toString() });
    } catch {
      // ignore invalid URL
    }
  });

  document.addEventListener('submit', (ev) => {
    if (ev.defaultPrevented) return;
    const form = ev.target as HTMLFormElement | null;
    if (!form) return;
    const method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'get') return;
    const rawAction = form.getAttribute('action') || virtualUrl;
    try {
      const dest = new URL(rawAction, virtualUrl);
      const fd = new FormData(form);
      fd.forEach((val, key) => {
        if (typeof val === 'string') dest.searchParams.append(key, val);
      });
      ev.preventDefault();
      postToHost('tesla:navigate', { url: dest.toString() });
    } catch {
      // ignore
    }
  });

  // =========================================================================
  // 8. 60px TAP-TARGET AUDIT & FULL AUTOMOTIVE TELEMETRY
  // =========================================================================
  interface TapAuditSummary {
    total: number;
    pass60: number;
    warn48: number;
    fail44: number;
    crowdedPairs: number;
    samples: Array<{ label: string; width: number; height: number; status: 'pass' | 'warn' | 'fail' }>;
  }

  function scanInteractiveElements(): { summary: TapAuditSummary; rects: Array<{ rect: DOMRect; status: 'pass' | 'warn' | 'fail'; w: number; h: number }> } {
    const selector =
      'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"]), [onclick]';
    const els = Array.from(document.querySelectorAll(selector)) as HTMLElement[];
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;

    let pass60 = 0;
    let warn48 = 0;
    let fail44 = 0;
    const rects: Array<{ rect: DOMRect; status: 'pass' | 'warn' | 'fail'; w: number; h: number }> = [];
    const samples: TapAuditSummary['samples'] = [];

    for (const el of els) {
      if (el.closest('[data-tesla-emu-ui]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (rect.bottom < 0 || rect.right < 0 || rect.top > vh * 2.5 || rect.left > vw * 1.5) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;

      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      const minDim = Math.min(w, h);
      let status: 'pass' | 'warn' | 'fail';
      if (minDim >= 60) {
        status = 'pass';
        pass60++;
      } else if (minDim >= 44) {
        status = 'warn';
        warn48++;
      } else {
        status = 'fail';
        fail44++;
      }

      rects.push({ rect, status, w, h });
      if (status !== 'pass' && samples.length < 12) {
        const txt = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.tagName)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 32);
        samples.push({ label: txt || el.tagName.toLowerCase(), width: w, height: h, status });
      }
    }

    // Check spacing between adjacent interactive elements (< 8px gap)
    let crowdedPairs = 0;
    const cap = Math.min(rects.length, 80);
    for (let i = 0; i < cap; i++) {
      const a = rects[i].rect;
      for (let j = i + 1; j < cap; j++) {
        const b = rects[j].rect;
        const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
        const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
        const dist = Math.hypot(dx, dy);
        if (dist > 0 && dist < 8) crowdedPairs++;
      }
    }

    return {
      summary: {
        total: rects.length,
        pass60,
        warn48,
        fail44,
        crowdedPairs,
        samples,
      },
      rects,
    };
  }

  function renderTapOverlay(): void {
    ensureOverlayUi();
    if (!tapOverlayRoot) return;
    tapOverlayRoot.innerHTML = '';
    if (!tapAuditEnabled) return;

    const { rects } = scanInteractiveElements();
    const frag = document.createDocumentFragment();
    for (const item of rects.slice(0, 140)) {
      const { rect, status, w, h } = item;
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const box = document.createElement('div');
      box.className = '__tesla_tap_box';
      box.setAttribute('data-tesla-emu-ui', '1');
      const color =
        status === 'pass' ? '#34d399' : status === 'warn' ? '#fbbf24' : '#ef4444';
      const fill =
        status === 'pass'
          ? 'rgba(52, 211, 153, 0.12)'
          : status === 'warn'
            ? 'rgba(251, 191, 36, 0.16)'
            : 'rgba(239, 68, 68, 0.2)';
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      box.style.border = `2px solid ${color}`;
      box.style.background = fill;

      if (status !== 'pass') {
        const lbl = document.createElement('span');
        lbl.className = '__tesla_tap_lbl';
        lbl.style.background = color;
        lbl.textContent = `${w}×${h}`;
        box.appendChild(lbl);
      }
      frag.appendChild(box);
    }
    tapOverlayRoot.appendChild(frag);
  }

  function countBackdropFilters(): number {
    let count = 0;
    const all = document.querySelectorAll('*');
    const limit = Math.min(all.length, 600);
    for (let i = 0; i < limit; i++) {
      const el = all[i] as HTMLElement;
      if (el.getAttribute('data-tesla-emu-ui')) continue;
      const cs = window.getComputedStyle(el);
      const bf = cs.backdropFilter || (cs as any).webkitBackdropFilter || '';
      if (bf && bf !== 'none') count++;
    }
    return count;
  }

  function detectRiskyCodecs(): string[] {
    const risky = new Set<string>();
    const mediaEls = document.querySelectorAll('video, audio, source');
    mediaEls.forEach((el) => {
      const type = (el.getAttribute('type') || '').toLowerCase();
      const src = (el.getAttribute('src') || '').toLowerCase();
      if (type.includes('av01') || type.includes('av1') || src.endsWith('.av1')) risky.add('AV1');
      if (type.includes('hev1') || type.includes('hvc1') || type.includes('hevc') || src.endsWith('.hevc')) {
        risky.add('HEVC/H.265');
      }
      if (type.includes('vp9')) risky.add('VP9 (CPU decode on Atom)');
    });
    return Array.from(risky);
  }

  function runQtCarBrowserLint(): Array<{ token: string; kind: 'js' | 'css'; detail: string }> {
    if (cfg.fwId !== 'qtcarbrowser' && cfg.hardware?.mcuTier !== 'MCU1') {
      return [];
    }
    const found = new Map<string, { token: string; kind: 'js' | 'css'; detail: string }>();
    const jsChecks: Array<{ token: string; re: RegExp; detail: string }> = [
      { token: 'fetch()', re: /\bfetch\s*\(/, detail: 'window.fetch is absent in QtWebKit 534 (use XMLHttpRequest)' },
      { token: 'optional-chaining (?.)', re: /\?\.[A-Za-z_$[(]/, detail: 'ES2020 optional chaining causes SyntaxError in MCU1' },
      { token: 'WebSocket', re: /\bnew\s+WebSocket\s*\(/, detail: 'Modern RFC6455 WebSocket unsupported on legacy QtCarBrowser' },
      { token: 'async/await', re: /\basync\s+(?:function|\()/, detail: 'ES2017 async/await causes SyntaxError in QtWebKit 534' },
    ];
    const cssChecks: Array<{ token: string; re: RegExp; detail: string }> = [
      { token: 'CSS Grid', re: /display\s*:\s*grid|grid-template/i, detail: 'CSS Grid layout is unsupported in QtWebKit 534' },
      { token: ':focus-visible', re: /:focus-visible\b/i, detail: ':focus-visible selector is ignored in QtWebKit 534' },
      { token: 'CSS Variables', re: /var\s*\(\s*--/i, detail: 'CSS custom properties (var(--x)) are unsupported in MCU1' },
      { token: 'backdrop-filter', re: /backdrop-filter\s*:/i, detail: 'backdrop-filter is unsupported in QtWebKit 534' },
    ];

    document.querySelectorAll('script:not([data-tesla-emu])').forEach((el) => {
      const txt = el.textContent || '';
      if (!txt) return;
      for (const chk of jsChecks) {
        if (!found.has(chk.token) && chk.re.test(txt)) {
          found.set(chk.token, { token: chk.token, kind: 'js', detail: chk.detail });
        }
      }
    });

    const cssChunks: string[] = [];
    document.querySelectorAll('style:not([data-tesla-emu-ui])').forEach((el) => {
      if (el.textContent) cssChunks.push(el.textContent);
    });
    try {
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules || [])) {
            cssChunks.push(rule.cssText);
            if (cssChunks.length > 400) break;
          }
        } catch {
          // ignore cross-origin stylesheet
        }
      }
    } catch {
      // ignore
    }
    const allCss = cssChunks.join('\n');
    if (allCss) {
      for (const chk of cssChecks) {
        if (!found.has(chk.token) && chk.re.test(allCss)) {
          found.set(chk.token, { token: chk.token, kind: 'css', detail: chk.detail });
        }
      }
    }
    return Array.from(found.values());
  }

  function collectAndSendTelemetry(): void {
    if (!document.body || !document.documentElement) return;
    ensureOverlayUi();
    applyThemeToDom();
    applyNoHoverMode();
    if (tapAuditEnabled) renderTapOverlay();

    const docEl = document.documentElement;
    const clientWidth = docEl.clientWidth || window.innerWidth;
    const scrollWidth = Math.max(docEl.scrollWidth, document.body.scrollWidth);
    const horizontalOverflowPx = Math.max(0, Math.round(scrollWidth - clientWidth));

    const vpMeta = document.querySelector('meta[name="viewport"]');
    const viewportContent = vpMeta?.getAttribute('content') || '';
    const bodyFontSizePx = Math.round(parseFloat(window.getComputedStyle(document.body).fontSize || '16') * 10) / 10;

    const allNodes = document.querySelectorAll('*').length;
    const uiNodes = document.querySelectorAll('[data-tesla-emu-ui]').length;
    const domNodes = Math.max(0, allNodes - uiNodes);

    const { summary: tapTargets } = scanInteractiveElements();
    const audioCount = document.querySelectorAll('audio').length;
    const videoCount = document.querySelectorAll('video').length;
    const riskyCodecs = detectRiskyCodecs();
    const backdropFilterCount = countBackdropFilters();
    const qtLint = runQtCarBrowserLint();

    postToHost('tesla:telemetry', {
      data: {
        pageTitle: document.title || virtualUrl,
        finalUrl: virtualUrl,
        proxyMeta: cfg.meta,
        viewport: {
          clientWidth,
          clientHeight: docEl.clientHeight || window.innerHeight,
          scrollWidth,
          horizontalOverflowPx,
          hasViewportMeta: Boolean(vpMeta),
          viewportContent,
          bodyFontSizePx,
        },
        tapTargets,
        mcu2: {
          domNodes,
          backdropFilterCount,
          webglContexts,
          longTaskCount,
          maxLongTaskMs,
          fps: currentFps,
          contentBytes: cfg.meta.contentBytes,
          hoverRuleCount: totalHoverRulesDetected,
        },
        media: {
          audioCount,
          videoCount,
          mediaSessionSupported: 'mediaSession' in navigator,
          registeredHandlers: Array.from(actionHandlers.keys()),
          hasMetadata: Boolean(currentMetadata && (currentMetadata.title || currentMetadata.artist)),
          metadata: currentMetadata,
          playbackState: currentPlaybackState,
          riskyCodecs,
        },
        uaVerified: navigator.userAgent,
        qtLint,
        fingerprint: {
          userAgent: navigator.userAgent,
          secChUa: cfg.chromiumMajor ? `"Chromium";v="${cfg.chromiumMajor}"${cfg.teslaYear ? `, "Tesla";v="${cfg.teslaYear}"` : ''}` : null,
          screenWidth: window.screen.width,
          screenHeight: window.screen.height,
          viewportWidth: clientWidth,
          viewportHeight: docEl.clientHeight || window.innerHeight,
          hardwareConcurrency: navigator.hardwareConcurrency || hw.cores,
          deviceMemory: (navigator as any).deviceMemory || hw.memoryGb,
          gpuRenderer: hw.gpuRenderer,
          maxTouchPoints: navigator.maxTouchPoints || 10,
        },
      },
    });
  }

  let telemetryTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleTelemetry(delay = 300): void {
    if (telemetryTimer) clearTimeout(telemetryTimer);
    telemetryTimer = setTimeout(() => {
      telemetryTimer = null;
      collectAndSendTelemetry();
    }, delay);
  }

  // =========================================================================
  // 9. HOST COMMAND LISTENER + IN-IFRAME WHEEL SHORTCUTS
  // =========================================================================
  window.addEventListener('keydown', (ev) => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (ev.target as HTMLElement | null)?.isContentEditable) {
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === '[') {
      ev.preventDefault();
      handleWheelAction('previoustrack');
    } else if (ev.key === ']') {
      ev.preventDefault();
      handleWheelAction('nexttrack');
    } else if (ev.key === ',') {
      ev.preventDefault();
      handleWheelAction('seekbackward');
    } else if (ev.key === '.') {
      ev.preventDefault();
      handleWheelAction('seekforward');
    } else if (ev.key === '-') {
      ev.preventDefault();
      handleWheelAction('voldown');
    } else if (ev.key === '=') {
      ev.preventDefault();
      handleWheelAction('volup');
    } else if (ev.code === 'Space' && (actionHandlers.size > 0 || getMediaElements().length > 0)) {
      ev.preventDefault();
      handleWheelAction('playpause');
    }
  });

  window.addEventListener('message', (ev) => {
    if (ev.origin !== getProxyOrigin()) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object' || msg.source !== 'tesla-host') return;

    switch (msg.type) {
      case 'tesla:set-theme':
        currentTheme = msg.theme === 'light' ? 'light' : 'dark';
        applyThemeToDom();
        break;
      case 'tesla:set-audits':
        if (typeof msg.touchCursor === 'boolean') {
          touchCursorEnabled = msg.touchCursor;
          applyTouchCursorState();
        }
        if (typeof msg.noHover === 'boolean') {
          noHoverEnabled = msg.noHover;
          applyNoHoverMode();
        }
        if (typeof msg.tapAudit === 'boolean') {
          tapAuditEnabled = msg.tapAudit;
          renderTapOverlay();
        }
        if (typeof msg.atomLag === 'boolean') {
          atomLagEnabled = msg.atomLag;
          updateAtomHud();
        }
        scheduleTelemetry(150);
        break;
      case 'tesla:wheel-action':
        handleWheelAction(String(msg.action || ''));
        break;
      case 'tesla:set-geo':
        activeGeo =
          msg.geo && typeof msg.geo.lat === 'number' && typeof msg.geo.lng === 'number'
            ? { lat: msg.geo.lat, lng: msg.geo.lng, tz: String(msg.geo.tz || 'America/New_York') }
            : null;
        break;
      case 'tesla:request-telemetry':
        collectAndSendTelemetry();
        break;
    }
  });

  // Initialize once DOM is ready
  const onReady = () => {
    ensureOverlayUi();
    applyThemeToDom();
    applyTouchCursorState();
    applyNoHoverMode();
    updateAtomHud();
    postToHost('tesla:ready', {
      title: document.title || virtualUrl,
      finalUrl: virtualUrl,
      ua: navigator.userAgent,
      proxyMeta: cfg.meta,
    });
    broadcastMediaState();
    scheduleTelemetry(150);
    // Second pass after SPA hydration / async API fetches settle
    setTimeout(() => collectAndSendTelemetry(), 1600);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onReady, { once: true });
  } else {
    onReady();
  }
  window.addEventListener('load', () => scheduleTelemetry(250));
  window.addEventListener('resize', () => {
    if (tapAuditEnabled) renderTapOverlay();
    scheduleTelemetry(250);
  });
  window.addEventListener(
    'scroll',
    () => {
      if (tapAuditEnabled) renderTapOverlay();
    },
    { passive: true }
  );
})();
