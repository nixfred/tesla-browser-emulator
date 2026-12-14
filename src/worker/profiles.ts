export type ProfileId =
  | 'm3-mcu2'
  | 'm3-mcu3'
  | 'msx-refresh'
  | 'msx-legacy'
  | 'cybertruck'
  | 'rear-screen';

export type FirmwareId =
  | 'tesla-2026-mcu2'
  | 'tesla-2026-mcu3'
  | 'tesla-2024'
  | 'qtcarbrowser'
  | 'custom';

export type DriveMode = 'driving' | 'parked' | 'theater';
export type ThemeMode = 'dark' | 'light';

export interface GeoPreset {
  id: string;
  label: string;
  lat: number;
  lng: number;
  tz: string;
}

export const GEO_PRESETS: readonly GeoPreset[] = [
  { id: 'atl', label: 'Atlanta, GA (ET)', lat: 33.749, lng: -84.388, tz: 'America/New_York' },
  { id: 'fremont', label: 'Fremont Factory, CA (PT)', lat: 37.494, lng: -121.945, tz: 'America/Los_Angeles' },
  { id: 'austin', label: 'Giga Texas, Austin (CT)', lat: 30.222, lng: -97.617, tz: 'America/Chicago' },
  { id: 'nyc', label: 'New York, NY (ET)', lat: 40.713, lng: -74.006, tz: 'America/New_York' },
  { id: 'london', label: 'London, UK (GMT/BST)', lat: 51.507, lng: -0.128, tz: 'Europe/London' },
  { id: 'tokyo', label: 'Tokyo, JP (JST)', lat: 35.676, lng: 139.65, tz: 'Asia/Tokyo' },
] as const;

export function getGeoPreset(id: string | null | undefined): GeoPreset | null {
  if (!id || id === 'off') return null;
  return GEO_PRESETS.find((g) => g.id === id) ?? null;
}

export interface Dimensions {
  width: number;
  height: number;
}

export interface HardwareProfile {
  id: ProfileId;
  name: string;
  shortName: string;
  mcu: string;
  mcuTier: 'MCU1' | 'MCU2' | 'MCU3';
  screenSpec: string;
  orientation: 'landscape' | 'portrait';
  panel: Dimensions;
  driving: Dimensions;
  parked: Dimensions;
  theater?: Dimensions;
  hasDrivingStrip: boolean;
  chromeStyle: 'standard' | 'vertical' | 'cybertruck' | 'rear';
  strictAtom: boolean;
  defaultFirmware: FirmwareId;
  perfNote: string;
  paneNote: string;
  carLabel: string;
  carImage: string;
  cores: number;
  memoryGb: number;
  gpuVendor: string;
  gpuRenderer: string;
}

export interface FirmwarePreset {
  id: FirmwareId;
  label: string;
  shortLabel: string;
  userAgent: string;
  secChUa: string | null;
  secChUaPlatform: string | null;
  secChUaMobile: string | null;
  chromiumMajor: string | null;
  teslaYear: string | null;
  platform: string;
  vendor: string;
}

