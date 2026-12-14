import { describe, expect, test } from 'bun:test';
import { computeScorecard, formatScorecardMarkdown } from '../src/web/app/scorecard';
import type { BridgeTelemetry } from '../src/web/app/types';

function makeTelemetry(overrides?: Partial<BridgeTelemetry>): BridgeTelemetry {
  return {
    pageTitle: 'NIX/FM Tesla Cockpit',
    finalUrl: 'https://radio.nixfred.com/',
    proxyMeta: {
      status: 200,
      hops: 1,
      frameBlockedUpstream: false,
      hasVaryUserAgent: true,
      signals: ['Header x-nixfm-ui: tesla'],
      contentBytes: 42_000,
    },
    viewport: {
      clientWidth: 1184,
      clientHeight: 920,
      scrollWidth: 1184,
      horizontalOverflowPx: 0,
      hasViewportMeta: true,
      viewportContent: 'width=device-width, initial-scale=1',
      bodyFontSizePx: 16,
    },
    tapTargets: {
      total: 10,
      pass60: 9,
      warn48: 1,
      fail44: 0,
      crowdedPairs: 0,
      samples: [],
    },
    mcu2: {
      domNodes: 280,
      backdropFilterCount: 0,
      webglContexts: 0,
      longTaskCount: 0,
      maxLongTaskMs: 0,
      fps: 60,
      contentBytes: 42_000,
      hoverRuleCount: 2,
    },
    media: {
      audioCount: 1,
      videoCount: 0,
      mediaSessionSupported: true,
      registeredHandlers: ['play', 'pause', 'nexttrack', 'previoustrack'],
      hasMetadata: true,
      metadata: { title: 'Synthwave Drive', artist: 'NIX/FM', album: '', artwork: '' },
      playbackState: 'playing',
      riskyCodecs: [],
    },
    uaVerified: 'Tesla/2026.2.6-e4b91a0',
    ...overrides,
  };
}

describe('Tesla Compatibility Scorecard', () => {
  test('awards A+ (100/100) to an automotive-optimized Tesla site', () => {
    const sc = computeScorecard(makeTelemetry(), null, 'm3-mcu2', 'tesla-2026-mcu2');
    expect(sc.total).toBe(100);
    expect(sc.grade).toBe('A+');
    expect(sc.categories.length).toBe(5);
    const md = formatScorecardMarkdown(sc);
    expect(md).toContain('A+ (100/100)');
    expect(md).toContain('Viewport & Fit');
    expect(md).toContain('MCU2 Atom Weight');
  });

  test('penalizes overflow, tiny tap targets, missing MediaSession, WebGL, AV1, and heavy DOM on MCU2', () => {
    const bad = makeTelemetry({
      finalUrl: 'http://legacy.example.com/',
      proxyMeta: {
        status: 403,
        hops: 1,
        frameBlockedUpstream: true,
        hasVaryUserAgent: false,
        signals: [],
        contentBytes: 3_500_000,
      },
      viewport: {
        clientWidth: 1184,
        clientHeight: 920,
        scrollWidth: 1580,
        horizontalOverflowPx: 396,
        hasViewportMeta: false,
        viewportContent: '',
        bodyFontSizePx: 11,
      },
      tapTargets: {
        total: 20,
        pass60: 1,
        warn48: 1,
        fail44: 18,
        crowdedPairs: 12,
        samples: [],
      },
      mcu2: {
        domNodes: 4200,
        backdropFilterCount: 8,
        webglContexts: 2,
        longTaskCount: 5,
        maxLongTaskMs: 240,
        fps: 18,
        contentBytes: 3_500_000,
        hoverRuleCount: 64,
      },
      media: {
        audioCount: 0,
        videoCount: 1,
        mediaSessionSupported: true,
        registeredHandlers: [],
        hasMetadata: false,
        metadata: null,
        playbackState: 'none',
        riskyCodecs: ['AV1', 'HEVC/H.265'],
      },
    });
    const sc = computeScorecard(bad, null, 'm3-mcu2', 'tesla-2026-mcu2');
    expect(sc.total).toBeLessThan(35);
    expect(sc.grade).toBe('F');
  });

  test('penalizes QtCarBrowser (MCU1) incompatible CSS/JS tokens when fwId is qtcarbrowser', () => {
    const qtTel = makeTelemetry({
      qtLint: [
        { token: 'fetch()', kind: 'js', detail: 'no fetch' },
        { token: 'CSS Grid', kind: 'css', detail: 'no grid' },
        { token: 'optional-chaining (?.)', kind: 'js', detail: 'no ?.' },
      ],
    });
    const sc = computeScorecard(qtTel, null, 'msx-legacy', 'qtcarbrowser');
    const mcuCat = sc.categories.find((c) => c.id === 'mcu2')!;
    expect(mcuCat.name).toContain('QtWebKit');
    expect(mcuCat.score).toBeLessThan(20);
    expect(mcuCat.checks.some((c) => c.status === 'fail' && c.text.includes('fetch()'))).toBe(true);
  });
});
