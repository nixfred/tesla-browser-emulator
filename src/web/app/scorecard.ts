import type { InspectResponsePayload } from '../../worker/inspect';
import { getProfile, type FirmwareId, type ProfileId } from '../../worker/profiles';
import type {
  BridgeTelemetry,
  ScorecardCategory,
  ScorecardCheck,
  ScorecardResult,
} from './types';

function gradeForScore(score: number): { grade: string; band: ScorecardResult['gradeBand'] } {
  if (score >= 95) return { grade: 'A+', band: 'grade-a' };
  if (score >= 90) return { grade: 'A', band: 'grade-a' };
  if (score >= 85) return { grade: 'A-', band: 'grade-a' };
  if (score >= 80) return { grade: 'B+', band: 'grade-b' };
  if (score >= 75) return { grade: 'B', band: 'grade-b' };
  if (score >= 65) return { grade: 'C', band: 'grade-c' };
  if (score >= 55) return { grade: 'D', band: 'grade-c' };
  return { grade: 'F', band: 'grade-f' };
}

/**
 * Automated 0-100 Tesla Compatibility Scorecard across the 5 locked PRD categories:
 *  1. Viewport & Fit (25 pts)
 *  2. Touch Ergonomics (25 pts)
 *  3. Tesla UA & Caching (15 pts)
 *  4. Media & Controls (15 pts)
 *  5. MCU2 Atom Weight (20 pts)
 */
