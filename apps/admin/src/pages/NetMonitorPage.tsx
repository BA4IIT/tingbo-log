import { useCallback, useEffect, useRef, useState } from 'react';
import { Antenna, CheckCircle2, Clock, RadioTower, RefreshCw, Users } from 'lucide-react';
import { api, errMessage, formatTime, toast } from '../api';

interface NetOwner {
  id: string; username: string; displayName: string; callsign: string; role: string;
}

interface AdminNetSession {
  id: string;
  relayCallsign: string;
  controlOps: string[];
  relayParams: string;
  startTime: string;
  status: 'active' | 'completed';
  endTime?: string | null;
  entryCount?: number;
  lastEntryAt?: string | null;
  createdAt: string;
  updatedAt: string;
  owner?: NetOwner;
}

interface AdminNetEntry {
  id: number;
  callsign: string;
  qth: string;
  signalReport: string;
  equipment: string;
  antenna: string;
  power: string;
  loggedAt: string;
  updatedAt: string;
}

const ROLE_LABELS: Record<string, string> = {
  member: '普通成员', relay: '中继台专用账户', admin: '普通管理员', super: '超级管理员',
};

function timeWithSeconds(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function NetMonitorPage() {
  const [filter, setFilter] = useState<'active' | 'all' | 'completed'>('active');
  const [sessions, setSessions] = useState<AdminNetSession[]>([]);
  const [activeCount, setActiveCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<(AdminNetSession & { entries?: AdminNetEntry[] }) | null>(null);
  const [entries, setEntries] = useState<AdminNetEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const loadDetail = useCallback(async (id: string, quiet = false) => {
    if (!quiet) setDetailLoading(true);
    try {
      const res = await api<{ session: AdminNetSession & { entries: AdminNetEntry[] } }>(`/api/admin/net-sessions/${encodeURIComponent(id)}`);
      if (selectedRef.current !== id) return;
      setSelected(res.session);
      setEntries(res.session.entries || []);
      setError('');
    } catch (err) {
      if (!quiet) setError(errMessage(err));
    } finally {
      if (!quiet) setDetailLoading(false);
    }
  }, []);

  const loadSessions = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    if (quiet) setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (filter !== 'all') params.set('status', filter);
      const res = await api<{ sessions: AdminNetSession[]; activeCount?: number }>(`/api/admin/net-sessions${params.toString() ? `?${params.toString()}` : ''}`);
      setSessions(res.sessions || []);
      setActiveCount(Number(res.activeCount || 0));
      setSelectedId((prev) => {
        if (prev && res.sessions.some((s) => s.id === prev)) return prev;
        return res.sessions[0]?.id || null;
      });
      setError('');
      if (quiet && selectedRef.current) void loadDetail(selectedRef.current, true);
    } catch (err) {
      if (!quiet) setError(errMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter, loadDetail]);

  useEffect(() => {
    setSelectedId(null);
    setSelected(null);
    setEntries([]);
    void loadSessions();
  }, [filter, loadSessions]);

  useEffect(() => {
    if (!selectedId) { setSelected(null); setEntries([]); return; }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadSessions(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadSessions]);

  const manualRefresh = async () => {
    await loadSessions(true);
    if (selectedId) await loadDetail(selectedId, true);
    toast('已刷新点名登记情况', 'info');
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>台网点名监控</h1>
          <p>查看中继台专用账户发起的点名场次和登记情况。页面每 5 秒自动刷新；进行中的登记会实时显示。</p>
        </div>
        <div className="top-actions">
          <span className="badge green"><span className="dot" />{activeCount} 场进行中</span>
          <button className="btn" onClick={() => void manualRefresh()} disabled={refreshing}><RefreshCw size={14} className={refreshing ? 'spin' : ''} />刷新</button>
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}

      <div className="net-monitor-layout">
        <div className="card">
          <div className="toolbar">
            <div className="btn-row">
              <button className={`btn small ${filter === 'active' ? 'primary' : ''}`} onClick={() => setFilter('active')}>进行中</button>
              <button className={`btn small ${filter === 'all' ? 'primary' : ''}`} onClick={() => setFilter('all')}>全部场次</button>
              <button className={`btn small ${filter === 'completed' ? 'primary' : ''}`} onClick={() => setFilter('completed')}>已完成</button>
            </div>
          </div>
          {loading && sessions.length === 0 ? <div className="loading-line"><span className="spinner" />正在读取点名场次…</div> : sessions.length === 0 ? (
            <div className="empty"><strong>当前没有{filter === 'active' ? '进行中的' : ''}点名场次</strong><small>中继台专用账户创建并开始点名后，会显示在这里。</small></div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>点名场次</th><th>主控台</th><th>发起账户</th><th>开始时间</th><th>登记</th><th>状态</th><th>操作</th></tr></thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className={selectedId === s.id ? 'net-selected-row' : ''}>
                      <td><strong>{s.relayCallsign} 业余中继台点名活动</strong><div className="faint small mono">{s.id}</div></td>
                      <td><div className="faint small">{s.controlOps.join('、')}</div></td>
                      <td><div>{s.owner?.displayName || s.owner?.username || '—'}</div><div className="faint small">@{s.owner?.username || '—'} · {ROLE_LABELS[s.owner?.role || 'member'] || '普通成员'}</div></td>
                      <td className="faint small">{formatTime(s.startTime)}</td>
                      <td><span className="badge blue"><Users size={12} />{s.entryCount || 0} 台</span></td>
                      <td>{s.status === 'active' ? <span className="badge green"><span className="dot" />登记中</span> : <span className="badge"><CheckCircle2 size={12} />已完成</span>}</td>
                      <td><button className="btn small" onClick={() => setSelectedId(s.id)}>查看登记</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="faint small" style={{ marginTop: 9 }}>显示 {sessions.length} 场 · 自动刷新 {refreshing ? '中' : '已开启'}</div>
        </div>

        <div className="card">
          {!selectedId ? (
            <div className="empty"><strong>选择左侧点名场次</strong><small>可查看中继参数、主控台、开始/完成时间以及逐条登记信息。</small></div>
          ) : detailLoading && !selected ? (
            <div className="loading-line"><span className="spinner" />正在读取登记详情…</div>
          ) : selected ? (
            <>
              <div className="net-monitor-head">
                <div>
                  <h3>{selected.relayCallsign} 业余中继台点名活动</h3>
                  <div className="faint small">{selected.owner?.displayName || selected.owner?.username} · 开始 {timeWithSeconds(selected.startTime)}</div>
                </div>
                {selected.status === 'active' ? <span className="badge green"><span className="dot" />登记中</span> : <span className="badge"><CheckCircle2 size={12} />已完成</span>}
              </div>
              <div className="net-monitor-meta">
                <div><span><Antenna size={13} /> 主控台</span><strong>{selected.controlOps.join('、')}</strong></div>
                <div><span>中继参数</span><strong className="pre">{selected.relayParams}</strong></div>
                <div><span><Clock size={13} /> 开始 / 完成</span><strong>{timeWithSeconds(selected.startTime)}<br />{selected.endTime ? timeWithSeconds(selected.endTime) : '尚未结束'}</strong></div>
                <div><span><RadioTower size={13} /> 登记数量</span><strong>{selected.entryCount ?? entries.length} 台</strong></div>
              </div>
              <div className="net-monitor-entries">
                <div className="card-title"><h3>登记台网信息</h3><span className="hint">{entries.length} 条</span></div>
                {entries.length === 0 ? <div className="empty"><strong>还没有登记记录</strong><small>页面每 5 秒刷新，有新登记后会自动出现。</small></div> : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>#</th><th>登记时间</th><th>呼号</th><th>QTH</th><th>信号</th><th>设备</th><th>天馈</th><th>功率</th></tr></thead>
                      <tbody>
                        {entries.map((e, idx) => (
                          <tr key={e.id}>
                            <td>{idx + 1}</td>
                            <td className="faint small">{timeWithSeconds(e.loggedAt)}</td>
                            <td><strong>{e.callsign}</strong></td>
                            <td>{e.qth || '—'}</td>
                            <td>{e.signalReport || '—'}</td>
                            <td>{e.equipment || '—'}</td>
                            <td>{e.antenna || '—'}</td>
                            <td>{e.power || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : <div className="empty"><strong>未能读取点名详情</strong><small>请点击刷新重试。</small></div>}
        </div>
      </div>
    </>
  );
}
