import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Antenna, ArrowLeft, CalendarClock, CheckCircle2, ClipboardCopy, Download, FileDown, Pencil, Plus, RadioTower, RefreshCw, Users, X,
} from 'lucide-react';
import { errorText, type NetEntry, type NetSession } from '../api';
import { useAuth, useWorkspace } from '../state';
import { ConfirmModal, EmptyState, Modal, Spinner, copyText, notify } from '../ui';
import { saveFile } from '../platform';

interface NewForm {
  relayCallsign: string;
  controlInput: string;
  controlOps: string[];
  relayParams: string;
  startTime: string;
}

interface EntryForm {
  callsign: string;
  qth: string;
  signalReport: string;
  equipment: string;
  antenna: string;
  power: string;
}

const emptyEntryForm: EntryForm = { callsign: '', qth: '', signalReport: '', equipment: '', antenna: '', power: '' };

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function localInputValue(date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function displayTime(iso?: string | null, withSeconds = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base;
}

function fileStamp(date = new Date()): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function csvCell(value: string): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function sessionTitle(session: Pick<NetSession, 'relayCallsign'>): string {
  return `${session.relayCallsign} 业余中继台点名活动`;
}

function buildTxt(session: NetSession): string {
  const entries = session.entries || [];
  const lines: string[] = [
    sessionTitle(session),
    `主控台：${session.controlOps.join('、')}`,
    `中继参数：${session.relayParams}`,
    `开始时间：${displayTime(session.startTime, true)}`,
    `结束时间：${displayTime(session.endTime, true)}`,
    `登记数量：${entries.length}`,
    '',
    '序号\t登记时间\t呼号\tQTH\t信号报告\t设备\t天馈\t功率',
  ];
  entries.forEach((entry, idx) => {
    lines.push([
      String(idx + 1), displayTime(entry.loggedAt, true), entry.callsign, entry.qth || '',
      entry.signalReport || '', entry.equipment || '', entry.antenna || '', entry.power || '',
    ].join('\t'));
  });
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

function buildCsv(session: NetSession): string {
  const rows = (session.entries || []).map((entry, idx) => [
    idx + 1, displayTime(entry.loggedAt, true), entry.callsign, entry.qth || '', entry.signalReport || '',
    entry.equipment || '', entry.antenna || '', entry.power || '',
  ]);
  const header = ['序号', '登记时间', '呼号', 'QTH', '信号报告', '设备', '天馈', '功率'];
  return `\ufeff${[header, ...rows].map((row) => row.map((cell) => csvCell(String(cell))).join(',')).join('\r\n')}\r\n`;
}

function safeFilePart(value: string): string {
  return (value || 'net').replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 24) || 'net';
}

export function NetRollCallPage() {
  const auth = useAuth();
  const { session, api, online } = auth;
  const { data } = useWorkspace();
  const [sessions, setSessions] = useState<NetSession[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<NetSession | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState<NewForm>({ relayCallsign: '', controlInput: '', controlOps: [], relayParams: '', startTime: localInputValue() });
  const [newError, setNewError] = useState('');
  const [creating, setCreating] = useState(false);
  const [entryForm, setEntryForm] = useState<EntryForm>(emptyEntryForm);
  const [entryError, setEntryError] = useState('');
  const [addingEntry, setAddingEntry] = useState(false);
  const [editEntry, setEditEntry] = useState<NetEntry | null>(null);
  const [editForm, setEditForm] = useState<EntryForm>(emptyEntryForm);
  const [editError, setEditError] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const callInputRef = useRef<HTMLInputElement | null>(null);

  const role = session?.user.role || 'member';
  const canUse = role === 'relay';

  const loadSessions = useCallback(async (silent = false) => {
    if (!api) return;
    if (!silent) setListLoading(true);
    try {
      const res = await api.get<{ sessions: NetSession[] }>('/api/net-sessions', 30000);
      setSessions(res.sessions || []);
      setError('');
    } catch (err) {
      if (!silent) setError(errorText(err));
    } finally {
      if (!silent) setListLoading(false);
    }
  }, [api]);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    if (!api) return;
    if (!silent) setDetailLoading(true);
    try {
      const res = await api.get<{ session: NetSession }>(`/api/net-sessions/${encodeURIComponent(id)}`, 30000);
      setSelected(res.session);
      setDetailError('');
    } catch (err) {
      if (!silent) setDetailError(errorText(err));
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api || !canUse) { setListLoading(false); return; }
    void loadSessions();
  }, [api, canUse, loadSessions]);

  useEffect(() => {
    if (!selectedId || !api || !canUse) return;
    void loadDetail(selectedId);
  }, [selectedId, api, canUse, loadDetail]);

  // Keep the live roll call reasonably fresh, including changes made on another device.
  useEffect(() => {
    if (!selectedId || !api || !online || selected?.status !== 'active') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadDetail(selectedId, true);
        void loadSessions(true);
      }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [selectedId, selected?.status, api, online, loadDetail, loadSessions]);

  const openNew = () => {
    const myCall = (data.profile.callsign || session?.user.callsign || '').toUpperCase();
    setNewForm({
      relayCallsign: myCall,
      controlInput: '',
      controlOps: myCall ? [myCall] : [],
      relayParams: '',
      startTime: localInputValue(),
    });
    setNewError('');
    setShowNew(true);
  };

  const addControlOp = () => {
    const parts = newForm.controlInput.split(/[\s,，、;；]+/).map((v) => v.trim().toUpperCase()).filter(Boolean);
    if (!parts.length) return;
    setNewForm((prev) => {
      const next = [...prev.controlOps];
      for (const part of parts) {
        if (!next.includes(part)) next.push(part);
      }
      return { ...prev, controlOps: next.slice(0, 12), controlInput: '' };
    });
  };

  const createSession = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!api) return;
    setNewError('');
    if (!newForm.relayCallsign.trim()) { setNewError('请输入中继呼号'); return; }
    if (newForm.controlOps.length === 0) { setNewError('请至少输入一个主控台呼号'); return; }
    if (!newForm.relayParams.trim()) { setNewError('请输入中继参数'); return; }
    const startDate = new Date(newForm.startTime);
    if (!newForm.startTime || Number.isNaN(startDate.getTime())) { setNewError('请选择点名开始时间'); return; }
    setCreating(true);
    try {
      const res = await api.post<{ session: NetSession }>('/api/net-sessions', {
        relayCallsign: newForm.relayCallsign.trim().toUpperCase(),
        controlOps: newForm.controlOps,
        relayParams: newForm.relayParams.trim(),
        startTime: startDate.toISOString(),
      }, 30000);
      setShowNew(false);
      setSelectedId(res.session.id);
      setSelected(res.session);
      await loadSessions(true);
      notify('点名场次已创建，可以开始登记', 'ok');
    } catch (err) {
      setNewError(errorText(err));
    } finally {
      setCreating(false);
    }
  };

  const addEntry = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!api || !selected || selected.status !== 'active' || addingEntry) return;
    setEntryError('');
    if (!entryForm.callsign.trim()) { setEntryError('请输入呼号'); return; }
    setAddingEntry(true);
    try {
      await api.post(`/api/net-sessions/${encodeURIComponent(selected.id)}/entries`, {
        callsign: entryForm.callsign.trim().toUpperCase(),
        qth: entryForm.qth.trim(),
        signalReport: entryForm.signalReport.trim(),
        equipment: entryForm.equipment.trim(),
        antenna: entryForm.antenna.trim(),
        power: entryForm.power.trim(),
      }, 30000);
      setEntryForm(emptyEntryForm);
      await loadSessions(true);
      setSelectedId(selected.id);
      await loadDetail(selected.id, true);
      callInputRef.current?.focus();
    } catch (err) {
      setEntryError(errorText(err));
    } finally {
      setAddingEntry(false);
    }
  };

  const saveEdit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!api || !selected || !editEntry || editBusy) return;
    setEditError('');
    if (!editForm.callsign.trim()) { setEditError('呼号不能为空'); return; }
    setEditBusy(true);
    try {
      await api.patch(`/api/net-sessions/${encodeURIComponent(selected.id)}/entries/${editEntry.id}`, {
        callsign: editForm.callsign.trim().toUpperCase(),
        qth: editForm.qth.trim(),
        signalReport: editForm.signalReport.trim(),
        equipment: editForm.equipment.trim(),
        antenna: editForm.antenna.trim(),
        power: editForm.power.trim(),
      }, 30000);
      setEditEntry(null);
      await loadDetail(selected.id, true);
      await loadSessions(true);
      notify('登记记录已修改', 'ok');
    } catch (err) {
      setEditError(errorText(err));
    } finally {
      setEditBusy(false);
    }
  };

  const completeSession = async () => {
    if (!api || !selected || completing) return;
    setCompleting(true);
    try {
      await api.post(`/api/net-sessions/${encodeURIComponent(selected.id)}/complete`, {}, 30000);
      setConfirmComplete(false);
      await loadDetail(selected.id, true);
      await loadSessions(true);
      notify('点名已完成，现在可以导出点名册', 'ok');
    } catch (err) {
      setDetailError(errorText(err));
    } finally {
      setCompleting(false);
    }
  };

  const exportSession = async (kind: 'txt' | 'csv') => {
    if (!selected || selected.status !== 'completed' || !selected.entries) return;
    setExportBusy(true);
    try {
      const base = `台网点名-${safeFilePart(selected.relayCallsign)}-${fileStamp()}`;
      const result = await saveFile(`${base}.${kind}`, kind === 'txt' ? buildTxt(selected) : buildCsv(selected), kind === 'txt' ? 'text/plain;charset=utf-8' : 'text/csv;charset=utf-8');
      if (result.ok) notify(result.message || '点名册已生成', 'ok');
      else if (!result.canceled) notify(result.message || '导出失败', 'err');
    } catch (err) {
      notify(errorText(err), 'err');
    } finally {
      setExportBusy(false);
    }
  };

  const copyLog = async () => {
    if (!selected) return;
    const ok = await copyText(buildTxt(selected).replace(/^\ufeff/, ''));
    notify(ok ? '点名册文本已复制' : '复制失败，请使用导出功能', ok ? 'ok' : 'err');
  };

  const listCount = useMemo(() => sessions.length, [sessions]);

  if (!canUse) {
    return (
      <>
        <div className="topbar"><div><h1>台网点名登记</h1><p>业余中继台点名活动登记与点名册导出。</p></div></div>
        <div className="card">
          <EmptyState icon={<RadioTower size={28} />} title="当前账户不能使用台网点名登记" text="只有中继台专用账户可以开启台网点名活动。如需使用，请联系管理员为你的账户设置“中继台专用账户”标签。" />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h1>台网点名登记</h1>
          <p>按中继台点名活动登记通联台网信息；登记内容实时上传服务器，管理员可在后台查看，完成后可导出点名册。</p>
        </div>
        <div className="btn-row">
          <button className="btn sm" onClick={() => void loadSessions()} disabled={!online || listLoading}><RefreshCw size={14} />刷新</button>
          <button className="btn primary" onClick={openNew} disabled={!online}><Plus size={15} />新建点名场次</button>
        </div>
      </div>

      {error && <div className="app-banner red"><span>读取点名场次失败：{error}</span></div>}

      {!selected && (
        <>
          <div className="net-list-head">
            <div><strong>我的点名场次</strong><span className="faint small">共 {listCount} 场；进行中的场次会优先显示</span></div>
          </div>
          {listLoading && sessions.length === 0 && <div className="card"><Spinner label="正在读取点名场次…" /></div>}
          {!listLoading && sessions.length === 0 && (
            <div className="card">
              <EmptyState
                icon={<RadioTower size={28} />}
                title="还没有点名场次"
                text="点击“新建点名场次”，填写中继呼号、主控台和中继参数后，即可开始台网点名登记。"
                action={<button className="btn primary" onClick={openNew} disabled={!online}><Plus size={15} />新建点名场次</button>}
              />
            </div>
          )}
          <div className="net-session-grid">
            {sessions.map((item) => (
              <button key={item.id} className={`card net-session-card ${item.status === 'active' ? 'active' : ''}`} onClick={() => setSelectedId(item.id)}>
                <div className="net-session-top">
                  <div>
                    <strong>{sessionTitle(item)}</strong>
                    <div className="faint small"><CalendarClock size={12} /> 开始 {displayTime(item.startTime)}</div>
                  </div>
                  <span className={`pill ${item.status === 'active' ? 'green' : 'blue'}`}>{item.status === 'active' ? '进行中' : '已完成'}</span>
                </div>
                <div className="net-session-meta">
                  <span><Users size={13} /> 主控台：{item.controlOps.join('、')}</span>
                  <span><RadioTower size={13} /> 已登记 {item.entryCount ?? 0} 台</span>
                </div>
                <div className="net-session-foot">
                  <span className="faint small">{item.status === 'active' ? '点击进入并继续登记' : '点击查看点名册与导出'}</span>
                  <span className="net-enter">进入 <ArrowLeft size={13} style={{ transform: 'rotate(180deg)' }} /></span>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {selected && (
        <>
          <div className="btn-row net-detail-nav">
            <button className="btn ghost sm" onClick={() => { setSelectedId(null); setSelected(null); setDetailError(''); void loadSessions(true); }}><ArrowLeft size={14} />返回场次列表</button>
            <button className="btn sm" onClick={() => void loadDetail(selected.id)} disabled={!online || detailLoading}><RefreshCw size={14} />刷新</button>
          </div>

          {detailLoading && !selected.entries && <div className="card"><Spinner label="正在读取点名记录…" /></div>}
          {detailError && <div className="app-banner red"><span>{detailError}</span></div>}

          <div className="card net-detail-card">
            <div className="net-detail-head">
              <div>
                <div className="net-title-line">
                  <h2>{sessionTitle(selected)}</h2>
                  <span className={`pill ${selected.status === 'active' ? 'green' : 'blue'}`}>{selected.status === 'active' ? '登记进行中' : '已完成'}</span>
                </div>
                <div className="net-detail-controls">
                  <span><Users size={14} /> 主控台：<strong>{selected.controlOps.join('、')}</strong></span>
                  <span><Antenna size={14} /> 中继参数：<strong>{selected.relayParams}</strong></span>
                </div>
              </div>
              <div className="btn-row">
                {selected.status === 'active' && (
                  <button className="btn danger" onClick={() => setConfirmComplete(true)} disabled={!online}><CheckCircle2 size={15} />结束点名</button>
                )}
                {selected.status === 'completed' && (
                  <>
                    <button className="btn primary" onClick={() => void exportSession('txt')} disabled={exportBusy || !online}><FileDown size={15} />{exportBusy ? '导出中…' : '导出点名册 TXT'}</button>
                    <button className="btn" onClick={() => void exportSession('csv')} disabled={exportBusy || !online}><Download size={15} />导出 CSV</button>
                    <button className="btn" onClick={() => void copyLog()} disabled={exportBusy}><ClipboardCopy size={15} />复制点名册</button>
                  </>
                )}
              </div>
            </div>
            <div className="net-meta-grid">
              <div><span>开始时间</span><strong>{displayTime(selected.startTime, true)}</strong></div>
              <div><span>结束时间</span><strong>{displayTime(selected.endTime, true)}</strong></div>
              <div><span>登记数量</span><strong>{selected.entries?.length ?? selected.entryCount ?? 0} 台</strong></div>
              <div><span>服务器场次</span><strong className="mono">{selected.id.slice(0, 14)}…</strong></div>
            </div>
            {selected.status === 'completed' && <div className="field-hint net-export-hint">导出文件首行为“{selected.relayCallsign} 业余中继台点名活动”，随后是主控台呼号与中继参数，下方为登记台网信息。TXT 适合直接发送或复制到公告，CSV 仅包含明细表。</div>}
          </div>

          {selected.status === 'active' && (
            <div className="card net-entry-form-card">
              <div className="card-title">
                <h3><Plus size={16} />添加登记</h3>
                <span className="hint">登记时间由服务器读取当前时间自动写入；登记后可在下方修改</span>
              </div>
              {entryError && <div className="form-error">{entryError}</div>}
              <form onSubmit={addEntry} className="net-entry-form">
                <div className="field"><label>呼号 <strong>*</strong></label><input ref={callInputRef} className="input" value={entryForm.callsign} onChange={(e) => setEntryForm((p) => ({ ...p, callsign: e.target.value }))} placeholder="如 BG4XXX" autoCapitalize="characters" disabled={addingEntry} /></div>
                <div className="field"><label>QTH</label><input className="input" value={entryForm.qth} onChange={(e) => setEntryForm((p) => ({ ...p, qth: e.target.value }))} placeholder="所在位置/区县" disabled={addingEntry} /></div>
                <div className="field"><label>信号报告</label><input className="input" value={entryForm.signalReport} onChange={(e) => setEntryForm((p) => ({ ...p, signalReport: e.target.value }))} placeholder="如 59" disabled={addingEntry} /></div>
                <div className="field"><label>设备</label><input className="input" value={entryForm.equipment} onChange={(e) => setEntryForm((p) => ({ ...p, equipment: e.target.value }))} placeholder="电台型号" disabled={addingEntry} /></div>
                <div className="field"><label>天馈</label><input className="input" value={entryForm.antenna} onChange={(e) => setEntryForm((p) => ({ ...p, antenna: e.target.value }))} placeholder="天线/馈线" disabled={addingEntry} /></div>
                <div className="field"><label>功率</label><input className="input" value={entryForm.power} onChange={(e) => setEntryForm((p) => ({ ...p, power: e.target.value }))} placeholder="如 5W" disabled={addingEntry} /></div>
                <div className="field net-entry-submit">
                  <button className="btn primary" type="submit" disabled={!online || addingEntry}><Plus size={15} />{addingEntry ? '正在登记…' : '插入点名日志'}</button>
                </div>
              </form>
            </div>
          )}

          <div className="card net-registered-card">
            <div className="card-title">
              <h3><RadioTower size={16} />登记台网信息</h3>
              <span className="hint">{selected.entries?.length ?? 0} 条</span>
            </div>
            {!selected.entries || selected.entries.length === 0 ? (
              <EmptyState icon={<RadioTower size={26} />} title="还没有登记记录" text={selected.status === 'active' ? '在上方填写呼号和其他台网信息后插入日志。' : '本场点名没有登记记录。'} />
            ) : (
              <div className="net-entry-list">
                {selected.entries.map((entry, idx) => (
                  <article key={entry.id} className="net-entry-item">
                    <div className="net-entry-item-head">
                      <div className="net-entry-id">
                        <span className="net-seq">{idx + 1}</span>
                        <strong>{entry.callsign}</strong>
                        <span className="faint small">{displayTime(entry.loggedAt, true)}</span>
                      </div>
                      <button className="icon-btn sm" title="修改登记记录" onClick={() => { setEditEntry(entry); setEditForm({ callsign: entry.callsign, qth: entry.qth, signalReport: entry.signalReport, equipment: entry.equipment, antenna: entry.antenna, power: entry.power }); setEditError(''); }}><Pencil size={14} /></button>
                    </div>
                    <div className="net-entry-fields">
                      <span><em>QTH</em>{entry.qth || '—'}</span>
                      <span><em>信号报告</em>{entry.signalReport || '—'}</span>
                      <span><em>设备</em>{entry.equipment || '—'}</span>
                      <span><em>天馈</em>{entry.antenna || '—'}</span>
                      <span><em>功率</em>{entry.power || '—'}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {showNew && (
        <Modal
          title="新建点名场次"
          subtitle="场次创建后开始登记；登记记录会实时上传到服务器。"
          onClose={() => { if (!creating) setShowNew(false); }}
          size="md"
          footer={<><button className="btn ghost" onClick={() => setShowNew(false)} disabled={creating}>取消</button><button className="btn primary" onClick={() => void createSession()} disabled={!online || creating}>{creating ? '正在创建…' : '创建并开始点名'}</button></>}
        >
          {newError && <div className="form-error">{newError}</div>}
          <form onSubmit={createSession}>
            <div className="form-grid cols-2">
              <div className="field">
                <label>中继呼号 <strong>*</strong></label>
                <input className="input" value={newForm.relayCallsign} onChange={(e) => setNewForm((p) => ({ ...p, relayCallsign: e.target.value.toUpperCase() }))} placeholder="如 BG4XXX 或 BG4XXX/R" disabled={creating} />
              </div>
              <div className="field">
                <label>点名开始时间 <strong>*</strong></label>
                <input className="input" type="datetime-local" value={newForm.startTime} onChange={(e) => setNewForm((p) => ({ ...p, startTime: e.target.value }))} disabled={creating} />
              </div>
            </div>
            <div className="field">
              <label>主控台呼号 <strong>*</strong> <span className="field-hint">可添加多个</span></label>
              <div className="net-control-box">
                {newForm.controlOps.map((op) => (
                  <span key={op} className="chip net-control-chip">{op}<button type="button" title="移除主控台" onClick={() => setNewForm((p) => ({ ...p, controlOps: p.controlOps.filter((v) => v !== op) }))} disabled={creating}><X size={12} /></button></span>
                ))}
              </div>
              <div className="net-control-add">
                <input className="input" value={newForm.controlInput} onChange={(e) => setNewForm((p) => ({ ...p, controlInput: e.target.value.toUpperCase() }))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addControlOp(); } }} placeholder="输入主控台呼号后按回车添加" disabled={creating} />
                <button type="button" className="btn sm" onClick={addControlOp} disabled={creating}>添加</button>
              </div>
            </div>
            <div className="field">
              <label>中继参数 <strong>*</strong></label>
              <textarea className="input" rows={3} value={newForm.relayParams} onChange={(e) => setNewForm((p) => ({ ...p, relayParams: e.target.value }))} placeholder="例如：下行 439.xxx MHz，上行 434.xxx MHz，哑音 88.5 Hz，模拟/数字模式等" disabled={creating} />
            </div>
          </form>
        </Modal>
      )}

      {editEntry && (
        <Modal
          title="修改点名登记"
          subtitle={`${selected?.relayCallsign || ''} 点名场次；原始登记时间 ${displayTime(editEntry.loggedAt, true)} 不变。`}
          onClose={() => { if (!editBusy) setEditEntry(null); }}
          size="md"
          footer={<><button className="btn ghost" onClick={() => setEditEntry(null)} disabled={editBusy}>取消</button><button className="btn primary" onClick={() => void saveEdit()} disabled={editBusy || !online}>{editBusy ? '保存中…' : '保存修改'}</button></>}
        >
          {editError && <div className="form-error">{editError}</div>}
          <form onSubmit={saveEdit}>
            <div className="form-grid cols-2">
              <div className="field"><label>呼号 <strong>*</strong></label><input className="input" value={editForm.callsign} onChange={(e) => setEditForm((p) => ({ ...p, callsign: e.target.value.toUpperCase() }))} disabled={editBusy} /></div>
              <div className="field"><label>QTH</label><input className="input" value={editForm.qth} onChange={(e) => setEditForm((p) => ({ ...p, qth: e.target.value }))} disabled={editBusy} /></div>
              <div className="field"><label>信号报告</label><input className="input" value={editForm.signalReport} onChange={(e) => setEditForm((p) => ({ ...p, signalReport: e.target.value }))} disabled={editBusy} /></div>
              <div className="field"><label>设备</label><input className="input" value={editForm.equipment} onChange={(e) => setEditForm((p) => ({ ...p, equipment: e.target.value }))} disabled={editBusy} /></div>
              <div className="field"><label>天馈</label><input className="input" value={editForm.antenna} onChange={(e) => setEditForm((p) => ({ ...p, antenna: e.target.value }))} disabled={editBusy} /></div>
              <div className="field"><label>功率</label><input className="input" value={editForm.power} onChange={(e) => setEditForm((p) => ({ ...p, power: e.target.value }))} disabled={editBusy} /></div>
            </div>
          </form>
        </Modal>
      )}

      {confirmComplete && selected && (
        <ConfirmModal
          title="结束本场点名？"
          message={<><p>结束后场次会变为“已完成”，并立即停止添加新的登记记录；下方已有内容仍可修改，管理员后台也会看到完成状态。</p><p>完成后将显示点名册导出按钮：<strong>{sessionTitle(selected)}</strong>。</p></>}
          confirmLabel="结束点名"
          danger
          busy={completing}
          onCancel={() => { if (!completing) setConfirmComplete(false); }}
          onConfirm={() => void completeSession()}
        />
      )}
    </>
  );
}
