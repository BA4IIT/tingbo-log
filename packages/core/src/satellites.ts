export interface SatelliteInfo {
  name: string;
  /** Display label (English designation). */
  label: string;
  status: 'active' | 'intermittent' | 'historical';
  modes: string[];
  /** Suggested SAT_MODE values, e.g. U/V. */
  satModes?: string[];
  note?: string;
}

/**
 * Curated amateur-satellite list.  It is not exhaustive; operators can type a custom
 * satellite name in the QSO form, and ADIF imports preserve whatever SAT_NAME was exported.
 */
export const SATELLITES: SatelliteInfo[] = [
  { name: 'ISS', label: 'ISS (Zarya) — APRS / 语音中继', status: 'active', modes: ['FM', 'APRS', 'SSTV'], satModes: ['V/U'], note: '145.800 MHz 下行；需关注当前中继配置' },
  { name: 'SO-50', label: 'SO-50 (SaudiSat 1C) — FM 业余卫星', status: 'active', modes: ['FM'], satModes: ['V/U'], note: '上行 145.850 MHz（74.4 Hz 亚音），下行 436.795 MHz' },
  { name: 'AO-91', label: 'AO-91 (RadFxSat / Fox-1B) — FM', status: 'active', modes: ['FM'], satModes: ['U/V'] },
  { name: 'AO-92', label: 'AO-92 (Fox-1D) — FM / L 波段', status: 'intermittent', modes: ['FM'], satModes: ['U/V', 'L/V'] },
  { name: 'PO-101', label: 'PO-101 (Diwata-2) — FM', status: 'active', modes: ['FM'], satModes: ['U/V'] },
  { name: 'AO-73', label: 'AO-73 (FUNcube-1) — 线性 / 遥测', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'EO-88', label: 'EO-88 (Nayif-1) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'JO-97', label: 'JO-97 (JY1Sat) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'RS-44', label: 'RS-44 (DOSAAF-85) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'FO-29', label: 'FO-29 (JAS-2) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['V/U'] },
  { name: 'AO-7', label: 'AO-7 — 线性（光照期工作）', status: 'intermittent', modes: ['SSB', 'CW'], satModes: ['U/V', 'V/U'] },
  { name: 'XW-2A', label: 'XW-2A (CAS-2A) — 线性 / 遥测', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'XW-2B', label: 'XW-2B (CAS-2B) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'XW-2C', label: 'XW-2C (CAS-2C) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'XW-2D', label: 'XW-2D (CAS-2D) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'XW-2E', label: 'XW-2E (CAS-2E) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'XW-2F', label: 'XW-2F (CAS-2F) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V'] },
  { name: 'CAS-4A', label: 'CAS-4A — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['V/U', 'U/V'] },
  { name: 'CAS-4B', label: 'CAS-4B — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['V/U', 'U/V'] },
  { name: 'CAS-6', label: 'CAS-6 (TianQin-1) — 线性 / APRS', status: 'active', modes: ['SSB', 'CW', 'APRS'], satModes: ['V/U'] },
  { name: 'IO-117', label: 'IO-117 (GreenCube) — 数字', status: 'active', modes: ['Digital'], satModes: ['U/V'] },
  { name: 'QO-100', label: 'QO-100 (Es\'hail-2) — 地球同步 / 线性', status: 'active', modes: ['SSB', 'CW', 'Digital'], satModes: ['S/X', 'X/S'] },
  { name: 'AO-109', label: 'AO-109 (RadFxSat-2 / Fox-1E) — 线性', status: 'active', modes: ['SSB', 'CW'], satModes: ['U/V', 'V/U'] },
  { name: 'AO-27', label: 'AO-27 (EYESAT) — FM（历史/间歇）', status: 'historical', modes: ['FM'], satModes: ['V/U'] },
  { name: 'SO-67', label: 'SO-67 (SumbandilaSat) — 历史', status: 'historical', modes: ['FM'], satModes: ['U/V'] },
  { name: 'AO-51', label: 'AO-51 (Echo) — 历史', status: 'historical', modes: ['FM'], satModes: ['V/U'] },
  { name: 'AO-85', label: 'AO-85 (Fox-1A) — FM（历史/间歇）', status: 'historical', modes: ['FM'], satModes: ['U/V'] },
  { name: 'AO-95', label: 'AO-95 (Fox-1Cliff) — 历史', status: 'historical', modes: ['FM'], satModes: ['U/V'] },
];

export const SAT_NAMES = SATELLITES.map((s) => s.name);

export function satelliteByName(name: string | undefined | null): SatelliteInfo | undefined {
  const n = (name || '').trim().toUpperCase();
  return SATELLITES.find((s) => s.name.toUpperCase() === n);
}

/** ADIF PROP_MODE value for satellite contacts. */
export const SAT_PROP_MODE = 'SAT';
