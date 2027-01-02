/**
 * 听波日志核心数据类型。
 * 这些类型同时被 Android/iOS/桌面客户端、管理后台与服务端使用。
 */

export type QslProvider = 'paper' | 'lotw' | 'eqsl' | 'qrz' | 'clublog';

export type QslStatusValue = 'none' | 'requested' | 'sent' | 'confirmed';

export interface QslStatus {
  status: QslStatusValue;
  /** ISO date (YYYY-MM-DD) or ADIF date (YYYYMMDD). UI normalises for display. */
  date?: string;
  note?: string;
  /** Where the confirmation was last updated from. */
  source?: 'manual' | 'adif' | 'lotw' | 'eqsl' | 'qrz' | 'clublog' | 'sync';
}

export type QslConfirmations = Partial<Record<QslProvider, QslStatus>>;

export interface Qso {
  id: string;
  logbookId: string;
  /** Other station callsign, uppercase, trimmed. */
  call: string;
  /** UTC date, YYYY-MM-DD. */
  qsoDate: string;
  /** UTC time, HHMMSS (24h). */
  timeOn: string;
  timeOff?: string;
  /** ADIF band enumeration, e.g. 20m, 70cm. */
  band: string;
  /** Frequency in MHz. */
  freq?: number;
  /** ADIF MODE. */
  mode: string;
  submode?: string;
  rstSent: string;
  rstRcvd: string;
  satellite?: string;
  satMode?: string;
  /** ADIF PROP_MODE (SAT, EME, ...). Set to SAT when a satellite is chosen. */
  propMode?: string;
  grid?: string;
  vuccGrids?: string;
  myGrid?: string;
  dxcc?: number;
  country?: string;
  cqZone?: number;
  ituZone?: number;
  continent?: string;
  prefix?: string;
  state?: string;
  iota?: string;
  name?: string;
  qth?: string;
  notes?: string;
  comment?: string;
  txPower?: string;
  stationCallsign?: string;
  operator?: string;
  qslVia?: string;
  confirmations: QslConfirmations;
  /** Unknown / extra ADIF fields preserved verbatim for round trips. */
  extra: Record<string, string>;
  /** ADIF type indicators for extra fields. */
  extraTypes?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  source?: 'manual' | 'adif' | 'ft8' | 'ft4' | 'import' | 'cloud';
}

export interface Logbook {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  color?: string;
}

export interface StationProfile {
  callsign: string;
  grid: string;
  name?: string;
  qth?: string;
  cqZone?: number;
  ituZone?: number;
  dxcc?: number;
  state?: string;
  iota?: string;
}

export interface CloudConfig {
  /** Which self-hosted logger is on the other end. */
  kind: 'wavelog' | 'cloudlog';
  baseUrl: string;
  apiKey: string;
  stationProfileId: string;
  /** API path, default is auto-detected: /index.php/api/qso (Wavelog also accepts /api/qso). */
  apiPath?: string;
  autoPush?: boolean;
}

export type CloudSyncStatus = 'pending' | 'synced' | 'failed';

export interface CloudSyncRecord {
  status: CloudSyncStatus;
  updatedAt: string;
  message?: string;
  remoteId?: string;
}

export interface AwardApplicationState {
  /** Award id -> item keys marked as submitted to the award sponsor. */
  [awardId: string]: string[];
}

export interface WorkspaceData {
  schemaVersion: 1;
  profile: StationProfile;
  logbooks: Logbook[];
  qsos: Qso[];
  awardApplications: AwardApplicationState;
  cloud?: CloudConfig;
  cloudSync?: Record<string, CloudSyncRecord>;
  preferences: {
    awardAcceptEqsl?: boolean;
    theme?: 'dark' | 'light' | 'auto';
    autoSyncQrz?: boolean;
    autoSyncEqsl?: boolean;
    autoSyncClublog?: boolean;
    autoSyncCloud?: boolean;
    ft8Depth?: 1 | 2 | 3;
    /** VUCC grid granularity: 4-character (default) or 6-character Maidenhead locator. */
    vuccGridChars?: 4 | 6;
  };
  updatedAt: string;
}

/** Roles assignable to normal user accounts. The built-in admin is a super admin. */
export type UserRole = 'member' | 'relay' | 'admin';

/** Admin-console roles: the built-in admin and user accounts with role=admin. */
export type AdminRole = 'super' | 'admin';

export interface UserPublic {
  id: string;
  username: string;
  displayName?: string;
  callsign?: string;
  status: 'active' | 'banned';
  role?: UserRole;
  createdAt?: string;
}

export interface AuthSession {
  token: string;
  expiresAt: string;
  user: UserPublic;
}

export interface FeatureFlags {
  ft8?: boolean;
  cw?: boolean;
  sstv?: boolean;
  chat?: boolean;
  forum?: boolean;
  qsl?: boolean;
  awards?: boolean;
  cloudSync?: boolean;
  adif?: boolean;
}

export interface AppVersionInfo {
  id: string;
  platform: 'android' | 'ios' | 'windows' | 'macos' | 'linux' | string;
  version: string;
  releaseNotes?: string;
  downloadUrl?: string;
  sha256?: string;
  forceUpdate?: boolean;
  publishedAt?: string;
}

export type IntegrationProvider = 'lotw' | 'eqsl' | 'qrz' | 'clublog' | 'cloud';

export interface ProviderConfirmation {
  source: Exclude<QslProvider, 'paper'>;
  call: string;
  /** YYYY-MM-DD or YYYYMMDD */
  qsoDate: string;
  /** HHMMSS or HHMM */
  timeOn?: string;
  band?: string;
  mode?: string;
  qslDate?: string;
  raw?: Record<string, string>;
}

export interface AwardCounts {
  confirmed: number;
  applied: number;
  pending: number;
  worked: number;
}

export type AwardId = 'DXCC' | 'WAS' | 'WAZ' | 'WPX' | 'VUCC' | 'IOTA';

export interface AwardItem {
  key: string;
  label: string;
  detail?: string;
  status: 'confirmed' | 'applied' | 'pending';
  worked: number;
  confirmed: number;
  qsoIds: string[];
  flag?: string;
}

export interface AwardGroup {
  key: string;
  label: string;
  target: number;
  counts: AwardCounts;
  items: AwardItem[];
}

export interface AwardProgress {
  id: AwardId;
  name: string;
  nameEn: string;
  description: string;
  target: number;
  /** Primary result used for headline progress. For VUCC this is the best band */
  counts: AwardCounts;
  /** Number of confirmed items towards the target (capped at target for display). */
  achieved: number;
  complete: boolean;
  items: AwardItem[];
  groups?: AwardGroup[];
  notes: string;
  primaryGroup?: string;
}
