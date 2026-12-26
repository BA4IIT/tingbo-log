export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Current UTC date as YYYY-MM-DD. */
export function utcDate(d: Date = new Date()): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** Current UTC time as HHMMSS. */
export function utcTime(d: Date = new Date()): string {
  return `${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}`;
}

export function utcDateTime(d: Date = new Date()): { date: string; time: string } {
  return { date: utcDate(d), time: utcTime(d) };
}

/** ADIF date YYYYMMDD -> ISO YYYY-MM-DD. Invalid input returns input. */
export function adifDateToIso(value: string | undefined | null): string {
  const v = (value || '').trim();
  if (!/^\d{8}$/.test(v)) return v;
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
}

export function isoDateToAdif(value: string | undefined | null): string {
  const v = (value || '').trim();
  return v.replace(/-/g, '');
}

/** Normalise HHMM / HHMMSS / HH:MM:SS to HHMMSS. */
export function normalizeTime(value: string | undefined | null): string {
  let v = (value || '').trim().replace(/:/g, '');
  if (!/^\d+$/.test(v)) return '';
  if (v.length === 4) v += '00';
  if (v.length === 5) v = v.padStart(6, '0');
  if (v.length > 6) v = v.slice(0, 6);
  return v.padEnd(6, '0');
}

export function timeToSeconds(value: string | undefined | null): number {
  const v = normalizeTime(value);
  if (!v) return 0;
  return Number(v.slice(0, 2)) * 3600 + Number(v.slice(2, 4)) * 60 + Number(v.slice(4, 6));
}

export function isoNow(): string {
  return new Date().toISOString();
}

export function formatIsoDateTimeUtc(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return `${utcDate(date)} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())} UTC`;
}

export function formatUtcForDisplay(date: string, time?: string): string {
  const t = normalizeTime(time);
  if (!t) return date;
  return `${date} ${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)} UTC`;
}

export function toUpper(v: string | undefined | null): string {
  return (v || '').trim().toUpperCase();
}

/** Callsign normalisation used for duplicate / "worked before" checks. */
export function normalizeCall(v: string | undefined | null): string {
  return toUpper(v).replace(/\s+/g, '');
}

export function parseNumber(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : undefined;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function uniq<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

export function normalizeGrid(v: string | undefined | null): string {
  return toUpper(v).replace(/[^A-Z0-9]/g, '');
}

export function escapeCsvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else if (ch === '\r') {
      // ignore
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Parse a loose semantic version (v1.2.3, 1.2.3-beta, ...) into four numeric parts. */
export function parseSemver(version: string): number[] {
  const core = String(version || '').trim().replace(/^v/i, '').split('-')[0];
  return core.split('.').map((p) => Number(p) || 0).slice(0, 4).concat([0, 0, 0, 0]).slice(0, 4);
}

/** Compare two loose semantic versions. Returns >0 if a is newer than b. */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}
