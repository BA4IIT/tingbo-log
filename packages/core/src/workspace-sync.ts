import type { AwardApplicationState, CloudSyncRecord, Logbook, Qso, StationProfile, WorkspaceData } from './types.js';
import { isoNow } from './util.js';
import { createDefaultLogbook } from './qso.js';

/**
 * Workspace data that is safe to store on the server.
 *
 * The Wavelog/Cloudlog API key in `cloud.apiKey` is intentionally local-only.
 * QSO logs, logbooks, profile, preferences, award marks and cloud push status
 * are mirrored so the same account can recover or continue on another device.
 */
export function workspaceForServer(data: WorkspaceData): WorkspaceData {
  const { cloud: _cloud, ...rest } = data;
  return rest;
}

/** Deterministic JSON string with object keys sorted; used for deep content comparison. */
function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter((key) => obj[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(',')}}`;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function withoutUpdatedAt<T extends { updatedAt: string }>(value: T): Omit<T, 'updatedAt'> {
  const { updatedAt: _updatedAt, ...rest } = value;
  return rest;
}

function mergeFields<T extends object>(base: T | undefined, local: T, server: T): T {
  const output: Record<string, unknown> = {};
  const baseRecord = (base || {}) as Record<string, unknown>;
  const localRecord = local as Record<string, unknown>;
  const serverRecord = server as Record<string, unknown>;
  const keys = new Set<string>([
    ...Object.keys(baseRecord),
    ...Object.keys(localRecord),
    ...Object.keys(serverRecord),
  ]);
  for (const key of keys) {
    const b = baseRecord[key];
    const l = localRecord[key];
    const s = serverRecord[key];
    let value: unknown;
    if (deepEqual(l, s)) value = l;
    else if (deepEqual(l, b)) value = s;
    else if (deepEqual(s, b)) value = l;
    else value = l;
    if (value !== undefined) output[key] = value;
  }
  return output as T;
}

function newerByUpdatedAt<T extends { updatedAt: string }>(local: T, server: T): T {
  const localTime = Date.parse(local.updatedAt);
  const serverTime = Date.parse(server.updatedAt);
  if (Number.isFinite(serverTime) && (!Number.isFinite(localTime) || serverTime > localTime)) return server;
  return local;
}

/**
 * Three-way merge for id-keyed records. Deletions only win when the other side
 * has not modified the record; delete-vs-edit conflicts keep the edited copy.
 */
function mergeById<T extends { id: string; updatedAt: string }>(
  baseItems: T[] | undefined,
  localItems: T[],
  serverItems: T[],
): T[] {
  const base = new Map((baseItems || []).map((item) => [item.id, item]));
  const local = new Map(localItems.map((item) => [item.id, item]));
  const server = new Map(serverItems.map((item) => [item.id, item]));
  const sameContent = (a: T, b: T): boolean => deepEqual(withoutUpdatedAt(a), withoutUpdatedAt(b));

  const choose = (id: string): T | undefined => {
    const b = base.get(id);
    const l = local.get(id);
    const s = server.get(id);
    if (l && s) {
      if (sameContent(l, s)) return l;
      if (!b) return newerByUpdatedAt(l, s);
      const localChanged = !sameContent(l, b);
      const serverChanged = !sameContent(s, b);
      if (localChanged && !serverChanged) return l;
      if (serverChanged && !localChanged) return s;
      return newerByUpdatedAt(l, s);
    }
    if (l && !s) {
      if (!b) return l;
      return sameContent(l, b) ? undefined : l;
    }
    if (!l && s) {
      if (!b) return s;
      return sameContent(s, b) ? undefined : s;
    }
    return undefined;
  };

  const seen = new Set<string>();
  const output: T[] = [];
  for (const item of [...localItems, ...serverItems]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const chosen = choose(item.id);
    if (chosen) output.push(chosen);
  }
  return output;
}

function mergeAwardApplications(
  base: AwardApplicationState | undefined,
  local: AwardApplicationState,
  server: AwardApplicationState,
): AwardApplicationState {
  const output: AwardApplicationState = {};
  const awards = new Set([...Object.keys(base || {}), ...Object.keys(local || {}), ...Object.keys(server || {})]);
  for (const award of awards) {
    const b = new Set(base?.[award] || []);
    const l = new Set(local[award] || []);
    const s = new Set(server[award] || []);
    const merged: string[] = [];
    for (const key of new Set([...b, ...l, ...s])) {
      const inBase = b.has(key);
      const inLocal = l.has(key);
      const inServer = s.has(key);
      let keep = false;
      if (inLocal && inServer) keep = true;
      else if (inLocal && !inServer) keep = !inBase; // added locally; if it was in base, the server deletion wins
      else if (!inLocal && inServer) keep = !inBase; // added on the server; if it was in base, the local deletion wins
      if (keep) merged.push(key);
    }
    if (merged.length) output[award] = merged;
  }
  return output;
}

function mergeCloudSync(
  base: Record<string, CloudSyncRecord> | undefined,
  local: Record<string, CloudSyncRecord> | undefined,
  server: Record<string, CloudSyncRecord> | undefined,
  qsoIds: Set<string>,
): Record<string, CloudSyncRecord> | undefined {
  const localMap = local || {};
  const serverMap = server || {};
  const baseMap = base || {};
  const keys = new Set([...Object.keys(baseMap), ...Object.keys(localMap), ...Object.keys(serverMap)]);
  const output: Record<string, CloudSyncRecord> = {};
  for (const key of keys) {
    if (!qsoIds.has(key)) continue;
    const b = baseMap[key];
    const l = localMap[key];
    const s = serverMap[key];
    if (l && s) {
      output[key] = newerByUpdatedAt(l, s);
    } else if (l) {
      // Keep a local status unless the server explicitly deleted a previously synced status.
      if (!b || !deepEqual(l, b)) output[key] = l;
    } else if (s) {
      if (!b || !deepEqual(s, b)) output[key] = s;
    }
  }
  return Object.keys(output).length ? output : undefined;
}

/**
 * Merge a local workspace with the server copy, using the last successfully
 * synced snapshot as the common base. The local Cloud API key is preserved.
 *
 * - QSOs/logbooks are merged by id; delete-vs-edit conflicts keep the edit.
 * - Profile and preference fields use field-level three-way merge.
 * - Award marks and cloud push statuses are merged conservatively.
 */
export function mergeWorkspaceDataForSync(
  base: WorkspaceData | null,
  local: WorkspaceData,
  server: WorkspaceData,
): WorkspaceData {
  const localSafe = workspaceForServer(local);
  const serverSafe = workspaceForServer(server);
  const baseSafe = base ? workspaceForServer(base) : null;

  const profile = mergeFields<StationProfile>(baseSafe?.profile, localSafe.profile, serverSafe.profile);
  const preferences = mergeFields<WorkspaceData['preferences']>(baseSafe?.preferences, localSafe.preferences, serverSafe.preferences);
  let logbooks = mergeById<Logbook>(baseSafe?.logbooks, localSafe.logbooks, serverSafe.logbooks);
  if (!logbooks.length) {
    logbooks = localSafe.logbooks.length ? localSafe.logbooks : serverSafe.logbooks;
  }
  if (!logbooks.length) logbooks = [createDefaultLogbook('主日志')];

  const fallbackLogbookId = logbooks[0].id;
  const logbookIds = new Set(logbooks.map((lb) => lb.id));
  const mergedQsos = mergeById<Qso>(baseSafe?.qsos, localSafe.qsos, serverSafe.qsos);
  const qsos = mergedQsos.map((q) => (logbookIds.has(q.logbookId) ? q : { ...q, logbookId: fallbackLogbookId }));

  const awardApplications = mergeAwardApplications(baseSafe?.awardApplications, localSafe.awardApplications, serverSafe.awardApplications);
  const cloudSync = mergeCloudSync(baseSafe?.cloudSync, localSafe.cloudSync, serverSafe.cloudSync, new Set(qsos.map((q) => q.id)));

  const merged: WorkspaceData = {
    schemaVersion: 1,
    profile,
    logbooks,
    qsos,
    awardApplications,
    ...(cloudSync ? { cloudSync } : {}),
    preferences,
    updatedAt: serverSafe.updatedAt,
  };

  // If our merged result is just the server copy, keep the server's timestamp.
  // Otherwise mark a new merged snapshot as needing upload.
  if (!deepEqual(withoutUpdatedAt(workspaceForServer(merged)), withoutUpdatedAt(serverSafe))) {
    merged.updatedAt = isoNow();
  }
  if (local.cloud) merged.cloud = local.cloud;
  return merged;
}

/** Compare server-visible content while ignoring the last-modified timestamp. */
export function workspaceSyncContentEquals(a: WorkspaceData, b: WorkspaceData): boolean {
  const aSafe = workspaceForServer(a);
  const bSafe = workspaceForServer(b);
  return deepEqual(withoutUpdatedAt(aSafe), withoutUpdatedAt(bSafe));
}

export { deepEqual, stableStringify };
