import { describe, expect, test } from 'bun:test';
import { routeRequest, type Env } from '../src/worker/index';
import { buildSpoofConfig, detectTeslaSignals, rewriteCssUrls, type FetchLike } from '../src/worker/proxy';
import { TESLA_SHIM_JS } from '../src/worker/shim-bundle';

describe('Worker Routing & tb.nixfred.com 301 Redirect', () => {
  test('tb.nixfred.com redirects 301 to teslabrowser.nixfred.com preserving path and query', async () => {
    const req = new Request(
      'https://tb.nixfred.com/?url=https%3A%2F%2Fradio.nixfred.com&profile=m3-mcu2&mode=driving'
    );
    const res = await routeRequest(req, {}, fetch, { skipRateLimit: true });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(
      'https://teslabrowser.nixfred.com/?url=https%3A%2F%2Fradio.nixfred.com&profile=m3-mcu2&mode=driving'
    );
  });

  test('/api/health returns service status JSON', async () => {
    const req = new Request('https://teslabrowser.nixfred.com/api/health');
    const res = await routeRequest(req, { APP_VERSION: '1.0.0' }, fetch, { skipRateLimit: true });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; service: string; version: string };
    expect(data.ok).toBe(true);
    expect(data.service).toBe('tesla-browser-emulator');
    expect(data.version).toBe('1.0.0');
  });

  test('/start maps to /start.html with SAMEORIGIN while / gets DENY', async () => {
    const requestedPaths: string[] = [];
    const env: Env = {
      ASSETS: {
        fetch: async (r: Request) => {
          requestedPaths.push(new URL(r.url).pathname);
          return new Response('<html>ok</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        },
      },
    };

    const startRes = await routeRequest(new Request('https://teslabrowser.nixfred.com/start'), env);
    expect(startRes.status).toBe(200);
    expect(startRes.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(requestedPaths[0]).toBe('/start');

    const rootRes = await routeRequest(new Request('https://teslabrowser.nixfred.com/'), env);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('Edge Reverse Proxy (/api/proxy & /api/asset)', () => {
  test('spoofs Tesla UA/Client Hints, strips frame blockers, injects base + shim, rewrites assets', async () => {
    let seenHeaders: Record<string, string> = {};
    const mockFetch: FetchLike = async (_input, init) => {
      seenHeaders = (init?.headers as Record<string, string>) ?? {};
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'">
  <link rel="stylesheet" href="/css/app.css" integrity="sha384-abc">
  <script src="/js/main.js" integrity="sha384-xyz"></script>
</head>
<body>
  <img src="/img/logo.png" srcset="/img/logo@1x.png 1x, /img/logo@2x.png 2x">
  <audio src="/stream.mp3"></audio>
</body>
</html>`;
      return new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-frame-options': 'DENY',
          'set-cookie': 'id=123',
          vary: 'User-Agent',
          'x-nixfm-ui': 'tesla',
        },
      });
    };

    const req = new Request(
      'https://teslabrowser.nixfred.com/api/proxy?url=https%3A%2F%2Fradio.nixfred.com%2F&fw=tesla-2026-mcu2&theme=dark'
    );
    const res = await routeRequest(req, {}, mockFetch, { skipRateLimit: true });

    expect(res.status).toBe(200);
    expect(seenHeaders['User-Agent']).toContain('Tesla/2026.2.6-e4b91a0');
    expect(seenHeaders['Sec-CH-UA']).toContain('"Tesla";v="2026"');
    expect(seenHeaders['Sec-CH-UA-Platform']).toBe('"Linux"');

    // Frame blockers & cookies stripped
    expect(res.headers.get('x-frame-options')).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('x-tesla-proxy-frame-blocked')).toBe('1');

    const body = await res.text();
    expect(body).toContain('<base data-tesla-emu="base" href="https://radio.nixfred.com/">');
    expect(body).toContain('window.__TESLA_EMU_CONFIG__=');
    expect(body).toContain('data-tesla-emu="shim"');
    expect(body).not.toContain('http-equiv="Content-Security-Policy"');
    expect(body).toContain('https://teslabrowser.nixfred.com/api/asset?url=https%3A%2F%2Fradio.nixfred.com%2Fcss%2Fapp.css');
    expect(body).toContain('https://teslabrowser.nixfred.com/api/asset?url=https%3A%2F%2Fradio.nixfred.com%2Fjs%2Fmain.js');
    expect(body).toContain('https://teslabrowser.nixfred.com/api/asset?url=https%3A%2F%2Fradio.nixfred.com%2Fimg%2Flogo.png');
    expect(body).toContain('https://teslabrowser.nixfred.com/api/asset?url=https%3A%2F%2Fradio.nixfred.com%2Fimg%2Flogo%402x.png');
    // Audio streams stay direct (resolved via <base>) so live radio streams never hit asset caps
    expect(body).toContain('<audio src="/stream.mp3">');
  });

  test('rewrites CSS url() and @import while leaving data: URIs untouched', () => {
    const cfg = buildSpoofConfig(
      new URL('https://teslabrowser.nixfred.com/api/asset?url=https://example.com/a/b.css&fw=tesla-2026-mcu3')
    );
    const input = `
      @import "./reset.css";
      body { background: url('../img/bg.jpg'); }
      .icon { background: url(data:image/svg+xml;base64,AAAA); }
    `;
    const out = rewriteCssUrls(input, 'https://example.com/a/b.css', cfg);
    expect(out).toContain('/api/asset?url=https%3A%2F%2Fexample.com%2Fa%2Freset.css&fw=tesla-2026-mcu3');
    expect(out).toContain('/api/asset?url=https%3A%2F%2Fexample.com%2Fimg%2Fbg.jpg&fw=tesla-2026-mcu3');
    expect(out).toContain('url(data:image/svg+xml;base64,AAAA)');
  });
});

describe('Header Inspector & Desktop vs Tesla UA Diff (/api/inspect)', () => {
  test('detects Tesla UA adaptation, Vary header, redirect hops, and payload diff', async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const target = String(input);
      const ua = ((init?.headers as Record<string, string>) ?? {})['User-Agent'] || '';
      const isTesla = ua.includes('Tesla/');

      if (target === 'https://radio.nixfred.com/' && isTesla) {
        return new Response('<html><body>' + 'T'.repeat(2000) + '</body></html>', {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            vary: 'User-Agent, Cookie',
            'x-nixfm-ui': 'tesla',
            'x-nixfm-tesla-detected': '2026.2.6-e4b91a0',
          },
        });
      }

      return new Response('<html><body>' + 'D'.repeat(8000) + '</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          vary: 'User-Agent, Cookie',
        },
      });
    };

    const req = new Request(
      'https://teslabrowser.nixfred.com/api/inspect?url=https%3A%2F%2Fradio.nixfred.com%2F&fw=tesla-2026-mcu2'
    );
    const res = await routeRequest(req, {}, mockFetch, { skipRateLimit: true });
    expect(res.status).toBe(200);

    const json = (await res.json()) as {
      ok: boolean;
      tesla: { hasVaryUserAgent: boolean; teslaSignals: string[] };
      diff: { adaptedForTesla: boolean; sizeDeltaBytes: number; reasons: string[] };
    };
    expect(json.ok).toBe(true);
    expect(json.tesla.hasVaryUserAgent).toBe(true);
    expect(json.tesla.teslaSignals.some((s) => s.includes('x-nixfm-ui'))).toBe(true);
    expect(json.diff.adaptedForTesla).toBe(true);
    expect(json.diff.sizeDeltaBytes).toBe(-6000);
    expect(json.diff.reasons.length).toBeGreaterThan(0);
  });

  test('detectTeslaSignals recognizes frame-ancestors allowing the emulator origin and shim remaps WebSockets', () => {
    const allowed = detectTeslaSignals(
      [],
      'https://example.com/app',
      { 'content-security-policy': "default-src 'self'; frame-ancestors 'self' https://teslabrowser.nixfred.com" },
      'https://teslabrowser.nixfred.com'
    );
    expect(allowed.frameBlockedUpstream).toBe(false);

    const blocked = detectTeslaSignals(
      [],
      'https://example.com/app',
      { 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" },
      'https://teslabrowser.nixfred.com'
    );
    expect(blocked.frameBlockedUpstream).toBe(true);
    expect(TESLA_SHIM_JS).toContain('tesla:request-direct');
  });
});
