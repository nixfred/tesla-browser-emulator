import { getFirmwarePreset, getProfile, getViewportForProfile } from '../../worker/profiles';
import type { AppState } from './types';

export interface ScreenshotOptions {
  includeBezel: boolean;
  includeBadge: boolean;
}

/**
 * Capture a clean same-origin iframe document into an Image via SVG <foreignObject>.
 * Inlines same-origin stylesheets and converts images to data URLs so Canvas stays untainted
 * across Chrome, Brave, and Firefox.
 */
async function captureIframeToImage(
  iframe: HTMLIFrameElement,
  width: number,
  height: number
): Promise<HTMLImageElement | null> {
  let doc: Document | null = null;
  try {
    doc = iframe.contentDocument;
  } catch {
    return null;
  }
  if (!doc || !doc.documentElement) return null;

  const clone = doc.documentElement.cloneNode(true) as HTMLElement;

  // Remove scripts and our reticle cursor (keep tap audit boxes if toggled!)
  clone.querySelectorAll('script, #__tesla_reticle').forEach((el) => el.remove());

  // Inline all accessible CSS rules
  const cssParts: string[] = [];
  for (let i = 0; i < doc.styleSheets.length; i++) {
    try {
      const sheet = doc.styleSheets[i];
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (let j = 0; j < rules.length; j++) {
        cssParts.push(rules[j].cssText);
      }
    } catch {
      // skip inaccessible cross-origin sheet
    }
  }
  // Remove external <link rel="stylesheet"> since we inlined their rules
  clone.querySelectorAll('link[rel="stylesheet"]').forEach((el) => el.remove());

  let head = clone.querySelector('head');
  if (!head) {
    head = doc.createElement('head');
    clone.insertBefore(head, clone.firstChild);
  }
  const styleTag = doc.createElement('style');
  styleTag.textContent = `html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;}\n${cssParts.join('\n')}`;
  head.appendChild(styleTag);

  // Convert visible same-origin images into inline data URLs so SVG foreignObject renders them cleanly
  const origImgs = Array.from(doc.querySelectorAll('img'));
  const cloneImgs = Array.from(clone.querySelectorAll('img'));
  const maxInline = Math.min(origImgs.length, cloneImgs.length, 32);
  for (let i = 0; i < maxInline; i++) {
    const srcImg = origImgs[i];
    const dstImg = cloneImgs[i];
    if (!srcImg.complete || srcImg.naturalWidth === 0) continue;
    try {
      const tmp = document.createElement('canvas');
      tmp.width = Math.min(srcImg.naturalWidth, 1200);
      tmp.height = Math.min(srcImg.naturalHeight, 1200);
      const tctx = tmp.getContext('2d');
      if (tctx) {
        tctx.drawImage(srcImg, 0, 0, tmp.width, tmp.height);
        dstImg.setAttribute('src', tmp.toDataURL('image/png'));
        dstImg.removeAttribute('srcset');
      }
    } catch {
      // ignore tainted image
    }
  }

  const serialized = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <foreignObject width="100%" height="100%">${serialized}</foreignObject>
  </svg>`;

  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUri;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function loadImageUrl(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function exportPngScreenshot(
  state: AppState,
  primaryIframe: HTMLIFrameElement | null,
  options: ScreenshotOptions
): Promise<{ ok: boolean; filename: string; note?: string }> {
  const profile = getProfile(state.profileId);
  const fw = getFirmwarePreset(state.fwId);
  const vp = getViewportForProfile(profile, state.mode, state.customViewport);

  const badgeHeight = options.includeBadge ? 56 : 0;
  const bezelPad = options.includeBezel ? 28 : 0;
  const topBarH = options.includeBezel ? 48 : 0;
  const chromeBarH = options.includeBezel ? 56 : 0;
  const dockH = options.includeBezel ? 64 : 0;
  const showStrip =
    options.includeBezel &&
    profile.hasDrivingStrip &&
    state.mode === 'driving';
  const isVertical = profile.orientation === 'portrait';

  const stripW = showStrip && !isVertical ? Math.max(360, profile.panel.width - vp.width) : 0;
  const stripH = showStrip && isVertical ? Math.max(420, profile.panel.height - vp.height - topBarH - chromeBarH - dockH) : 0;

  const screenW = options.includeBezel ? vp.width + stripW : vp.width;
  const screenH = options.includeBezel
    ? topBarH + stripH + chromeBarH + vp.height + dockH
    : vp.height;

  const canvasW = screenW + bezelPad * 2;
  const canvasH = screenH + bezelPad * 2 + badgeHeight;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ok: false, filename: '', note: 'Canvas 2D context unavailable.' };

  const isLight = state.theme === 'light';
  const isCyber = profile.chromeStyle === 'cybertruck';

  // Background
  ctx.fillStyle = '#070a0f';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Outer Hardware Bezel
  if (options.includeBezel) {
    const grad = ctx.createLinearGradient(0, 0, canvasW, screenH + bezelPad * 2);
    grad.addColorStop(0, '#272d38');
    grad.addColorStop(0.5, '#0e1218');
    grad.addColorStop(1, '#1d2430');
    drawRoundedRect(ctx, 4, 4, canvasW - 8, screenH + bezelPad * 2 - 8, isCyber ? 10 : 28);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = isCyber ? '#596370' : '#353e4f';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Inner Screen Fill
    drawRoundedRect(ctx, bezelPad, bezelPad, screenW, screenH, isCyber ? 4 : 14);
    ctx.fillStyle = isLight ? '#e7ebf0' : '#101319';
    ctx.fill();

    // Top Tesla Status Bar
    ctx.fillStyle = isLight ? '#dde2e9' : '#0c0f14';
    ctx.fillRect(bezelPad, bezelPad, screenW, topBarH);
    ctx.fillStyle = isLight ? '#121721' : '#eef3fb';
    ctx.font = 'bold 18px Inter, sans-serif';
    const gearStr = state.mode === 'driving' ? 'P  R  N  [D]' : '[P]  R  N  D';
    ctx.fillText(`${gearStr}     78% · 248 mi`, bezelPad + 22, bezelPad + 30);
    const nowStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    ctx.fillText(`${nowStr}   68°F`, bezelPad + screenW / 2 - 55, bezelPad + 30);
    ctx.fillStyle = isLight ? '#526074' : '#9aa7bc';
    ctx.fillText('LTE   BT   Nix', bezelPad + screenW - 165, bezelPad + 30);

    // Driving Strip (if active) — pure OLED black studio card + photorealistic car render
    if (showStrip) {
      const sx = bezelPad;
      const sy = bezelPad + topBarH;
      const sw = isVertical ? screenW : stripW;
      const sh = isVertical ? stripH : screenH - topBarH - dockH;
      ctx.fillStyle = '#000000';
      ctx.fillRect(sx, sy, sw, sh);

      ctx.fillStyle = '#ffffff';
      ctx.font = '300 62px Inter, sans-serif';
      ctx.fillText('65', sx + 26, sy + 70);
      ctx.fillStyle = '#8b93a2';
      ctx.font = '600 16px Inter, sans-serif';
      ctx.fillText('MPH', sx + 104, sy + 70);

      // Draw photorealistic studio car render
      const carImg = await loadImageUrl(profile.carImage);
      if (carImg && carImg.naturalWidth > 0) {
        const aspect = carImg.naturalWidth / carImg.naturalHeight;
        const drawW = Math.min(sw * 0.96, 680);
        const drawH = drawW / aspect;
        const dx = sx + (sw - drawW) / 2;
        const dy = sy + (sh - (isVertical ? 0 : 120) - drawH) / 2 + 24;
        ctx.drawImage(carImg, dx, dy, drawW, drawH);
      }

      // Minimalist Lock / Frunk / Trunk callouts
      ctx.fillStyle = '#e6ebf2';
      ctx.font = '600 16px Inter, sans-serif';
      ctx.fillText('Open Frunk', sx + sw * 0.08, sy + sh * 0.3);
      ctx.fillText(profile.id === 'cybertruck' ? 'Open Tonneau' : 'Open Trunk', sx + sw * 0.72, sy + sh * 0.24);

      // Mini Media Card
      if (!isVertical) {
        const mx = sx + 18;
        const my = sy + sh - 114;
        const mw = sw - 36;
        drawRoundedRect(ctx, mx, my, mw, 96, 14);
        ctx.fillStyle = '#15171c';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.09)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 17px Inter, sans-serif';
        ctx.fillText(
          (state.media.metadata?.title || 'MediaSession Ready').slice(0, 32),
          mx + 18,
          my + 38
        );
        ctx.fillStyle = '#8e95a3';
        ctx.font = '14px Inter, sans-serif';
        ctx.fillText(
          (state.media.metadata?.artist || 'Tesla In-Car Audio').slice(0, 36),
          mx + 18,
          my + 66
        );
      }
    }

    // Browser Address Bar
    const bx = bezelPad + stripW;
    const by = bezelPad + topBarH + stripH;
    ctx.fillStyle = isLight ? '#f1f4f8' : '#181e29';
    ctx.fillRect(bx, by, vp.width, chromeBarH);
    drawRoundedRect(ctx, bx + 16, by + 10, vp.width - 32, chromeBarH - 20, 10);
    ctx.fillStyle = isLight ? '#ffffff' : '#0e1219';
    ctx.fill();
    ctx.strokeStyle = isLight ? '#c5cedb' : '#273041';
    ctx.stroke();
    ctx.fillStyle = isLight ? '#121721' : '#e6edf7';
    ctx.font = '16px monospace';
    ctx.fillText(
      `🔒  ${state.url || 'tesla://start-page'}`.slice(0, 92),
      bx + 32,
      by + 34
    );

    // Bottom Dock
    const dy = bezelPad + screenH - dockH;
    ctx.fillStyle = isLight ? '#d8dee7' : '#0b0e13';
    ctx.fillRect(bezelPad, dy, screenW, dockH);
    ctx.fillStyle = isLight ? '#121721' : '#9aa7bc';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(
      `[CAR]   68°F       NAV   [BROWSER]   RADIO   APPS       68°F   VOL ${state.media.volume}%`,
      bezelPad + 28,
      dy + 38
    );
  }

  // Draw the captured viewport DOM inside the browser viewport region
  const vpX = bezelPad + stripW;
  const vpY = bezelPad + topBarH + stripH + chromeBarH;

  ctx.save();
  ctx.beginPath();
  ctx.rect(vpX, vpY, vp.width, vp.height);
  ctx.clip();

  ctx.fillStyle = '#090d14';
  ctx.fillRect(vpX, vpY, vp.width, vp.height);

  let captureNote: string | undefined;
  const capturedImg = primaryIframe
    ? await captureIframeToImage(primaryIframe, vp.width, vp.height)
    : null;

  if (capturedImg) {
    ctx.drawImage(capturedImg, vpX, vpY, vp.width, vp.height);
  } else {
    captureNote = 'Direct cross-origin iframe cannot be pixel-captured; exported bezel frame + metadata.';
    ctx.fillStyle = '#121926';
    ctx.fillRect(vpX, vpY, vp.width, vp.height);
    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 26px monospace';
    ctx.fillText('DIRECT CROSS-ORIGIN VIEWPORT', vpX + 40, vpY + 90);
    ctx.fillStyle = '#93a4bd';
    ctx.font = '18px monospace';
    ctx.fillText(state.url || 'Start Page', vpX + 40, vpY + 130);
    ctx.fillText('Switch to Proxy mode for pixel-exact DOM PNG capture.', vpX + 40, vpY + 165);
  }

  // Apply Glare wash if enabled
  if (state.audits.glare) {
    const glareGrad = ctx.createLinearGradient(vpX, vpY, vpX + vp.width, vpY + vp.height);
    glareGrad.addColorStop(0, 'rgba(255,255,255,0.34)');
    glareGrad.addColorStop(0.45, 'rgba(255,255,255,0.05)');
    glareGrad.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    glareGrad.addColorStop(1, 'rgba(255,255,255,0.10)');
    ctx.fillStyle = glareGrad;
    ctx.fillRect(vpX, vpY, vp.width, vp.height);
  }
  ctx.restore();

  // Optional Metadata Footer Badge
  if (options.includeBadge) {
    const by = canvasH - badgeHeight;
    ctx.fillStyle = '#0c111b';
    ctx.fillRect(0, by, canvasW, badgeHeight);
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, by);
    ctx.lineTo(canvasW, by);
    ctx.stroke();

    const gradeTxt = state.scorecard
      ? `Grade ${state.scorecard.grade} (${state.scorecard.total}/100)`
      : 'Scorecard Ready';
    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(
      `TESLA BROWSER EMULATOR · ${profile.shortName} · ${state.mode.toUpperCase()} · ${vp.width}x${vp.height} · ${fw.shortLabel}`,
      20,
      by + 24
    );
    ctx.fillStyle = '#93a4bd';
    ctx.font = '13px monospace';
    ctx.fillText(
      `URL: ${(state.url || 'Start Page').slice(0, 82)}   |   ${gradeTxt}   |   teslabrowser.nixfred.com`,
      20,
      by + 44
    );
  }

  const slug = `${profile.id}-${state.mode}-${vp.width}x${vp.height}-${Date.now()}.png`;
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = slug;
  document.body.appendChild(link);
  link.click();
  link.remove();

  return { ok: true, filename: slug, note: captureNote };
}
