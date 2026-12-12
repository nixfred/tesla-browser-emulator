import { getProfile, type DriveMode, type FirmwareId, type ProfileId } from './profiles';

export interface VehicleSignals {
  userAgent: string;
  secChUa?: string | null;
  screenWidth?: number;
  screenHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  devicePixelRatio?: number;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  gpuRenderer?: string | null;
  maxTouchPoints?: number;
}

export interface DetectedVehicle {
  isTesla: boolean;
  confidence: number; // 0..100
  profileId: ProfileId;
  vehicleLabel: string;
  mcuTier: 'MCU1' | 'MCU2' | 'MCU3' | 'Non-Tesla';
  mcuDetail: string;
  firmwareVersion: string | null;
  recommendedFirmware: FirmwareId;
  detectedMode: DriveMode;
  hostSummary: string;
  evidence: string[];
}

function parseChromiumMajor(ua: string): number | null {
  const m = ua.match(/(?:Chromium|Chrome)\/(\d+)/i);
  return m ? Number(m[1]) : null;
}

function parseTeslaFirmware(ua: string): string | null {
  const m = ua.match(/Tesla\/([\d.]+(?:-[a-z0-9]+)?)/i);
  return m ? m[1] : null;
}

function detectDesktopSummary(ua: string): string {
  const browser = /Firefox\//i.test(ua)
    ? 'Firefox'
    : /Edg\//i.test(ua)
      ? 'Edge'
      : /Chrome\//i.test(ua)
        ? 'Chrome / Brave'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Web Browser';
  const os = /Mac OS X/i.test(ua)
    ? 'macOS'
    : /Windows/i.test(ua)
      ? 'Windows'
      : /Android/i.test(ua)
        ? 'Android'
        : /iPhone|iPad/i.test(ua)
          ? 'iOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Desktop';
  return `${browser} on ${os}`;
}

/**
 * Multi-signal Tesla Vehicle & MCU Detector.
 * Uses User-Agent, Sec-CH-UA, physical panel geometry, viewport aspect, CPU/RAM hints,
 * and WebGL GPU renderer to identify which Tesla & MCU a visitor (or emulated page) is running on.
 */
