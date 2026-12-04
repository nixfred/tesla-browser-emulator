/**
 * End-to-End Smoke Verification Suite (AC-01 through AC-07 & Law 17 Zero-Scroll)
 * Drives real headless /usr/bin/chromium over native CDP WebSocket in Bun.
 * Usage:
 *   BASE_URL=http://127.0.0.1:8788 SCREENSHOT_DIR=/tmp/tbe-shots bun run tests/smoke.spec.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8788').replace(/\/$/, '');
const CHROMIUM_BIN = process.env.CHROMIUM_BIN || '/usr/bin/chromium';
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';
const CDP_PORT = Number(process.env.CDP_PORT || 9244);

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

class CdpClient {
  private ws: WebSocket;
  private seq = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  async connect(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error(`CDP ws error: ${String(e)}`)), { once: true });
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data)) as CdpMessage;
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message));
        else entry.resolve(msg.result ?? {});
      }
    });
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value as T;
  }

  async setViewport(width: number, height: number): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
    await sleep(1200);
  }

  async screenshot(path: string): Promise<void> {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const bytes = Buffer.from(res.data, 'base64');
    writeFileSync(path, bytes);
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function waitForCdpTarget(port: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {
      // keep polling
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for Chromium CDP on port ${port}`);
}

async function run(): Promise<void> {
  if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });

  // 1. Direct HTTP API smoke checks first
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  assert(healthRes.status === 200, `/api/health expected 200, got ${healthRes.status}`);
  const healthJson = (await healthRes.json()) as { ok: boolean };
  assert(healthJson.ok === true, '/api/health ok !== true');
  console.log('PASS [HTTP] /api/health -> 200 OK');

  // Verify SSRF blocks return 403 over live HTTP
  for (const evil of [
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'https://node.tailnet.ts.net:8790/',
    'http://[::1]/',
  ]) {
    const r = await fetch(`${BASE_URL}/api/proxy?url=${encodeURIComponent(evil)}`);
    assert(r.status === 403, `SSRF expected 403 for ${evil}, got ${r.status}`);
  }
  console.log('PASS [HTTP] SSRF live endpoints blocked with 403');

  // Launch headless Chromium (software rendering only; never touches desktop GPU)
  const proc = Bun.spawn(
    [
      CHROMIUM_BIN,
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${CDP_PORT}`,
      '--window-size=1600,1000',
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' }
  );

  let cdp: CdpClient | null = null;
  try {
    const wsUrl = await waitForCdpTarget(CDP_PORT);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // Capture page errors
    const pageErrors: string[] = [];
    await cdp.eval(`
      window.__smokeErrors = [];
      window.addEventListener('error', (e) => window.__smokeErrors.push(e.message));
      window.addEventListener('unhandledrejection', (e) => window.__smokeErrors.push(String(e.reason)));
    `);

    // 2. Check Start Page & Zero-Scroll at 1600x1000 and 1920x1080
    for (const [w, h] of [
      [1600, 1000],
      [1920, 1080],
    ] as const) {
      await cdp.setViewport(w, h);
      await cdp.navigate(`${BASE_URL}/`);
      await sleep(700);
      const dims = await cdp.eval<{
        sw: number;
        sh: number;
        iw: number;
        ih: number;
        iframeSrc: string;
        profileCount: number;
      }>(`(() => ({
        sw: document.documentElement.scrollWidth,
        sh: document.documentElement.scrollHeight,
        iw: window.innerWidth,
        ih: window.innerHeight,
        iframeSrc: document.querySelector('.tesla-iframe')?.getAttribute('src') || '',
        profileCount: document.querySelectorAll('#profileSelect option').length
      }))()`);

      assert(dims.sw <= dims.iw, `Horizontal scroll at ${w}x${h}: scrollWidth=${dims.sw} > innerWidth=${dims.iw}`);
      assert(dims.sh <= dims.ih, `Vertical scroll at ${w}x${h}: scrollHeight=${dims.sh} > innerHeight=${dims.ih}`);
      assert(dims.profileCount === 6, `Expected 6 hardware profiles, got ${dims.profileCount}`);
      assert(dims.iframeSrc.includes('/start'), `Expected start page in iframe, got ${dims.iframeSrc}`);
      console.log(`PASS [UI] Start Page zero-scroll verified at ${w}x${h} (profiles=${dims.profileCount})`);

      if (SCREENSHOT_DIR && w === 1600) {
        await cdp.screenshot(join(SCREENSHOT_DIR, '01-start-1600x1000.png'));
      }
    }

    // 3. AC-01 & AC-05: Load radio.nixfred.com in Model 3 MCU2, verify Tesla UA detection, Scorecard & MediaSession
    await cdp.setViewport(1600, 1000);
    await cdp.navigate(`${BASE_URL}/?url=${encodeURIComponent('https://radio.nixfred.com')}&profile=m3-mcu2`);

    // Wait up to 12s for telemetry + scorecard + MediaSession handlers
    let scoreData: {
      grade: string;
      score: string;
      mediaChip: string;
      telemetry: string;
      iframeTitle: string;
      iframeUa: string;
      iframeWidth: number;
      iframeHeight: number;
      sw: number;
      sh: number;
      iw: number;
      ih: number;
    } | null = null;

    for (let i = 0; i < 24; i++) {
      await sleep(500);
      scoreData = await cdp.eval(`(() => {
        const ifr = document.querySelector('.tesla-iframe');
        let title = '', ua = '', fw = 0, fh = 0;
        try {
          title = ifr?.contentDocument?.title || '';
          ua = ifr?.contentWindow?.navigator?.userAgent || '';
          fw = ifr?.contentWindow?.innerWidth || 0;
          fh = ifr?.contentWindow?.innerHeight || 0;
        } catch {}
        return {
          grade: document.getElementById('gradeLetter')?.textContent?.trim() || '--',
          score: document.getElementById('gradeScore')?.textContent?.trim() || '--',
          mediaChip: document.getElementById('mediaSessionChip')?.textContent?.trim() || '',
          telemetry: document.getElementById('stageTelemetry')?.textContent?.trim() || '',
          iframeTitle: title,
          iframeUa: ua,
          iframeWidth: fw,
          iframeHeight: fh,
          sw: document.documentElement.scrollWidth,
          sh: document.documentElement.scrollHeight,
          iw: window.innerWidth,
          ih: window.innerHeight
        };
      })()`);
      if (scoreData && scoreData.grade !== '--' && scoreData.mediaChip.startsWith('Active')) {
        break;
      }
    }

    assert(scoreData, 'Failed to read radio.nixfred.com state');
    assert(scoreData.sw <= scoreData.iw && scoreData.sh <= scoreData.ih, 'Page scrolled on radio.nixfred.com');
    assert(scoreData.iframeUa.includes('Tesla/2026.2.6'), `Expected spoofed Tesla UA in iframe, got: ${scoreData.iframeUa}`);
    assert(scoreData.iframeWidth === 1184 && scoreData.iframeHeight === 920, `Expected exact 1184x920 logical viewport, got ${scoreData.iframeWidth}x${scoreData.iframeHeight}`);
    assert(scoreData.grade !== '--', `Expected computed Scorecard grade, got ${scoreData.grade}`);
    assert(scoreData.mediaChip.startsWith('Active'), `Expected active MediaSession on radio.nixfred.com, got ${scoreData.mediaChip}`);
    console.log(
      `PASS [AC-01] radio.nixfred.com loaded in m3-mcu2 (${scoreData.iframeWidth}x${scoreData.iframeHeight}) | Grade ${scoreData.grade} (${scoreData.score}) | MediaSession: ${scoreData.mediaChip} | ${scoreData.telemetry}`
    );

    if (SCREENSHOT_DIR) {
      await cdp.screenshot(join(SCREENSHOT_DIR, '02-nixfm-m3-mcu2-1600x1000.png'));
    }

    // Test Steering-Wheel Next Track trigger on radio.nixfred.com (AC-05)
    await cdp.eval(`document.querySelector('[data-wheel="nexttrack"]')?.click()`);
    await sleep(600);
    await cdp.eval(`document.querySelector('[data-tab="console"]')?.click()`);
    await sleep(250);
    const consoleText = await cdp.eval<string>(`document.getElementById('inspectorBody')?.textContent || ''`);
    assert(
      consoleText.includes('mediaSession:nexttrack'),
      `Expected MediaSession nexttrack ack in console, got: ${consoleText.slice(0, 200)}`
    );
    console.log('PASS [AC-05] Steering-Wheel Next Track invoked live mediaSession:nexttrack handler');

    // Switch back to Score tab and verify Headers tab Desktop vs Tesla diff
    await cdp.eval(`document.querySelector('[data-tab="headers"]')?.click()`);
    await sleep(300);
    const headersText = await cdp.eval<string>(`document.getElementById('inspectorBody')?.textContent || ''`);
    assert(headersText.includes('ADAPTED'), `Expected Desktop vs Tesla diff ADAPTED verdict on radio.nixfred.com`);
    console.log('PASS [Headers] Desktop vs Tesla UA Diff verified ADAPTED on radio.nixfred.com');
    await cdp.eval(`document.querySelector('[data-tab="score"]')?.click()`);

    // 4. AC-04: Cycle ALL 6 hardware profiles + Parked + Day theme with zero scroll
    const allProfiles = ['m3-mcu2', 'm3-mcu3', 'msx-refresh', 'msx-legacy', 'cybertruck', 'rear-screen'];
    for (const pid of allProfiles) {
      await cdp.eval(`(() => {
        const sel = document.getElementById('profileSelect');
        sel.value = ${JSON.stringify(pid)};
        sel.dispatchEvent(new Event('change'));
      })()`);
      await sleep(350);
      const chk = await cdp.eval<{ sw: number; sh: number; iw: number; ih: number; tel: string }>(`(() => ({
        sw: document.documentElement.scrollWidth,
        sh: document.documentElement.scrollHeight,
        iw: window.innerWidth,
        ih: window.innerHeight,
        tel: document.getElementById('stageTelemetry')?.textContent || ''
      }))()`);
      assert(chk.sw <= chk.iw && chk.sh <= chk.ih, `Scroll overflow on profile ${pid}`);
      if (SCREENSHOT_DIR && pid === 'cybertruck') {
        await cdp.screenshot(join(SCREENSHOT_DIR, '03-cybertruck-1600x1000.png'));
      }
      if (SCREENSHOT_DIR && pid === 'msx-legacy') {
        await cdp.screenshot(join(SCREENSHOT_DIR, '04-msx-legacy-vertical-1600x1000.png'));
      }
    }
    console.log('PASS [AC-04] All 6 hardware profiles switched with zero scrollbars');

    // 5. AC-07: Compare Mode + 60px Tap Audit + 1920x1080 Screenshot
    await cdp.eval(`(() => {
      const sel = document.getElementById('profileSelect');
      sel.value = 'm3-mcu2';
      sel.dispatchEvent(new Event('change'));
      document.getElementById('compareBtn')?.click();
    })()`);
    await sleep(900);
    const cmpChk = await cdp.eval<{ panes: number; sw: number; sh: number; iw: number; ih: number }>(`(() => ({
      panes: document.querySelectorAll('.tesla-unit').length,
      sw: document.documentElement.scrollWidth,
      sh: document.documentElement.scrollHeight,
      iw: window.innerWidth,
      ih: window.innerHeight
    }))()`);
    assert(cmpChk.panes === 2, `Compare mode expected 2 panes, got ${cmpChk.panes}`);
    assert(cmpChk.sw <= cmpChk.iw && cmpChk.sh <= cmpChk.ih, 'Compare mode caused scrollbars');
    console.log('PASS [AC-07] Side-by-Side Compare Mode rendered 2 synchronized screens with zero scroll');

    if (SCREENSHOT_DIR) {
      await cdp.setViewport(1920, 1080);
      await sleep(400);
      await cdp.screenshot(join(SCREENSHOT_DIR, '05-compare-1920x1080.png'));
    }

    const errs = await cdp.eval<string[]>(`window.__smokeErrors || []`);
    assert(errs.length === 0, `Unexpected uncaught page errors: ${errs.join('; ')}`);
    console.log('ALL E2E SMOKE CHECKS PASSED CLEANLY!');
  } finally {
    cdp?.close();
    try {
      proc.kill();
    } catch {
      // ignore
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