export const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const HARDWARE_PROFILES: readonly HardwareProfile[] = [
  {
    id: 'm3-mcu2',
    name: 'Model 3 / Y MCU2 (Intel Atom)',
    shortName: 'Model 3 MCU2',
    mcu: 'Intel Atom (2018-2021)',
    mcuTier: 'MCU2',
    screenSpec: '15.0" Landscape',
    orientation: 'landscape',
    panel: { width: 1920, height: 1200 },
    driving: { width: 1184, height: 920 },
    parked: { width: 1920, height: 1040 },
    theater: { width: 1920, height: 1200 },
    hasDrivingStrip: true,
    chromeStyle: 'standard',
    strictAtom: true,
    defaultFirmware: 'tesla-2026-mcu2',
    perfNote: 'Strict Atom budget · 30fps warn / low RAM',
    paneNote: 'Right ~62% split pane',
    carLabel: 'MODEL 3',
    carImage: '/assets/cars/m3-mcu2.webp',
    cores: 4,
    memoryGb: 4,
    gpuVendor: 'Intel Open Source Technology Center',
    gpuRenderer: 'Mesa Intel(R) HD Graphics 505 (APL)',
  },
  {
    id: 'm3-mcu3',
    name: 'Model 3 / Y MCU3 (AMD Ryzen)',
    shortName: 'Model 3/Y MCU3',
    mcu: 'AMD Ryzen (2022+ / Highland / Juniper)',
    mcuTier: 'MCU3',
    screenSpec: '15.4" Landscape',
    orientation: 'landscape',
    panel: { width: 1920, height: 1200 },
    driving: { width: 1210, height: 936 },
    parked: { width: 1920, height: 1056 },
    theater: { width: 1920, height: 1200 },
    hasDrivingStrip: true,
    chromeStyle: 'standard',
    strictAtom: false,
    defaultFirmware: 'tesla-2026-mcu3',
    perfNote: 'Modern Ryzen · 60fps budget',
    paneNote: 'Right ~63% split pane',
    carLabel: 'MODEL Y / 3',
    carImage: '/assets/cars/m3-mcu3.webp',
    cores: 8,
    memoryGb: 8,
    gpuVendor: 'AMD',
    gpuRenderer: 'AMD Radeon Graphics (Navi 23, RDNA2)',
  },
  {
    id: 'msx-refresh',
    name: 'Model S / X Refresh (17" Ryzen)',
    shortName: 'Model S/X Refresh',
    mcu: 'MCU3 AMD Ryzen (2021+)',
    mcuTier: 'MCU3',
    screenSpec: '17.0" Landscape',
    orientation: 'landscape',
    panel: { width: 2200, height: 1300 },
    driving: { width: 1420, height: 1020 },
    parked: { width: 2200, height: 1140 },
    theater: { width: 2200, height: 1300 },
    hasDrivingStrip: true,
    chromeStyle: 'standard',
    strictAtom: false,
    defaultFirmware: 'tesla-2026-mcu3',
    perfNote: 'Modern Ryzen · High-res canvas',
    paneNote: 'Right ~65% split pane',
    carLabel: 'MODEL S',
    carImage: '/assets/cars/msx-refresh.webp',
    cores: 8,
    memoryGb: 16,
    gpuVendor: 'AMD',
    gpuRenderer: 'AMD Radeon Graphics (Navi 23, RDNA2)',
  },
  {
    id: 'msx-legacy',
    name: 'Model S / X Legacy (17" Vertical)',
    shortName: 'Model S/X Legacy',
    mcu: 'MCU1 / MCU2 Vertical',
    mcuTier: 'MCU2',
    screenSpec: '17.0" Portrait',
    orientation: 'portrait',
    panel: { width: 1200, height: 1920 },
    driving: { width: 1200, height: 840 },
    parked: { width: 1200, height: 1620 },
    theater: { width: 1200, height: 1920 },
    hasDrivingStrip: true,
    chromeStyle: 'vertical',
    strictAtom: true,
    defaultFirmware: 'tesla-2026-mcu2',
    perfNote: 'Strict Atom/Tegra · Optional QtCarBrowser',
    paneNote: 'Half-height portrait card',
    carLabel: 'MODEL S',
    carImage: '/assets/cars/msx-legacy.webp',
    cores: 4,
    memoryGb: 4,
    gpuVendor: 'Intel Open Source Technology Center',
    gpuRenderer: 'Mesa Intel(R) HD Graphics 505 (APL)',
  },
  {
    id: 'cybertruck',
    name: 'Cybertruck (18.5" Angular MCU3)',
    shortName: 'Cybertruck',
    mcu: 'MCU3 Angular UI (2024+)',
    mcuTier: 'MCU3',
    screenSpec: '18.5" Landscape',
    orientation: 'landscape',
    panel: { width: 2560, height: 1440 },
    driving: { width: 1660, height: 1140 },
    parked: { width: 2560, height: 1280 },
    theater: { width: 2560, height: 1440 },
    hasDrivingStrip: true,
    chromeStyle: 'cybertruck',
    strictAtom: false,
    defaultFirmware: 'tesla-2026-mcu3',
    perfNote: 'Modern Ryzen · Angular chrome',
    paneNote: 'Right ~65% split pane',
    carLabel: 'CYBERTRUCK',
    carImage: '/assets/cars/cybertruck.webp',
    cores: 8,
    memoryGb: 16,
    gpuVendor: 'AMD',
    gpuRenderer: 'AMD Radeon Graphics (Navi 23, RDNA2)',
  },
  {
    id: 'rear-screen',
    name: 'Rear Passenger Display (8.0"/9.4")',
    shortName: 'Rear Screen',
    mcu: 'Model S/X / Highland / CT',
    mcuTier: 'MCU3',
    screenSpec: '8.0"/9.4" Landscape',
    orientation: 'landscape',
    panel: { width: 1280, height: 800 },
    driving: { width: 1280, height: 680 },
    parked: { width: 1280, height: 740 },
    theater: { width: 1280, height: 800 },
    hasDrivingStrip: false,
    chromeStyle: 'rear',
    strictAtom: false,
    defaultFirmware: 'tesla-2026-mcu3',
    perfNote: 'Compact touch UI · Strict tap targets',
    paneNote: 'Always full-width',
    carLabel: 'REAR',
    carImage: '/assets/cars/m3-mcu3.webp',
    cores: 8,
    memoryGb: 8,
    gpuVendor: 'AMD',
    gpuRenderer: 'AMD Radeon Graphics (Navi 23, RDNA2)',
  },
] as const;

