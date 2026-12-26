export interface BandInfo {
  id: string;
  label: string;
  /** Lower edge in MHz, used as frequency hint. */
  lowMhz?: number;
  /** Common calling / activity frequency in MHz. */
  hintMhz?: number;
  /** Typical mode hint. */
  modeHint?: string;
  /** Higher bands count for VUCC. */
  vhf?: boolean;
}

/**
 * ADIF band enumeration with helpful defaults.  The 60m, 8m, 5m, 4m, 33cm, 9cm, etc.
 * entries are included so imported logs keep their bands.
 */
export const BANDS: BandInfo[] = [
  { id: '2190m', label: '2190m (160 kHz)', lowMhz: 0.1357, hintMhz: 0.136, modeHint: 'CW' },
  { id: '630m', label: '630m (472 kHz)', lowMhz: 0.472, hintMhz: 0.474, modeHint: 'CW' },
  { id: '560m', label: '560m (501 kHz)', lowMhz: 0.501, hintMhz: 0.503, modeHint: 'CW' },
  { id: '160m', label: '160m (1.8 MHz)', lowMhz: 1.8, hintMhz: 1.84, modeHint: 'SSB' },
  { id: '80m', label: '80m (3.5 MHz)', lowMhz: 3.5, hintMhz: 3.573, modeHint: 'FT8' },
  { id: '60m', label: '60m (5 MHz)', lowMhz: 5.06, hintMhz: 5.357, modeHint: 'FT8' },
  { id: '40m', label: '40m (7 MHz)', lowMhz: 7.0, hintMhz: 7.074, modeHint: 'FT8' },
  { id: '30m', label: '30m (10 MHz)', lowMhz: 10.1, hintMhz: 10.136, modeHint: 'FT8' },
  { id: '20m', label: '20m (14 MHz)', lowMhz: 14.0, hintMhz: 14.074, modeHint: 'FT8' },
  { id: '17m', label: '17m (18 MHz)', lowMhz: 18.068, hintMhz: 18.1, modeHint: 'FT8' },
  { id: '15m', label: '15m (21 MHz)', lowMhz: 21.0, hintMhz: 21.074, modeHint: 'FT8' },
  { id: '12m', label: '12m (24.9 MHz)', lowMhz: 24.89, hintMhz: 24.915, modeHint: 'FT8' },
  { id: '10m', label: '10m (28 MHz)', lowMhz: 28.0, hintMhz: 28.074, modeHint: 'FT8' },
  { id: '8m', label: '8m (40 MHz)', lowMhz: 40.0, hintMhz: 40.68, modeHint: 'CW' },
  { id: '6m', label: '6m (50 MHz)', lowMhz: 50.0, hintMhz: 50.313, modeHint: 'FT8', vhf: true },
  { id: '5m', label: '5m (60 MHz)', lowMhz: 59.0, hintMhz: 60.0, modeHint: 'CW', vhf: true },
  { id: '4m', label: '4m (70 MHz)', lowMhz: 70.0, hintMhz: 70.154, modeHint: 'FT8', vhf: true },
  { id: '2m', label: '2m (144 MHz)', lowMhz: 144.0, hintMhz: 144.174, modeHint: 'FT8', vhf: true },
  { id: '1.25m', label: '1.25m (222 MHz)', lowMhz: 222.0, hintMhz: 222.1, modeHint: 'FM', vhf: true },
  { id: '70cm', label: '70cm (430 MHz)', lowMhz: 420.0, hintMhz: 432.174, modeHint: 'FT8', vhf: true },
  { id: '33cm', label: '33cm (902 MHz)', lowMhz: 902.0, hintMhz: 903.1, modeHint: 'FM', vhf: true },
  { id: '23cm', label: '23cm (1.2 GHz)', lowMhz: 1240.0, hintMhz: 1296.2, modeHint: 'FM', vhf: true },
  { id: '13cm', label: '13cm (2.3 GHz)', lowMhz: 2300.0, hintMhz: 2400.2, modeHint: 'SSB', vhf: true },
  { id: '9cm', label: '9cm (3.4 GHz)', lowMhz: 3300.0, hintMhz: 3400.1, modeHint: 'CW', vhf: true },
  { id: '6cm', label: '6cm (5.6 GHz)', lowMhz: 5650.0, hintMhz: 5760.1, modeHint: 'CW', vhf: true },
  { id: '3cm', label: '3cm (10 GHz)', lowMhz: 10000.0, hintMhz: 10368.1, modeHint: 'CW', vhf: true },
  { id: '1.25cm', label: '1.25cm (24 GHz)', lowMhz: 24000.0, hintMhz: 24048.1, modeHint: 'CW', vhf: true },
  { id: '6mm', label: '6mm (47 GHz)', lowMhz: 47000.0, hintMhz: 47088.1, modeHint: 'CW', vhf: true },
  { id: '4mm', label: '4mm (76 GHz)', lowMhz: 75500.0, hintMhz: 76032.1, modeHint: 'CW', vhf: true },
  { id: '2.5mm', label: '2.5mm (122 GHz)', lowMhz: 122000.0, hintMhz: 122250.0, modeHint: 'CW', vhf: true },
  { id: '2mm', label: '2mm (134 GHz)', lowMhz: 134000.0, hintMhz: 134930.0, modeHint: 'CW', vhf: true },
  { id: '1mm', label: '1mm (241 GHz)', lowMhz: 241000.0, hintMhz: 241500.0, modeHint: 'CW', vhf: true },
];

