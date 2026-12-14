import {
  DESKTOP_CHROME_UA,
  getFirmwarePreset,
  getProfile,
  type FirmwarePreset,
} from './profiles';
import {
  ALLOWED_PROXY_METHODS,
  getClientIp,
  LOOP_GUARD_HEADER,
  MAX_ASSET_BYTES,
  MAX_HTML_BYTES,
  MAX_REDIRECTS,
  parseSafeCustomHeaders,
  proxyRateLimiter,
  readBoundedBody,
  sanitizeProxiedHeaders,
  UPSTREAM_TIMEOUT_MS,
  validateTargetUrl,
} from './security';
import { TESLA_SHIM_JS } from './shim-bundle';

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface RedirectHop {
  url: string;
  status: number;
  statusText: string;
  location?: string;
  durationMs: number;
  headers: Record<string, string>;
}

export interface UpstreamFetchSuccess {
  ok: true;
  response: Response;
  finalUrl: string;
  hops: RedirectHop[];
  requestHeaders: Record<string, string>;
  totalDurationMs: number;
}

export interface UpstreamFetchFailure {
  ok: false;
  status: number;
  reason: string;
  hops: RedirectHop[];
  requestHeaders: Record<string, string>;
}

export type UpstreamFetchResult = UpstreamFetchSuccess | UpstreamFetchFailure;

export interface SpoofConfig {
  fwId: string;
  preset: FirmwarePreset;
  userAgent: string;
  customHeaders: Record<string, string>;
  customHeadersB64: string;
  customUa: string;
  theme: 'dark' | 'light';
  profileId: string;
  paneId: string;
  geo: { lat: number; lng: number; tz: string } | null;
}

export function buildSpoofConfig(url: URL): SpoofConfig {
  const fwId = url.searchParams.get('fw') || 'tesla-2026-mcu2';
  const preset = getFirmwarePreset(fwId);
  const customUa = (url.searchParams.get('ua') || '').replace(/[\r\n]/g, ' ').trim().slice(0, 512);
  const customHeadersB64 = url.searchParams.get('headers') || '';
  const customHeaders = parseSafeCustomHeaders(customHeadersB64);
  const userAgent = fwId === 'custom' && customUa ? customUa : preset.userAgent;
  const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
  const profileId = url.searchParams.get('profile') || 'm3-mcu2';
  const paneId = url.searchParams.get('pane') || 'primary';
  let geo: { lat: number; lng: number; tz: string } | null = null;
  const rawGeo = url.searchParams.get('geo') || '';
  const rawTz = (url.searchParams.get('tz') || '').replace(/[^\w/+-]/g, '').slice(0, 64);
  if (rawGeo) {
    const parts = rawGeo.split(',');
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      geo = { lat, lng, tz: rawTz || 'America/New_York' };
    }
  }

  return {
    fwId: preset.id,
    preset,
    userAgent,
    customHeaders,
    customHeadersB64,
    customUa,
    theme,
    profileId,
    paneId,
    geo,
  };
}

export function buildUpstreamRequestHeaders(
  cfg: SpoofConfig,
  kind: 'document' | 'asset' | 'desktop-diff'
): Record<string, string> {
  const headers: Record<string, string> = {};

  if (kind === 'desktop-diff') {
    headers['User-Agent'] = DESKTOP_CHROME_UA;
    headers['Accept'] =
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
    headers['Accept-Language'] = 'en-US,en;q=0.9';
    headers['Sec-CH-UA'] = '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"';
    headers['Sec-CH-UA-Platform'] = '"Linux"';
    headers['Sec-CH-UA-Mobile'] = '?0';
    headers[LOOP_GUARD_HEADER] = '1';
    return headers;
  }

  headers['User-Agent'] = cfg.userAgent;
  headers['Accept'] =
    kind === 'document'
      ? 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
      : '*/*';
  headers['Accept-Language'] = 'en-US,en;q=0.9';

  if (cfg.preset.secChUa) {
    headers['Sec-CH-UA'] = cfg.preset.secChUa;
  }
  if (cfg.preset.secChUaPlatform) {
    headers['Sec-CH-UA-Platform'] = cfg.preset.secChUaPlatform;
  }
  if (cfg.preset.secChUaMobile) {
    headers['Sec-CH-UA-Mobile'] = cfg.preset.secChUaMobile;
  }
  if (cfg.theme === 'dark') {
    headers['Sec-CH-Prefers-Color-Scheme'] = 'dark';
  } else {
    headers['Sec-CH-Prefers-Color-Scheme'] = 'light';
  }

  // Apply safe custom headers (already sanitized against forbidden headers)
  for (const [k, v] of Object.entries(cfg.customHeaders)) {
    headers[k] = v;
  }

  headers[LOOP_GUARD_HEADER] = '1';
  return headers;
}

