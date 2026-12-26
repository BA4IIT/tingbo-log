import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  compareQsoChronological, exportBackupJson, exportCsv, exportAdifRecord, formatUtcForDisplay, isoNow, mergeWorkspaceData, parseBackupJson,
  type CloudConfig, type CloudSyncRecord, type WorkspaceData,
} from '@tingbo/core';
import {
  AlertTriangle, CheckCircle2, Clock, Cloud, DatabaseBackup, Download, FileText, HardDrive, Play, RefreshCw, Save, Settings2, Upload, X,
} from 'lucide-react';
import { useAuth, useWorkspace } from '../state';
import { errorText } from '../api';
import { EmptyState, Modal, ProgressBar, Toggle, notify, formatLocalTime } from '../ui';
import { downloadFilename, saveFile } from '../platform';

interface CloudIntegration {
  provider: 'cloud'; configured: boolean; status: string;
  fields: { kind?: string; baseUrl?: string; stationProfileId?: string; apiPath?: string };
  has: { apiKey?: boolean };
  lastSyncAt: string | null; lastError: string | null; updatedAt: string | null;
}

interface BackupPreview { fileName: string; data: WorkspaceData; qsoCount: number; logbookCount: number; exportedAt?: string; }

const EMPTY_INTEGRATION: CloudIntegration = {
  provider: 'cloud', configured: false, status: 'unconfigured', fields: {}, has: {}, lastSyncAt: null, lastError: null, updatedAt: null,
};

