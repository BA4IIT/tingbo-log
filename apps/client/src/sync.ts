import { useCallback, useRef } from 'react';
import {
  exportAdif, exportAdifRecord, isoNow, utcDate, type Qso, type QslProvider,
} from '@tingbo/core';
import { errorText } from './api';
import { useAuth, useWorkspace } from './state';
import { notify } from './ui';

type AutoProvider = 'eqsl' | 'qrz' | 'clublog' | 'cloud';

interface AutoTask {
  provider: AutoProvider;
  confirmationProvider?: Exclude<QslProvider, 'paper' | 'lotw'>;
  label: string;
  path: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}

/**
 * Auto-upload a freshly saved QSO to providers that the operator enabled in the
 * QSL / cloud pages.  LoTW is intentionally excluded (it requires TQSL signing).
 */
export function useAutoUpload() {
  const { api } = useAuth();
  const { data, update } = useWorkspace();
  const apiRef = useRef(api);
  apiRef.current = api;
  const prefsRef = useRef(data.preferences || {});
  prefsRef.current = data.preferences || {};

  return useCallback(async (qso: Qso) => {
    const client = apiRef.current;
    if (!client) return;
    // Read the latest known preferences at call time.
    const prefs = prefsRef.current;
    const tasks: AutoTask[] = [];
    if (prefs.autoSyncEqsl) {
      tasks.push({ provider: 'eqsl', confirmationProvider: 'eqsl', label: 'eQSL', path: '/api/integrations/eqsl/upload', body: { adif: exportAdif([qso], { includeHeader: true }) }, timeoutMs: 60_000 });
    }
    if (prefs.autoSyncQrz) {
      tasks.push({ provider: 'qrz', confirmationProvider: 'qrz', label: 'QRZ Logbook', path: '/api/integrations/qrz/upload', body: { records: [exportAdifRecord(qso, { includeHeader: false })] }, timeoutMs: 60_000 });
    }
    if (prefs.autoSyncClublog) {
      tasks.push({ provider: 'clublog', confirmationProvider: 'clublog', label: 'Club Log', path: '/api/integrations/clublog/upload', body: { adif: exportAdif([qso], { includeHeader: true }) }, timeoutMs: 120_000 });
    }
    if (prefs.autoSyncCloud) {
      tasks.push({ provider: 'cloud', label: 'Wavelog / Cloudlog', path: '/api/integrations/cloud/upload', body: { records: [exportAdifRecord(qso, { includeHeader: false })] }, timeoutMs: 60_000 });
    }
    for (const task of tasks) {
      try {
        const result = await client.post<any>(task.path, task.body, task.timeoutMs);
        const ok = Boolean(result?.ok);
        if (ok) {
          if (task.confirmationProvider) {
            const source = task.confirmationProvider;
            update((prev) => ({
              ...prev,
              qsos: prev.qsos.map((q) => {
                if (q.id !== qso.id) return q;
                if (q.confirmations?.[source]?.status === 'confirmed') return q;
                return {
                  ...q,
                  confirmations: { ...(q.confirmations || {}), [source]: { status: 'sent', date: utcDate(), source: 'sync' } },
                  updatedAt: isoNow(),
                };
              }),
              updatedAt: isoNow(),
            }));
          } else if (task.provider === 'cloud') {
            update((prev) => ({
              ...prev,
              cloudSync: { ...(prev.cloudSync || {}), [qso.id]: { status: 'synced', updatedAt: isoNow(), message: result?.message || '已同步' } },
              updatedAt: isoNow(),
            }));
          }
          notify(`${task.label} 已自动上传`, 'ok');
        } else {
          if (task.provider === 'cloud') {
            update((prev) => ({
              ...prev,
              cloudSync: { ...(prev.cloudSync || {}), [qso.id]: { status: 'failed', updatedAt: isoNow(), message: result?.message || '同步失败' } },
              updatedAt: isoNow(),
            }));
          }
          notify(`${task.label} 自动上传失败：${result?.message || '未知错误'}`, 'err');
        }
      } catch (err) {
        if (task.provider === 'cloud') {
          update((prev) => ({
            ...prev,
            cloudSync: { ...(prev.cloudSync || {}), [qso.id]: { status: 'failed', updatedAt: isoNow(), message: errorText(err) } },
            updatedAt: isoNow(),
          }));
        }
        notify(`${task.label} 自动上传失败：${errorText(err)}`, 'err');
      }
    }
  }, [update]);
}
