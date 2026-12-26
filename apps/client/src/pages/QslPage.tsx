import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  QSL_PROVIDERS, QSL_STATUS_LABELS, applyProviderConfirmations, compareQsoChronological, exportAdif, exportAdifRecord, formatUtcForDisplay,
  isConfirmedAny, isoNow, utcDate, type Qso, type QslProvider, type QslStatus, type QslStatusValue,
} from '@tingbo/core';
import {
  AlertTriangle, Check, CheckCircle2, Clock, CloudUpload, Download, ExternalLink, FileText, Link2, RefreshCw, Save, Settings2, ShieldCheck, Upload, X,
} from 'lucide-react';
import { useAuth, useWorkspace } from '../state';
import { ApiError, errorText } from '../api';
import { Modal, ConfirmModal, EmptyState, Spinner, Toggle, notify, formatLocalTime } from '../ui';
import { downloadFilename, isDesktopApp, saveFile } from '../platform';

type IntegrationProvider = 'lotw' | 'eqsl' | 'qrz' | 'clublog';
type IntegrationStatus = 'unconfigured' | 'configured' | 'ok' | 'error';

interface Integration {
  provider: IntegrationProvider | 'cloud';
  configured: boolean;
  status: IntegrationStatus | string;
  fields: { username?: string; callsign?: string };
  has: { password?: boolean; apiKey?: boolean; apiToken?: boolean };
  lastSyncAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

const PROVIDER_CARDS: Array<{
  id: IntegrationProvider; name: string; short: string; color: string; blurb: string;
  features: string[];
}> = [
  { id: 'lotw', name: 'ARRL LoTW', short: 'LoTW', color: '#53c7f0', blurb: 'Logbook of The World：自动下载已确认的 QSO 并写回确认状态。上传需使用呼号证书经 TQSL 签名；桌面端可调用本机 TQSL 一键签名上传。', features: ['自动拉取确认', '桌面端 TQSL 一键上传', '.tq8 签名机制'] },
  { id: 'eqsl', name: 'eQSL.cc', short: 'eQSL', color: '#7dd3a8', blurb: '通过 eQSL ADIF 实时接口上传未确认日志，并下载 InBox 中已收到的电子 QSL 卡片。', features: ['上传 ADIF', '下载 InBox 确认', '支持自动上传'] },
  { id: 'qrz', name: 'QRZ Logbook', short: 'QRZ', color: '#e07a5f', blurb: '通过 QRZ Logbook API Key 写入日志并拉取已确认记录。QRZ Logbook API 需要有效的 QRZ 订阅；INSERT 每次仅支持一条。', features: ['单条写入（自动分批）', '拉取已确认记录', '支持自动上传'] },
  { id: 'clublog', name: 'Club Log', short: 'Club Log', color: '#9b8cff', blurb: '使用 Club Log REST API v1 个人令牌（cl_ 开头）上传 ADIF、读取日志匹配（Log Matches）。请遵守每分钟/每日调用限额。', features: ['上传 ADIF 并查询结果', '拉取日志匹配', '支持自动上传'] },
];

const STATUS_LABELS: Record<string, string> = { unconfigured: '未配置', configured: '已配置 · 待验证', ok: '连接正常', error: '需要检查' };
const AUTO_PREF_KEY: Record<IntegrationProvider, 'autoSyncQzr' | 'autoSyncEqsl' | 'autoSyncClublog' | 'autoSyncQzr'> = {
  lotw: 'autoSyncQzr', eqsl: 'autoSyncEqsl', qrz: 'autoSyncQzr', clublog: 'autoSyncClublog',
} as any;

const AUTO_PREF: Partial<Record<IntegrationProvider, 'autoSyncEqsl' | 'autoSyncQrz' | 'autoSyncClublog'>> = {
  eqsl: 'autoSyncEqsl', qrz: 'autoSyncQrz', clublog: 'autoSyncClublog',
};

interface QslDraftRow { status: QslStatusValue; date: string }

export function QslPage() {
  const { api } = useAuth();
  const { data, update, setPreference } = useWorkspace();
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [integrationsLoading, setIntegrationsLoading] = useState(true);
  const [integrationsError, setIntegrationsError] = useState('');
  const [syncBusy, setSyncBusy] = useState<string | null>(null);
  const [testBusy, setTestBusy] = useState<string | null>(null);

  const [configProvider, setConfigProvider] = useState<IntegrationProvider | null>(null);
  const [configForm, setConfigForm] = useState({ username: '', password: '', apiKey: '', apiToken: '', callsign: '' });
  const [configError, setConfigError] = useState('');
  const [configSaving, setConfigSaving] = useState(false);

  const [editQsoId, setEditQsoId] = useState<string | null>(null);
  const [qslDraft, setQslDraft] = useState<Record<string, QslDraftRow>>({});

  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | QslProvider>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'confirmed' | 'unconfirmed' | 'sent'>('all');
  const [visibleCount, setVisibleCount] = useState(40);

  const [tqslOpen, setTqslOpen] = useState(false);
  const [tqslForm, setTqslForm] = useState({ stationLocation: '', password: '', tqslPath: '' });
  const [tqslBusy, setTqslBusy] = useState(false);
  const [tqslError, setTqslError] = useState('');

  const qsos = data.qsos;
  const sortedQsos = useMemo(() => [...qsos].sort(compareQsoChronological), [qsos]);
  const editQso = editQsoId ? qsos.find((q) => q.id === editQsoId) || null : null;
  const canTqsl = isDesktopApp() && typeof window.tingboDesktop?.runTqslUpload === 'function';

  const loadIntegrations = useCallback(async (silent = false) => {
    if (!api) return;
    if (!silent) setIntegrationsLoading(true);
    setIntegrationsError('');
    try {
      const res = await api.get<{ integrations: Integration[] }>('/api/integrations', 20000);
      setIntegrations((res.integrations || []).filter((i) => i.provider !== 'cloud'));
    } catch (err) {
      if (!silent) setIntegrationsError(errorText(err));
    } finally {
      if (!silent) setIntegrationsLoading(false);
    }
  }, [api]);

  useEffect(() => { void loadIntegrations(); }, [loadIntegrations]);

  const applyIntegration = (updated: Integration | undefined | null) => {
    if (!updated) return;
    setIntegrations((prev) => prev.map((i) => (i.provider === updated.provider ? updated : i)));
  };

  const providerPending = useCallback((provider: IntegrationProvider): Qso[] => {
    return qsos.filter((q) => {
      const st = q.confirmations?.[provider]?.status;
      return st !== 'confirmed' && st !== 'sent';
    });
  }, [qsos]);

  const markSent = useCallback((ids: Set<string>, provider: IntegrationProvider) => {
    update((prev) => ({
      ...prev,
      qsos: prev.qsos.map((q) => {
        if (!ids.has(q.id)) return q;
        if (q.confirmations?.[provider]?.status === 'confirmed') return q;
        return { ...q, confirmations: { ...(q.confirmations || {}), [provider]: { status: 'sent', date: utcDate(), source: 'sync' } }, updatedAt: isoNow() };
      }),
      updatedAt: isoNow(),
    }));
  }, [update]);

  const uploadPending = useCallback(async (provider: IntegrationProvider): Promise<{ ok: boolean; message: string; uploaded: number }> => {
    if (!api) return { ok: false, message: '尚未登录', uploaded: 0 };
    if (provider === 'lotw') return { ok: false, message: 'LoTW 上传需经 ARRL TQSL 签名，请使用卡片中的“TQSL 签名上传”或导出 ADIF 后在 TQSL 中签名上传。', uploaded: 0 };
    const pending = providerPending(provider);
    if (pending.length === 0) return { ok: true, message: '没有待上传的记录', uploaded: 0 };
    if (provider === 'qrz') {
      const successIds = new Set<string>();
      const messages: string[] = [];
      const chunkSize = 25;
      for (let start = 0; start < pending.length; start += chunkSize) {
        const chunk = pending.slice(start, start + chunkSize);
        const records = chunk.map((q) => exportAdifRecord(q, { includeHeader: false }));
        const res = await api.post<any>('/api/integrations/qrz/upload', { records }, 120_000);
        applyIntegration(res.integration);
        if (Array.isArray(res.items)) res.items.forEach((it: any, idx: number) => { if (it.ok) successIds.add(chunk[idx].id); });
        messages.push(res.message || '');
        if (!res.ok && (!Array.isArray(res.items) || res.items.every((it: any) => !it.ok))) break;
      }
      if (successIds.size > 0) markSent(successIds, 'qrz');
      return {
        ok: successIds.size > 0,
        uploaded: successIds.size,
        message: successIds.size > 0 ? `QRZ 上传成功 ${successIds.size}/${pending.length} 条：${messages.filter(Boolean).join('；')}` : (messages.filter(Boolean).join('；') || 'QRZ 上传失败'),
      };
    }
    const payload = { adif: exportAdif(pending, { includeHeader: true }) };
    const res = await api.post<any>(`/api/integrations/${provider}/upload`, payload, provider === 'clublog' ? 150_000 : 70_000);
    applyIntegration(res.integration);
    if (res.ok) {
      markSent(new Set(pending.map((q) => q.id)), provider);
      return { ok: true, uploaded: pending.length, message: res.message || '上传成功' };
    }
    return { ok: false, uploaded: 0, message: res.message || '上传失败' };
  }, [api, providerPending, markSent]);

  const fetchConfirmations = useCallback(async (provider: IntegrationProvider): Promise<{ ok: boolean; message: string; matched: number }> => {
    if (!api) return { ok: false, message: '尚未登录', matched: 0 };
    const integ = integrations.find((i) => i.provider === provider);
    const since = integ?.lastSyncAt ? new Date(new Date(integ.lastSyncAt).getTime() - 2 * 24 * 3600 * 1000).toISOString() : undefined;
    const res = await api.post<any>(`/api/integrations/${provider}/fetch`, since ? { since } : {}, 150_000);
    applyIntegration(res.integration);
    if (!res.ok) return { ok: false, message: res.message || '获取确认失败', matched: 0 };
    const confirmations = Array.isArray(res.confirmations) ? res.confirmations : [];
    const preview = applyProviderConfirmations(qsos, confirmations, provider);
    if (confirmations.length > 0) {
      update((prev) => ({
        ...prev,
        qsos: applyProviderConfirmations(prev.qsos, confirmations, provider).qsos,
        updatedAt: isoNow(),
      }));
    }
    return {
      ok: true, matched: preview.matched,
      message: `${res.message || '获取确认完成'}${preview.matched ? `，匹配本地 QSO ${preview.matched} 条` : ''}${preview.alreadyConfirmed ? `（${preview.alreadyConfirmed} 条此前已确认）` : ''}`,
    };
  }, [api, integrations, qsos, update]);

  const syncProvider = async (provider: IntegrationProvider) => {
    setSyncBusy(provider);
    try {
      const parts: string[] = [];
      let ok = true;
      if (provider !== 'lotw') {
        const upload = await uploadPending(provider);
        if (upload.message) parts.push(upload.message);
        if (!upload.ok) ok = false;
      }
      const fetched = await fetchConfirmations(provider);
      if (fetched.message) parts.push(fetched.message);
      if (!fetched.ok) ok = false;
      notify(parts.join('；') || '同步完成', ok ? 'ok' : 'err');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setSyncBusy(null);
    }
  };

  const testProvider = async (provider: IntegrationProvider) => {
    if (!api) return;
    setTestBusy(provider);
    try {
      const res = await api.post<any>(`/api/integrations/${provider}/test`, {}, 60_000);
      applyIntegration(res.integration);
      notify(`${PROVIDER_CARDS.find((p) => p.id === provider)?.short || provider}：${res.message || (res.ok ? '连接正常' : '测试失败')}`, res.ok ? 'ok' : 'err');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setTestBusy(null);
    }
  };

  const openConfig = (provider: IntegrationProvider) => {
    const integ = integrations.find((i) => i.provider === provider);
    setConfigForm({
      username: integ?.fields.username || '', password: '', apiKey: '', apiToken: '',
      callsign: integ?.fields.callsign || data.profile.callsign || '',
    });
    setConfigError('');
    setConfigProvider(provider);
  };

  const saveConfig = async () => {
    if (!configProvider || !api) return;
    setConfigError('');
    if (!configForm.callsign.trim()) { setConfigError('请填写用于该平台的呼号'); return; }
    if ((configProvider === 'lotw' || configProvider === 'eqsl') && !configForm.username.trim()) { setConfigError('请填写用户名'); return; }
    if (configProvider === 'clublog' && !/^cl_/.test(configForm.apiToken.trim()) && !integrations.find((i) => i.provider === 'clublog')?.has.apiToken) {
      setConfigError('Club Log 令牌应以 cl_ 开头（在 Club Log → Settings → API 创建）');
      return;
    }
    let body: Record<string, unknown> = {};
    if (configProvider === 'lotw' || configProvider === 'eqsl') body = { username: configForm.username.trim(), password: configForm.password, callsign: configForm.callsign.trim().toUpperCase() };
    else if (configProvider === 'qrz') body = { apiKey: configForm.apiKey.trim(), callsign: configForm.callsign.trim().toUpperCase() };
    else if (configProvider === 'clublog') body = { apiToken: configForm.apiToken.trim(), callsign: configForm.callsign.trim().toUpperCase() };
    // Client-side presence checks for secrets when no stored secret exists.
    const existing = integrations.find((i) => i.provider === configProvider);
    if ((configProvider === 'lotw' || configProvider === 'eqsl') && !configForm.password && !existing?.has.password) { setConfigError('请填写密码'); return; }
    if (configProvider === 'qrz' && !configForm.apiKey.trim() && !existing?.has.apiKey) { setConfigError('请填写 QRZ Logbook API Key'); return; }
    if (configProvider === 'clublog' && !configForm.apiToken.trim() && !existing?.has.apiToken) { setConfigError('请填写 Club Log API 令牌'); return; }
    setConfigSaving(true);
    try {
      const res = await api.put<any>(`/api/integrations/${configProvider}`, body, 30000);
      applyIntegration(res.integration);
      notify(`${PROVIDER_CARDS.find((p) => p.id === configProvider)?.name || ''} 配置已保存；建议点击“测试连接”验证`, 'ok');
      setConfigProvider(null);
    } catch (err) {
      setConfigError(errorText(err));
    } finally {
      setConfigSaving(false);
    }
  };

  const deleteConfig = async (provider: IntegrationProvider) => {
    if (!api) return;
    try {
      const res = await api.delete<any>(`/api/integrations/${provider}`, 20000);
      applyIntegration(res.integration);
      notify('平台配置已删除（服务端加密保存的凭据已清除）', 'ok');
    } catch (err) { notify(errorText(err), 'err'); }
  };

  const openQslEdit = (qso: Qso) => {
    const draft: Record<string, QslDraftRow> = {};
    for (const p of QSL_PROVIDERS) {
      const st = qso.confirmations?.[p.id];
      draft[p.id] = { status: st?.status || 'none', date: st?.date || '' };
    }
    setQslDraft(draft);
    setEditQsoId(qso.id);
  };

  const saveQslEdit = () => {
    if (!editQsoId) return;
    update((prev) => ({
      ...prev,
      qsos: prev.qsos.map((q) => {
        if (q.id !== editQsoId) return q;
        const confirmations: Qso['confirmations'] = {};
        for (const p of QSL_PROVIDERS) {
          const row = qslDraft[p.id];
          if (!row || row.status === 'none') continue;
          const previous = q.confirmations?.[p.id];
          const status: QslStatus = {
            status: row.status,
            ...(row.date ? { date: row.date } : row.status === 'confirmed' ? { date: utcDate() } : {}),
            ...(previous?.source ? { source: previous.source } : { source: 'manual' }),
            ...(previous?.note ? { note: previous.note } : {}),
          };
          confirmations[p.id] = status;
        }
        return { ...q, confirmations, updatedAt: isoNow() };
      }),
      updatedAt: isoNow(),
    }));
    notify('QSL 确认状态已更新', 'ok');
    setEditQsoId(null);
  };

  const exportPendingLotw = async () => {
    const pending = providerPending('lotw');
    if (pending.length === 0) { notify('没有待上传的 LoTW 记录', 'info'); return; }
    const doc = exportAdif(pending, { includeHeader: true });
    const res = await saveFile(downloadFilename('TingboLog-LoTW-pending', 'adi'), doc, 'text/plain;charset=utf-8');
    if (!res.canceled) notify(res.ok ? `已导出 ${pending.length} 条待上传 QSO，可在 TQSL 中签名并上传${res.path ? `：${res.path}` : ''}` : (res.message || '导出失败'), res.ok ? 'ok' : 'err');
  };

  const runTqsl = async () => {
    if (!window.tingboDesktop?.runTqslUpload) { setTqslError('当前环境不支持调用本机 TQSL'); return; }
    if (!tqslForm.stationLocation.trim()) { setTqslError('请填写 TQSL 的 Station Location（站点位置）名称'); return; }
    const pending = providerPending('lotw');
    if (pending.length === 0) { setTqslError('没有待上传的 LoTW 记录'); return; }
    setTqslBusy(true); setTqslError('');
    try {
      const adif = exportAdif(pending, { includeHeader: true });
      const res = await window.tingboDesktop.runTqslUpload({ adif, stationLocation: tqslForm.stationLocation.trim(), password: tqslForm.password || undefined, tqslPath: tqslForm.tqslPath.trim() || undefined });
      if (res.ok) {
        markSent(new Set(pending.map((q) => q.id)), 'lotw');
        notify(`${res.message || 'TQSL 上传成功'}（${pending.length} 条已标记为已上传，待 LoTW 处理）`, 'ok');
        setTqslOpen(false);
      } else {
        setTqslError(res.message || 'TQSL 上传失败');
      }
    } catch (err: any) {
      setTqslError(err?.message || 'TQSL 调用失败');
    } finally {
      setTqslBusy(false);
    }
  };

  const confirmedAny = qsos.filter(isConfirmedAny).length;
  const providerCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of QSL_PROVIDERS) map[p.id] = qsos.filter((q) => q.confirmations?.[p.id]?.status === 'confirmed').length;
    return map;
  }, [qsos]);

  const filteredQsos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedQsos.filter((qso) => {
      if (q && ![qso.call, qso.country, qso.grid, qso.state, qso.iota, qso.satellite, qso.qsoDate].filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
      const check = (p: QslProvider) => qso.confirmations?.[p]?.status;
      if (providerFilter !== 'all') {
        const st = check(providerFilter) || 'none';
        if (statusFilter === 'confirmed' && st !== 'confirmed') return false;
        if (statusFilter === 'sent' && st !== 'sent') return false;
        if (statusFilter === 'unconfirmed' && st === 'confirmed') return false;
        if (statusFilter === 'all' && false) return false;
      } else {
        const anyConfirmed = isConfirmedAny(qso);
        const anySent = QSL_PROVIDERS.some((p) => check(p.id) === 'sent');
        if (statusFilter === 'confirmed' && !anyConfirmed) return false;
        if (statusFilter === 'unconfirmed' && anyConfirmed) return false;
        if (statusFilter === 'sent' && !(anySent && !anyConfirmed)) return false;
      }
      return true;
    });
  }, [sortedQsos, search, providerFilter, statusFilter]);

  useEffect(() => { setVisibleCount(40); }, [search, providerFilter, statusFilter]);

  const configIntegration = configProvider ? integrations.find((i) => i.provider === configProvider) : null;

  return (
    <>
      <div className="topbar">
        <div><h1>QSL 确认</h1><p>记录纸质卡片与电子确认状态，配置 LoTW、eQSL、QRZ、Club Log 并拉取确认。所有确认都会实时反映到奖项进度。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void loadIntegrations()}><RefreshCw size={14} />刷新平台状态</button></div>
      </div>

      <div className="qsl-stats">
        <div className="qsl-stat main"><span>已确认 QSO</span><strong>{confirmedAny}<em>/ {qsos.length}</em></strong><small>至少一种确认方式</small></div>
        {QSL_PROVIDERS.map((p) => (
          <div className="qsl-stat" key={p.id}><span><i className="qsl-dot" style={{ background: p.color }} />{p.name}</span><strong>{providerCounts[p.id] || 0}</strong><small>已确认</small></div>
        ))}
      </div>

      <div className="section-heading"><h2>平台集成</h2><span className="faint small">凭据保存在服务端并用 AES-256-GCM 加密；界面只显示非敏感字段。</span></div>
      {integrationsError && <div className="form-error">{integrationsError} <button className="btn sm" onClick={() => void loadIntegrations()}>重试</button></div>}
      {integrationsLoading && integrations.length === 0 ? <Spinner label="正在读取平台配置…" /> : (
        <div className="integration-grid">
          {PROVIDER_CARDS.map((card) => {
            const integ = integrations.find((i) => i.provider === card.id) || { provider: card.id, configured: false, status: 'unconfigured', fields: {}, has: {}, lastSyncAt: null, lastError: null, updatedAt: null } as Integration;
            const pending = providerPending(card.id).length;
            const autoKey = AUTO_PREF[card.id];
            const autoOn = autoKey ? Boolean(data.preferences?.[autoKey]) : false;
            const syncing = syncBusy === card.id;
            const statusTone = integ.status === 'ok' ? 'green' : integ.status === 'error' ? 'red' : integ.status === 'configured' ? 'amber' : 'neutral';
            return (
              <div className={`integration-card card provider-${card.id}`} key={card.id}>
                <div className="integration-head">
                  <div className="provider-mark" style={{ background: `${card.color}22`, borderColor: `${card.color}55`, color: card.color }}>{card.short}</div>
                  <div className="integration-title"><strong>{card.name}</strong><span className={`pill ${statusTone}`}>{STATUS_LABELS[integ.status] || integ.status}</span></div>
                  {integ.configured && <div className="integration-pending"><strong>{pending}</strong><span>待上传</span></div>}
                </div>
                <p className="integration-blurb">{card.blurb}</p>
                <div className="integration-features">
                  {card.features.map((f) => <span key={f}><Check size={12} />{f}</span>)}
                </div>
                {integ.configured ? (
                  <div className="integration-info">
                    <span><strong>呼号</strong> {integ.fields.callsign || '—'}</span>
                    {(card.id === 'lotw' || card.id === 'eqsl') && <span><strong>账户</strong> {integ.fields.username || '—'}</span>}
                    <span><strong>上次同步</strong> {integ.lastSyncAt ? formatLocalTime(integ.lastSyncAt) : '尚未同步'}</span>
                  </div>
                ) : (
                  <div className="integration-info muted"><span>尚未配置凭据。点击“配置”填写平台信息。</span></div>
                )}
                {integ.lastError && <div className="integration-error"><AlertTriangle size={13} /><span>{integ.lastError}</span></div>}
                {autoKey && (
                  <div className="integration-auto">
                    <Toggle checked={autoOn} disabled={!integ.configured} onChange={(next) => { setPreference(autoKey, next); notify(next ? `已开启：保存新 QSO 后自动上传到 ${card.short}` : `已关闭：${card.short} 自动上传`, 'info'); }}
                      label="保存新 QSO 后自动上传" hint="自动上传只上送新保存的日志；确认状态仍需点击“同步”拉取" />
                  </div>
                )}
                <div className="integration-actions">
                  <button className="btn sm" onClick={() => openConfig(card.id)}><Settings2 size={13} />配置</button>
                  {integ.configured && <button className="btn sm" disabled={testBusy === card.id} onClick={() => void testProvider(card.id)}>{testBusy === card.id ? '测试中…' : '测试连接'}</button>}
                  {integ.configured && (
                    <button className="btn sm primary" disabled={syncing} onClick={() => void syncProvider(card.id)}>
                      {syncing ? '同步中…' : card.id === 'lotw' ? <><RefreshCw size={13} />拉取确认</> : <><CloudUpload size={14} />一键同步</>}
                    </button>
                  )}
                  {card.id === 'lotw' && integ.configured && (
                    <button className="btn sm" onClick={() => void exportPendingLotw()}><Download size={13} />导出待上传 ADIF</button>
                  )}
                  {card.id === 'lotw' && integ.configured && canTqsl && (
                    <button className="btn sm" onClick={() => { setTqslError(''); setTqslForm({ stationLocation: '', password: '', tqslPath: '' }); setTqslOpen(true); }}><Upload size={13} />TQSL 签名上传（{pending}）</button>
                  )}
                  {integ.configured && <button className="btn sm ghost" title="删除平台配置和已保存的凭据" onClick={() => { if (window.confirm(`确定删除 ${card.name} 的配置吗？已上传到平台的日志不受影响，但本地保存的凭据会被清除。`)) void deleteConfig(card.id); }}>移除配置</button>}
                </div>
                {card.id === 'lotw' && (
                  <div className="integration-note">LoTW 上传必须使用你的呼号证书经 ARRL TQSL 签名；网页 / 手机端可导出待上传 ADIF，在电脑上用 TQSL 签名并上传，再回来拉取确认。桌面端安装了 TQSL 并配置站点位置后，可使用“TQSL 签名上传”。</div>
                )}
                {card.id === 'clublog' && <div className="integration-note">Club Log 令牌在“Settings → API”创建，只显示一次；本应用使用 Authorization: Bearer 令牌与包含你呼号的 User-Agent。同步时最多等待约 20 秒轮询上传结果（每 5 秒一次）。</div>}
              </div>
            );
          })}
        </div>
      )}

      <div className="section-heading"><h2>QSL 记录管理</h2><span className="faint small">点击任意 QSO 可编辑五个确认渠道的状态与日期</span></div>
      <div className="card filter-card">
        <div className="toolbar log-toolbar">
          <div className="search"><Clock size={16} /><input className="input" placeholder="搜索呼号、国家、网格、卫星、日期…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <select className="select" aria-label="确认渠道" value={providerFilter} onChange={(e) => setProviderFilter(e.target.value as any)}>
            <option value="all">全部渠道</option>
            {QSL_PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select className="select" aria-label="确认状态" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)}>
            <option value="all">全部状态</option>
            <option value="confirmed">已确认</option>
            <option value="unconfirmed">未确认</option>
            <option value="sent">已发出 / 已上传（待确认）</option>
          </select>
        </div>
        <div className="result-line"><span>共 <strong>{filteredQsos.length}</strong> 条 QSO</span><span className="faint">显示 {Math.min(filteredQsos.length, visibleCount)} 条</span></div>
      </div>

      {filteredQsos.length === 0 ? (
        <div className="card"><EmptyState icon={<ShieldCheck size={32} />} title={qsos.length === 0 ? '还没有 QSO' : '没有符合条件的 QSO'} text={qsos.length === 0 ? '先在“通联日志”中新增或导入 QSO，然后回到这里管理纸质卡片与电子确认。' : '调整搜索或筛选条件后再试。'} /></div>
      ) : (
        <>
          <div className="card qso-table-wrap only-desktop" style={{ padding: 0 }}>
            <table className="qso-table qsl-table">
              <thead><tr><th>呼号</th><th>UTC 时间</th><th>波段 / 模式</th>{QSL_PROVIDERS.map((p) => <th key={p.id}>{p.short}</th>)}<th></th></tr></thead>
              <tbody>
                {filteredQsos.slice(0, visibleCount).map((qso) => (
                  <tr key={qso.id} onClick={() => openQslEdit(qso)} className="clickable-row">
                    <td><div className="call-cell"><span className="mono call-main">{qso.call}</span>{isConfirmedAny(qso) && <CheckCircle2 size={14} color="#75e0a7" />}</div><div className="faint small">{qso.country || '—'}</div></td>
                    <td className="mono small">{formatUtcForDisplay(qso.qsoDate, qso.timeOn).replace(' UTC', '')}</td>
                    <td><div className="btn-row tight"><span className="pill teal">{qso.band}</span><span className="pill neutral">{qso.mode}</span></div></td>
                    {QSL_PROVIDERS.map((p) => {
                      const st = qso.confirmations?.[p.id];
                      return <td key={p.id}><span className={`qsl-state-badge ${st?.status || 'none'}`} style={st?.status === 'confirmed' ? { borderColor: `${p.color}77`, color: p.color } : undefined}>{QSL_STATUS_LABELS[st?.status || 'none']}</span>{st?.date && <div className="faint small" style={{ marginTop: 3 }}>{st.date}</div>}</td>;
                    })}
                    <td><button className="btn sm" onClick={(e) => { e.stopPropagation(); openQslEdit(qso); }}><Settings2 size={13} />管理</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="qso-cards only-mobile">
            {filteredQsos.slice(0, visibleCount).map((qso) => (
              <button className="qso-card card" key={qso.id} onClick={() => openQslEdit(qso)}>
                <div className="qso-card-top"><div><div className="call-cell"><span className="mono call-main">{qso.call}</span>{isConfirmedAny(qso) && <CheckCircle2 size={14} color="#75e0a7" />}</div><div className="faint small">{qso.country || '—'}</div></div><div className="qso-card-right"><span className="mono small">{formatUtcForDisplay(qso.qsoDate, qso.timeOn).replace(' UTC', '')}</span><span className="faint small">UTC</span></div></div>
                <div className="qso-card-pills"><span className="pill teal">{qso.band}</span><span className="pill neutral">{qso.mode}</span></div>
                <div className="qsl-mini-status-row">
                  {QSL_PROVIDERS.map((p) => { const st = qso.confirmations?.[p.id]?.status || 'none'; return <span key={p.id} className={`qsl-mini-status ${st}`}><i className="qsl-dot" style={{ background: p.color }} />{p.short}<b>{QSL_STATUS_LABELS[st]}</b></span>; })}
                </div>
              </button>
            ))}
          </div>
          {filteredQsos.length > visibleCount && <div className="load-more"><button className="btn" onClick={() => setVisibleCount((v) => v + 40)}>显示更多（还有 {filteredQsos.length - visibleCount} 条）</button></div>}
        </>
      )}

      {/* 平台配置 */}
      {configProvider && (
        <Modal title={`配置 ${PROVIDER_CARDS.find((p) => p.id === configProvider)?.name || ''}`} subtitle="凭据只发送到你的听波日志服务器，并在服务端加密保存" size="md" onClose={() => { if (!configSaving) setConfigProvider(null); }}
          footer={<><button className="btn ghost" disabled={configSaving} onClick={() => setConfigProvider(null)}>取消</button><button className="btn primary" disabled={configSaving} onClick={() => void saveConfig()}><Save size={15} />{configSaving ? '保存中…' : '保存配置'}</button></>}
        >
          {configError && <div className="form-error">{configError}</div>}
          {(configProvider === 'lotw' || configProvider === 'eqsl') && (
            <div className="field"><label>{configProvider === 'lotw' ? 'LoTW 登录名（用户名，不一定等于呼号）' : 'eQSL 用户名'}</label><input className="input" autoComplete="off" value={configForm.username} onChange={(e) => setConfigForm({ ...configForm, username: e.target.value })} placeholder={configProvider === 'lotw' ? '例如 ba4iit 或 LoTW 账户名' : '例如 BA4IIT'} /></div>
          )}
          {(configProvider === 'lotw' || configProvider === 'eqsl') && (
            <div className="field"><label>{configProvider === 'lotw' ? 'LoTW 密码' : 'eQSL 密码'} {configIntegration?.has.password && <span className="field-extra">已保存，留空则保持不变</span>}</label><input className="input" type="password" autoComplete="new-password" value={configForm.password} onChange={(e) => setConfigForm({ ...configForm, password: e.target.value })} placeholder={configIntegration?.has.password ? '••••••••（留空保持不变）' : '请输入密码'} /></div>
          )}
          {configProvider === 'qrz' && (
            <div className="field"><label>QRZ Logbook API Key {configIntegration?.has.apiKey && <span className="field-extra">已保存，留空则保持不变</span>}</label><input className="input" autoComplete="off" value={configForm.apiKey} onChange={(e) => setConfigForm({ ...configForm, apiKey: e.target.value })} placeholder={configIntegration?.has.apiKey ? '••••••••（留空保持不变）' : '在 QRZ Logbook 设置中获取 API Key'} /><div className="field-hint">QRZ Logbook API 需要有效的 QRZ 订阅。API Key 可在 QRZ 网站 Logbook → API 页面找到，它不是 QRZ 登录密码。</div></div>
          )}
          {configProvider === 'clublog' && (
            <div className="field"><label>Club Log 个人 API 令牌 {configIntegration?.has.apiToken && <span className="field-extra">已保存，留空则保持不变</span>}</label><input className="input" autoComplete="off" value={configForm.apiToken} onChange={(e) => setConfigForm({ ...configForm, apiToken: e.target.value })} placeholder={configIntegration?.has.apiToken ? 'cl_••••••••（留空保持不变）' : 'cl_...'} /><div className="field-hint">令牌在 Club Log → Settings → API 中创建，以 cl_ 开头且只显示一次。令牌绑定账户，请勿分享。</div></div>
          )}
          <div className="field"><label>平台呼号 {configProvider === 'clublog' ? '（用于 User-Agent 与日志路径）' : ''}</label><input className="input mono" value={configForm.callsign} onChange={(e) => setConfigForm({ ...configForm, callsign: e.target.value.toUpperCase().replace(/\s+/g, '') })} placeholder="例如 BA4IIT" /></div>
          <div className="form-hint-box">
            {configProvider === 'lotw' && 'LoTW 不提供无需 TQSL 签名的上传接口。本应用会通过 LoTW 的查询接口自动拉取确认；上传可使用“导出待上传 ADIF”交给 TQSL，或在桌面端使用“TQSL 签名上传”。'}
            {configProvider === 'eqsl' && '保存后可点击“测试连接”验证用户名和密码。一键同步会先上传尚未上传的 QSO，再下载 InBox 确认。'}
            {configProvider === 'qrz' && '保存后可点击“测试连接”。QRZ 的 FETCH 查询限制每次最多 1000 条；如日志很多，请定期同步。'}
            {configProvider === 'clublog' && '保存后可点击“测试连接”验证令牌。Club Log 对请求频率有严格限制；本应用只在你点击同步时请求，不会后台轮询。'}
          </div>
        </Modal>
      )}

      {/* QSL 状态编辑 */}
      {editQso && (
        <Modal title="管理 QSL 确认" subtitle={`${editQso.call} · ${formatUtcForDisplay(editQso.qsoDate, editQso.timeOn)}`} size="lg" onClose={() => setEditQsoId(null)}
          footer={<><button className="btn ghost" onClick={() => setEditQsoId(null)}>取消</button><button className="btn primary" onClick={saveQslEdit}><Save size={15} />保存确认状态</button></>}
        >
          <div className="qsl-edit-grid">
            {QSL_PROVIDERS.map((p) => {
              const row = qslDraft[p.id] || { status: 'none', date: '' };
              const st = editQso.confirmations?.[p.id];
              return (
                <div className="qsl-edit-card" key={p.id}>
                  <div className="qsl-edit-head"><span className="qsl-dot" style={{ background: p.color }} /><strong>{p.name}</strong>{st?.source && <span className="faint small">来源：{st.source}</span>}</div>
                  <div className="qsl-edit-desc">{p.description}</div>
                  <div className="qsl-edit-fields">
                    <div className="field"><label>状态</label>
                      <select className="select" value={row.status} onChange={(e) => {
                        const status = e.target.value as QslStatusValue;
                        setQslDraft((prev) => ({ ...prev, [p.id]: { status, date: status === 'confirmed' && !row.date ? utcDate() : row.date } }));
                      }}>
                        {(['none', 'requested', 'sent', 'confirmed'] as QslStatusValue[]).map((v) => <option key={v} value={v}>{QSL_STATUS_LABELS[v]}</option>)}
                      </select>
                    </div>
                    <div className="field"><label>日期（可选，UTC）</label>
                      <input className="input" type="date" value={row.date} disabled={row.status === 'none'} onChange={(e) => setQslDraft((prev) => ({ ...prev, [p.id]: { status: prev[p.id]?.status || 'confirmed', date: e.target.value } }))} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="form-hint-box">
            选择“已确认”且留空日期时会自动填入今天（UTC）。平台同步得到的状态会标记来源；手动修改后仍保留原来源标记。QSL 确认状态只影响本地日志与奖项统计，不会反向修改 LoTW / eQSL / QRZ / Club Log 上的记录。
          </div>
          <div className="qsl-edit-quick">
            <button className="btn sm" onClick={() => setQslDraft((prev) => { const next = { ...prev }; for (const p of QSL_PROVIDERS) next[p.id] = { status: 'confirmed', date: prev[p.id]?.date || utcDate() }; return next; })}><Check size={13} />全部标记为已确认</button>
            <button className="btn sm ghost" onClick={() => setQslDraft((prev) => { const next = { ...prev }; for (const p of QSL_PROVIDERS) next[p.id] = { status: 'none', date: '' }; return next; })}><X size={13} />清空全部</button>
          </div>
        </Modal>
      )}

      {/* TQSL */}
      {tqslOpen && (
        <Modal title="TQSL 签名并上传到 LoTW" subtitle="调用本机 ARRL TQSL 命令行：自动签名并上传；需要已安装 TQSL、呼号证书与 Station Location" size="md" onClose={() => { if (!tqslBusy) setTqslOpen(false); }}
          footer={<><button className="btn ghost" disabled={tqslBusy} onClick={() => setTqslOpen(false)}>取消</button><button className="btn primary" disabled={tqslBusy} onClick={() => void runTqsl()}><Upload size={15} />{tqslBusy ? '正在签名并上传…' : `签名并上传 ${providerPending('lotw').length} 条`}</button></>}
        >
          {tqslError && <div className="form-error">{tqslError}</div>}
          <div className="field"><label>Station Location（站点位置名称）</label><input className="input" placeholder="例如 Home / 北京" value={tqslForm.stationLocation} onChange={(e) => setTqslForm({ ...tqslForm, stationLocation: e.target.value })} /></div>
          <div className="field"><label>呼号证书密码（如果证书设置了密码）</label><input className="input" type="password" autoComplete="off" placeholder="可留空；密码只传给本机 TQSL 进程" value={tqslForm.password} onChange={(e) => setTqslForm({ ...tqslForm, password: e.target.value })} /></div>
          <div className="field"><label>TQSL 可执行文件路径（可选）</label><input className="input" placeholder="留空则自动在 PATH 与默认安装目录中查找" value={tqslForm.tqslPath} onChange={(e) => setTqslForm({ ...tqslForm, tqslPath: e.target.value })} /></div>
          <div className="form-hint-box">
            将对待上传的 {providerPending('lotw').length} 条 QSO 执行 TQSL 的 <span className="mono">-d -u -a compliant -x -l "站点位置"</span> 命令。如果 TQSL 尚未保存 LoTW 账户登录信息，批处理模式可能需要先在 TQSL 图形界面中保存 LoTW 用户名/密码。上传后状态会先标记为“已发出 / 已上传”，待 LoTW 处理完成后点击“拉取确认”更新为已确认。密码不会写入日志或保存到磁盘。
          </div>
        </Modal>
      )}
    </>
  );
}
