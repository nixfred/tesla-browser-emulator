import { describe, expect, test } from 'bun:test';
import {
  LOOP_GUARD_HEADER,
  parseSafeCustomHeaders,
  RateLimiter,
  sanitizeProxiedHeaders,
  validateTargetUrl,
} from '../src/worker/security';
import { handleAsset, handleProxy, type FetchLike } from '../src/worker/proxy';

describe('SSRF & URL Validation', () => {
  test('allows valid public http and https URLs', () => {
    const allowed = [
      'https://radio.nixfred.com/',
      'https://radio.nixfred.com/tesla?ch=1',
      'http://example.com/path',
      'https://1.1.1.1/',
      'https://8.8.8.8/dns',
      'https://[2606:4700:4700::1111]/',
    ];
    for (const u of allowed) {
      const res = validateTargetUrl(u, 'teslabrowser.nixfred.com');
      expect(res.ok, `Expected allowed: ${u} (${res.reason ?? ''})`).toBe(true);
    }
  });

  test('rejects disallowed schemes and embedded credentials', () => {
    const blocked = [
      'file:///etc/passwd',
      'data:text/html,<script>alert(1)</script>',
      'javascript:alert(1)',
      'ftp://example.com/file',
      'ws://example.com/socket',
      'https://user:secret@example.com/',
      'https://admin@example.com/',
    ];
    for (const u of blocked) {
      const res = validateTargetUrl(u, 'teslabrowser.nixfred.com');
      expect(res.ok, `Expected blocked: ${u}`).toBe(false);
      expect(res.status).toBe(403);
    }
  });

  test('rejects all private, loopback, CGNAT/Tailscale, and metadata IPv4 ranges', () => {
    const blocked = [
      'http://10.0.0.1/',
      'http://10.255.255.254/',
      'http://127.0.0.1/',
      'http://127.0.1.1:8080/',
      'http://100.64.0.1/',
      'http://100.100.100.100/',
      'http://100.127.255.254/',
      'http://169.254.169.254/latest/meta-data/',
      'http://172.16.0.1/',
      'http://172.31.255.254/',
      'http://192.168.0.1/',
      'http://192.168.1.254/',
      'http://0.0.0.0/',
      'http://224.0.0.1/',
      'http://255.255.255.255/',
      'http://2130706433/', // decimal 127.0.0.1
      'http://0x7f000001/', // hex 127.0.0.1
      'http://0177.0.0.1/', // octal 127.0.0.1
    ];
    for (const u of blocked) {
      const res = validateTargetUrl(u, 'teslabrowser.nixfred.com');
      expect(res.ok, `Expected blocked IPv4: ${u}`).toBe(false);
      expect(res.status).toBe(403);
    }
  });

  test('rejects private, loopback, link-local, ULA, and IPv4-mapped IPv6 literals', () => {
    const blocked = [
      'http://[::1]/',
      'http://[::]/',
      'http://[fc00::1]/',
      'http://[fd12:3456:789a::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:10.0.0.1]/',
      'http://[::ffff:100.64.1.1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[64:ff9b::127.0.0.1]/',
    ];
    for (const u of blocked) {
      const res = validateTargetUrl(u, 'teslabrowser.nixfred.com');
      expect(res.ok, `Expected blocked IPv6: ${u}`).toBe(false);
      expect(res.status).toBe(403);
    }
  });

  test('rejects internal hostnames, *.ts.net, single-label hosts, and self-loops', () => {
    const blocked = [
      'http://localhost/',
      'http://localhost./',
      'http://sub.localhost/',
      'https://node.tailnet.ts.net:8790/',
      'http://nas.local/',
      'http://metadata.google.internal/',
      'http://router.home.arpa/',
      'http://redis/',
      'https://teslabrowser.nixfred.com/',
      'https://tb.nixfred.com/?url=https://example.com',
      'https://my-app.workers.dev/',
      'https://custom-self.example.org/',
    ];
    for (const u of blocked) {
      const res = validateTargetUrl(u, 'custom-self.example.org');
      expect(res.ok, `Expected blocked host: ${u}`).toBe(false);
      expect(res.status).toBe(403);
    }
  });
});

