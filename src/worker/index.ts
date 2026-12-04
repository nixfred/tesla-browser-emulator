import { detectTeslaVehicle } from './detect';
import { handleInspect } from './inspect';
import { handleAsset, handleProxy, type FetchLike } from './proxy';

export interface Env {
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
  APP_VERSION?: string;
  CANONICAL_HOST?: string;
  SHORT_HOST?: string;
}

const DEFAULT_CANONICAL_HOST = 'teslabrowser.nixfred.com';
const DEFAULT_SHORT_HOST = 'tb.nixfred.com';

export async function routeRequest(
  request: Request,
  env: Env,
  fetcher: FetchLike = fetch,
  options?: { skipRateLimit?: boolean }
): Promise<Response> {
  const url = new URL(request.url);
  const canonicalHost = (env.CANONICAL_HOST || DEFAULT_CANONICAL_HOST).toLowerCase();
  const shortHost = (env.SHORT_HOST || DEFAULT_SHORT_HOST).toLowerCase();
  const reqHost = url.hostname.toLowerCase();

  // Short domain alias: tb.nixfred.com -> 301 Moved Permanently preserving exact path & query
  if (reqHost === shortHost) {
    const dest = `https://${canonicalHost}${url.pathname}${url.search}`;
    return new Response(null, {
      status: 301,
      headers: {
        location: dest,
        'cache-control': 'public, max-age=300',
      },
    });
  }

  const { pathname } = url;

  if (pathname === '/api/health') {
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'tesla-browser-emulator',
        version: env.APP_VERSION || '1.0.0',
        canonical: `https://${canonicalHost}`,
        shortAlias: `https://${shortHost}`,
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      }
    );
  }

  if (pathname === '/api/proxy') {
    return handleProxy(request, fetcher, options?.skipRateLimit ?? false);
  }

  if (pathname === '/api/asset') {
    return handleAsset(request, fetcher, options?.skipRateLimit ?? false);
  }

  if (pathname === '/api/inspect') {
    return handleInspect(request, fetcher, options?.skipRateLimit ?? false);
  }

  if (pathname === '/api/detect') {
    const result = detectTeslaVehicle({
      userAgent: url.searchParams.get('ua') || request.headers.get('user-agent') || '',
      secChUa: url.searchParams.get('ch') || request.headers.get('sec-ch-ua'),
      screenWidth: Number(url.searchParams.get('sw') || 0) || undefined,
      screenHeight: Number(url.searchParams.get('sh') || 0) || undefined,
      viewportWidth: Number(url.searchParams.get('vw') || 0) || undefined,
      viewportHeight: Number(url.searchParams.get('vh') || 0) || undefined,
      hardwareConcurrency: Number(url.searchParams.get('cores') || 0) || undefined,
      deviceMemory: Number(url.searchParams.get('mem') || 0) || undefined,
      gpuRenderer: url.searchParams.get('gpu') || undefined,
    });
    return new Response(JSON.stringify({ ok: true, detection: result }), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        vary: 'User-Agent, Sec-CH-UA',
      },
    });
  }

  // Static assets served via Cloudflare Workers Static Assets binding
  if (env.ASSETS) {
    const isStartRoute = pathname === '/start' || pathname === '/start/' || pathname === '/start.html';
    const assetRes = await env.ASSETS.fetch(request);
    return withAppSecurityHeaders(assetRes, isStartRoute);
  }

  return new Response('Not Found', { status: 404 });
}

function withAppSecurityHeaders(res: Response, allowSameOriginFrame: boolean): Response {
  const headers = new Headers(res.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('x-frame-options', allowSameOriginFrame ? 'SAMEORIGIN' : 'DENY');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return routeRequest(request, env);
  },
};
