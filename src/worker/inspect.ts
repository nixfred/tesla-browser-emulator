import {
  buildSpoofConfig,
  buildUpstreamRequestHeaders,
  detectTeslaSignals,
  fetchWithValidatedRedirects,
  headersToRecord,
  type FetchLike,
  type RedirectHop,
} from './proxy';
import {
  ALLOWED_PROXY_METHODS,
  getClientIp,
  LOOP_GUARD_HEADER,
  MAX_HTML_BYTES,
  proxyRateLimiter,
  readBoundedBody,
} from './security';

export interface InspectBranch {
  requestHeaders: Record<string, string>;
  hops: RedirectHop[];
  finalUrl: string;
  status: number;
  statusText: string;
  contentType: string;
  contentLength: number;
  durationMs: number;
  responseHeaders: Record<string, string>;
  frameBlockedUpstream: boolean;
  hasVaryUserAgent: boolean;
  teslaSignals: string[];
}

export interface InspectDiff {
  desktopFinalUrl: string;
  desktopStatus: number;
  desktopContentLength: number;
  desktopResponseHeaders: Record<string, string>;
  teslaFinalUrl: string;
  teslaStatus: number;
  teslaContentLength: number;
  urlChanged: boolean;
  statusChanged: boolean;
  sizeDeltaBytes: number;
  sizeDeltaPct: number;
  adaptedForTesla: boolean;
  reasons: string[];
}

export interface InspectResponsePayload {
  ok: true;
  requestedUrl: string;
  fwPreset: string;
  fwLabel: string;
  tesla: InspectBranch;
  diff?: InspectDiff;
}

async function runBranch(
  rawUrl: string,
  reqHeaders: Record<string, string>,
  selfHost: string,
  fetcher: FetchLike
): Promise<{ ok: true; branch: InspectBranch } | { ok: false; status: number; reason: string; hops: RedirectHop[] }> {
  const fetched = await fetchWithValidatedRedirects(rawUrl, 'GET', reqHeaders, selfHost, fetcher);
  if (!fetched.ok) {
    return { ok: false, status: fetched.status, reason: fetched.reason, hops: fetched.hops };
  }

  const res = fetched.response;
  const responseHeaders = headersToRecord(res.headers);
  delete responseHeaders['set-cookie'];

  let contentLength = 0;
  const bounded = await readBoundedBody(res, MAX_HTML_BYTES);
  if (bounded.ok) {
    contentLength = bounded.bytes.byteLength;
  } else {
    const cl = Number(res.headers.get('content-length') || 0);
    contentLength = Number.isFinite(cl) ? cl : 0;
  }

  const { signals, hasVaryUserAgent, frameBlockedUpstream } = detectTeslaSignals(
    fetched.hops,
    fetched.finalUrl,
    responseHeaders
  );

  return {
    ok: true,
    branch: {
      requestHeaders: fetched.requestHeaders,
      hops: fetched.hops,
      finalUrl: fetched.finalUrl,
      status: res.status,
      statusText: res.statusText || '',
      contentType: res.headers.get('content-type') || 'unknown',
      contentLength,
      durationMs: fetched.totalDurationMs,
      responseHeaders,
      frameBlockedUpstream,
      hasVaryUserAgent,
      teslaSignals: signals,
    },
  };
}

/**
 * GET /api/inspect?url=...&fw=...&diff=1
 */