describe('Redirect Hop SSRF & Abuse Guardrails', () => {
  test('blocks redirect hopping to metadata IP or Tailscale domain with HTTP 403', async () => {
    const mockFetchMetadata: FetchLike = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });

    const req1 = new Request('https://teslabrowser.nixfred.com/api/proxy?url=https://example.com/bounce');
    const res1 = await handleProxy(req1, mockFetchMetadata, true);
    expect(res1.status).toBe(403);

    const mockFetchTailscale: FetchLike = async () =>
      new Response(null, {
        status: 301,
        headers: { location: 'https://node.tailnet.ts.net:8790/v1/health' },
      });

    const req2 = new Request('https://teslabrowser.nixfred.com/api/proxy?url=https://example.com/ts');
    const res2 = await handleProxy(req2, mockFetchTailscale, true);
    expect(res2.status).toBe(403);
  });

  test('rejects excessive redirects (>5 hops) with 508', async () => {
    let hop = 0;
    const mockLoop: FetchLike = async () => {
      hop++;
      return new Response(null, {
        status: 302,
        headers: { location: `https://example.com/hop-${hop}` },
      });
    };
    const req = new Request('https://teslabrowser.nixfred.com/api/proxy?url=https://example.com/hop-0');
    const res = await handleProxy(req, mockLoop, true);
    expect(res.status).toBe(508);
  });

  test('rejects non-GET/HEAD methods with 405 and loop header with 403', async () => {
    const postReq = new Request('https://teslabrowser.nixfred.com/api/proxy?url=https://example.com', {
      method: 'POST',
    });
    const postRes = await handleProxy(postReq, fetch, true);
    expect(postRes.status).toBe(405);

    const loopReq = new Request('https://teslabrowser.nixfred.com/api/asset?url=https://example.com/a.css', {
      headers: { [LOOP_GUARD_HEADER]: '1' },
    });
    const loopRes = await handleAsset(loopReq, fetch, true);
    expect(loopRes.status).toBe(403);
  });

  test('strips Set-Cookie, X-Frame-Options, Service-Worker-Allowed, replaces CSP, and sets X-Robots-Tag', () => {
    const upstream = new Headers({
      'content-type': 'text/html; charset=utf-8',
      'set-cookie': 'session=secret; HttpOnly',
      'x-frame-options': 'DENY',
      'service-worker-allowed': '/',
      'content-security-policy': "frame-ancestors 'none'; default-src 'self'",
      'x-custom-ok': 'yes',
    });
    const out = sanitizeProxiedHeaders(upstream);
    expect(out.get('set-cookie')).toBeNull();
    expect(out.get('x-frame-options')).toBeNull();
    expect(out.get('service-worker-allowed')).toBeNull();
    expect(out.get('content-security-policy')).toBe("worker-src 'none'; frame-ancestors 'self'");
    expect(out.get('x-custom-ok')).toBe('yes');
    expect(out.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  test('sanitizes custom headers and drops forbidden auth/cookie/cf headers', () => {
    const payload = btoa(
      JSON.stringify({
        'Accept-Language': 'en-US',
        'X-Test-Header': 'tesla-ok',
        Cookie: 'session=evil',
        Authorization: 'Bearer secret',
        'CF-Connecting-IP': '1.2.3.4',
        'X-Forwarded-For': '127.0.0.1',
      })
    );
    const parsed = parseSafeCustomHeaders(payload);
    expect(parsed['Accept-Language']).toBe('en-US');
    expect(parsed['X-Test-Header']).toBe('tesla-ok');
    expect(parsed['Cookie']).toBeUndefined();
    expect(parsed['Authorization']).toBeUndefined();
    expect(parsed['CF-Connecting-IP']).toBeUndefined();
    expect(parsed['X-Forwarded-For']).toBeUndefined();
  });

  test('enforces sliding-window per-IP rate limits', () => {
    const rl = new RateLimiter();
    const base = 1_700_000_000_000;
    expect(rl.check('1.2.3.4', 2, 60_000, base).allowed).toBe(true);
    expect(rl.check('1.2.3.4', 2, 60_000, base + 1000).allowed).toBe(true);
    const blocked = rl.check('1.2.3.4', 2, 60_000, base + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    // After window passes, allowed again
    expect(rl.check('1.2.3.4', 2, 60_000, base + 61_000).allowed).toBe(true);
  });

  test('enforces HTML 5 MB response size cap with 413', async () => {
    const oversized = new Uint8Array(5 * 1024 * 1024 + 128);
    const mockLarge: FetchLike = async () =>
      new Response(oversized, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });

    const req = new Request('https://teslabrowser.nixfred.com/api/proxy?url=https://example.com/huge');
    const res = await handleProxy(req, mockLarge, true);
    expect(res.status).toBe(413);
  });
});
