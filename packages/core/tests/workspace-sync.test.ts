import { describe, expect, it } from 'vitest';
import {
  mergeWorkspaceDataForSync, workspaceForServer, workspaceSyncContentEquals,
} from '../src/index.js';
import type { WorkspaceData } from '../src/types.js';
import { MAIN_LOGBOOK, mkQso } from './helpers.js';

function makeWorkspace(patch: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    schemaVersion: 1,
    profile: { callsign: 'BA4IIT', grid: 'PM95', name: 'Test', qth: 'Qingdao' },
    logbooks: [MAIN_LOGBOOK],
    qsos: [],
    awardApplications: {},
    preferences: { theme: 'dark' },
    updatedAt: '2026-12-26T00:00:00.000Z',
    ...patch,
  };
}

describe('server workspace sync helpers', () => {
  it('strips the local Cloud API key before uploading', () => {
    const local = makeWorkspace({
      cloud: { kind: 'wavelog', baseUrl: 'https://log.example', apiKey: 'secret', stationProfileId: '1' },
    });
    const safe = workspaceForServer(local);
    expect(safe.cloud).toBeUndefined();
    expect('cloud' in safe).toBe(false);
    expect(local.cloud?.apiKey).toBe('secret');
  });

  it('merges changes made on two devices and keeps the local Cloud config', () => {
    const q1 = mkQso({ id: 'q1', logbookId: MAIN_LOGBOOK.id, updatedAt: '2026-12-26T00:00:00.000Z' });
    const base = makeWorkspace({ qsos: [q1] });
    const local = makeWorkspace({
      qsos: [q1, mkQso({ id: 'q-local', logbookId: MAIN_LOGBOOK.id, call: 'BG5LOCAL' })],
      profile: { callsign: 'BA4IIT', grid: 'OM95', name: 'Test', qth: 'Qingdao' },
      cloud: { kind: 'cloudlog', baseUrl: 'https://log.example', apiKey: 'local-secret', stationProfileId: '2' },
      updatedAt: '2026-12-26T01:00:00.000Z',
    });
    const server = makeWorkspace({
      qsos: [q1, mkQso({ id: 'q-server', logbookId: MAIN_LOGBOOK.id, call: 'BG5SERVER' })],
      preferences: { theme: 'light' },
      updatedAt: '2026-12-26T02:00:00.000Z',
    });

    const merged = mergeWorkspaceDataForSync(base, local, server);
    expect(merged.qsos.map((q) => q.id).sort()).toEqual(['q-local', 'q-server', 'q1']);
    expect(merged.profile.grid).toBe('OM95'); // only local changed this field
    expect(merged.preferences.theme).toBe('light'); // only the server changed this field
    expect(merged.cloud?.apiKey).toBe('local-secret');
  });

  it('propagates a deletion when the other side did not modify the record', () => {
    const q1 = mkQso({ id: 'q1', logbookId: MAIN_LOGBOOK.id });
    const q2 = mkQso({ id: 'q2', logbookId: MAIN_LOGBOOK.id });
    const base = makeWorkspace({ qsos: [q1, q2] });
    const local = makeWorkspace({ qsos: [q1] });
    const server = makeWorkspace({ qsos: [q1, q2] });
    const merged = mergeWorkspaceDataForSync(base, local, server);
    expect(merged.qsos.map((q) => q.id)).toEqual(['q1']);
  });

  it('keeps a modified QSO when the other side deleted it', () => {
    const q1 = mkQso({ id: 'q1', logbookId: MAIN_LOGBOOK.id });
    const base = makeWorkspace({ qsos: [q1] });
    const local = makeWorkspace({ qsos: [{ ...q1, notes: 'edited locally', updatedAt: '2026-12-26T01:00:00.000Z' }] });
    const server = makeWorkspace({ qsos: [] });
    const merged = mergeWorkspaceDataForSync(base, local, server);
    expect(merged.qsos).toHaveLength(1);
    expect(merged.qsos[0].notes).toBe('edited locally');
  });

  it('uses the newer updatedAt for concurrent edits of the same QSO', () => {
    const q1 = mkQso({ id: 'q1', logbookId: MAIN_LOGBOOK.id, updatedAt: '2026-12-26T00:00:00.000Z' });
    const base = makeWorkspace({ qsos: [q1] });
    const local = makeWorkspace({ qsos: [{ ...q1, notes: 'local', updatedAt: '2026-12-26T01:00:00.000Z' }] });
    const server = makeWorkspace({ qsos: [{ ...q1, notes: 'server', updatedAt: '2026-12-26T02:00:00.000Z' }] });
    const merged = mergeWorkspaceDataForSync(base, local, server);
    expect(merged.qsos[0].notes).toBe('server');
  });

  it('reassigns QSOs when their logbook disappears during a merge', () => {
    const second = { id: 'lb2', name: '第二日志', description: '', createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z' };
    const q1 = mkQso({ id: 'q1', logbookId: 'lb2' });
    const base = makeWorkspace({ logbooks: [MAIN_LOGBOOK, second], qsos: [q1] });
    const local = makeWorkspace({
      logbooks: [MAIN_LOGBOOK, second],
      qsos: [{ ...q1, notes: 'edited locally', updatedAt: '2026-12-26T01:00:00.000Z' }],
    });
    const server = makeWorkspace({ logbooks: [MAIN_LOGBOOK], qsos: [q1] });
    const merged = mergeWorkspaceDataForSync(base, local, server);
    expect(merged.qsos[0].logbookId).toBe(MAIN_LOGBOOK.id);
    expect(merged.qsos[0].notes).toBe('edited locally');
  });

  it('compares server-visible content while ignoring timestamps and the local Cloud config', () => {
    const first = makeWorkspace({ updatedAt: '2026-12-26T00:00:00.000Z' });
    const second = makeWorkspace({
      cloud: { kind: 'cloudlog', baseUrl: 'https://x', apiKey: 'secret', stationProfileId: '1' },
      updatedAt: '2026-12-27T00:00:00.000Z',
    });
    expect(workspaceSyncContentEquals(first, second)).toBe(true);
    expect(workspaceSyncContentEquals(first, { ...second, preferences: { theme: 'light' } })).toBe(false);
  });
});
