import type {
  AwardApplicationState, AwardCounts, AwardGroup, AwardId, AwardItem, AwardProgress, Qso,
} from './types.js';
import { BANDS, normalizeBand } from './bands.js';
import { DXCC_BY_CODE, US_STATES, lookupCallsign, wpxPrefixForCall } from './callsign.js';
import { isConfirmedForAward } from './qso.js';
import { normalizeCall, normalizeGrid, uniq } from './util.js';

export const AWARD_META: Record<AwardId, { name: string; nameEn: string; target: number; description: string }> = {
  DXCC: {
    name: 'DXCC',
    nameEn: 'DX Century Club',
    target: 100,
    description: '通联并确认 100 个当前 DXCC 实体（混合模式）。',
  },
  WAS: {
    name: 'WAS',
    nameEn: 'Worked All States',
    target: 50,
    description: '通联并确认美国 50 个州（混合模式）。',
  },
  WAZ: {
    name: 'WAZ',
    nameEn: 'Worked All Zones',
    target: 40,
    description: '通联并确认全部 40 个 CQ 分区。',
  },
  WPX: {
    name: 'WPX',
    nameEn: 'CQ Worked All Prefixes',
    target: 400,
    description: '通联并确认 400 个 CQ WPX 前缀（基础混合奖）。',
  },
  VUCC: {
    name: 'VUCC',
    nameEn: 'VHF/UHF Century Club',
    target: 100,
    description: '在 50 MHz 及以上某一波段确认 100 个 Maidenhead 网格。',
  },
  IOTA: {
    name: 'IOTA',
    nameEn: 'Islands On The Air',
    target: 100,
    description: '通联并确认 100 个 IOTA 岛屿群（基础奖）。',
  },
};

export const AWARD_ORDER: AwardId[] = ['DXCC', 'WAS', 'WAZ', 'WPX', 'VUCC', 'IOTA'];

const US_STATE_SET = new Set(US_STATES.filter((s) => s.code !== 'DC').map((s) => s.code));
const US_STATE_NAMES = new Map(US_STATES.map((s) => [s.code, s.name]));

/** Bands that count for ARRL VUCC (50 MHz and above). */
export const VUCC_BANDS = ['6m', '2m', '1.25m', '70cm', '33cm', '23cm', '13cm', '9cm', '6cm', '3cm', '1.25cm', '6mm', '4mm', '2.5mm', '2mm', '1mm'];
const VUCC_BAND_ORDER = new Map(BANDS.map((b, i) => [b.id, i]));
const IOTA_RE = /^[A-Z]{2}-\d{3}$/;

function isCurrentDxcc(code: number): boolean {
  const entity = DXCC_BY_CODE[code];
  if (!entity) return false;
  return !entity.deleted;
}

function emptyCounts(): AwardCounts {
  return { confirmed: 0, applied: 0, pending: 0, worked: 0 };
}

interface Bucket {
  key: string;
  label: string;
  flag?: string;
  qsos: Qso[];
  confirmed: boolean;
}

function buildItems(
  buckets: Bucket[],
  appliedKeys: Set<string>,
): { items: AwardItem[]; counts: AwardCounts } {
  const items: AwardItem[] = [];
  let confirmed = 0;
  let applied = 0;
  let pending = 0;
  for (const bucket of buckets) {
    const confirmedCount = bucket.qsos.filter((q) => isConfirmedForAward(q, (bucket as any).acceptEqsl)).length;
    const status: AwardItem['status'] = bucket.confirmed
      ? 'confirmed'
      : appliedKeys.has(bucket.key)
        ? 'applied'
        : 'pending';
    if (status === 'confirmed') confirmed++;
    else if (status === 'applied') applied++;
    else pending++;
    items.push({
      key: bucket.key,
      label: bucket.label,
      ...(bucket.flag ? { flag: bucket.flag } : {}),
      detail: `${bucket.qsos.length} 次通联${confirmedCount ? ` · ${confirmedCount} 次已确认` : ''}`,
      status,
      worked: bucket.qsos.length,
      confirmed: confirmedCount,
      qsoIds: bucket.qsos.map((q) => q.id),
    });
  }
  const rank = { confirmed: 0, applied: 1, pending: 2 } as const;
  items.sort((a, b) => rank[a.status] - rank[b.status] || b.worked - a.worked || a.label.localeCompare(b.label));
  return { items, counts: { confirmed, applied, pending, worked: items.length } };
}