export const FIRMWARE_PRESETS: readonly FirmwarePreset[] = [
  {
    id: 'tesla-2026-mcu2',
    label: 'Tesla 2026.x (MCU2 Atom)',
    shortLabel: 'Tesla/2026.2.6 (MCU2 Atom)',
    userAgent:
      'Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/114.0.5735.198 Chrome/114.0.5735.198 Safari/537.36 Tesla/2026.2.6-e4b91a0',
    secChUa: '"Chromium";v="114", "Tesla";v="2026"',
    secChUaPlatform: '"Linux"',
    secChUaMobile: '?0',
    chromiumMajor: '114',
    teslaYear: '2026',
    platform: 'Linux x86_64',
    vendor: 'Google Inc.',
  },
  {
    id: 'tesla-2026-mcu3',
    label: 'Tesla 2026.x (MCU3 Ryzen)',
    shortLabel: 'Tesla/2026.8.1 (MCU3 Ryzen)',
    userAgent:
      'Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/128.0.6613.137 Chrome/128.0.6613.137 Safari/537.36 Tesla/2026.8.1-9c2f104',
    secChUa: '"Chromium";v="128", "Tesla";v="2026"',
    secChUaPlatform: '"Linux"',
    secChUaMobile: '?0',
    chromiumMajor: '128',
    teslaYear: '2026',
    platform: 'Linux x86_64',
    vendor: 'Google Inc.',
  },
  {
    id: 'tesla-2024',
    label: 'Tesla 2024.x (Holiday)',
    shortLabel: 'Tesla/2024.44.25 (Holiday)',
    userAgent:
      'Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/111.0.5563.64 Chrome/111.0.5563.64 Safari/537.36 Tesla/2024.44.25-3a19d2',
    secChUa: '"Chromium";v="111", "Tesla";v="2024"',
    secChUaPlatform: '"Linux"',
    secChUaMobile: '?0',
    chromiumMajor: '111',
    teslaYear: '2024',
    platform: 'Linux x86_64',
    vendor: 'Google Inc.',
  },
  {
    id: 'qtcarbrowser',
    label: 'Legacy QtCarBrowser (MCU1)',
    shortLabel: 'QtCarBrowser (MCU1 Legacy)',
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/534.34 (KHTML, like Gecko) QtCarBrowser Safari/534.34',
    secChUa: null,
    secChUaPlatform: null,
    secChUaMobile: null,
    chromiumMajor: null,
    teslaYear: null,
    platform: 'Linux x86_64',
    vendor: '',
  },
  {
    id: 'custom',
    label: 'Custom UA + Headers',
    shortLabel: 'Custom UA',
    userAgent:
      'Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/114.0.5735.198 Chrome/114.0.5735.198 Safari/537.36 Tesla/2026.2.6-e4b91a0',
    secChUa: '"Chromium";v="114", "Tesla";v="2026"',
    secChUaPlatform: '"Linux"',
    secChUaMobile: '?0',
    chromiumMajor: '114',
    teslaYear: '2026',
    platform: 'Linux x86_64',
    vendor: 'Google Inc.',
  },
] as const;

export function getProfile(id: string | null | undefined): HardwareProfile {
  return HARDWARE_PROFILES.find((p) => p.id === id) ?? HARDWARE_PROFILES[0];
}

export function getFirmwarePreset(id: string | null | undefined): FirmwarePreset {
  return FIRMWARE_PRESETS.find((f) => f.id === id) ?? FIRMWARE_PRESETS[0];
}

export function getViewportForProfile(
  profile: HardwareProfile,
  mode: DriveMode,
  custom?: Dimensions | null
): Dimensions {
  if (custom && custom.width >= 320 && custom.height >= 240) {
    return { width: Math.round(custom.width), height: Math.round(custom.height) };
  }
  if (mode === 'theater') return profile.theater ?? profile.panel;
  return mode === 'parked' ? profile.parked : profile.driving;
}
