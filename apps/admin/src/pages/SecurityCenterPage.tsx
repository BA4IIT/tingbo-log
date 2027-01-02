import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Ban, Check, CheckCircle2, FileText, Globe, KeyRound, Pencil, Plus, RefreshCw, Search, ShieldCheck, Trash2, Users, X,
} from 'lucide-react';
import { SECURITY_EVENT_TYPE_LABELS, SECURITY_LEVEL_LABELS, type KeywordAction, type SecurityLevel } from '@tingbo/core';
import { api, errMessage, formatTime, toast } from '../api';

type Tab = 'events' | 'logins' | 'keywords' | 'appeals' | 'registrations' | 'blackroom';
const ROLE_LABELS: Record<string, string> = { super: '超级管理员', admin: '普通管理员', relay: '中继台专用账户', member: '普通成员' };
const LEVEL_COLORS: Record<number, string> = { 1: 'blue', 2: 'amber', 3: 'red' };

function Modal({ title, subtitle, onClose, children, footer }: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={17} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

function stateBadge(status: string) {
  if (status === 'pending') return <span className="badge amber">待处理</span>;
  if (status === 'open') return <span className="badge amber">未处理</span>;
  if (status === 'approved') return <span className="badge green">已通过</span>;
  if (status === 'rejected') return <span className="badge red">已拒绝</span>;
  if (status === 'resolved') return <span className="badge green">已处理</span>;
  if (status === 'banned') return <span className="badge red">已封禁</span>;
  if (status === 'active') return <span className="badge green">正常</span>;
  return <span className="badge">{status}</span>;
}

export function SecurityCenterPage() {
  const [tab, setTab] = useState<Tab>('events');
  const [summary, setSummary] = useState<any>(null);
  const [error, setError] = useState('');
  const [tabLoading, setTabLoading] = useState(false);
  const [tabError, setTabError] = useState('');
  const [events, setEvents] = useState<any[]>([]);
  const [logins, setLogins] = useState<any[]>([]);
  const [keywords, setKeywords] = useState<any[]>([]);
  const [appeals, setAppeals] = useState<any[]>([]);
  const [applications, setApplications] = useState<any[]>([]);
  const [banned, setBanned] = useState<any[]>([]);
  const [eventLevel, setEventLevel] = useState('');
  const [eventStatus, setEventStatus] = useState('');
  const [eventType, setEventType] = useState('');
  const [eventQuery, setEventQuery] = useState('');
  const [appealStatus, setAppealStatus] = useState('');
  const [applicationStatus, setApplicationStatus] = useState('');
  const [keywordModal, setKeywordModal] = useState<{ mode: 'create' | 'edit'; keyword?: any } | null>(null);
  const [keywordForm, setKeywordForm] = useState<{ word: string; action: KeywordAction; note: string }>({ word: '', action: 'warn', note: '' });
  const [keywordError, setKeywordError] = useState('');
  const [keywordBusy, setKeywordBusy] = useState(false);
  const [appealModal, setAppealModal] = useState<{ appeal: any; action: 'approve' | 'reject' } | null>(null);
  const [appealReply, setAppealReply] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [applicationModal, setApplicationModal] = useState<{ application: any; action: 'approve' | 'reject' } | null>(null);
  const [applicationNote, setApplicationNote] = useState('');
  const [applicationBusy, setApplicationBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const res = await api('/api/admin/security/summary');
      setSummary(res);
      setError('');
    } catch (err) {
      setError(errMessage(err));
    }
  }, []);

  const loadTab = useCallback(async (which: Tab) => {
    setTabLoading(true);
    setTabError('');
    try {
      if (which === 'events') setEvents((await api('/api/admin/security/events?limit=500')).events || []);
      else if (which === 'logins') setLogins((await api('/api/admin/security/logins?limit=500')).logins || []);
      else if (which === 'keywords') setKeywords((await api('/api/admin/keywords')).keywords || []);
      else if (which === 'appeals') setAppeals((await api('/api/admin/appeals')).appeals || []);
      else if (which === 'registrations') setApplications((await api('/api/admin/registration-applications')).applications || []);
      else if (which === 'blackroom') setBanned((await api('/api/public/banned-users')).banned || []);
    } catch (err) {
      setTabError(errMessage(err));
    } finally {
      setTabLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadSummary(); }, 30000);
    return () => window.clearInterval(timer);
  }, [loadSummary]);

  useEffect(() => { void loadTab(tab); }, [tab, loadTab]);

  const counts = summary?.counts || {};
  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      if (eventLevel && Number(event.level) !== Number(eventLevel)) return false;
      if (eventStatus && event.status !== eventStatus) return false;
      if (eventType && event.type !== eventType) return false;
      const q = eventQuery.trim().toLowerCase();
      if (q && !`${event.username} ${event.callsign} ${event.title} ${event.detail} ${event.ip} ${event.contentExcerpt || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [events, eventLevel, eventStatus, eventType, eventQuery]);
  const filteredAppeals = useMemo(() => appeals.filter((a) => !appealStatus || a.status === appealStatus), [appeals, appealStatus]);
  const filteredApplications = useMemo(() => applications.filter((a) => !applicationStatus || a.status === applicationStatus), [applications, applicationStatus]);
  const filteredLogins = useMemo(() => logins, [logins]);

  const refresh = async () => {
    await loadSummary();
    await loadTab(tab);
  };

  const openKeywordCreate = () => {
    setKeywordForm({ word: '', action: 'warn', note: '' });
    setKeywordError('');
    setKeywordModal({ mode: 'create' });
  };
  const openKeywordEdit = (keyword: any) => {
    setKeywordForm({ word: keyword.word, action: keyword.action, note: keyword.note || '' });
    setKeywordError('');
    setKeywordModal({ mode: 'edit', keyword });
  };
  const saveKeyword = async () => {
    if (!keywordModal) return;
    if (!keywordForm.word.trim()) { setKeywordError('请输入关键词'); return; }
    setKeywordBusy(true);
    setKeywordError('');
    try {
      if (keywordModal.mode === 'create') {
        await api('/api/admin/keywords', { method: 'POST', body: keywordForm });
        toast('关键词已新增', 'ok');
      } else {
        await api(`/api/admin/keywords/${keywordModal.keyword.id}`, { method: 'PATCH', body: keywordForm });
        toast('关键词已更新', 'ok');
      }
      setKeywordModal(null);
      await refresh();
    } catch (err) { setKeywordError(errMessage(err)); }
    finally { setKeywordBusy(false); }
  };
  const deleteKeyword = async (keyword: any) => {
    if (!window.confirm(`删除关键词“${keyword.word}”吗？`)) return;
    try {
      await api(`/api/admin/keywords/${keyword.id}`, { method: 'DELETE' });
      toast('关键词已删除', 'ok');
      await refresh();
    } catch (err) { toast(errMessage(err), 'err'); }
  };
  const resolveEvent = async (event: any, status: 'open' | 'resolved') => {
    try {
      await api(`/api/admin/security/events/${event.id}`, { method: 'PATCH', body: { status } });
      toast(status === 'resolved' ? '事件已标记为已处理' : '事件已重新打开', 'ok');
      await refresh();
    } catch (err) { toast(errMessage(err), 'err'); }
  };
  const openAppealReview = (appeal: any, action: 'approve' | 'reject') => {
    setAppealReply('');
    setAppealModal({ appeal, action });
  };
  const submitAppealReview = async () => {
    if (!appealModal || appealBusy) return;
    setAppealBusy(true);
    try {
      await api(`/api/admin/appeals/${appealModal.appeal.id}`, { method: 'PATCH', body: { action: appealModal.action, reply: appealReply.trim() } });
      toast(appealModal.action === 'approve' ? '申诉已通过，账户已解封' : '申诉已拒绝', 'ok');
      setAppealModal(null);
      await refresh();
    } catch (err) { toast(errMessage(err), 'err'); }
    finally { setAppealBusy(false); }
  };
  const openApplicationReview = (application: any, action: 'approve' | 'reject') => {
    setApplicationNote('');
    setApplicationModal({ application, action });
  };
  const submitApplicationReview = async () => {
    if (!applicationModal || applicationBusy) return;
    setApplicationBusy(true);
    try {
      await api(`/api/admin/registration-applications/${applicationModal.application.id}`, { method: 'PATCH', body: { action: applicationModal.action, note: applicationNote.trim() } });
      toast(applicationModal.action === 'approve' ? '注册申请已通过，账户已创建' : '注册申请已拒绝', 'ok');
      setApplicationModal(null);
      await refresh();
    } catch (err) { toast(errMessage(err), 'err'); }
    finally { setApplicationBusy(false); }
  };

  const tabs: Array<{ key: Tab; label: string; count?: number }> = [
    { key: 'events', label: '安全事件', count: counts.openEvents },
    { key: 'logins', label: '登录记录', count: counts.loginEvents },
    { key: 'keywords', label: '关键词', count: counts.keywords },
    { key: 'appeals', label: '封号申诉', count: counts.pendingAppeals },
    { key: 'registrations', label: '注册申请', count: counts.pendingRegistrations },
    { key: 'blackroom', label: '小黑屋', count: counts.bannedUsers },
  ];

  return (
    <>
      <div className="topbar">
        <div><h1>安全管理</h1><p>登录行为、VPN / IP 跳动 / 机器人检测、关键词、封号申诉和注册申请。一级仅记录，二级在后台预警，三级自动封号并可申诉。</p></div>
        <div className="top-actions"><button className="btn" onClick={() => void refresh()}><RefreshCw size={14} />刷新</button></div>
      </div>
      {error && <div className="form-error">{error}</div>}
      {summary && (
        <div className="grid-stats">
          <div className={`stat ${counts.openWarnings ? 'warn' : ''}`}><div className="label"><AlertTriangle size={14} />二级安全警告</div><div className="value">{counts.openWarnings}</div><div className="sub">后台预警待处理</div></div>
          <div className={`stat ${counts.openBans ? 'danger' : ''}`}><div className="label"><Ban size={14} />三级自动封号</div><div className="value">{counts.openBans}</div><div className="sub">封号事件待查看</div></div>
          <div className={`stat ${counts.pendingAppeals ? 'warn' : ''}`}><div className="label"><FileText size={14} />待审核申诉</div><div className="value">{counts.pendingAppeals}</div><div className="sub">封号申诉</div></div>
          <div className={`stat ${counts.pendingRegistrations ? 'warn' : ''}`}><div className="label"><Users size={14} />待审核注册</div><div className="value">{counts.pendingRegistrations}</div><div className="sub">注册申请</div></div>
          <div className="stat"><div className="label"><Ban size={14} />封禁账户</div><div className="value">{counts.bannedUsers}</div><div className="sub">当前在小黑屋</div></div>
          <div className="stat"><div className="label"><KeyRound size={14} />关键词</div><div className="value">{counts.keywords}</div><div className="sub">聊天和论坛生效</div></div>
        </div>
      )}
      {summary?.counts?.openEvents > 0 && (
        <div className="warn-box"><AlertTriangle size={15} /><span>当前有 {summary.counts.openEvents} 条未处理的二级/三级安全事件，请在“安全事件”中查看。二级事件会显示后台警告；三级事件会自动封号，账户可在登录页提交申诉。</span></div>
      )}

      <div className="toolbar">
        {tabs.map((t) => (
          <button key={t.key} className={`btn small ${tab === t.key ? 'primary' : 'ghost'}`} onClick={() => setTab(t.key)}>
            {t.label}{t.count !== undefined && t.count > 0 ? <span style={{ marginLeft: 5, opacity: 0.78 }}>{t.count}</span> : null}
          </button>
        ))}
      </div>
      {tabError && <div className="form-error">{tabError}</div>}

      {tab === 'events' && (
        <div className="card">
          <div className="toolbar">
            <div className="search"><Search size={15} /><input className="input" placeholder="搜索用户 / 标题 / IP / 关键词" value={eventQuery} onChange={(e) => setEventQuery(e.target.value)} /></div>
            <select className="select" value={eventLevel} onChange={(e) => setEventLevel(e.target.value)}><option value="">全部等级</option><option value="1">一级 · 安全记录</option><option value="2">二级 · 后台预警</option><option value="3">三级 · 自动封号</option></select>
            <select className="select" value={eventStatus} onChange={(e) => setEventStatus(e.target.value)}><option value="">全部状态</option><option value="open">未处理</option><option value="resolved">已处理</option></select>
            <select className="select" value={eventType} onChange={(e) => setEventType(e.target.value)}><option value="">全部类型</option>{Object.entries(SECURITY_EVENT_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </div>
          {tabLoading && events.length === 0 ? <div className="empty">正在读取…</div> : filteredEvents.length === 0 ? <div className="empty"><strong>没有匹配的安全事件</strong><small>调整筛选条件，或等待新的登录/内容触发检测。</small></div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>时间</th><th>等级</th><th>类型 / 事件</th><th>用户</th><th>来源 / IP</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>{filteredEvents.map((event) => (
                <tr key={event.id}>
                  <td className="faint small">{formatTime(event.createdAt)}</td>
                  <td><span className={`badge ${LEVEL_COLORS[event.level] || 'blue'}`}>{SECURITY_LEVEL_LABELS[event.level as SecurityLevel] || `等级 ${event.level}`}</span></td>
                  <td style={{ minWidth: 260 }}><strong>{event.title}</strong><div className="faint small" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{event.detail}</div>{event.contentExcerpt && <div className="faint small" style={{ marginTop: 6, padding: '6px 8px', borderLeft: '2px solid rgba(255,207,102,.35)', background: 'rgba(89,68,24,.18)', whiteSpace: 'pre-wrap' }}>内容：{event.contentExcerpt.slice(0, 400)}</div>}</td>
                  <td><strong>{event.username || '—'}</strong><div className="faint small">{event.callsign || event.userId || ''}</div></td>
                  <td><span className="faint small">{event.source || '—'}</span><div className="mono small">{event.ip || '—'}</div></td>
                  <td>{stateBadge(event.status)}</td>
                  <td>{event.status === 'open' ? <button className="btn small" onClick={() => void resolveEvent(event, 'resolved')}><Check size={12} />标记已处理</button> : <button className="btn small ghost" onClick={() => void resolveEvent(event, 'open')}>重新打开</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      )}

      {tab === 'logins' && (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-title"><h3><Users size={15} />用户访问统计</h3><span className="hint">后台可查看最近登录 IP 与访问次数</span></div>
            <div className="table-wrap"><table className="table"><thead><tr><th>用户</th><th>角色</th><th>状态</th><th>登录次数</th><th>访问次数</th><th>最近登录 IP</th><th>最近登录</th></tr></thead><tbody>
              {(summary?.topUsers || []).map((u: any) => (
                <tr key={u.id}><td><strong>{u.displayName}</strong><div className="faint small">@{u.username}{u.callsign ? ` · ${u.callsign}` : ''}</div></td><td>{ROLE_LABELS[u.role] || u.role}</td><td>{stateBadge(u.status)}</td><td>{u.loginCount}</td><td><strong>{u.accessCount}</strong></td><td className="mono small">{u.lastLoginIp || '—'}</td><td className="faint small">{formatTime(u.lastLoginAt)}</td></tr>
              ))}
              {(!summary?.topUsers || summary.topUsers.length === 0) && <tr><td colSpan={7}><div className="empty"><strong>暂无用户访问记录</strong></div></td></tr>}
            </tbody></table></div>
          </div>
          <div className="card">
            <div className="card-title"><h3><Globe size={15} />登录记录</h3><span className="hint">包含 IP 归属、VPN / 代理 / 托管标记和风险等级</span></div>
            {tabLoading && logins.length === 0 ? <div className="empty">正在读取…</div> : filteredLogins.length === 0 ? <div className="empty"><strong>暂无登录记录</strong></div> : (
              <div className="table-wrap"><table className="table"><thead><tr><th>时间</th><th>用户</th><th>IP</th><th>地区</th><th>运营商</th><th>标记</th><th>风险</th><th>UA</th></tr></thead><tbody>
                {filteredLogins.map((l) => (
                  <tr key={l.id}>
                    <td className="faint small">{formatTime(l.createdAt)}</td>
                    <td><strong>{l.username}</strong><div className="faint small">{l.callsign || l.userId}</div></td>
                    <td className="mono small">{l.ip}</td>
                    <td>{[l.city, l.region, l.country].filter(Boolean).join(' / ') || '—'}</td>
                    <td>{l.isp || l.org || l.asn || '—'}</td>
                    <td><div className="btn-row" style={{ gap: 4 }}>{l.isVpn && <span className="badge amber">VPN/代理</span>}{l.isHosting && <span className="badge amber">托管</span>}{l.botFlags && <span className="badge red">{l.botFlags}</span>}{!l.isVpn && !l.isHosting && !l.botFlags && <span className="badge green">正常</span>}</div></td>
                    <td>{l.riskLevel >= 3 ? <span className="badge red">三级</span> : l.riskLevel === 2 ? <span className="badge amber">二级</span> : l.riskLevel === 1 ? <span className="badge blue">一级</span> : <span className="faint small">—</span>}</td>
                    <td className="faint small" style={{ maxWidth: 260 }} title={l.userAgent}>{l.userAgent ? `${l.userAgent.slice(0, 60)}${l.userAgent.length > 60 ? '…' : ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
          </div>
        </>
      )}

      {tab === 'keywords' && (
        <div className="card">
          <div className="card-title"><h3><KeyRound size={15} />关键词管理</h3><button className="btn primary small" onClick={openKeywordCreate}><Plus size={13} />新增关键词</button></div>
          <div className="warn-box"><AlertTriangle size={15} /><span>关键词适用于聊天（含附件附言）和论坛（标题、正文、回复）。<b>后台预警</b>会生成二级事件；<b>直接封号</b>会生成三级事件并自动封禁账户，消息/帖子不会发出。</span></div>
          {tabLoading && keywords.length === 0 ? <div className="empty">正在读取…</div> : keywords.length === 0 ? <div className="empty"><strong>还没有安全关键词</strong><small>点击“新增关键词”添加需要检测的文字。</small></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>关键词</th><th>命中处理</th><th>备注</th><th>创建人</th><th>更新时间</th><th>操作</th></tr></thead><tbody>
              {keywords.map((k) => <tr key={k.id}><td><strong>{k.word}</strong></td><td>{k.action === 'ban' ? <span className="badge red">直接封号</span> : <span className="badge amber">后台预警</span>}</td><td>{k.note || '—'}</td><td className="faint small">{k.createdBy || '—'}</td><td className="faint small">{formatTime(k.updatedAt)}</td><td><div className="actions"><button className="btn small" onClick={() => openKeywordEdit(k)}><Pencil size={12} />编辑</button><button className="btn small danger" onClick={() => void deleteKeyword(k)}><Trash2 size={12} />删除</button></div></td></tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {tab === 'appeals' && (
        <div className="card">
          <div className="card-title"><h3><FileText size={15} />封号申诉审核</h3><select className="select" style={{ width: 150 }} value={appealStatus} onChange={(e) => setAppealStatus(e.target.value)}><option value="">全部状态</option><option value="pending">待审核</option><option value="approved">已通过</option><option value="rejected">已拒绝</option></select></div>
          {tabLoading && appeals.length === 0 ? <div className="empty">正在读取…</div> : filteredAppeals.length === 0 ? <div className="empty"><strong>没有匹配的申诉</strong></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>用户</th><th>封禁/申诉</th><th>状态</th><th>提交时间</th><th>操作</th></tr></thead><tbody>
              {filteredAppeals.map((a) => <tr key={a.id}>
                <td><strong>{a.username}</strong><div className="faint small">{a.callsign || a.userCallsign || '—'}</div><div className="faint small">当前用户状态：{a.userStatus || '不存在'}</div></td>
                <td style={{ maxWidth: 430 }}><div className="faint small">封禁原因：{a.userBannedReason || '—'}</div><div style={{ whiteSpace: 'pre-wrap', marginTop: 5 }}>{a.reason}</div>{a.adminReply && <div className="faint small" style={{ marginTop: 6 }}>管理员回复：{a.adminReply}</div>}</td>
                <td>{stateBadge(a.status)}</td>
                <td className="faint small">{formatTime(a.createdAt)}{a.reviewedAt ? <div>{formatTime(a.reviewedAt)}</div> : null}</td>
                <td>{a.status === 'pending' ? <div className="actions"><button className="btn small primary" onClick={() => openAppealReview(a, 'approve')}><CheckCircle2 size={12} />通过并解封</button><button className="btn small danger" onClick={() => openAppealReview(a, 'reject')}>拒绝</button></div> : <span className="faint small">已审核</span>}</td>
              </tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {tab === 'registrations' && (
        <div className="card">
          <div className="card-title"><h3><Users size={15} />注册申请审核</h3><select className="select" style={{ width: 150 }} value={applicationStatus} onChange={(e) => setApplicationStatus(e.target.value)}><option value="">全部状态</option><option value="pending">待审核</option><option value="approved">已通过</option><option value="rejected">已拒绝</option></select></div>
          {tabLoading && applications.length === 0 ? <div className="empty">正在读取…</div> : filteredApplications.length === 0 ? <div className="empty"><strong>没有匹配的注册申请</strong></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>账户名称</th><th>呼号</th><th>证照信息</th><th>状态</th><th>提交时间</th><th>操作</th></tr></thead><tbody>
              {filteredApplications.map((a) => <tr key={a.id}>
                <td><strong>{a.username}</strong>{a.existingUserStatus && <div className="faint small">同名账户当前状态：{a.existingUserStatus}</div>}</td>
                <td className="mono"><strong>{a.callsign}</strong></td>
                <td><div className="small">操作证等级：{a.licenseLevel}</div><div className="faint small">操作证编号：{a.licenseNumber}</div><div className="faint small">呼号编号：{a.callsignNumber}</div></td>
                <td>{stateBadge(a.status)}</td>
                <td className="faint small">{formatTime(a.createdAt)}{a.reviewedAt ? <div>{formatTime(a.reviewedAt)}</div> : null}</td>
                <td>{a.status === 'pending' ? <div className="actions"><button className="btn small primary" onClick={() => openApplicationReview(a, 'approve')}><CheckCircle2 size={12} />通过并注册</button><button className="btn small danger" onClick={() => openApplicationReview(a, 'reject')}>拒绝</button></div> : <span className="faint small">已审核</span>}</td>
              </tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {tab === 'blackroom' && (
        <div className="card">
          <div className="card-title"><h3><Ban size={15} />小黑屋</h3><a className="btn small" href="/app/?mode=banned" target="_blank" rel="noreferrer">查看公开页面</a></div>
          <p className="form-note" style={{ marginTop: 0 }}>展示当前被封禁的账户和封禁理由。解除封禁请在“账户管理”中操作，或通过申诉审核通过。</p>
          {tabLoading && banned.length === 0 ? <div className="empty">正在读取…</div> : banned.length === 0 ? <div className="empty"><strong>小黑屋目前为空</strong></div> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>账户</th><th>呼号</th><th>封禁理由</th><th>封禁时间</th></tr></thead><tbody>
              {banned.map((b, idx) => <tr key={`${b.username}-${idx}`}><td><strong>{b.displayName || b.username}</strong><div className="faint small">@{b.username}</div></td><td className="mono">{b.callsign || '—'}</td><td>{b.reason}</td><td className="faint small">{formatTime(b.bannedAt)}</td></tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {keywordModal && (
        <Modal title={keywordModal.mode === 'create' ? '新增关键词' : '编辑关键词'} onClose={() => { if (!keywordBusy) setKeywordModal(null); }}
          footer={<><button className="btn" onClick={() => setKeywordModal(null)} disabled={keywordBusy}>取消</button><button className="btn primary" onClick={() => void saveKeyword()} disabled={keywordBusy}>{keywordBusy ? '保存中…' : '保存关键词'}</button></>}>
          {keywordError && <div className="form-error">{keywordError}</div>}
          <div className="field"><label>关键词</label><input className="input" value={keywordForm.word} onChange={(e) => setKeywordForm({ ...keywordForm, word: e.target.value })} placeholder="例如 广告、违禁词或具体短语" maxLength={80} /></div>
          <div className="field"><label>命中处理</label><select className="select" value={keywordForm.action} onChange={(e) => setKeywordForm({ ...keywordForm, action: e.target.value as KeywordAction })}><option value="warn">后台预警（二级）</option><option value="ban">直接封号（三级）</option></select></div>
          <div className="field"><label>备注</label><input className="input" value={keywordForm.note} onChange={(e) => setKeywordForm({ ...keywordForm, note: e.target.value })} placeholder="仅后台可见" maxLength={300} /></div>
          <div className="warn-box"><AlertTriangle size={15} /><span>匹配采用不区分大小写的包含匹配。后台预警会在安全事件中留档；直接封号会拦截内容并自动封禁账户。</span></div>
        </Modal>
      )}

      {appealModal && (
        <Modal title={appealModal.action === 'approve' ? '通过申诉并解封' : '拒绝申诉'} subtitle={`${appealModal.appeal.username} · ${appealModal.appeal.callsign || '—'}`} onClose={() => { if (!appealBusy) setAppealModal(null); }}
          footer={<><button className="btn" onClick={() => setAppealModal(null)} disabled={appealBusy}>取消</button><button className={`btn ${appealModal.action === 'approve' ? 'primary' : 'danger'}`} onClick={() => void submitAppealReview()} disabled={appealBusy}>{appealBusy ? '处理中…' : appealModal.action === 'approve' ? '通过并解封' : '确认拒绝'}</button></>}>
          <div className="warn-box"><AlertTriangle size={15} /><span>{appealModal.action === 'approve' ? '通过后账户会恢复为正常状态，并可重新登录。' : '拒绝后账户保持封禁，申请人可以重新提交新的申诉。'}</span></div>
          <div className="field"><label>原申诉理由</label><div className="form-note" style={{ whiteSpace: 'pre-wrap', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 10 }}>{appealModal.appeal.reason}</div></div>
          <div className="field"><label>审核回复 <span className="hint-line">可选，记录在申诉中</span></label><textarea className="textarea" rows={3} value={appealReply} onChange={(e) => setAppealReply(e.target.value)} placeholder="填写审核说明…" /></div>
        </Modal>
      )}

      {applicationModal && (
        <Modal title={applicationModal.action === 'approve' ? '通过注册申请' : '拒绝注册申请'} subtitle={`${applicationModal.application.username} · ${applicationModal.application.callsign}`} onClose={() => { if (!applicationBusy) setApplicationModal(null); }}
          footer={<><button className="btn" onClick={() => setApplicationModal(null)} disabled={applicationBusy}>取消</button><button className={`btn ${applicationModal.action === 'approve' ? 'primary' : 'danger'}`} onClick={() => void submitApplicationReview()} disabled={applicationBusy}>{applicationBusy ? '处理中…' : applicationModal.action === 'approve' ? '通过并注册账户' : '确认拒绝'}</button></>}>
          <div className="warn-box"><AlertTriangle size={15} /><span>{applicationModal.action === 'approve' ? '通过后会用申请人提交的密码立即创建普通成员账户。请确认操作证信息无误；如账户名称已被占用将通过失败。' : '拒绝后不会创建账户；申请人可以更换账户名称重新提交。'}</span></div>
          <div className="form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <div><div className="faint small">账户名称</div><strong>{applicationModal.application.username}</strong></div>
            <div><div className="faint small">呼号</div><strong className="mono">{applicationModal.application.callsign}</strong></div>
            <div><div className="faint small">操作证等级</div><strong>{applicationModal.application.licenseLevel}</strong></div>
            <div><div className="faint small">操作证编号</div><strong>{applicationModal.application.licenseNumber}</strong></div>
            <div><div className="faint small">呼号编号</div><strong>{applicationModal.application.callsignNumber}</strong></div>
            <div><div className="faint small">提交时间</div><strong>{formatTime(applicationModal.application.createdAt)}</strong></div>
          </div>
          <div className="field" style={{ marginTop: 14 }}><label>审核备注 <span className="hint-line">可选</span></label><textarea className="textarea" rows={2} value={applicationNote} onChange={(e) => setApplicationNote(e.target.value)} placeholder="填写审核说明…" /></div>
        </Modal>
      )}
    </>
  );
}