function baseProgress(id: AwardId, counts: AwardCounts, items: AwardItem[], extra: Partial<AwardProgress> = {}): AwardProgress {
  const meta = AWARD_META[id];
  return {
    id,
    name: meta.name,
    nameEn: meta.nameEn,
    description: meta.description,
    target: meta.target,
    counts,
    achieved: Math.min(counts.confirmed, meta.target),
    complete: counts.confirmed >= meta.target,
    items,
    notes: '已确认 = 纸质卡片或 LoTW 确认；已申请 = 手动标记为已提交奖项申请；待确认 = 已通联但尚未确认。',
    ...extra,
  };
}

function markAcceptEqsl(buckets: Bucket[], acceptEqsl: boolean): Bucket[] {
  for (const b of buckets) (b as any).acceptEqsl = acceptEqsl;
  return buckets;
}

/**
 * Compute real-time award progress for all six awards.
 * `applications` stores per-award keys that the operator has marked as submitted.
 */
export function computeAwards(
  qsos: Qso[],
  applications: AwardApplicationState = {},
  options: { acceptEqsl?: boolean; vuccGridChars?: 4 | 6 } = {},
): Record<AwardId, AwardProgress> {
  const acceptEqsl = Boolean(options.acceptEqsl);
  const vuccLen = options.vuccGridChars === 6 ? 6 : 4;
  const confirmedQso = (q: Qso) => isConfirmedForAward(q, acceptEqsl);
  const appliedSet = (id: AwardId) => new Set(applications?.[id] || []);

  // ---------- DXCC ----------
  const dxccMap = new Map<string, Bucket>();
  const validQsos = qsos.filter((q) => q.call);
  for (const q of validQsos) {
    let code = q.dxcc;
    if (code === undefined) code = lookupCallsign(q.call).dxccCode;
    if (code === undefined) continue;
    if (!isCurrentDxcc(code)) continue;
    const key = String(code);
    const entity = DXCC_BY_CODE[code];
    const label = q.country || entity?.name || (entity as any)?.shortName || `DXCC ${code}`;
    let bucket = dxccMap.get(key);
    if (!bucket) {
      bucket = { key, label, flag: (entity as any)?.flag, qsos: [], confirmed: false };
      dxccMap.set(key, bucket);
    }
    bucket.qsos.push(q);
    if (confirmedQso(q)) bucket.confirmed = true;
  }
  markAcceptEqsl([...dxccMap.values()], acceptEqsl);
  const dxcc = buildItems([...dxccMap.values()], appliedSet('DXCC'));
  const dxccMissing = Math.max(0, AWARD_META.DXCC.target - dxcc.counts.confirmed);

  // ---------- WAS ----------
  const wasMap = new Map<string, Bucket>();
  for (const q of validQsos) {
    const st = (q.state || '').trim().toUpperCase();
    if (!st || !US_STATE_SET.has(st)) continue;
    let bucket = wasMap.get(st);
    if (!bucket) {
      bucket = { key: st, label: `${st} · ${US_STATE_NAMES.get(st) || st}`, qsos: [], confirmed: false };
      wasMap.set(st, bucket);
    }
    bucket.qsos.push(q);
    if (confirmedQso(q)) bucket.confirmed = true;
  }
  markAcceptEqsl([...wasMap.values()], acceptEqsl);
  const was = buildItems([...wasMap.values()], appliedSet('WAS'));

  // ---------- WAZ ----------
  const wazMap = new Map<string, Bucket>();
  for (const q of validQsos) {
    let zone = q.cqZone;
    if (zone === undefined || zone === null) zone = lookupCallsign(q.call).cqZone;
    if (zone === undefined || zone === null) continue;
    const z = Number(zone);
    if (!Number.isInteger(z) || z < 1 || z > 40) continue;
    const key = String(z);
    let bucket = wazMap.get(key);
    if (!bucket) {
      bucket = { key, label: `CQ Zone ${z}`, qsos: [], confirmed: false };
      wazMap.set(key, bucket);
    }
    bucket.qsos.push(q);
    if (confirmedQso(q)) bucket.confirmed = true;
  }
  markAcceptEqsl([...wazMap.values()], acceptEqsl);
  const waz = buildItems([...wazMap.values()], appliedSet('WAZ'));

  // ---------- WPX ----------
  const wpxMap = new Map<string, Bucket>();
  for (const q of validQsos) {
    const prefix = wpxPrefixForCall(q.call, q.prefix);
    if (!prefix) continue;
    let bucket = wpxMap.get(prefix);
    if (!bucket) {
      bucket = { key: prefix, label: prefix, qsos: [], confirmed: false };
      wpxMap.set(prefix, bucket);
    }
    bucket.qsos.push(q);
    if (confirmedQso(q)) bucket.confirmed = true;
  }
  markAcceptEqsl([...wpxMap.values()], acceptEqsl);
  const wpx = buildItems([...wpxMap.values()], appliedSet('WPX'));

  // ---------- IOTA ----------
  const iotaMap = new Map<string, Bucket>();
  for (const q of validQsos) {
    const iota = (q.iota || '').trim().toUpperCase();
    if (!IOTA_RE.test(iota)) continue;
    let bucket = iotaMap.get(iota);
    if (!bucket) {
      bucket = { key: iota, label: iota, qsos: [], confirmed: false };
      iotaMap.set(iota, bucket);
    }
    bucket.qsos.push(q);
    if (confirmedQso(q)) bucket.confirmed = true;
  }
  markAcceptEqsl([...iotaMap.values()], acceptEqsl);
  const iota = buildItems([...iotaMap.values()], appliedSet('IOTA'));

  // ---------- VUCC (per band) ----------
  const vuccBandMasters = new Map<string, Map<string, Bucket>>();
  const vuccApplied = appliedSet('VUCC');
  for (const q of validQsos) {
    const band = normalizeBand(q.band);
    if (!VUCC_BANDS.includes(band)) continue;
    const rawGrids: string[] = [];
    if (q.vuccGrids) rawGrids.push(...q.vuccGrids.split(/[,\s]+/));
    if (q.grid) rawGrids.push(q.grid);
    const grids = uniq(
      rawGrids
        .map((g) => normalizeGrid(g))
        .filter((g) => /^[A-R]{2}[0-9]{2}([A-X]{2}([0-9]{2})?)?$/.test(g))
        .map((g) => g.slice(0, vuccLen)),
    );
    if (grids.length === 0) continue;
    let bandMap = vuccBandMasters.get(band);
    if (!bandMap) {
      bandMap = new Map();
      vuccBandMasters.set(band, bandMap);
    }
    for (const grid of grids) {
      const key = `${band}:${grid}`;
      let bucket = bandMap.get(key);
      if (!bucket) {
        bucket = { key, label: grid, qsos: [], confirmed: false };
        bandMap.set(key, bucket);
      }
      bucket.qsos.push(q);
      if (confirmedQso(q)) bucket.confirmed = true;
    }
  }
  const vuccGroups: AwardGroup[] = [];
  for (const [band, map] of vuccBandMasters) {
    const buckets = markAcceptEqsl([...map.values()], acceptEqsl);
    const { items, counts } = buildItems(buckets, vuccApplied);
    vuccGroups.push({
      key: band,
      label: BANDS.find((b) => b.id === band)?.label || band,
      target: AWARD_META.VUCC.target,
      counts,
      items,
    });
  }
  vuccGroups.sort((a, b) => {
    if (b.counts.confirmed !== a.counts.confirmed) return b.counts.confirmed - a.counts.confirmed;
    if (b.counts.worked !== a.counts.worked) return b.counts.worked - a.counts.worked;
    const ia = VUCC_BAND_ORDER.get(a.key) ?? 999;
    const ib = VUCC_BAND_ORDER.get(b.key) ?? 999;
    return ia - ib;
  });
  const bestVucc = vuccGroups[0];
  const vuccCounts = bestVucc ? bestVucc.counts : emptyCounts();
  const vucc = baseProgress('VUCC', vuccCounts, bestVucc?.items || [], {
    target: AWARD_META.VUCC.target,
    groups: vuccGroups,
    primaryGroup: bestVucc?.key,
    notes: `按 Maidenhead ${vuccLen} 位网格、50 MHz 及以上单一波段统计。已确认 = 纸质卡片或 LoTW；已申请 = 手动标记。`,
    description: AWARD_META.VUCC.description,
  });
  vucc.achieved = Math.min(vuccCounts.confirmed, AWARD_META.VUCC.target);
  vucc.complete = vuccCounts.confirmed >= AWARD_META.VUCC.target;

  const dxccProgress = baseProgress('DXCC', dxcc.counts, dxcc.items, {
    notes: `已确认 = 纸质卡片或 LoTW；当前实体口径，已删除实体不计入基础 DXCC。还差 ${dxccMissing} 个实体达到 100。`,
  });
  dxccProgress.complete = dxcc.counts.confirmed >= 100;
  dxccProgress.achieved = Math.min(dxcc.counts.confirmed, 100);

  const wasProgress = baseProgress('WAS', was.counts, was.items, {
    notes: '已确认 = 纸质卡片或 LoTW。仅统计美国 50 州（不含 DC）；州字段需在 QSO 中填写或在 ADIF 中导入。',
  });
  wasProgress.complete = was.counts.confirmed >= 50;
  wasProgress.achieved = Math.min(was.counts.confirmed, 50);

  const wazProgress = baseProgress('WAZ', waz.counts, waz.items, {
    notes: '已确认 = 纸质卡片或 LoTW。CQ 分区优先取 QSO 的 CQZ 字段，缺失时按呼号自动推断。',
  });
  wazProgress.complete = waz.counts.confirmed >= 40;
  wazProgress.achieved = Math.min(waz.counts.confirmed, 40);

  const wpxProgress = baseProgress('WPX', wpx.counts, wpx.items, {
    notes: '基础 CQ WPX 混合奖目标 400 个前缀。已确认 = 纸质卡片或 LoTW；前缀取 PFX 字段，缺失时按呼号推断。',
  });
  wpxProgress.complete = wpx.counts.confirmed >= 400;
  wpxProgress.achieved = Math.min(wpx.counts.confirmed, 400);

  const iotaProgress = baseProgress('IOTA', iota.counts, iota.items, {
    notes: 'IOTA 基础奖目标 100 个岛屿群。IOTA 编号（如 AS-150）需填写或从 ADIF 导入；已确认 = 纸质卡片或 LoTW。',
  });
  iotaProgress.complete = iota.counts.confirmed >= 100;
  iotaProgress.achieved = Math.min(iota.counts.confirmed, 100);

  return {
    DXCC: dxccProgress,
    WAS: wasProgress,
    WAZ: wazProgress,
    WPX: wpxProgress,
    VUCC: vucc,
    IOTA: iotaProgress,
  };
}

