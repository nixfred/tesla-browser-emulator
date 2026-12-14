import type {
  Dimensions,
  DriveMode,
  FirmwareId,
  ProfileId,
  ThemeMode,
} from '../../worker/profiles';
import type { DetectedVehicle, VehicleSignals } from '../../worker/detect';
import type { InspectResponsePayload } from '../../worker/inspect';

export type TransportMode = 'proxy' | 'direct';
export type ComparePreset = 'driving-parked' | 'day-night' | 'mcu2-mcu3';
export type InspectorTab = 'score' | 'detect' | 'headers' | 'ua' | 'console';

export interface CustomHeaderRow {
  key: string;
  value: string;
}

export interface AuditState {
  touchCursor: boolean;
  noHover: boolean;
  tapAudit: boolean;
  glare: boolean;
  atomLag: boolean;
  bezel: boolean;
}

export interface MediaBridgeState {
  supported: boolean;
  metadata: {
    title: string;
    artist: string;
    album: string;
    artwork: string;
  } | null;
  playbackState: string;
  handlers: string[];
  volume: number;
}

export interface BridgeTelemetry {
  pageTitle: string;
  finalUrl: string;
  proxyMeta?: {
    status: number;
    hops: number;
    frameBlockedUpstream: boolean;
    hasVaryUserAgent: boolean;
    signals: string[];
    contentBytes: number;
  };
  viewport: {
    clientWidth: number;
    clientHeight: number;
    scrollWidth: number;
    horizontalOverflowPx: number;
    hasViewportMeta: boolean;
    viewportContent: string;
    bodyFontSizePx: number;
  };
  tapTargets: {
    total: number;
    pass60: number;
    warn48: number;
    fail44: number;
    crowdedPairs: number;
    samples: Array<{ label: string; width: number; height: number; status: 'pass' | 'warn' | 'fail' }>;
  };
  mcu2: {
    domNodes: number;
    backdropFilterCount: number;
    webglContexts: number;
    longTaskCount: number;
    maxLongTaskMs: number;
    fps: number;
    contentBytes: number;
    hoverRuleCount: number;
  };
  media: {
    audioCount: number;
    videoCount: number;
    mediaSessionSupported: boolean;
    registeredHandlers: string[];
    hasMetadata: boolean;
    metadata: MediaBridgeState['metadata'];
    playbackState: string;
    riskyCodecs: string[];
  };
  uaVerified: string;
  fingerprint?: VehicleSignals;
  qtLint?: QtLintIssue[];
}

export interface QtLintIssue {
  token: string;
  kind: 'js' | 'css';
  detail: string;
}

export interface NetEscapeEntry {
  id: number;
  kind: 'fetch' | 'xhr' | 'ws';
  method: string;
  url: string;
  reason: string;
  ts: number;
}

export interface GeoSpoofConfig {
  presetId: string;
  lat: number;
  lng: number;
  tz: string;
  label: string;
}

export interface ConsoleEntry {
  id: number;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  ts: number;
  paneId: string;
}

export interface ScorecardCheck {
  status: 'pass' | 'warn' | 'fail';
  text: string;
}

export interface ScorecardCategory {
  id: string;
  name: string;
  score: number;
  maxScore: number;
  checks: ScorecardCheck[];
}

export interface ScorecardResult {
  total: number;
  grade: string;
  gradeBand: 'grade-a' | 'grade-b' | 'grade-c' | 'grade-f';
  url: string;
  profileId: ProfileId;
  fwId: FirmwareId;
  categories: ScorecardCategory[];
  generatedAt: string;
}

export interface AppState {
  url: string; // empty string => Start Page (/start)
  profileId: ProfileId;
  mode: DriveMode;
  theme: ThemeMode;
  transport: TransportMode;
  fwId: FirmwareId;
  customUa: string;
  customHeaders: CustomHeaderRow[];
  customViewport: Dimensions | null;
  compare: boolean;
  comparePreset: ComparePreset;
  profile2Id: ProfileId;
  audits: AuditState;
  activeTab: InspectorTab;
  history: string[];
  historyIndex: number;
  media: MediaBridgeState;
  telemetry: BridgeTelemetry | null;
  inspect: InspectResponsePayload | null;
  inspectLoading: boolean;
  inspectError: string | null;
  scorecard: ScorecardResult | null;
  consoleEntries: ConsoleEntry[];
  consoleFilter: 'all' | 'warn' | 'error';
  netEscapes: NetEscapeEntry[];
  geoSpoof: GeoSpoofConfig | null;
  lastScalePct: number;
  hostDetection: DetectedVehicle;
  emulatedDetection: DetectedVehicle;
  carUi: {
    locked: boolean;
    frunkOpen: boolean;
    trunkOpen: boolean;
    charging: boolean;
    cabinTemp: number;
    likedTrack: boolean;
  };
}
