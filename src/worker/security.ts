export const MAX_REDIRECTS = 5;
export const MAX_HTML_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_ASSET_BYTES = 10 * 1024 * 1024; // 10 MB
export const UPSTREAM_TIMEOUT_MS = 12_000;
export const ALLOWED_PROXY_METHODS = new Set(['GET', 'HEAD']);
export const LOOP_GUARD_HEADER = 'X-Tesla-Emulator-Hop';

const SELF_BLOCKED_HOSTS = new Set([
  'teslabrowser.nixfred.com',
  'tb.nixfred.com',
]);

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'broadcasthost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.ts.net',
  '.home.arpa',
  '.lan',
  '.corp',
  '.intranet',
  '.workers.dev',
];

const FORBIDDEN_CUSTOM_HEADERS = new Set([
  'cookie',
  'authorization',
  'proxy-authorization',
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'te',
  'trailer',
  'upgrade',
  'origin',
  'referer',
  'x-real-ip',
  'true-client-ip',
  'x-tesla-emulator-hop',
]);

const FORBIDDEN_CUSTOM_PREFIXES = [
  'cf-',
  'x-forwarded-',
  'sec-fetch-',
  'proxy-',
  'x-tesla-emulator-',
];

export interface UrlValidationResult {
  ok: boolean;
  url?: URL;
  status?: number;
  reason?: string;
}

/**
 * Parse a dotted-quad IPv4 string into a 32-bit unsigned integer, or null if not an IPv4 literal.
 */
export function parseIpv4(host: string): number | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function inCidr4(ip: number, base: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ip & mask) === (base & mask);
}

/**
 * Check if an IPv4 address falls inside any non-public / private / CGNAT / Tailscale / metadata range.
 */
export function isBlockedIpv4(ip: number): boolean {
  const ranges: Array<[number, number]> = [
    [0x00000000, 8],  // 0.0.0.0/8 current network
    [0x0a000000, 8],  // 10.0.0.0/8 RFC 1918
    [0x64400000, 10], // 100.64.0.0/10 CGNAT + Tailscale
    [0x7f000000, 8],  // 127.0.0.0/8 loopback
    [0xa9fe0000, 16], // 169.254.0.0/16 link-local + cloud metadata 169.254.169.254
    [0xac100000, 12], // 172.16.0.0/12 RFC 1918
    [0xc0000000, 24], // 192.0.0.0/24 IETF protocol
    [0xc0000200, 24], // 192.0.2.0/24 TEST-NET-1
    [0xc0a80000, 16], // 192.168.0.0/16 RFC 1918
    [0xc6120000, 15], // 198.18.0.0/15 benchmarking
    [0xc6336400, 24], // 198.51.100.0/24 TEST-NET-2
    [0xcb007100, 24], // 203.0.113.0/24 TEST-NET-3
    [0xe0000000, 4],  // 224.0.0.0/4 multicast
    [0xf0000000, 4],  // 240.0.0.0/4 reserved & broadcast
  ];
  return ranges.some(([base, prefix]) => inCidr4(ip, base, prefix));
}

/**
 * Expand an IPv6 literal (without brackets) into 8 x 16-bit numbers, or null if not valid IPv6.
 */