export async function handleInspect(
  req: Request,
  fetcher: FetchLike = fetch,
  skipRateLimit = false
): Promise<Response> {
  if (!ALLOWED_PROXY_METHODS.has(req.method)) {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed.' }), {
      status: 405,
      headers: {
        'content-type': 'application/json',
        allow: 'GET, HEAD',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  if (req.headers.get(LOOP_GUARD_HEADER)) {
    return new Response(JSON.stringify({ ok: false, error: 'Recursive inspect loop blocked.' }), {
      status: 403,
      headers: { 'content-type': 'application/json', 'x-robots-tag': 'noindex, nofollow' },
    });
  }

  if (!skipRateLimit) {
    const ip = getClientIp(req);
    const rate = proxyRateLimiter.check(`inspect:${ip}`, 60, 60_000);
    if (!rate.allowed) {
      return new Response(JSON.stringify({ ok: false, error: 'Inspect rate limit exceeded.' }), {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'retry-after': String(rate.retryAfterSec),
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }
  }

  const reqUrl = new URL(req.url);
  const rawTarget = reqUrl.searchParams.get('url') || '';
  const wantDiff = reqUrl.searchParams.get('diff') !== '0';

  const cfg = buildSpoofConfig(reqUrl);
  const teslaReqHeaders = buildUpstreamRequestHeaders(cfg, 'document');
  const desktopReqHeaders = buildUpstreamRequestHeaders(cfg, 'desktop-diff');

  const teslaPromise = runBranch(rawTarget, teslaReqHeaders, reqUrl.host, fetcher);
  const desktopPromise = wantDiff
    ? runBranch(rawTarget, desktopReqHeaders, reqUrl.host, fetcher)
    : Promise.resolve(null);

  const [teslaRes, desktopRes] = await Promise.all([teslaPromise, desktopPromise]);

  if (!teslaRes.ok) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: teslaRes.reason,
        status: teslaRes.status,
        hops: teslaRes.hops,
      }),
      {
        status: teslaRes.status,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex, nofollow',
        },
      }
    );
  }

  const payload: InspectResponsePayload = {
    ok: true,
    requestedUrl: rawTarget,
    fwPreset: cfg.fwId,
    fwLabel: cfg.preset.label,
    tesla: teslaRes.branch,
  };

  if (desktopRes && desktopRes.ok) {
    const t = teslaRes.branch;
    const d = desktopRes.branch;
    const urlChanged = t.finalUrl !== d.finalUrl;
    const statusChanged = t.status !== d.status;
    const sizeDeltaBytes = t.contentLength - d.contentLength;
    const baseLen = Math.max(1, d.contentLength);
    const sizeDeltaPct = Math.round((Math.abs(sizeDeltaBytes) / baseLen) * 1000) / 10;

    const reasons: string[] = [];
    if (urlChanged) {
      reasons.push(`Final URL differs: Desktop -> ${d.finalUrl}, Tesla -> ${t.finalUrl}`);
    }
    if (statusChanged) {
      reasons.push(`HTTP status differs: Desktop ${d.status} vs Tesla ${t.status}`);
    }
    if (t.teslaSignals.length > 0) {
      reasons.push(...t.teslaSignals);
    }
    if (sizeDeltaPct >= 8 && Math.abs(sizeDeltaBytes) >= 400) {
      reasons.push(
        `Payload size differs by ${sizeDeltaBytes >= 0 ? '+' : ''}${sizeDeltaBytes} bytes (${sizeDeltaPct}%)`
      );
    }

    // Check headers unique to Tesla response
    for (const [k, v] of Object.entries(t.responseHeaders)) {
      if (k.startsWith('x-') && d.responseHeaders[k] !== v) {
        const note = `Header ${k} changed (${d.responseHeaders[k] ?? 'absent'} -> ${v})`;
        if (!reasons.includes(note) && !reasons.some((r) => r.includes(`Header ${k}:`))) {
          reasons.push(note);
        }
      }
    }

    const adaptedForTesla =
      urlChanged ||
      t.teslaSignals.some((s) => !s.startsWith('Vary includes')) ||
      (sizeDeltaPct >= 8 && Math.abs(sizeDeltaBytes) >= 400) ||
      reasons.some((r) => r.startsWith('Header x-'));

    payload.diff = {
      desktopFinalUrl: d.finalUrl,
      desktopStatus: d.status,
      desktopContentLength: d.contentLength,
      desktopResponseHeaders: d.responseHeaders,
      teslaFinalUrl: t.finalUrl,
      teslaStatus: t.status,
      teslaContentLength: t.contentLength,
      urlChanged,
      statusChanged,
      sizeDeltaBytes,
      sizeDeltaPct,
      adaptedForTesla,
      reasons,
    };
  }

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}