export function CloudPage() {
  const { api } = useAuth();
  const { data, update, replaceData, setPreference } = useWorkspace();
  const [integration, setIntegration] = useState<CloudIntegration>(EMPTY_INTEGRATION);
  const [loadingIntegration, setLoadingIntegration] = useState(true);
  const [integrationError, setIntegrationError] = useState('');
  const [form, setForm] = useState({ kind: 'wavelog', baseUrl: '', apiKey: '', stationProfileId: '', apiPath: '' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [backupError, setBackupError] = useState('');
  const [backupMode, setBackupMode] = useState<'merge' | 'replace'>('merge');
  const [restoring, setRestoring] = useState(false);

  const qsos = data.qsos;
  const syncRecords = data.cloudSync || {};
  const syncedCount = qsos.filter((q) => syncRecords[q.id]?.status === 'synced').length;
  const failedCount = qsos.filter((q) => syncRecords[q.id]?.status === 'failed').length;
  const pendingCount = qsos.length - syncedCount - failedCount;
  const unsynced = useMemo(() => [...qsos].filter((q) => syncRecords[q.id]?.status !== 'synced').sort(compareQsoChronological), [qsos, syncRecords]);
  const autoSyncOn = Boolean(data.preferences?.autoSyncCloud);
  const canSync = integration.configured;

  const applyIntegration = (next: CloudIntegration | undefined | null) => {
    if (!next) return;
    setIntegration(next);
    setForm((prev) => ({
      kind: next.fields.kind || prev.kind, baseUrl: next.fields.baseUrl || '', stationProfileId: next.fields.stationProfileId || '',
      apiKey: '', apiPath: next.fields.apiPath || '',
    }));
  };

  const loadIntegration = useCallback(async () => {
    if (!api) return;
    setIntegrationError('');
    try {
      const res = await api.get<{ integration: CloudIntegration }>('/api/integrations/cloud', 20000);
      applyIntegration(res.integration);
    } catch (err) {
      setIntegrationError(errorText(err));
    } finally {
      setLoadingIntegration(false);
    }
  }, [api]);

  useEffect(() => { void loadIntegration(); }, [loadIntegration]);

  // Keep the local form populated once the initial integration arrives.
  useEffect(() => {
    if (!loadingIntegration && integration.configured && !form.baseUrl) {
      setForm({ kind: integration.fields.kind || 'wavelog', baseUrl: integration.fields.baseUrl || '', apiKey: '', stationProfileId: integration.fields.stationProfileId || '', apiPath: integration.fields.apiPath || '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingIntegration, integration.configured]);

  const saveCloud = useCallback(async () => {
    if (!api) return;
    setFormError('');
    if (!/^https?:\/\//i.test(form.baseUrl.trim())) { setFormError('实例地址必须以 http:// 或 https:// 开头'); return; }
    if (!form.stationProfileId.trim()) { setFormError('请填写 Station Profile ID（实例中站点配置的数字 ID）'); return; }
    if (!form.apiKey && !integration.has.apiKey) { setFormError('请填写 API Key（需要读写权限）'); return; }
    setSaving(true);
    try {
      const res = await api.put<any>('/api/integrations/cloud', {
        kind: form.kind, baseUrl: form.baseUrl.trim(), apiKey: form.apiKey.trim(), stationProfileId: form.stationProfileId.trim(), apiPath: form.apiPath.trim(),
      }, 30000);
      applyIntegration(res.integration);
      notify('云端同步配置已保存', 'ok');
    } catch (err) { setFormError(errorText(err)); }
    finally { setSaving(false); }
  }, [api, form, integration.has.apiKey]);

  const testCloud = async () => {
    if (!api) return;
    setTesting(true);
    try {
      const res = await api.post<any>('/api/integrations/cloud/test', {}, 30000);
      applyIntegration(res.integration);
      notify(res.message || (res.ok ? '连接正常' : '测试失败'), res.ok ? 'ok' : 'err');
    } catch (err) { notify(errorText(err), 'err'); }
    finally { setTesting(false); }
  };

  const syncCloud = async () => {
    if (!api) return;
    const targets = data.qsos.filter((q) => data.cloudSync?.[q.id]?.status !== 'synced');
    if (targets.length === 0) { notify('所有 QSO 都已同步到云端', 'info'); return; }
    setSyncing(true);
    let totalOk = 0;
    let totalFail = 0;
    const chunkSize = 25;
    try {
      for (let start = 0; start < targets.length; start += chunkSize) {
        const chunk = targets.slice(start, start + chunkSize);
        const records = chunk.map((q) => exportAdifRecord(q, { includeHeader: false }));
        try {
          const res = await api.post<any>('/api/integrations/cloud/upload', { records }, 120_000);
          applyIntegration(res.integration);
          const now = isoNow();
          const items: Array<{ ok: boolean; message: string }> = Array.isArray(res.items) ? res.items : [];
          const cloudSync: Record<string, CloudSyncRecord> = {};
          let batchOk = 0;
          let batchFail = 0;
          chunk.forEach((q, idx) => {
            const item = items[idx];
            if (item) {
              if (item.ok) { batchOk++; cloudSync[q.id] = { status: 'synced', updatedAt: now, message: item.message || '已同步' }; }
              else { batchFail++; cloudSync[q.id] = { status: 'failed', updatedAt: now, message: item.message || '同步失败' }; }
            } else if (res.ok) {
              batchOk++; cloudSync[q.id] = { status: 'synced', updatedAt: now, message: res.message || '已同步' };
            } else {
              batchFail++; cloudSync[q.id] = { status: 'failed', updatedAt: now, message: res.message || '同步失败' };
            }
          });
          totalOk += batchOk;
          totalFail += batchFail;
          update((prev) => ({ ...prev, cloudSync: { ...(prev.cloudSync || {}), ...cloudSync }, updatedAt: now }));
        } catch (err) {
          const message = errorText(err);
          totalFail += chunk.length;
          const now = isoNow();
          update((prev) => {
            const cloudSync: Record<string, CloudSyncRecord> = { ...(prev.cloudSync || {}) };
            for (const q of chunk) cloudSync[q.id] = { status: 'failed', updatedAt: now, message };
            return { ...prev, cloudSync, updatedAt: now };
          });
        }
      }
      if (totalOk > 0 || totalFail === 0) notify(`云端同步完成：成功 ${totalOk} 条${totalFail ? `，失败 ${totalFail} 条（悬停或查看列表了解原因）` : ''}`, totalFail ? 'info' : 'ok');
      else notify(`云端同步失败：${totalFail} 条未能写入，请检查配置后重试`, 'err');
    } finally {
      setSyncing(false);
    }
  };

  const exportJson = async () => {
    const doc = exportBackupJson(data);
    const res = await saveFile(downloadFilename('TingboLog-backup', 'json'), doc, 'application/json;charset=utf-8');
    if (!res.canceled) notify(res.ok ? `已导出 JSON 备份（不包含云端 API Key）${res.path ? `：${res.path}` : ''}` : (res.message || '导出失败'), res.ok ? 'ok' : 'err');
  };

  const exportCsvFile = async () => {
    if (qsos.length === 0) { notify('没有可导出的 QSO', 'err'); return; }
    const doc = exportCsv(qsos, data.logbooks);
    const res = await saveFile(downloadFilename('TingboLog-all', 'csv'), doc, 'text/csv;charset=utf-8');
    if (!res.canceled) notify(res.ok ? `已导出 ${qsos.length} 条 QSO 为 CSV${res.path ? `：${res.path}` : ''}` : (res.message || '导出失败'), res.ok ? 'ok' : 'err');
  };

  const handleBackupFile = async (file: File | null) => {
    setBackupError('');
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      let exportedAt: string | undefined;
      try { exportedAt = JSON.parse(text)?.exportedAt; } catch { /* ignore */ }
      setBackupPreview({ fileName: file.name, data: parsed, qsoCount: parsed.qsos.length, logbookCount: parsed.logbooks.length, exportedAt });
      setBackupMode('merge');
    } catch (err: any) {
      setBackupError(err?.message || '无法解析备份文件');
      setBackupPreview(null);
    }
  };

  const confirmRestore = () => {
    if (!backupPreview) return;
    setRestoring(true);
    try {
      if (backupMode === 'replace') {
        replaceData({ ...backupPreview.data, cloud: undefined, cloudSync: undefined });
        notify(`已用备份替换本地数据：${backupPreview.qsoCount} 条 QSO、${backupPreview.logbookCount} 个日志簿；云端同步状态已重置，请重新配置`, 'ok');
      } else {
        const merged = mergeWorkspaceData(data, backupPreview.data);
        replaceData(merged);
        notify(`备份已合并：当前共有 ${merged.qsos.length} 条 QSO`, 'ok');
      }
      setBackupPreview(null);
      setBackupError('');
    } catch (err: any) {
      setBackupError(err?.message || '恢复失败');
    } finally {
      setRestoring(false);
    }
  };

  const recentFailed = unsynced.filter((q) => syncRecords[q.id]?.status === 'failed').slice(0, 8);

  return (
    <>
      <div className="topbar">
        <div><h1>云端与备份</h1><p>本地备份、CSV / JSON 导出，以及与自建 Wavelog / Cloudlog 实例的安全同步。日志默认保存在本设备。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void loadIntegration()}><RefreshCw size={14} />刷新云端状态</button></div>
      </div>

      <div className="cloud-grid">
        <div className="card backup-card">
          <div className="card-title"><h3><HardDrive size={16} />本地数据与备份</h3><span className="hint">数据保存在本设备，按账户隔离</span></div>
          <div className="backup-stats">
            <div><strong>{qsos.length}</strong><span>QSO</span></div>
            <div><strong>{data.logbooks.length}</strong><span>日志簿</span></div>
            <div><strong>{qsos.filter((q) => Object.keys(q.extra || {}).length > 0).length}</strong><span>含附加字段</span></div>
            <div><strong>{formatLocalTime(data.updatedAt)}</strong><span>最近保存</span></div>
          </div>
          <div className="backup-actions">
            <button className="btn" onClick={() => void exportJson()}><DatabaseBackup size={15} />导出 JSON 备份</button>
            <button className="btn" onClick={() => void exportCsvFile()}><FileText size={15} />导出 CSV（全部 QSO）</button>
            <label className="btn file-btn"><Upload size={15} />导入 JSON 备份<input type="file" accept=".json,application/json" onChange={(e) => { void handleBackupFile(e.target.files?.[0] || null); e.currentTarget.value = ''; }} /></label>
          </div>
          {backupError && <div className="form-error" style={{ marginTop: 12 }}>{backupError}</div>}
          <div className="form-hint-box">
            JSON 备份包含站台设置、日志簿、全部 QSO（含 ADIF 附加字段、QSL 状态）、奖项申请标记和同步偏好；出于安全考虑，<strong>不包含</strong>云端或平台 API Key / 密码。需要完整的跨平台迁移时，请同时保留 <span className="mono">.adi</span> 与 JSON 备份。CSV 适合表格分析，不用于重新导入或平台上传。
          </div>
        </div>

        <div className="card cloud-sync-card">
          <div className="card-title"><h3><Cloud size={16} />Wavelog / Cloudlog 同步</h3><span className={`pill ${integration.status === 'ok' ? 'green' : integration.status === 'error' ? 'red' : integration.configured ? 'amber' : 'neutral'}`}>{integration.configured ? (integration.status === 'ok' ? '连接正常' : integration.status === 'error' ? '需要检查' : '已配置 · 待验证') : '未配置'}</span></div>
          {loadingIntegration ? <div className="loading-line"><span className="spinner" />读取配置…</div> : (
            <>
              {integrationError && <div className="form-error">{integrationError}</div>}
              <div className="form-grid cols-2">
                <div className="field"><label htmlFor="cloud-kind">实例类型</label><select id="cloud-kind" className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="wavelog">Wavelog</option><option value="cloudlog">Cloudlog</option></select></div>
                <div className="field"><label htmlFor="cloud-profile">Station Profile ID <span className="field-extra">必填</span></label><input id="cloud-profile" className="input" placeholder="例如 1" inputMode="numeric" value={form.stationProfileId} onChange={(e) => setForm({ ...form, stationProfileId: e.target.value })} /></div>
              </div>
              <div className="field"><label htmlFor="cloud-url">实例地址</label><input id="cloud-url" className="input" placeholder="https://log.example.com" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></div>
              <div className="field"><label htmlFor="cloud-key">API Key（读写权限） {integration.has.apiKey && <span className="field-extra">已保存，留空则保持不变</span>}</label><input id="cloud-key" className="input" autoComplete="off" type="password" placeholder={integration.has.apiKey ? '••••••••（留空保持不变）' : '在实例的账户设置 → API 中生成（需 read+write）'} value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} /></div>
              <div className="field"><label htmlFor="cloud-path">API 路径 <span className="field-extra">可留空，默认 /index.php/api/qso</span></label><input id="cloud-path" className="input mono" placeholder="/index.php/api/qso" value={form.apiPath} onChange={(e) => setForm({ ...form, apiPath: e.target.value })} /></div>
              {formError && <div className="form-error">{formError}</div>}
              <div className="btn-row">
                <button className="btn primary" disabled={saving} onClick={() => void saveCloud()}><Save size={14} />{saving ? '保存中…' : '保存配置'}</button>
                {integration.configured && <button className="btn" disabled={testing} onClick={() => void testCloud()}>{testing ? '测试中…' : '测试连接'}</button>}
              </div>
              {integration.configured && (
                <div className="cloud-status-line">
                  <span><strong>状态：</strong>{integration.lastSyncAt ? `上次同步 ${formatLocalTime(integration.lastSyncAt)}` : '尚未同步'}</span>
                  {integration.lastError && <span className="error-text"><AlertTriangle size={13} />{integration.lastError}</span>}
                </div>
              )}
              <div className="cloud-sync-action">
                <div className="cloud-sync-top">
                  <div><strong>同步状态</strong><span className="faint small"> 已同步 {syncedCount} · 失败 {failedCount} · 未同步 {pendingCount} / 共 {qsos.length} 条</span></div>
                  <button className="btn primary" disabled={!canSync || syncing || unsynced.length === 0} onClick={() => void syncCloud()}><Play size={14} />{syncing ? '正在同步…' : `一键同步（${unsynced.length} 条）`}</button>
                </div>
                <ProgressBar max={Math.max(1, qsos.length)} segments={[{ value: syncedCount, className: 'teal' }, { value: failedCount, className: 'amber' }, { value: pendingCount, className: 'pending' }]} />
                <div className="cloud-sync-legend"><span><i className="legend-dot teal" />已同步</span><span><i className="legend-dot amber" />失败</span><span><i className="legend-dot pending" />未同步</span></div>
                <div className="cloud-auto">
                  <Toggle checked={autoSyncOn} disabled={!integration.configured} onChange={(next) => { setPreference('autoSyncCloud', next); notify(next ? '已开启：保存新 QSO 后自动同步到云端' : '已关闭自动同步', 'info'); }} label="保存新 QSO 后自动同步" hint="通过服务端安全转发到实例；失败记录可在上方一键重试" />
                </div>
                {recentFailed.length > 0 && (
                  <div className="failed-list">
                    <div className="faint small" style={{ marginBottom: 6 }}>最近失败的记录（点击“一键同步”会重试）：</div>
                    {recentFailed.map((q) => (
                      <div className="failed-row" key={q.id}><span className="mono">{q.call}</span><span className="faint small">{formatUtcForDisplay(q.qsoDate, q.timeOn).replace(' UTC', '')}</span><span className="error-text">{syncRecords[q.id]?.message || '同步失败'}</span></div>
                    ))}
                  </div>
                )}
              </div>
              <div className="form-hint-box">
                凭据只保存到你的听波日志服务端（AES-256-GCM 加密），客户端不保存 API Key。同步使用实例的 <span className="mono">api/qso</span> 接口，一次最多 25 条；如需批量拉取确认，可在 Wavelog 实例中查看。Cloudlog / Wavelog 需要开启 API 并为该账户启用 Station Profile。{canSync ? '' : ' 请先保存云端配置再同步。'}
              </div>
            </>
          )}
        </div>
      </div>

      {backupPreview && (
        <Modal title="恢复 JSON 备份" subtitle={backupPreview.fileName} size="md" onClose={() => { if (!restoring) setBackupPreview(null); }}
          footer={<><button className="btn ghost" disabled={restoring} onClick={() => setBackupPreview(null)}>取消</button><button className={`btn ${backupMode === 'replace' ? 'danger' : 'primary'}`} disabled={restoring} onClick={confirmRestore}>{restoring ? '处理中…' : backupMode === 'replace' ? '确认覆盖并恢复' : '合并到现有数据'}</button></>}
        >
          <div className="import-summary">
            <div className="stat-mini"><span className="stat-mini-value">{backupPreview.qsoCount}</span><span>备份中的 QSO</span></div>
            <div className="stat-mini"><span className="stat-mini-value">{backupPreview.logbookCount}</span><span>日志簿</span></div>
            <div className="stat-mini"><span className="stat-mini-value">{Object.keys(backupPreview.data.awardApplications || {}).length}</span><span>奖项申请标记组</span></div>
            <div className="stat-mini"><span className="stat-mini-value">{backupPreview.data.cloud ? '有' : '无'}</span><span>云端同步配置（不含 Key）</span></div>
          </div>
          <div className="radio-cards">
            <label className={`radio-card ${backupMode === 'merge' ? 'active' : ''}`}><input type="radio" name="backup-mode" checked={backupMode === 'merge'} onChange={() => setBackupMode('merge')} /><strong>合并（推荐）</strong><small>保留现有日志簿和全部 QSO；只加入备份中缺少的日志簿与不重复的 QSO（按呼号、日期、UTC 分钟、波段、模式判断）。奖项申请标记取并集。</small></label>
            <label className={`radio-card ${backupMode === 'replace' ? 'active' : ''}`}><input type="radio" name="backup-mode" checked={backupMode === 'replace'} onChange={() => setBackupMode('replace')} /><strong>覆盖当前本地数据</strong><small>用备份完整替换站台设置、日志簿、QSO 与偏好。当前数据会被覆盖，建议先导出当前备份。导入后会清除与当前云端同步的关联状态。</small></label>
          </div>
          {backupMode === 'replace' && <div className="warn-box"><AlertTriangle size={15} /><span>覆盖操作不可撤销。确认前请确保已经导出当前数据的 JSON 备份。</span></div>}
        </Modal>
      )}
    </>
  );
}
