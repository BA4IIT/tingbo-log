export interface ModeInfo {
  id: string;
  label: string;
  group: 'phone' | 'cw' | 'digital' | 'image' | 'other';
  defaultRst: string;
  submodes?: string[];
}

/** Common amateur modes.  ADIF fields are preserved for modes not listed. */
export const MODES: ModeInfo[] = [
  { id: 'SSB', label: 'SSB (话务)', group: 'phone', defaultRst: '59' },
  { id: 'USB', label: 'USB (上边带)', group: 'phone', defaultRst: '59' },
  { id: 'LSB', label: 'LSB (下边带)', group: 'phone', defaultRst: '59' },
  { id: 'FM', label: 'FM (调频)', group: 'phone', defaultRst: '59' },
  { id: 'AM', label: 'AM (调幅)', group: 'phone', defaultRst: '59' },
  { id: 'CW', label: 'CW (等幅报)', group: 'cw', defaultRst: '599' },
  { id: 'FT8', label: 'FT8', group: 'digital', defaultRst: '-10' },
  { id: 'FT4', label: 'FT4', group: 'digital', defaultRst: '-10' },
  { id: 'JS8', label: 'JS8Call', group: 'digital', defaultRst: '-10' },
  { id: 'RTTY', label: 'RTTY', group: 'digital', defaultRst: '599' },
  { id: 'PSK31', label: 'PSK31', group: 'digital', defaultRst: '599' },
  { id: 'PSK63', label: 'PSK63', group: 'digital', defaultRst: '599' },
  { id: 'PSK125', label: 'PSK125', group: 'digital', defaultRst: '599' },
  { id: 'MFSK', label: 'MFSK / Olivia', group: 'digital', defaultRst: '599' },
  { id: 'WSPR', label: 'WSPR (信标)', group: 'digital', defaultRst: '-10' },
  { id: 'SSTV', label: 'SSTV (慢扫描电视)', group: 'image', defaultRst: '595' },
  { id: 'FAX', label: 'FAX (气象传真)', group: 'image', defaultRst: '595' },
  { id: 'ATV', label: 'ATV (业余电视)', group: 'image', defaultRst: '59' },
  { id: 'DIGITAL', label: '其他数字模式', group: 'digital', defaultRst: '599' },
  { id: 'OTHER', label: '其他 / 自定义', group: 'other', defaultRst: '59' },
];

export const MODE_IDS = MODES.map((m) => m.id);

export function defaultRstForMode(mode: string): string {
  const info = MODES.find((m) => m.id === toMode(mode));
  return info?.defaultRst ?? '59';
}

export function toMode(value: string | undefined | null): string {
  return (value || '').trim().toUpperCase();
}

export function modeGroup(mode: string | undefined | null): ModeInfo['group'] {
  const m = toMode(mode);
  return MODES.find((x) => x.id === m)?.group ?? 'other';
}

/** RST values for FT8/FT4 are SNR (dB) sometimes written with R. Return numeric SNR if present. */
export function parseSnrReport(rst: string): number | undefined {
  const m = /([+-]?\d{1,2})/.exec(rst || '');
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

export function formatSnrReport(n: number): string {
  const v = Math.max(-99, Math.min(99, Math.round(n)));
  return v >= 0 ? `+${String(v).padStart(2, '0')}` : `-${String(Math.abs(v)).padStart(2, '0')}`;
}