export function detectTeslaVehicle(signals: VehicleSignals): DetectedVehicle {
  const ua = signals.userAgent || '';
  const chUa = signals.secChUa || '';
  const gpu = (signals.gpuRenderer || '').trim();
  const gpuLower = gpu.toLowerCase();
  const sw = Math.round(signals.screenWidth || 0);
  const sh = Math.round(signals.screenHeight || 0);
  const vw = Math.round(signals.viewportWidth || 0);
  const vh = Math.round(signals.viewportHeight || 0);
  const cores = signals.hardwareConcurrency || 0;
  const mem = signals.deviceMemory || 0;

  const evidence: string[] = [];
  const fwVersion = parseTeslaFirmware(ua);
  const isQtCar = /QtCarBrowser/i.test(ua);
  const hasChTesla = /"Tesla"/i.test(chUa);
  const isTesla = Boolean(fwVersion || isQtCar || hasChTesla);

  if (!isTesla) {
    const summary = detectDesktopSummary(ua);
    evidence.push(`Non-Tesla browser detected (${summary})`);
    if (sw && sh) evidence.push(`Host display: ${sw}x${sh}`);
    if (gpu) evidence.push(`Host GPU: ${gpu.slice(0, 64)}`);
    return {
      isTesla: false,
      confidence: 0,
      profileId: 'm3-mcu2',
      vehicleLabel: `Not in a Tesla (${summary})`,
      mcuTier: 'Non-Tesla',
      mcuDetail: 'Desktop / Mobile host browser',
      firmwareVersion: null,
      recommendedFirmware: 'tesla-2026-mcu2',
      detectedMode: 'driving',
      hostSummary: summary,
      evidence,
    };
  }

  let confidence = 62;
  if (fwVersion) {
    evidence.push(`Tesla firmware UA: Tesla/${fwVersion}`);
    confidence += 10;
  } else if (isQtCar) {
    evidence.push('Legacy QtCarBrowser User-Agent (MCU1 Tegra)');
    confidence += 12;
  }
  if (hasChTesla) {
    evidence.push(`Sec-CH-UA client hint: ${chUa}`);
    confidence += 4;
  }

  // 1. Determine MCU Tier (MCU1 Tegra vs MCU2 Intel Atom vs MCU3 AMD Ryzen)
  const chromeMajor = parseChromiumMajor(ua);
  let mcuTier: 'MCU1' | 'MCU2' | 'MCU3' = 'MCU2';
  let mcuDetail = 'Intel Atom (Apollo Lake)';
  let recommendedFirmware: FirmwareId = 'tesla-2026-mcu2';

  if (isQtCar || gpuLower.includes('tegra')) {
    mcuTier = 'MCU1';
    mcuDetail = 'NVIDIA Tegra 3 (Legacy)';
    recommendedFirmware = 'qtcarbrowser';
    confidence += 10;
    if (gpuLower.includes('tegra')) evidence.push(`GPU fingerprint: ${gpu}`);
  } else if (
    gpuLower.includes('amd') ||
    gpuLower.includes('radeon') ||
    gpuLower.includes('navi') ||
    gpuLower.includes('rdna')
  ) {
    mcuTier = 'MCU3';
    mcuDetail = 'AMD Ryzen (Navi 23 GPU)';
    recommendedFirmware = 'tesla-2026-mcu3';
    confidence += 14;
    evidence.push(`AMD GPU fingerprint: ${gpu}`);
  } else if (
    gpuLower.includes('intel') ||
    gpuLower.includes('hd graphics 505') ||
    gpuLower.includes('apl') ||
    gpuLower.includes('broxton')
  ) {
    mcuTier = 'MCU2';
    mcuDetail = 'Intel Atom (HD Graphics 505)';
    recommendedFirmware = 'tesla-2026-mcu2';
    confidence += 14;
    evidence.push(`Intel Atom GPU fingerprint: ${gpu}`);
  } else if (chromeMajor !== null && chromeMajor >= 120) {
    mcuTier = 'MCU3';
    mcuDetail = `AMD Ryzen (Chromium/${chromeMajor})`;
    recommendedFirmware = 'tesla-2026-mcu3';
    confidence += 8;
    evidence.push(`Modern Chromium/${chromeMajor} indicates MCU3 Ryzen`);
  } else if (cores >= 8 || mem >= 8) {
    mcuTier = 'MCU3';
    mcuDetail = `AMD Ryzen (${cores || '?'} cores / ${mem || '?'} GB)`;
    recommendedFirmware = 'tesla-2026-mcu3';
    confidence += 7;
    evidence.push(`Hardware resources (${cores} cores, ${mem} GB RAM) match MCU3`);
  } else {
    if (chromeMajor !== null) {
      evidence.push(`Chromium/${chromeMajor} + ${cores || 4} cores matches MCU2 Atom`);
    }
    if (fwVersion?.startsWith('2024.')) {
      recommendedFirmware = 'tesla-2024';
    }
  }

  // 2. Determine Vehicle & Physical Display from Screen / Viewport Geometry
  let profileId: ProfileId = mcuTier === 'MCU3' ? 'm3-mcu3' : 'm3-mcu2';
  const refW = sw || vw;
  const refH = sh || vh;
  const hasExplicitAmdGpu =
    gpuLower.includes('amd') ||
    gpuLower.includes('radeon') ||
    gpuLower.includes('navi') ||
    gpuLower.includes('renoir') ||
    gpuLower.includes('vangogh');

  if (refW > 0 && refH > 0) {
    if (refH > refW) {
      profileId = 'msx-legacy';
      confidence += 12;
      evidence.push(`Portrait touchscreen (${refW}x${refH}) -> Model S/X Legacy 17" Vertical`);
      if (mcuTier === 'MCU3' && !hasExplicitAmdGpu) {
        mcuTier = 'MCU2';
        mcuDetail = 'Intel Atom (Legacy 17" Portrait)';
        recommendedFirmware = 'tesla-2026-mcu2';
      }
    } else if (refW >= 2400 || (vw >= 1580 && vw <= 1720 && vh >= 1080)) {
      profileId = 'cybertruck';
      confidence += 12;
      evidence.push(`18.5" QHD panel (${refW}x${refH}) -> Cybertruck`);
    } else if ((refW >= 2050 && refW < 2400) || (vw >= 1360 && vw <= 1480 && vh >= 980)) {
      profileId = 'msx-refresh';
      confidence += 12;
      evidence.push(`17.0" wide panel (${refW}x${refH}) -> Model S/X Refresh`);
    } else if (refW <= 1340 && refH <= 840 && (sw > 0 ? sw <= 1340 : vw <= 1300 && vh <= 760)) {
      profileId = 'rear-screen';
      confidence += 10;
      evidence.push(`Compact display (${refW}x${refH}) -> Rear Passenger Screen`);
    } else {
      profileId = mcuTier === 'MCU3' ? 'm3-mcu3' : 'm3-mcu2';
      confidence += 10;
      evidence.push(`15" landscape panel (${refW}x${refH}) -> Model 3/Y (${mcuTier})`);
    }
  } else {
    evidence.push('No screen dimensions supplied; inferred Model 3/Y from UA');
  }

  // 3. Driving Split vs Parked Fullscreen
  // Portrait legacy (1200x1920) and Rear Screen (1280x800) are full-width in both modes;
  // differentiate Drive vs Park by vertical height ratio instead of width ratio.
  let detectedMode: DriveMode = 'driving';
  if ((profileId === 'msx-legacy' || profileId === 'rear-screen') && sh > 0 && vh > 0) {
    const hRatio = vh / sh;
    const threshold = profileId === 'msx-legacy' ? 0.72 : 0.89;
    if (hRatio >= threshold) {
      detectedMode = 'parked';
      evidence.push(`Viewport/screen height ratio ${(hRatio * 100).toFixed(0)}% -> Parked Fullscreen`);
    } else {
      detectedMode = 'driving';
      evidence.push(`Viewport/screen height ratio ${(hRatio * 100).toFixed(0)}% -> Driving Split-Screen`);
    }
  } else if (sw > 0 && vw > 0) {
    const ratio = vw / sw;
    if (ratio >= 0.88) {
      detectedMode = 'parked';
      evidence.push(`Viewport/screen ratio ${(ratio * 100).toFixed(0)}% -> Parked Fullscreen`);
    } else {
      detectedMode = 'driving';
      evidence.push(`Viewport/screen ratio ${(ratio * 100).toFixed(0)}% -> Driving Split-Screen`);
    }
  }

  const profile = getProfile(profileId);
  return {
    isTesla: true,
    confidence: Math.min(99, confidence),
    profileId,
    vehicleLabel: profile.name,
    mcuTier,
    mcuDetail,
    firmwareVersion: fwVersion || (isQtCar ? 'QtCarBrowser' : null),
    recommendedFirmware,
    detectedMode,
    hostSummary: `${profile.shortName} · ${mcuTier}`,
    evidence,
  };
}

