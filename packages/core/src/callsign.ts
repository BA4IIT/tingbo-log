import { parseCallsign } from '@ham2k/lib-callsigns';
import { annotateFromCountryFile, useBuiltinCountryFile } from '@ham2k/lib-country-files';
import { DXCC_BY_CODE, DXCC_BY_PREFIX } from '@ham2k/lib-dxcc-data';
export { DXCC_BY_CODE };
import type { AnnotatedCallInfo } from '@ham2k/lib-country-files';

let countryFileReady = false;
function ensureCountryFile(): void {
  if (!countryFileReady) {
    try {
      useBuiltinCountryFile();
    } catch {
      // 数据初始化失败时仍返回空结果，不阻断整个应用。
    }
    countryFileReady = true;
  }
}

export interface CallsignLookup {
  call: string;
  baseCall?: string;
  /** CQ WPX prefix (letters + separating digit where applicable). */
  wpxPrefix: string;
  /** Prefix of the country (e.g. BY, K, JA). */
  entityPrefix?: string;
  dxccCode?: number;
  country?: string;
  entityName?: string;
  continent?: string;
  cqZone?: number;
  ituZone?: number;
  flag?: string;
  source?: string;
}

/** Parse and enrich a callsign using AD1C country files + DXCC entity data. */
export function lookupCallsign(rawCall: string): CallsignLookup {
  const call = (rawCall || '').trim().toUpperCase();
  const empty: CallsignLookup = { call, wpxPrefix: '' };
  if (!call) return empty;
  try {
    ensureCountryFile();
    const parsed = parseCallsign(call);
    // annotateFromCountryFile only looks at call/baseCall/prefixOverride; parseCallsign
    // gives us all of those.  We pass a copy so the original remains a ParsedCallsign.
    const info: AnnotatedCallInfo = { ...parsed };
    const annotated = annotateFromCountryFile(info);
    let dxccCode = annotated.dxccCode;
    let entity = dxccCode !== undefined ? DXCC_BY_CODE[dxccCode] : undefined;
    if (!entity && annotated.entityPrefix) {
      entity = DXCC_BY_PREFIX[annotated.entityPrefix.toUpperCase()];
      if (entity) dxccCode = entity.dxccCode;
    }
    const country =
      entity?.name ||
      annotated.entityName ||
      (dxccCode !== undefined ? DXCC_BY_CODE[dxccCode]?.name : undefined);
    const wpxRaw = annotated.prefix || parsed.prefix || parsed.extendedPrefix || '';
    return {
      call,
      baseCall: parsed.baseCall,
      wpxPrefix: normalizeWpxPrefix(wpxRaw, parsed.baseCall || call),
      entityPrefix: annotated.entityPrefix || entity?.entityPrefix,
      dxccCode,
      country,
      entityName: annotated.entityName || entity?.name,
      continent: annotated.continent || entity?.continents?.[0],
      cqZone: annotated.cqZone ?? (entity?.cqZone || undefined),
      ituZone: annotated.ituZone ?? (entity?.ituZone || undefined),
      flag: (entity as any)?.flag,
      source: annotated.matchSource,
    };
  } catch {
    return empty;
  }
}

/**
 * CQ WPX prefix rules are close to the parser's prefix: the first letter(s) plus the
 * separating digit.  If parsing did not find a digit, append 0 as WPX rules prescribe.
 */
function normalizeWpxPrefix(prefix: string, baseCall: string): string {
  // @ham2k/lib-callsigns already implements CQ WPX prefix rules (including prefixes
  // with a trailing letter such as VP2E).  Trust it; only build a fallback when the
  // parser returns nothing.
  let p = (prefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!p) {
    const base = baseCall.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const m = /^([A-Z0-9]{1,3}?\d[A-Z]?)/.exec(base);
    p = m?.[1] ?? base.slice(0, 3);
  }
  return p;
}

/** CQ WPX prefix explicitly, using PFX field when present. */
export function wpxPrefixForCall(call: string, pfx?: string): string {
  if (pfx && pfx.trim()) return normalizeWpxPrefix(pfx.trim(), call);
  return lookupCallsign(call).wpxPrefix;
}

export function dxccEntity(dxccCode: number | undefined): (typeof DXCC_BY_CODE)[number] | undefined {
  if (dxccCode === undefined) return undefined;
  return DXCC_BY_CODE[dxccCode];
}

export function dxccName(dxccCode: number | undefined): string | undefined {
  return dxccEntity(dxccCode)?.name;
}

export const DXCC_ENTITIES = DXCC_BY_CODE;

/** US states + DC, used by WAS.  ADIF uses 2-letter state abbreviations. */
export const US_STATES: Array<{ code: string; name: string }> = [
  { code: 'AL', name: 'Alabama' },
  { code: 'AK', name: 'Alaska' },
  { code: 'AZ', name: 'Arizona' },
  { code: 'AR', name: 'Arkansas' },
  { code: 'CA', name: 'California' },
  { code: 'CO', name: 'Colorado' },
  { code: 'CT', name: 'Connecticut' },
  { code: 'DE', name: 'Delaware' },
  { code: 'FL', name: 'Florida' },
  { code: 'GA', name: 'Georgia' },
  { code: 'HI', name: 'Hawaii' },
  { code: 'ID', name: 'Idaho' },
  { code: 'IL', name: 'Illinois' },
  { code: 'IN', name: 'Indiana' },
  { code: 'IA', name: 'Iowa' },
  { code: 'KS', name: 'Kansas' },
  { code: 'KY', name: 'Kentucky' },
  { code: 'LA', name: 'Louisiana' },
  { code: 'ME', name: 'Maine' },
  { code: 'MD', name: 'Maryland' },
  { code: 'MA', name: 'Massachusetts' },
  { code: 'MI', name: 'Michigan' },
  { code: 'MN', name: 'Minnesota' },
  { code: 'MS', name: 'Mississippi' },
  { code: 'MO', name: 'Missouri' },
  { code: 'MT', name: 'Montana' },
  { code: 'NE', name: 'Nebraska' },
  { code: 'NV', name: 'Nevada' },
  { code: 'NH', name: 'New Hampshire' },
  { code: 'NJ', name: 'New Jersey' },
  { code: 'NM', name: 'New Mexico' },
  { code: 'NY', name: 'New York' },
  { code: 'NC', name: 'North Carolina' },
  { code: 'ND', name: 'North Dakota' },
  { code: 'OH', name: 'Ohio' },
  { code: 'OK', name: 'Oklahoma' },
  { code: 'OR', name: 'Oregon' },
  { code: 'PA', name: 'Pennsylvania' },
  { code: 'RI', name: 'Rhode Island' },
  { code: 'SC', name: 'South Carolina' },
  { code: 'SD', name: 'South Dakota' },
  { code: 'TN', name: 'Tennessee' },
  { code: 'TX', name: 'Texas' },
  { code: 'UT', name: 'Utah' },
  { code: 'VT', name: 'Vermont' },
  { code: 'VA', name: 'Virginia' },
  { code: 'WA', name: 'Washington' },
  { code: 'WV', name: 'West Virginia' },
  { code: 'WI', name: 'Wisconsin' },
  { code: 'WY', name: 'Wyoming' },
  { code: 'DC', name: 'District of Columbia' },
];

export const US_STATE_CODES = US_STATES.map((s) => s.code);