/** Toggle the "已申请" mark for one award item. */
export function toggleAwardApplication(
  applications: AwardApplicationState,
  awardId: AwardId,
  itemKey: string,
  force?: boolean,
): AwardApplicationState {
  const current = new Set(applications[awardId] || []);
  const nextOn = force ?? !current.has(itemKey);
  if (nextOn) current.add(itemKey);
  else current.delete(itemKey);
  return { ...applications, [awardId]: [...current] };
}

/** Compact per-award list for dashboard cards. */
export function awardSummaryLine(progress: AwardProgress): string {
  return `已确认 ${progress.counts.confirmed} · 已申请 ${progress.counts.applied} · 待确认 ${progress.counts.pending}`;
}

/** For award detail UI: return all fixed keys (e.g. WAZ zones / WAS states) that are not yet worked. */
export function missingRequiredAwardKeys(progress: AwardProgress): string[] {
  const worked = new Set(progress.items.map((i) => i.key));
  if (progress.id === 'WAZ') {
    return Array.from({ length: 40 }, (_, i) => String(i + 1)).filter((k) => !worked.has(k));
  }
  if (progress.id === 'WAS') {
    return Array.from(US_STATE_SET).filter((k) => !worked.has(k));
  }
  return [];
}

export { normalizeCall };