/**
 * Copy-ready zero-dependency JS snippet developers can drop into any web app to detect Tesla models & MCUs.
 */
export const COPYABLE_DETECTOR_SNIPPET = `export function detectTeslaCar() {
  const ua = navigator.userAgent || '';
  const ch = navigator.userAgentData?.brands?.map(b => b.brand).join(' ') || '';
  const fw = ua.match(/Tesla\\/([\\d.]+(?:-[a-z0-9]+)?)/i)?.[1] || null;
  const isQt = /QtCarBrowser/i.test(ua);
  if (!fw && !isQt && !/Tesla/i.test(ch)) return { isTesla: false };

  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
  } catch {}

  const sw = screen.width, sh = screen.height;
  const chrome = Number(ua.match(/(?:Chromium|Chrome)\\/(\\d+)/i)?.[1] || 0);
  const mcu = isQt || /tegra/i.test(gpu) ? 'MCU1'
    : /amd|radeon|navi|rdna/i.test(gpu) || chrome >= 120 || (navigator.hardwareConcurrency || 0) >= 8 ? 'MCU3'
    : 'MCU2';

  const model = sh > sw ? 'Model S/X Legacy (Vertical)'
    : sw >= 2400 ? 'Cybertruck (18.5")'
    : sw >= 2050 ? 'Model S/X Refresh (17")'
    : sw <= 1340 && sh <= 840 ? 'Rear Passenger Screen'
    : mcu === 'MCU3' ? 'Model 3/Y MCU3 (AMD Ryzen)' : 'Model 3/Y MCU2 (Intel Atom)';

  return {
    isTesla: true, model, mcu, firmware: fw || 'QtCarBrowser',
    screen: sw + 'x' + sh, viewport: innerWidth + 'x' + innerHeight,
    mode: innerWidth / (sw || innerWidth) >= 0.88 ? 'parked' : 'driving', gpu
  };
}`;
