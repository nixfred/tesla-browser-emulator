import { describe, expect, test } from 'bun:test';
import { detectTeslaVehicle } from '../src/worker/detect';
import { routeRequest } from '../src/worker/index';
import { getFirmwarePreset } from '../src/worker/profiles';

describe('Multi-Signal Tesla Car & MCU Auto-Detection', () => {
  test('identifies desktop Chrome as non-Tesla host cleanly', () => {
    const res = detectTeslaVehicle({
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      screenWidth: 1920,
      screenHeight: 1080,
      viewportWidth: 1600,
      viewportHeight: 1000,
    });
    expect(res.isTesla).toBe(false);
    expect(res.mcuTier).toBe('Non-Tesla');
    expect(res.confidence).toBe(0);
  });

  test('detects Model 3/Y MCU2 Intel Atom in Driving Split-Screen', () => {
    const res = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu2').userAgent,
      secChUa: '"Chromium";v="114", "Tesla";v="2026"',
      screenWidth: 1920,
      screenHeight: 1200,
      viewportWidth: 1184,
      viewportHeight: 920,
      hardwareConcurrency: 4,
      deviceMemory: 4,
      gpuRenderer: 'Mesa Intel(R) HD Graphics 505 (APL)',
    });
    expect(res.isTesla).toBe(true);
    expect(res.profileId).toBe('m3-mcu2');
    expect(res.mcuTier).toBe('MCU2');
    expect(res.detectedMode).toBe('driving');
    expect(res.confidence).toBeGreaterThanOrEqual(90);
  });

  test('detects Model 3/Y MCU3 AMD Ryzen in Parked Fullscreen', () => {
    const res = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu3').userAgent,
      secChUa: '"Chromium";v="128", "Tesla";v="2026"',
      screenWidth: 1920,
      screenHeight: 1200,
      viewportWidth: 1920,
      viewportHeight: 1056,
      hardwareConcurrency: 8,
      deviceMemory: 8,
      gpuRenderer: 'AMD Radeon Graphics (Navi 23, RDNA2)',
    });
    expect(res.isTesla).toBe(true);
    expect(res.profileId).toBe('m3-mcu3');
    expect(res.mcuTier).toBe('MCU3');
    expect(res.detectedMode).toBe('parked');
    expect(res.confidence).toBeGreaterThanOrEqual(90);
  });

  test('detects Cybertruck 18.5" QHD, Model S/X Refresh 17", Legacy Vertical, and Rear Screen', () => {
    const ct = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu3').userAgent,
      screenWidth: 2560,
      screenHeight: 1440,
      viewportWidth: 1660,
      viewportHeight: 1140,
      gpuRenderer: 'AMD Radeon Graphics (Navi 23)',
    });
    expect(ct.profileId).toBe('cybertruck');
    expect(ct.mcuTier).toBe('MCU3');

    const msx = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu3').userAgent,
      screenWidth: 2200,
      screenHeight: 1300,
      viewportWidth: 1420,
      viewportHeight: 1020,
    });
    expect(msx.profileId).toBe('msx-refresh');

    const legacy = detectTeslaVehicle({
      userAgent: getFirmwarePreset('qtcarbrowser').userAgent,
      screenWidth: 1200,
      screenHeight: 1920,
      viewportWidth: 1200,
      viewportHeight: 840,
    });
    expect(legacy.profileId).toBe('msx-legacy');
    expect(legacy.mcuTier).toBe('MCU1');
    expect(legacy.detectedMode).toBe('driving');

    const legacyParked = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu3').userAgent,
      screenWidth: 1200,
      screenHeight: 1920,
      viewportWidth: 1200,
      viewportHeight: 1620,
    });
    expect(legacyParked.profileId).toBe('msx-legacy');
    expect(legacyParked.mcuTier).toBe('MCU2');
    expect(legacyParked.detectedMode).toBe('parked');

    const rear = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu3').userAgent,
      screenWidth: 1280,
      screenHeight: 800,
      viewportWidth: 1280,
      viewportHeight: 680,
    });
    expect(rear.profileId).toBe('rear-screen');
    expect(rear.detectedMode).toBe('driving');

    const rearParked = detectTeslaVehicle({
      userAgent: getFirmwarePreset('tesla-2026-mcu3').userAgent,
      screenWidth: 1280,
      screenHeight: 800,
      viewportWidth: 1280,
      viewportHeight: 740,
    });
    expect(rearParked.profileId).toBe('rear-screen');
    expect(rearParked.detectedMode).toBe('parked');
  });

  test('/api/detect edge endpoint detects Tesla vehicle from headers + query params', async () => {
    const req = new Request(
      'https://teslabrowser.nixfred.com/api/detect?sw=2560&sh=1440&vw=1660&vh=1140',
      {
        headers: {
          'user-agent': getFirmwarePreset('tesla-2026-mcu3').userAgent,
          'sec-ch-ua': '"Chromium";v="128", "Tesla";v="2026"',
        },
      }
    );
    const res = await routeRequest(req, {}, fetch, { skipRateLimit: true });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; detection: { profileId: string; mcuTier: string; isTesla: boolean } };
    expect(data.ok).toBe(true);
    expect(data.detection.isTesla).toBe(true);
    expect(data.detection.profileId).toBe('cybertruck');
    expect(data.detection.mcuTier).toBe('MCU3');
  });
});