export function computeScorecard(
  telemetry: BridgeTelemetry,
  inspect: InspectResponsePayload | null,
  profileId: ProfileId,
  fwId: FirmwareId
): ScorecardResult {
  const profile = getProfile(profileId);
  const categories: ScorecardCategory[] = [];

  // 1. Viewport & Fit (25 pts)
  {
    let pts = 25;
    const checks: ScorecardCheck[] = [];
    const overflow = telemetry.viewport.horizontalOverflowPx;
    if (overflow <= 2) {
      checks.push({ status: 'pass', text: `Viewport Fit (0px horizontal overflow at ${telemetry.viewport.clientWidth}px)` });
    } else if (overflow <= 24) {
      pts -= 6;
      checks.push({ status: 'warn', text: `Minor horizontal overflow (+${overflow}px)` });
    } else {
      pts -= 14;
      checks.push({ status: 'fail', text: `Horizontal overflow (+${overflow}px exceeds viewport)` });
    }

    if (telemetry.viewport.hasViewportMeta) {
      checks.push({ status: 'pass', text: 'Valid <meta name="viewport"> present' });
    } else {
      pts -= 6;
      checks.push({ status: 'warn', text: 'Missing <meta name="viewport"> tag' });
    }

    const fontPx = telemetry.viewport.bodyFontSizePx;
    if (fontPx >= 14) {
      checks.push({ status: 'pass', text: `Readable driving text (${fontPx}px body font)` });
    } else {
      pts -= 5;
      checks.push({ status: 'warn', text: `Small body font (${fontPx}px; recommend >=14px)` });
    }

    categories.push({
      id: 'viewport',
      name: 'Viewport & Fit',
      score: Math.max(0, pts),
      maxScore: 25,
      checks,
    });
  }

  // 2. Touch Ergonomics (25 pts)
  {
    let pts = 25;
    const checks: ScorecardCheck[] = [];
    const t = telemetry.tapTargets;
    if (t.total === 0) {
      checks.push({ status: 'pass', text: 'No tiny interactive controls detected' });
    } else {
      const ok48Pct = Math.round(((t.pass60 + t.warn48) / t.total) * 100);
      const ideal60Pct = Math.round((t.pass60 / t.total) * 100);
      if (t.fail44 === 0 && ideal60Pct >= 70) {
        checks.push({ status: 'pass', text: `${ideal60Pct}% targets >=60px (${t.total} checked, 0 <44px)` });
      } else if (ok48Pct >= 75) {
        pts -= 6;
        checks.push({
          status: 'warn',
          text: `${t.fail44} tap target(s) <44px; ${t.warn48} between 44-59px (${ideal60Pct}% >=60px)`,
        });
      } else {
        const penalty = Math.min(18, Math.round(((100 - ok48Pct) / 100) * 22));
        pts -= penalty;
        checks.push({
          status: 'fail',
          text: `${t.fail44}/${t.total} interactive targets <44px (too small while driving)`,
        });
      }

      if (t.crowdedPairs === 0) {
        checks.push({ status: 'pass', text: 'Clean button spacing (no <8px crowded pairs)' });
      } else if (t.crowdedPairs <= 4) {
        pts -= 3;
        checks.push({ status: 'warn', text: `${t.crowdedPairs} adjacent target pair(s) spaced <8px` });
      } else {
        pts -= 6;
        checks.push({ status: 'fail', text: `${t.crowdedPairs} crowded touch target pairs (<8px gap)` });
      }
    }

    categories.push({
      id: 'touch',
      name: 'Touch Ergonomics',
      score: Math.max(0, pts),
      maxScore: 25,
      checks,
    });
  }

  // 3. Tesla UA & Caching (15 pts)
  {
    let pts = 15;
    const checks: ScorecardCheck[] = [];
    const status = inspect?.tesla.status ?? telemetry.proxyMeta?.status ?? 200;
    const finalUrl = inspect?.tesla.finalUrl ?? telemetry.finalUrl;
    const hasVary = inspect?.tesla.hasVaryUserAgent ?? telemetry.proxyMeta?.hasVaryUserAgent ?? false;
    const adapted = inspect?.diff?.adaptedForTesla ?? ((telemetry.proxyMeta?.signals?.length ?? 0) > 0);
    const hops = inspect?.tesla.hops.length ?? telemetry.proxyMeta?.hops ?? 1;

    if (status >= 200 && status < 400) {
      checks.push({ status: 'pass', text: `Loads cleanly under Tesla UA (HTTP ${status})` });
    } else if (status === 403 || status === 429) {
      pts -= 10;
      checks.push({ status: 'fail', text: `Blocked or challenged under Tesla UA (HTTP ${status})` });
    } else {
      pts -= 6;
      checks.push({ status: 'warn', text: `Upstream returned HTTP ${status}` });
    }

    if (finalUrl.startsWith('https://')) {
      checks.push({ status: 'pass', text: `HTTPS verified (${hops} hop${hops === 1 ? '' : 's'})` });
    } else {
      pts -= 4;
      checks.push({ status: 'warn', text: 'Insecure HTTP target (Tesla browser prefers HTTPS)' });
    }

    if (adapted) {
      if (hasVary) {
        checks.push({ status: 'pass', text: 'Tesla UA adaptation active with Vary: User-Agent' });
      } else {
        pts -= 4;
        checks.push({ status: 'warn', text: 'Tesla UA-routing detected without Vary: User-Agent header' });
      }
    } else if (hasVary) {
      checks.push({ status: 'pass', text: 'Vary: User-Agent header present' });
    }

    categories.push({
      id: 'ua',
      name: 'Tesla UA & Caching',
      score: Math.max(0, pts),
      maxScore: 15,
      checks,
    });
  }

  // 4. Media & Controls (15 pts)
  {
    let pts = 15;
    const checks: ScorecardCheck[] = [];
    const hasMedia = telemetry.media.audioCount > 0 || telemetry.media.videoCount > 0;
    const hasHandlers = telemetry.media.registeredHandlers.length > 0;
    const hasMeta = telemetry.media.hasMetadata;

    if (hasMedia || hasHandlers || hasMeta) {
      if (hasHandlers) {
        checks.push({
          status: 'pass',
          text: `MediaSession active (${telemetry.media.registeredHandlers.join(', ')})`,
        });
      } else {
        pts -= 7;
        checks.push({
          status: 'warn',
          text: 'Audio/Video detected without MediaSession steering-wheel handlers',
        });
      }

      if (hasMeta) {
        checks.push({
          status: 'pass',
          text: `MediaMetadata synced ("${telemetry.media.metadata?.title || 'Untitled'}")`,
        });
      } else {
        pts -= 3;
        checks.push({ status: 'warn', text: 'Media playback found without MediaMetadata title/artist' });
      }
    } else {
      checks.push({ status: 'pass', text: 'No audio/video elements requiring steering-wheel hooks' });
    }

    if (telemetry.media.riskyCodecs.length > 0) {
      pts -= profile.strictAtom ? 6 : 3;
      checks.push({
        status: profile.strictAtom ? 'fail' : 'warn',
        text: `Risky MCU2 Atom codec(s): ${telemetry.media.riskyCodecs.join(', ')} (prefer H.264/MP3/AAC)`,
      });
    } else {
      checks.push({ status: 'pass', text: 'No Atom-unsafe codecs (AV1/HEVC) detected' });
    }

    categories.push({
      id: 'media',
      name: 'Media & Controls',
      score: Math.max(0, pts),
      maxScore: 15,
      checks,
    });
  }

  // 5. MCU2 Atom Weight (20 pts)
  {
    let pts = 20;
    const checks: ScorecardCheck[] = [];
    const m = telemetry.mcu2;

    if (m.domNodes <= 1500) {
      checks.push({ status: 'pass', text: `Lean DOM (${m.domNodes} nodes < 1,500 Atom budget)` });
    } else if (m.domNodes <= 3000) {
      pts -= 5;
      checks.push({ status: 'warn', text: `Heavy DOM (${m.domNodes} nodes; keep <1,500 for MCU2 Atom)` });
    } else {
      pts -= 9;
      checks.push({ status: 'fail', text: `Excessive DOM (${m.domNodes} nodes slows Intel Atom)` });
    }

    if (m.backdropFilterCount <= 2) {
      checks.push({ status: 'pass', text: `Backdrop blurs: ${m.backdropFilterCount} (safe)` });
    } else {
      pts -= Math.min(5, m.backdropFilterCount);
      checks.push({
        status: 'warn',
        text: `${m.backdropFilterCount} CSS backdrop-filter blur layers (GPU-heavy on MCU2)`,
      });
    }

    if (m.webglContexts > 0) {
      pts -= profile.strictAtom ? 6 : 2;
      checks.push({
        status: profile.strictAtom ? 'fail' : 'warn',
        text: `${m.webglContexts} active WebGL context(s) (heavy on MCU2 Atom)`,
      });
    }

    if (m.longTaskCount > 0) {
      pts -= Math.min(5, m.longTaskCount * 2);
      checks.push({
        status: 'warn',
        text: `${m.longTaskCount} JS long task(s) >50ms (max ${m.maxLongTaskMs}ms)`,
      });
    } else {
      checks.push({ status: 'pass', text: 'Zero JS long tasks (>50ms) observed' });
    }

    if (m.contentBytes > 2 * 1024 * 1024) {
      pts -= 4;
      checks.push({
        status: 'warn',
        text: `Large initial document (${(m.contentBytes / 1024 / 1024).toFixed(2)} MB)`,
      });
    }

    if (fwId === 'qtcarbrowser') {
      const qtIssues = telemetry.qtLint ?? [];
      if (qtIssues.length === 0) {
        checks.push({ status: 'pass', text: 'QtCarBrowser (MCU1) lint clean (no ES2017+/Grid/fetch detected)' });
      } else {
        pts -= Math.min(12, qtIssues.length * 3);
        checks.push({
          status: 'fail',
          text: `QtCarBrowser (MCU1) incompatible tokens: ${qtIssues.map((q) => q.token).join(', ')}`,
        });
      }
    }

    categories.push({
      id: 'mcu2',
      name: fwId === 'qtcarbrowser' ? 'MCU1 QtWebKit & Weight' : 'MCU2 Atom Weight',
      score: Math.max(0, pts),
      maxScore: 20,
      checks,
    });
  }

  const total = Math.max(
    0,
    Math.min(100, categories.reduce((sum, c) => sum + c.score, 0))
  );
  const { grade, band } = gradeForScore(total);

  return {
    total,
    grade,
    gradeBand: band,
    url: telemetry.finalUrl,
    profileId,
    fwId,
    categories,
    generatedAt: new Date().toISOString(),
  };
}

export function formatScorecardMarkdown(sc: ScorecardResult): string {
  const lines: string[] = [
    `## Tesla Browser Compatibility Scorecard — **${sc.grade} (${sc.total}/100)**`,
    `- **URL:** ${sc.url}`,
    `- **Profile:** \`${sc.profileId}\` | **Firmware:** \`${sc.fwId}\``,
    `- **Generated:** ${sc.generatedAt} via [teslabrowser.nixfred.com](https://teslabrowser.nixfred.com)`,
    '',
  ];
  for (const cat of sc.categories) {
    lines.push(`### ${cat.name} (${cat.score}/${cat.maxScore})`);
    for (const chk of cat.checks) {
      const tag = chk.status === 'pass' ? 'PASS' : chk.status === 'warn' ? 'WARN' : 'FAIL';
      lines.push(`- **[${tag}]** ${chk.text}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