export const BAND_IDS = BANDS.map((b) => b.id);

const BAND_ALIASES: Record<string, string> = {
  '1.25M': '1.25m',
  '1.25m': '1.25m',
  '1.2G': '23cm',
  '70CM': '70cm',
  '2M': '2m',
  '6M': '6m',
  '10M': '10m',
  '20M': '20m',
  '40M': '40m',
  '80M': '80m',
  '160M': '160m',
  '15M': '15m',
  '12M': '12m',
  '17M': '17m',
  '30M': '30m',
  '60M': '60m',
  '33CM': '33cm',
  '23CM': '23cm',
  '13CM': '13cm',
  '9CM': '9cm',
  '6CM': '6cm',
  '3CM': '3cm',
  'SAT': 'SAT',
};

/** Normalise band labels coming from user input / ADIF. Preserve unknown bands (upper-cased? no, trim). */
export function normalizeBand(value: string | undefined | null): string {
  const v = (value || '').trim();
  if (!v) return '';
  const alias = BAND_ALIASES[v.toUpperCase()];
  if (alias) return alias;
  const lower = v.toLowerCase();
  const match = BAND_IDS.find((b) => b.toLowerCase() === lower);
  return match ?? v;
}

export function bandLabel(id: string): string {
  return BANDS.find((b) => b.id === id)?.label ?? id;
}

/** Infer ADIF band from frequency in MHz. */
export function bandFromFrequency(mhz: number | undefined | null): string {
  if (!mhz || !Number.isFinite(mhz)) return '';
  const ranges: Array<[number, number, string]> = [
    [0.1357, 0.1378, '2190m'],
    [0.472, 0.479, '630m'],
    [0.501, 0.504, '560m'],
    [1.8, 2.0, '160m'],
    [3.5, 4.0, '80m'],
    [5.06, 5.45, '60m'],
    [7.0, 7.3, '40m'],
    [10.1, 10.15, '30m'],
    [14.0, 14.35, '20m'],
    [18.068, 18.168, '17m'],
    [21.0, 21.45, '15m'],
    [24.89, 24.99, '12m'],
    [28.0, 29.7, '10m'],
    [40.0, 45.0, '8m'],
    [50.0, 54.0, '6m'],
    [59.0, 61.0, '5m'],
    [70.0, 71.0, '4m'],
    [144.0, 148.0, '2m'],
    [222.0, 225.0, '1.25m'],
    [420.0, 450.0, '70cm'],
    [902.0, 928.0, '33cm'],
    [1240.0, 1300.0, '23cm'],
    [2300.0, 2450.0, '13cm'],
    [3300.0, 3500.0, '9cm'],
    [5650.0, 5925.0, '6cm'],
    [10000.0, 10500.0, '3cm'],
    [24000.0, 24250.0, '1.25cm'],
    [47000.0, 47200.0, '6mm'],
    [75500.0, 81000.0, '4mm'],
    [122250.0, 123000.0, '2.5mm'],
    [134000.0, 141000.0, '2mm'],
    [241000.0, 250000.0, '1mm'],
  ];
  for (const [lo, hi, band] of ranges) {
    if (mhz >= lo && mhz <= hi) return band;
  }
  return '';
}

export function defaultFrequencyForBand(band: string, mode: string): number | undefined {
  const info = BANDS.find((b) => b.id === normalizeBand(band));
  if (!info) return undefined;
  if (mode === 'CW' && info.id === '20m') return 14.025;
  if ((mode === 'SSB' || mode === 'USB') && info.id === '20m') return 14.2;
  if (mode === 'FM' && info.id === '2m') return 145.5;
  return info.hintMhz ?? info.lowMhz;
}

export function isVhfBand(band: string): boolean {
  const id = normalizeBand(band);
  const info = BANDS.find((b) => b.id === id);
  return Boolean(info?.vhf) || ['50MHz', '144MHz', '220MHz', '432MHz', '1296MHz'].includes(id);
}