export function parseIpv6(raw: string): number[] | null {
  if (!raw.includes(':')) return null;
  // Strip optional zone ID (%eth0)
  const zoneIdx = raw.indexOf('%');
  let input = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw;

  // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
  const lastColon = input.lastIndexOf(':');
  const tail = input.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    input = `${input.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = input.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseGroups(halves[0]);
    if (!groups || groups.length !== 8) return null;
    return groups;
  }

  const left = parseGroups(halves[0]);
  const right = parseGroups(halves[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isBlockedIpv6(groups: number[]): boolean {
  const isAllZero = groups.every((g) => g === 0);
  if (isAllZero) return true; // ::/128 unspecified

  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (isLoopback) return true; // ::1/128

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
  const isV4Mapped =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    (groups[5] === 0xffff || groups[5] === 0);
  if (isV4Mapped) {
    const v4 = (((groups[6] & 0xffff) << 16) | (groups[7] & 0xffff)) >>> 0;
    return isBlockedIpv4(v4);
  }

  // IPv4-translated ::ffff:0:0:0/96
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0xffff &&
    groups[5] === 0
  ) {
    return true;
  }

  // NAT64 well-known & local-use 64:ff9b::/96 and 64:ff9b:1::/48
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    return true;
  }

  // 100::/64 discard prefix
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return true;
  }

  // 2001:db8::/32 documentation
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) {
    return true;
  }

  // 2002::/16 6to4 -> inspect embedded IPv4
  if (groups[0] === 0x2002) {
    const v4 = (((groups[1] & 0xffff) << 16) | (groups[2] & 0xffff)) >>> 0;
    if (isBlockedIpv4(v4)) return true;
  }

  // fc00::/7 Unique Local Address (fc00..fdff)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 Link-Local (fe80..febf)
  if ((groups[0] & 0xffc0) === 0xfe80) return true;

  // fec0::/10 Deprecated Site-Local
  if ((groups[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 Multicast
  if ((groups[0] & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Validate a candidate target URL against SSRF, scheme, credential, private IP, internal host, and self-loop policies.
 */
export function validateTargetUrl(rawUrl: string, selfHost?: string): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096) {
    return { ok: false, status: 400, reason: 'Missing or overlong URL parameter.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, status: 400, reason: 'Malformed URL.' };
  }

  // Only allow http: and https:
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      status: 403,
      reason: `Blocked URL scheme "${parsed.protocol}". Only http: and https: are allowed.`,
    };
  }

  // Block embedded credentials
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      status: 403,
      reason: 'Blocked URL containing embedded credentials.',
    };
  }

  // Normalize hostname
  let host = parsed.hostname.toLowerCase();
  while (host.endsWith('.')) host = host.slice(0, -1);
  if (!host) {
    return { ok: false, status: 400, reason: 'URL is missing a hostname.' };
  }

  // Unwrap IPv6 brackets
  const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

  // Anti-loop / self-proxy block
  const normalizedSelf = selfHost ? selfHost.toLowerCase().split(':')[0] : '';
  if (
    SELF_BLOCKED_HOSTS.has(unwrapped) ||
    (normalizedSelf && unwrapped === normalizedSelf)
  ) {
    return {
      ok: false,
      status: 403,
      reason: `Blocked recursive self-proxy target "${unwrapped}".`,
    };
  }

  // Check IPv6 literal
  const ipv6 = parseIpv6(unwrapped);
  if (ipv6) {
    if (isBlockedIpv6(ipv6)) {
      return {
        ok: false,
        status: 403,
        reason: `Blocked non-public IPv6 address "${unwrapped}".`,
      };
    }
    return { ok: true, url: parsed };
  }

  // Check IPv4 literal (WHATWG URL normalizes decimal/hex/octal IPv4 to dotted quad)
  const ipv4 = parseIpv4(unwrapped);
  if (ipv4 !== null) {
    if (isBlockedIpv4(ipv4)) {
      return {
        ok: false,
        status: 403,
        reason: `Blocked private or reserved IPv4 address "${unwrapped}".`,
      };
    }
    return { ok: true, url: parsed };
  }

  // Check blocked exact hostnames and suffixes
  if (BLOCKED_EXACT_HOSTS.has(unwrapped)) {
    return {
      ok: false,
      status: 403,
      reason: `Blocked internal hostname "${unwrapped}".`,
    };
  }

  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (unwrapped.endsWith(suffix)) {
      return {
        ok: false,
        status: 403,
        reason: `Blocked internal or self-loop domain suffix "${suffix}".`,
      };
    }
  }

  // Reject single-label hostnames (e.g. http://redis/, http://intranet/)
  if (!unwrapped.includes('.')) {
    return {
      ok: false,
      status: 403,
      reason: `Blocked single-label internal hostname "${unwrapped}".`,
    };
  }

  // Reject bare numeric TLD masquerading
  if (/^\d+$/.test(unwrapped.split('.').pop() ?? '')) {
    return {
      ok: false,
      status: 403,
      reason: `Blocked malformed numeric host "${unwrapped}".`,
    };
  }

  return { ok: true, url: parsed };
}

/**
 * Parse and sanitize user-supplied custom headers from base64/base64url JSON.
 * Strips forbidden auth/cookie/hop-by-hop/forwarding headers.
 */
export function parseSafeCustomHeaders(encoded: string | null): Record<string, string> {
  if (!encoded || encoded.length > 4096) return {};
  try {
    // Support standard base64 and base64url
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded = atob(padded);
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const clean: Record<string, string> = {};
    let count = 0;
    for (const [rawKey, rawVal] of Object.entries(parsed)) {
      if (count >= 16) break;
      if (typeof rawKey !== 'string' || typeof rawVal !== 'string') continue;
      const key = rawKey.trim();
      const lower = key.toLowerCase();
      if (!/^[a-z0-9-]+$/i.test(key) || key.length > 64) continue;
      if (FORBIDDEN_CUSTOM_HEADERS.has(lower)) continue;
      if (FORBIDDEN_CUSTOM_PREFIXES.some((p) => lower.startsWith(p))) continue;
      const val = rawVal.replace(/[\r\n]/g, ' ').trim().slice(0, 512);
      if (!val) continue;
      clean[key] = val;
      count++;
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Strip framing blockers, cookies, and CSP headers that would break proxied iframe embedding or session isolation.
 */
export function sanitizeProxiedHeaders(upstream: Headers, contentTypeOverride?: string): Headers {
  const out = new Headers();
  const stripSet = new Set([
    'set-cookie',
    'x-frame-options',
    'content-security-policy',
    'content-security-policy-report-only',
    'content-encoding',
    'content-length',
    'transfer-encoding',
    'connection',
    'keep-alive',
    'strict-transport-security',
    'cross-origin-embedder-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'permissions-policy',
    'clear-site-data',
    'public-key-pins',
    'report-to',
    'nel',
    'service-worker-allowed',
  ]);

  upstream.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (stripSet.has(lower)) return;
    out.append(key, value);
  });

  if (contentTypeOverride) {
    out.set('content-type', contentTypeOverride);
  }
  out.set('content-security-policy', "worker-src 'none'; frame-ancestors 'self'");
  out.set('x-robots-tag', 'noindex, nofollow');
  out.set('cache-control', 'no-store');
  out.set('referrer-policy', 'no-referrer');
  return out;
}

/**
 * Sliding-window per-IP in-memory rate limiter for Worker isolates.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, number[]>();

  check(
    key: string,
    limit: number,
    windowMs = 60_000,
    now = Date.now()
  ): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const cutoff = now - windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    // Prevent unbounded map growth inside long-lived isolates
    if (this.buckets.size > 4096) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
      // If still over cap with active keys, evict oldest entries (Map preserves insertion order)
      if (this.buckets.size > 4096) {
        let toDrop = this.buckets.size - 4096;
        for (const k of this.buckets.keys()) {
          this.buckets.delete(k);
          if (--toDrop <= 0) break;
        }
      }
    }

    if (active.length >= limit) {
      const oldest = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, active);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    active.push(now);
    this.buckets.set(key, active);
    return { allowed: true, remaining: Math.max(0, limit - active.length), retryAfterSec: 0 };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const proxyRateLimiter = new RateLimiter();

export function getClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'local'
  );
}

/**
 * Read a Response body up to maxBytes, aborting if the upstream exceeds the cap.
 */
export async function readBoundedBody(
  res: Response,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: string }> {
  const clHeader = res.headers.get('content-length');
  if (clHeader) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        reason: `Upstream response exceeds size cap (${declared} > ${maxBytes} bytes).`,
      };
    }
  }

  if (!res.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          reason: `Upstream response exceeded ${maxBytes} byte cap while streaming.`,
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}