export function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (out[lower]) {
      out[lower] = `${out[lower]}, ${value}`;
    } else {
      out[lower] = value;
    }
  });
  return out;
}

/**
 * Fetch an upstream URL with manual redirect tracking and full SSRF validation on EVERY hop.
 */
export async function fetchWithValidatedRedirects(
  rawTarget: string,
  method: string,
  requestHeaders: Record<string, string>,
  selfHost: string,
  fetcher: FetchLike = fetch,
  timeoutMs = UPSTREAM_TIMEOUT_MS
): Promise<UpstreamFetchResult> {
  const initialCheck = validateTargetUrl(rawTarget, selfHost);
  if (!initialCheck.ok || !initialCheck.url) {
    return {
      ok: false,
      status: initialCheck.status ?? 403,
      reason: initialCheck.reason ?? 'Blocked URL.',
      hops: [],
      requestHeaders,
    };
  }

  const hops: RedirectHop[] = [];
  let currentUrl = initialCheck.url.toString();
  const startedAt = Date.now();

  for (let hopIndex = 0; hopIndex <= MAX_REDIRECTS; hopIndex++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const hopStart = Date.now();

    let res: Response;
    try {
      res = await fetcher(currentUrl, {
        method,
        headers: requestHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        status: isAbort ? 504 : 502,
        reason: isAbort
          ? `Upstream request timed out after ${timeoutMs}ms.`
          : `Upstream fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        hops,
        requestHeaders,
      };
    } finally {
      clearTimeout(timer);
    }

    const hopDuration = Date.now() - hopStart;
    const rawLocation = res.headers.get('location') ?? undefined;
    const hopHeaders = headersToRecord(res.headers);
    // Strip set-cookie from captured metadata just in case
    delete hopHeaders['set-cookie'];

    hops.push({
      url: currentUrl,
      status: res.status,
      statusText: res.statusText || '',
      location: rawLocation,
      durationMs: hopDuration,
      headers: hopHeaders,
    });

    const isRedirect =
      (res.status === 301 ||
        res.status === 302 ||
        res.status === 303 ||
        res.status === 307 ||
        res.status === 308) &&
      Boolean(rawLocation);

    if (!isRedirect) {
      return {
        ok: true,
        response: res,
        finalUrl: currentUrl,
        hops,
        requestHeaders,
        totalDurationMs: Date.now() - startedAt,
      };
    }

    // Cancel body before following redirect
    await res.body?.cancel().catch(() => {});

    if (hopIndex === MAX_REDIRECTS) {
      return {
        ok: false,
        status: 508,
        reason: `Exceeded maximum redirect limit (${MAX_REDIRECTS} hops).`,
        hops,
        requestHeaders,
      };
    }

    let nextUrl: string;
    try {
      nextUrl = new URL(rawLocation!, currentUrl).toString();
    } catch {
      return {
        ok: false,
        status: 502,
        reason: `Invalid redirect Location header "${rawLocation}".`,
        hops,
        requestHeaders,
      };
    }

    // Re-validate EVERY redirect target against SSRF + self-loop rules!
    const nextCheck = validateTargetUrl(nextUrl, selfHost);
    if (!nextCheck.ok || !nextCheck.url) {
      return {
        ok: false,
        status: nextCheck.status ?? 403,
        reason: `Redirect blocked (hop ${hopIndex + 1}): ${nextCheck.reason ?? 'Forbidden target.'}`,
        hops,
        requestHeaders,
      };
    }

    currentUrl = nextCheck.url.toString();
  }

  return {
    ok: false,
    status: 508,
    reason: 'Redirect loop detected.',
    hops,
    requestHeaders,
  };
}

export function detectTeslaSignals(
  hops: RedirectHop[],
  finalUrl: string,
  responseHeaders: Record<string, string>,
  embedderOrigin = ''
): { signals: string[]; hasVaryUserAgent: boolean; frameBlockedUpstream: boolean } {
  const signals: string[] = [];
  const vary = responseHeaders['vary'] || '';
  const hasVaryUserAgent = vary.toLowerCase().includes('user-agent');
  if (hasVaryUserAgent) {
    signals.push(`Vary includes User-Agent (${vary})`);
  }

  for (const [k, v] of Object.entries(responseHeaders)) {
    if (k.includes('tesla') || v.toLowerCase().includes('tesla')) {
      signals.push(`Header ${k}: ${v}`);
    }
  }

  if (hops.length > 1) {
    const startPath = safePathname(hops[0].url);
    const endPath = safePathname(finalUrl);
    if (endPath.toLowerCase().includes('tesla') && !startPath.toLowerCase().includes('tesla')) {
      signals.push(`Redirected to Tesla path (${startPath} -> ${endPath})`);
    }
  }

  const xfo = (responseHeaders['x-frame-options'] || '').toLowerCase();
  const csp = (responseHeaders['content-security-policy'] || '').toLowerCase();
  let cspBlocksFrame = false;
  const faMatch = csp.match(/frame-ancestors\s+([^;]+)/);
  if (faMatch) {
    const tokens = faMatch[1].trim().split(/\s+/).filter(Boolean);
    const emb = embedderOrigin.toLowerCase().replace(/\/+$/, '');
    const allowsEmbedder =
      tokens.includes('*') ||
      tokens.includes('https:') ||
      (Boolean(emb) && tokens.includes(emb));
    cspBlocksFrame = !allowsEmbedder;
  }
  const frameBlockedUpstream =
    Boolean(xfo && (xfo.includes('deny') || xfo.includes('sameorigin'))) ||
    cspBlocksFrame;

  return { signals, hasVaryUserAgent, frameBlockedUpstream };
}

function safePathname(u: string): string {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
}

function buildAssetUrl(targetAbs: string, cfg: SpoofConfig, proxyOrigin: string): string {
  const params = new URLSearchParams();
  params.set('url', targetAbs);
  params.set('fw', cfg.fwId);
  if (cfg.fwId === 'custom' && cfg.customUa) {
    params.set('ua', cfg.customUa);
  }
  if (cfg.customHeadersB64) {
    params.set('headers', cfg.customHeadersB64);
  }
  return `${proxyOrigin}/api/asset?${params.toString()}`;
}

function resolveMaybeRewrite(
  rawAttr: string,
  baseUrl: string,
  cfg: SpoofConfig,
  proxyOrigin: string
): string | null {
  const val = rawAttr.trim();
  if (
    !val ||
    val.startsWith('#') ||
    val.startsWith('data:') ||
    val.startsWith('blob:') ||
    val.startsWith('javascript:') ||
    val.startsWith('mailto:') ||
    val.startsWith('tel:') ||
    val.startsWith('/api/asset?') ||
    val.startsWith('/api/proxy?') ||
    val.startsWith(`${proxyOrigin}/api/`)
  ) {
    return null;
  }
  try {
    const abs = new URL(val, baseUrl);
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null;
    return buildAssetUrl(abs.toString(), cfg, proxyOrigin);
  } catch {
    return null;
  }
}

function rewriteSrcset(
  srcset: string,
  baseUrl: string,
  cfg: SpoofConfig,
  proxyOrigin: string
): string {
  return srcset
    .split(',')
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed) return '';
      const parts = trimmed.split(/\s+/);
      const rewritten = resolveMaybeRewrite(parts[0], baseUrl, cfg, proxyOrigin);
      if (!rewritten) return trimmed;
      parts[0] = rewritten;
      return parts.join(' ');
    })
    .filter(Boolean)
    .join(', ');
}

/**
 * Rewrite url(...) and @import references inside CSS documents so fonts, background images,
 * and sub-stylesheets load via /api/asset and stay canvas-clean for PNG export.
 */
export function rewriteCssUrls(
  css: string,
  baseUrl: string,
  cfg: SpoofConfig,
  proxyOrigin = ''
): string {
  // Rewrite @import "foo.css" / @import 'foo.css'
  let out = css.replace(
    /@import\s+(['"])([^'"]+)\1/gi,
    (match, quote: string, rawPath: string) => {
      const rewritten = resolveMaybeRewrite(rawPath, baseUrl, cfg, proxyOrigin);
      return rewritten ? `@import ${quote}${rewritten}${quote}` : match;
    }
  );

  // Rewrite url(...)
  out = out.replace(
    /url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi,
    (match, _quote: string, rawPath: string) => {
      const rewritten = resolveMaybeRewrite(rawPath, baseUrl, cfg, proxyOrigin);
      return rewritten ? `url("${rewritten}")` : match;
    }
  );

  return out;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function serializeSafeInlineJson(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildErrorPage(title: string, detail: string, status: number, targetUrl?: string): Response {
  const safeTitle = escapeHtmlAttr(title);
  const safeDetail = escapeHtmlAttr(detail);
  const safeUrl = targetUrl ? escapeHtmlAttr(targetUrl) : '';
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; height: 100%; background: #090d14; color: #e6edf7;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }
  .box {
    max-width: 560px; width: 100%; background: #121926; border: 1px solid #2e415e;
    border-top: 3px solid #e31937; border-radius: 12px; padding: 24px;
  }
  .code {
    font-family: ui-monospace, monospace; font-size: 12px; color: #ff6b81;
    letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 6px;
  }
  h1 { margin: 0 0 10px; font-size: 20px; }
  p { margin: 0 0 12px; color: #93a4bd; font-size: 14px; line-height: 1.5; }
  .url {
    font-family: ui-monospace, monospace; font-size: 12px; color: #22d3ee;
    background: #0a0f18; border: 1px solid #1e2a3d; padding: 8px 10px;
    border-radius: 6px; word-break: break-all; margin-bottom: 14px;
  }
  .hint { font-size: 12.5px; color: #657690; }
</style>
</head>
<body>
  <div class="box">
    <div class="code">TESLA PROXY · HTTP ${status}</div>
    <h1>${safeTitle}</h1>
    <p>${safeDetail}</p>
    ${safeUrl ? `<div class="url">${safeUrl}</div>` : ''}
    <div class="hint">Tip: If you are testing a local dev server or an internal site, switch the top bar from <strong>Proxy</strong> to <strong>Direct</strong> mode.</div>
  </div>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, nofollow',
      'cache-control': 'no-store',
    },
  });
}

function buildShimConfigObject(
  cfg: SpoofConfig,
  finalUrl: string,
  proxyOrigin: string,
  meta: {
    status: number;
    hops: number;
    frameBlockedUpstream: boolean;
    hasVaryUserAgent: boolean;
    signals: string[];
    contentBytes: number;
  }
) {
  const profile = getProfile(cfg.profileId);
  const isQt = cfg.fwId === 'qtcarbrowser';
  return {
    finalUrl,
    proxyOrigin,
    fwId: cfg.fwId,
    fwLabel: cfg.preset.shortLabel,
    ua: cfg.userAgent,
    customUa: cfg.customUa,
    customHeadersB64: cfg.customHeadersB64,
    platform: cfg.preset.platform,
    vendor: cfg.preset.vendor,
    chromiumMajor: cfg.preset.chromiumMajor,
    teslaYear: cfg.preset.teslaYear,
    theme: cfg.theme,
    profileId: profile.id,
    paneId: cfg.paneId,
    geo: cfg.geo,
    hardware: {
      panelWidth: profile.panel.width,
      panelHeight: profile.panel.height,
      cores: isQt ? 4 : profile.cores,
      memoryGb: isQt ? 2 : profile.memoryGb,
      gpuVendor: isQt ? 'NVIDIA Corporation' : profile.gpuVendor,
      gpuRenderer: isQt ? 'NVIDIA Tegra 3' : profile.gpuRenderer,
      mcuTier: isQt ? 'MCU1' : profile.mcuTier,
    },
    meta,
  };
}

function resolveProxyOrigin(req: Request, reqUrl: URL): string {
  // Support local wrangler dev where custom_domain routes rewrite reqUrl.host to production domain.
  // Only honor ?po= when the incoming request itself is already hitting localhost / 127.0.0.1.
  const hostHdr = req.headers.get('host');
  const isLocalHost =
    (hostHdr !== null && /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(hostHdr)) ||
    /^(127\.0\.0\.1|localhost)$/i.test(reqUrl.hostname);
  if (isLocalHost) {
    const po = reqUrl.searchParams.get('po');
    if (po && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(po)) {
      return po;
    }
    if (hostHdr && /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(hostHdr)) {
      return `http://${hostHdr}`;
    }
  }
  return reqUrl.origin;
}

/**
 * GET/HEAD /api/proxy
 */
export async function handleProxy(
  req: Request,
  fetcher: FetchLike = fetch,
  skipRateLimit = false
): Promise<Response> {
  if (!ALLOWED_PROXY_METHODS.has(req.method)) {
    return new Response(JSON.stringify({ error: 'Method not allowed. Only GET and HEAD are supported.' }), {
      status: 405,
      headers: {
        'content-type': 'application/json',
        allow: 'GET, HEAD',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  if (req.headers.get(LOOP_GUARD_HEADER)) {
    return buildErrorPage('Recursive Proxy Blocked', 'Detected internal proxy loop header.', 403);
  }

  const reqUrl = new URL(req.url);
  const rawTarget = reqUrl.searchParams.get('url') || '';

  if (!skipRateLimit) {
    const ip = getClientIp(req);
    const rate = proxyRateLimiter.check(`proxy:${ip}`, 60, 60_000);
    if (!rate.allowed) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded (60 proxy loads/min).' }), {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'retry-after': String(rate.retryAfterSec),
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }
  }

  const cfg = buildSpoofConfig(reqUrl);
  const upstreamReqHeaders = buildUpstreamRequestHeaders(cfg, 'document');
  const fetched = await fetchWithValidatedRedirects(
    rawTarget,
    req.method,
    upstreamReqHeaders,
    reqUrl.host,
    fetcher
  );

  if (!fetched.ok) {
    return buildErrorPage('Unable to Load Target Page', fetched.reason, fetched.status, rawTarget);
  }

  const upstreamRes = fetched.response;
  const finalUrl = fetched.finalUrl;
  const proxyOrigin = resolveProxyOrigin(req, reqUrl);
  const upstreamHeadersMap = headersToRecord(upstreamRes.headers);
  const { signals, hasVaryUserAgent, frameBlockedUpstream } = detectTeslaSignals(
    fetched.hops,
    finalUrl,
    upstreamHeadersMap,
    proxyOrigin
  );

  const contentType = upstreamRes.headers.get('content-type') || 'text/html; charset=utf-8';
  const lowerCt = contentType.toLowerCase();

  // For HEAD requests, return sanitized headers + proxy metadata immediately
  if (req.method === 'HEAD') {
    const outHeaders = sanitizeProxiedHeaders(upstreamRes.headers, contentType);
    outHeaders.set('x-tesla-proxy-final-url', finalUrl);
    outHeaders.set('x-tesla-proxy-status', String(upstreamRes.status));
    outHeaders.set('x-tesla-proxy-hops', String(fetched.hops.length));
    outHeaders.set('x-tesla-proxy-frame-blocked', frameBlockedUpstream ? '1' : '0');
    return new Response(null, { status: upstreamRes.status, headers: outHeaders });
  }

  const isHtml = lowerCt.includes('text/html') || lowerCt.includes('application/xhtml+xml');
  const isTextOrJson =
    lowerCt.includes('application/json') ||
    lowerCt.includes('text/plain') ||
    lowerCt.includes('application/xml') ||
    lowerCt.includes('text/xml');

  const bodyResult = await readBoundedBody(
    upstreamRes,
    isHtml || isTextOrJson ? MAX_HTML_BYTES : MAX_ASSET_BYTES
  );
  if (!bodyResult.ok) {
    return buildErrorPage('Response Exceeded Size Limit', bodyResult.reason, 413, finalUrl);
  }

  if (!isHtml && !isTextOrJson) {
    const outHeaders = sanitizeProxiedHeaders(upstreamRes.headers, contentType);
    outHeaders.set('x-tesla-proxy-final-url', finalUrl);
    outHeaders.set('x-tesla-proxy-status', String(upstreamRes.status));
    return new Response(bodyResult.bytes as unknown as BodyInit, {
      status: upstreamRes.status,
      headers: outHeaders,
    });
  }

  let htmlInput: string;
  if (isTextOrJson) {
    const rawText = new TextDecoder().decode(bodyResult.bytes);
    const escaped = rawText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    htmlInput = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtmlAttr(finalUrl)}</title><style>body{margin:0;padding:18px;background:#0a0f18;color:#d7e4f8;font-family:ui-monospace,monospace;font-size:13px;line-height:1.5;white-space:pre-wrap;word-break:break-word;}</style></head><body>${escaped}</body></html>`;
  } else {
    htmlInput = new TextDecoder().decode(bodyResult.bytes);
    // Ensure a <head> element exists so HTMLRewriter can reliably inject <base> and the Tesla Bridge Shim
    if (!/<head[\s>]/i.test(htmlInput)) {
      if (/<html[\s>]/i.test(htmlInput)) {
        htmlInput = htmlInput.replace(/<html([^>]*)>/i, '<html$1><head></head>');
      } else {
        htmlInput = `<!DOCTYPE html><html><head></head><body>${htmlInput}</body></html>`;
      }
    }
  }

  const shimConfig = buildShimConfigObject(cfg, finalUrl, proxyOrigin, {
    status: upstreamRes.status,
    hops: fetched.hops.length,
    frameBlockedUpstream,
    hasVaryUserAgent,
    signals,
    contentBytes: bodyResult.bytes.byteLength,
  });

  const headInjection =
    `<base data-tesla-emu="base" href="${escapeHtmlAttr(finalUrl)}">` +
    `<script data-tesla-emu="config">window.__TESLA_EMU_CONFIG__=${serializeSafeInlineJson(shimConfig)};</script>` +
    `<script data-tesla-emu="shim">${TESLA_SHIM_JS}</script>`;

  let headInjected = false;
  let styleBuffer = '';
  let insideStyle = false;

  const rewriter = new HTMLRewriter()
    .on('head', {
      element(el) {
        if (!headInjected) {
          el.prepend(headInjection, { html: true });
          headInjected = true;
        }
      },
    })
    .on('base', {
      element(el) {
        if (!el.getAttribute('data-tesla-emu')) {
          el.remove();
        }
      },
    })
    .on('meta[http-equiv]', {
      element(el) {
        const eq = (el.getAttribute('http-equiv') || '').toLowerCase();
        if (eq === 'content-security-policy' || eq === 'x-frame-options') {
          el.remove();
        }
      },
    })
    .on('link[href]', {
      element(el) {
        const rel = (el.getAttribute('rel') || '').toLowerCase();
        if (
          rel.includes('stylesheet') ||
          rel.includes('icon') ||
          rel.includes('preload') ||
          rel.includes('modulepreload')
        ) {
          const href = el.getAttribute('href');
          if (!href) return;
          const rewritten = resolveMaybeRewrite(href, finalUrl, cfg, proxyOrigin);
          if (rewritten) {
            el.setAttribute('href', rewritten);
            el.removeAttribute('integrity');
            el.removeAttribute('crossorigin');
          }
        }
      },
    })
    .on('img[src], img[srcset]', {
      element(el) {
        const src = el.getAttribute('src');
        if (src) {
          const rewritten = resolveMaybeRewrite(src, finalUrl, cfg, proxyOrigin);
          if (rewritten) {
            el.setAttribute('src', rewritten);
            el.removeAttribute('crossorigin');
          }
        }
        const srcset = el.getAttribute('srcset');
        if (srcset) {
          el.setAttribute('srcset', rewriteSrcset(srcset, finalUrl, cfg, proxyOrigin));
        }
      },
    })
    .on('picture source[srcset]', {
      element(el) {
        const srcset = el.getAttribute('srcset');
        if (srcset) {
          el.setAttribute('srcset', rewriteSrcset(srcset, finalUrl, cfg, proxyOrigin));
        }
      },
    })
    .on('script[src]', {
      element(el) {
        if (el.getAttribute('data-tesla-emu')) return;
        const src = el.getAttribute('src');
        if (!src) return;
        const rewritten = resolveMaybeRewrite(src, finalUrl, cfg, proxyOrigin);
        if (rewritten) {
          el.setAttribute('src', rewritten);
          el.removeAttribute('integrity');
          el.removeAttribute('crossorigin');
        }
      },
    })
    .on('style', {
      element() {
        insideStyle = true;
        styleBuffer = '';
      },
      text(chunk) {
        if (!insideStyle) return;
        styleBuffer += chunk.text;
        if (chunk.lastInTextNode) {
          const rewritten = rewriteCssUrls(styleBuffer, finalUrl, cfg, proxyOrigin);
          // Use html:true inside raw-text <style> so workerd does not HTML-escape CSS > or quotes!
          chunk.replace(rewritten, { html: true });
          styleBuffer = '';
          insideStyle = false;
        } else {
          chunk.remove();
        }
      },
    });

  const outHeaders = sanitizeProxiedHeaders(upstreamRes.headers, 'text/html; charset=utf-8');
  outHeaders.set('x-tesla-proxy-final-url', finalUrl);
  outHeaders.set('x-tesla-proxy-status', String(upstreamRes.status));
  outHeaders.set('x-tesla-proxy-hops', String(fetched.hops.length));
  outHeaders.set('x-tesla-proxy-frame-blocked', frameBlockedUpstream ? '1' : '0');
  if (signals.length > 0) {
    outHeaders.set('x-tesla-proxy-signals', signals.slice(0, 4).join(' | ').slice(0, 500));
  }

  const transformed = rewriter.transform(
    new Response(htmlInput, {
      status: upstreamRes.status,
      headers: outHeaders,
    })
  );

  return transformed;
}

/**
 * GET/HEAD /api/asset
 */
export async function handleAsset(
  req: Request,
  fetcher: FetchLike = fetch,
  skipRateLimit = false
): Promise<Response> {
  if (!ALLOWED_PROXY_METHODS.has(req.method)) {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: {
        'content-type': 'application/json',
        allow: 'GET, HEAD',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  if (req.headers.get(LOOP_GUARD_HEADER)) {
    return new Response('Recursive asset loop blocked.', {
      status: 403,
      headers: { 'x-robots-tag': 'noindex, nofollow' },
    });
  }

  const reqUrl = new URL(req.url);
  const rawTarget = reqUrl.searchParams.get('url') || '';

  if (!skipRateLimit) {
    const ip = getClientIp(req);
    const rate = proxyRateLimiter.check(`asset:${ip}`, 300, 60_000);
    if (!rate.allowed) {
      return new Response('Asset rate limit exceeded.', {
        status: 429,
        headers: {
          'retry-after': String(rate.retryAfterSec),
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }
  }

  const cfg = buildSpoofConfig(reqUrl);
  const upstreamReqHeaders = buildUpstreamRequestHeaders(cfg, 'asset');
  const fetched = await fetchWithValidatedRedirects(
    rawTarget,
    req.method,
    upstreamReqHeaders,
    reqUrl.host,
    fetcher
  );

  if (!fetched.ok) {
    return new Response(fetched.reason, {
      status: fetched.status,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  const upstreamRes = fetched.response;
  const contentType = upstreamRes.headers.get('content-type') || 'application/octet-stream';
  const outHeaders = sanitizeProxiedHeaders(upstreamRes.headers, contentType);
  // Same-origin iframe does not need wildcard CORS; omit ACAO to prevent open CORS-proxy abuse.

  if (req.method === 'HEAD') {
    return new Response(null, { status: upstreamRes.status, headers: outHeaders });
  }

  const bodyResult = await readBoundedBody(upstreamRes, MAX_ASSET_BYTES);
  if (!bodyResult.ok) {
    return new Response(bodyResult.reason, {
      status: 413,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  if (contentType.toLowerCase().includes('text/css')) {
    const cssText = new TextDecoder().decode(bodyResult.bytes);
    const rewrittenCss = rewriteCssUrls(cssText, fetched.finalUrl, cfg, resolveProxyOrigin(req, reqUrl));
    return new Response(rewrittenCss, {
      status: upstreamRes.status,
      headers: outHeaders,
    });
  }

  return new Response(bodyResult.bytes as unknown as BodyInit, {
    status: upstreamRes.status,
    headers: outHeaders,
  });
}
