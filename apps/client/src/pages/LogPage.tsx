import { useEffect, useMemo, useState } from 'react';
import {
  BANDS, QSL_PROVIDERS, QSL_STATUS_LABELS, compareQsoChronological, countByCall, createDefaultLogbook, exportAdif, exportCsv,
  findDuplicateQsoIds, findWorkedBefore, formatUtcForDisplay, importAdifToQsos, isConfirmedAny, newId, normalizeCall,
  parseAdif, qslStatusFromDate, type AdifParseResult, type Logbook, type Qso, type QslProvider,
} from '@tingbo/core';
import {
  AlertTriangle, BookOpen, Check, ChevronDown, ChevronUp, Clock, Copy, Download, FileText, Filter, MapPin, Pencil, Plus,
  Satellite, Search, Trash2, Upload, X,
} from 'lucide-react';
import { useWorkspace } from '../state';
import { ConfirmModal, EmptyState, Modal, notify, copyText, formatUtcQso, formatLocalTime } from '../ui';
import { downloadFilename, saveFile } from '../platform';

interface LogPageProps {
  onNewQso: (logbookId?: string) => void;
  onEditQso: (qso: Qso) => void;
  initialQuery?: string;
  adifEnabled?: boolean;
}

type QslFilter = 'all' | 'confirmed' | 'unconfirmed' | `confirmed:${QslProvider}`;

interface ImportPreview {
  fileName: string;
  parsed: AdifParseResult;
  validCount: number;
  skippedCount: number;
  warnings: string[];
  errors: string[];
  duplicateIds: Set<string>;
  previewQsos: Qso[];
  imported: Qso[];
  uniqueCalls: number;
  programId: string;
}

function workedSummary(qsos: Qso[]): string {
  if (qsos.length === 0) return '';
  return `曾通联 ${qsos.length} 次`;
}

export function LogPage({ onNewQso, onEditQso, initialQuery, adifEnabled = true }: LogPageProps) {
  const { data, update, deleteQso, addLogbook, updateLogbook, deleteLogbook } = useWorkspace();
  const [selectedLogbookId, setSelectedLogbookId] = useState<string>('all');
  const [query, setQuery] = useState(initialQuery || '');
  useEffect(() => {
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [initialQuery]);
  const [bandFilter, setBandFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [qslFilter, setQslFilter] = useState<QslFilter>('all');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [visibleCount, setVisibleCount] = useState(50);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showLogbooks, setShowLogbooks] = useState(false);

  // Import state
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importTarget, setImportTarget] = useState<string>(data.logbooks[0]?.id || 'main');
  const [importSkipDuplicates, setImportSkipDuplicates] = useState(true);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  // Export state
  const [exportScope, setExportScope] = useState<'filtered' | 'logbook' | 'all'>('filtered');
  const [exportFormat, setExportFormat] = useState<'adif' | 'csv'>('adif');
  const [exporting, setExporting] = useState(false);

  // Logbook management state
  const [newLogbookName, setNewLogbookName] = useState('');
  const [newLogbookDesc, setNewLogbookDesc] = useState('');
  const [editingLogbook, setEditingLogbook] = useState<{ id: string; name: string; description: string } | null>(null);
  const [deleteLogbookId, setDeleteLogbookId] = useState<string | null>(null);

  const logbookById = useMemo(() => new Map(data.logbooks.map((lb) => [lb.id, lb])), [data.logbooks]);
  const callCounts = useMemo(() => countByCall(data.qsos), [data.qsos]);
  const bands = useMemo(() => {
    const order = new Map(BANDS.map((b, i) => [b.id, i]));
    return Array.from(new Set(data.qsos.map((q) => q.band).filter(Boolean))).sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b));
  }, [data.qsos]);
  const modes = useMemo(() => Array.from(new Set(data.qsos.map((q) => q.mode).filter(Boolean))).sort(), [data.qsos]);

  useEffect(() => {
    if (selectedLogbookId !== 'all' && !logbookById.has(selectedLogbookId)) setSelectedLogbookId('all');
  }, [selectedLogbookId, logbookById]);

  useEffect(() => {
    if (importTarget && !logbookById.has(importTarget)) setImportTarget(data.logbooks[0]?.id || 'main');
  }, [data.logbooks, logbookById, importTarget]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data.qsos.filter((qso) => {
      if (selectedLogbookId !== 'all' && qso.logbookId !== selectedLogbookId) return false;
      if (bandFilter && qso.band !== bandFilter) return false;
      if (modeFilter && qso.mode !== modeFilter) return false;
      if (qslFilter === 'confirmed' && !isConfirmedAny(qso)) return false;
      if (qslFilter === 'unconfirmed' && isConfirmedAny(qso)) return false;
      if (qslFilter.startsWith('confirmed:')) {
        const provider = qslFilter.split(':')[1] as QslProvider;
        if (qso.confirmations?.[provider]?.status !== 'confirmed') return false;
      }
      if (q) {
        const hay = [
          qso.call, qso.country, qso.name, qso.qth, qso.grid, qso.vuccGrids, qso.iota, qso.notes, qso.comment, qso.qslVia,
          qso.satellite, qso.satMode, qso.prefix, qso.state, qso.operator, qso.mode, qso.band, qso.dxcc !== undefined ? String(qso.dxcc) : '',
          qso.confirmations?.paper?.status, qso.timeOn, qso.qsoDate,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return list.sort((a, b) => (sort === 'newest' ? compareQsoChronological(a, b) : -compareQsoChronological(a, b)));
  }, [data.qsos, selectedLogbookId, bandFilter, modeFilter, qslFilter, query, sort]);

  useEffect(() => { setVisibleCount(50); }, [query, bandFilter, modeFilter, qslFilter, sort, selectedLogbookId]);

  const activeFilterCount = [bandFilter, modeFilter, qslFilter !== 'all' ? qslFilter : '', query.trim()].filter(Boolean).length;
  const detailQso = detailId ? data.qsos.find((q) => q.id === detailId) || null : null;
  const detailWorked = useMemo(() => (detailQso ? findWorkedBefore(data.qsos, detailQso.call, detailQso.id) : []), [data.qsos, detailQso]);
  const deleteLogbookTarget = deleteLogbookId ? logbookById.get(deleteLogbookId) : undefined;

  const clearFilters = () => { setQuery(''); setBandFilter(''); setModeFilter(''); setQslFilter('all'); };

  /* ---------------- Logbook modal state helpers ---------------- */
  const openLogbooks = () => {
    setNewLogbookName(''); setNewLogbookDesc(''); setEditingLogbook(null); setShowLogbooks(true);
  };
  const createLogbook = () => {
    const name = newLogbookName.trim();
    if (!name) { notify('请输入日志簿名称', 'err'); return; }
    const created = addLogbook(name, newLogbookDesc.trim());
    setNewLogbookName(''); setNewLogbookDesc('');
    setSelectedLogbookId(created.id);
    notify(`日志簿「${created.name}」已创建`, 'ok');
  };
  const saveLogbookEdit = () => {
    if (!editingLogbook) return;
    if (!editingLogbook.name.trim()) { notify('日志簿名称不能为空', 'err'); return; }
    updateLogbook(editingLogbook.id, { name: editingLogbook.name.trim(), description: editingLogbook.description.trim() });
    setEditingLogbook(null);
    notify('日志簿已更新', 'ok');
  };
  const confirmDeleteLogbook = () => {
    if (!deleteLogbookId) return;
    const target = logbookById.get(deleteLogbookId);
    const ok = deleteLogbook(deleteLogbookId);
    setDeleteLogbookId(null);
    if (ok) {
      if (selectedLogbookId === deleteLogbookId) setSelectedLogbookId('all');
      notify(`日志簿「${target?.name || ''}」已删除，里面的 QSO 已移动到其他日志簿`, 'ok');
    } else {
      notify('至少需要保留一个日志簿', 'err');
    }
  };

  /* ---------------- Import ---------------- */
  const resetImport = () => {
    setImportFile(null); setPreview(null); setImportError(''); setImporting(false);
  };
  const closeImport = () => { if (importing) return; resetImport(); setShowImport(false); };

  const handleImportFile = async (file: File | null) => {
    setImportError('');
    if (!file) return;
    setImportFile(file);
    setPreview(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseAdif(new Uint8Array(buffer));
      if (parsed.records.length === 0 && parsed.errors.length === 0) {
        setImportError('未在文件中发现任何 QSO 记录。请确认它是有效的 ADIF（.adi / .adif）文件。');
        return;
      }
      const target = logbookById.has(importTarget) ? importTarget : data.logbooks[0]?.id || 'main';
      const result = importAdifToQsos(parsed, { logbookId: target });
      const duplicates = findDuplicateQsoIds(data.qsos, result.qsos);
      const programId = String(parsed.header.PROGRAMID || parsed.header.ProgramID || '');
      setPreview({
        fileName: file.name, parsed, validCount: result.qsos.length, skippedCount: result.skipped.length,
        warnings: [...result.warnings, ...result.errors], errors: result.errors, duplicateIds: duplicates,
        previewQsos: result.qsos, imported: result.qsos, uniqueCalls: new Set(result.qsos.map((q) => normalizeCall(q.call))).size,
        programId,
      });
    } catch (err: any) {
      setImportError(err?.message || '读取文件失败');
    }
  };

  const runImport = () => {
    if (!preview) return;
    if (preview.validCount === 0) { setImportError('没有可导入的有效 QSO 记录'); return; }
    setImporting(true);
    const target = logbookById.has(importTarget) ? importTarget : data.logbooks[0]?.id || 'main';
    const toImport = preview.imported
      .filter((q) => !(importSkipDuplicates && preview.duplicateIds.has(q.id)))
      .map((q) => ({ ...q, id: newId('qso'), logbookId: target, createdAt: q.createdAt, updatedAt: new Date().toISOString() }));
    if (toImport.length === 0) {
      setImporting(false);
      notify('所有记录都已存在，没有导入新的 QSO', 'info');
      setShowImport(false); resetImport();
      return;
    }
    update((prev) => ({ ...prev, qsos: [...prev.qsos, ...toImport], updatedAt: new Date().toISOString() }));
    const skippedDup = preview.validCount - toImport.length;
    notify(`已导入 ${toImport.length} 条 QSO${preview.skippedCount ? `（文件中有 ${preview.skippedCount} 条记录无效）` : ''}${skippedDup ? `，跳过 ${skippedDup} 条重复记录` : ''}`, 'ok');
    setImporting(false);
    setShowImport(false); resetImport();
  };

  /* ---------------- Export ---------------- */
  const exportQsos = useMemo(() => {
    if (exportScope === 'all') return [...data.qsos].sort(compareQsoChronological);
    if (exportScope === 'logbook') {
      const list = selectedLogbookId === 'all' ? data.qsos : data.qsos.filter((q) => q.logbookId === selectedLogbookId);
      return [...list].sort(compareQsoChronological);
    }
    return filtered;
  }, [exportScope, data.qsos, filtered, selectedLogbookId]);

  const runExport = async () => {
    if (exportQsos.length === 0) { notify('没有可导出的 QSO', 'err'); return; }
    setExporting(true);
    try {
      const prefix = exportScope === 'filtered' ? 'TingboLog-filtered' : exportScope === 'logbook' ? 'TingboLog-logbook' : 'TingboLog-all';
      if (exportFormat === 'adif') {
        const doc = exportAdif(exportQsos, { includeHeader: true });
        const result = await saveFile(downloadFilename(prefix, 'adi'), doc, 'text/plain;charset=utf-8');
        if (!result.canceled) notify(result.ok ? `已导出 ${exportQsos.length} 条 QSO 为 ADIF${result.path ? `：${result.path}` : ''}` : (result.message || '导出失败'), result.ok ? 'ok' : 'err');
      } else {
        const doc = exportCsv(exportQsos, data.logbooks);
        const result = await saveFile(downloadFilename(prefix, 'csv'), doc, 'text/csv;charset=utf-8');
        if (!result.canceled) notify(result.ok ? `已导出 ${exportQsos.length} 条 QSO 为 CSV${result.path ? `：${result.path}` : ''}` : (result.message || '导出失败'), result.ok ? 'ok' : 'err');
      }
      if (exportFormat === 'adif') setShowExport(false);
    } catch (err: any) {
      notify(err?.message || '导出失败', 'err');
    } finally {
      setExporting(false);
    }
  };

  const selectLogbookForNew = () => onNewQso(selectedLogbookId !== 'all' ? selectedLogbookId : data.logbooks[0]?.id);

  const qslBadges = (qso: Qso) => {
    const confirmed = QSL_PROVIDERS.filter((p) => qso.confirmations?.[p.id]?.status === 'confirmed');
    if (confirmed.length === 0) return <span className="faint small">未确认</span>;
    return (
      <span className="qsl-badge-row">
        {confirmed.map((p) => <span key={p.id} className="qsl-badge" style={{ borderColor: `${p.color}66`, color: p.color }} title={`${p.name} 已确认`}>{p.short}</span>)}
      </span>
    );
  };

  return (
    <>
      <div className="topbar">
        <div><h1>通联日志</h1><p>管理、检索并交换你的 QSO。输入呼号时会提示“曾通联”，避免遗漏老朋友。</p></div>
        <div className="top-actions">
          {adifEnabled && <button className="btn" onClick={() => setShowImport(true)}><Upload size={15} />导入 ADIF</button>}
          {adifEnabled && <button className="btn" onClick={() => setShowExport(true)}><Download size={15} />导出</button>}
          <button className="btn primary" onClick={selectLogbookForNew}><Plus size={16} />新增 QSO</button>
        </div>
      </div>

      <div className="card filter-card">
        <div className="toolbar log-toolbar">
          <div className="search">
            <Search size={16} />
            <input className="input" placeholder="搜索呼号、国家、网格、IOTA、备注、模式…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <select className="select" aria-label="日志簿" value={selectedLogbookId} onChange={(e) => setSelectedLogbookId(e.target.value)}>
            <option value="all">全部日志簿（{data.qsos.length}）</option>
            {data.logbooks.map((lb) => <option key={lb.id} value={lb.id}>{lb.name}（{data.qsos.filter((q) => q.logbookId === lb.id).length}）</option>)}
          </select>
          <button className="btn" onClick={openLogbooks}><BookOpen size={14} />日志簿</button>
        </div>
        <div className="toolbar log-toolbar second">
          <span className="filter-label"><Filter size={14} />筛选</span>
          <select className="select" aria-label="波段" value={bandFilter} onChange={(e) => setBandFilter(e.target.value)}>
            <option value="">全部波段</option>
            {bands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <select className="select" aria-label="模式" value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
            <option value="">全部模式</option>
            {modes.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <select className="select" aria-label="QSL 状态" value={qslFilter} onChange={(e) => setQslFilter(e.target.value as QslFilter)}>
            <option value="all">全部 QSL 状态</option>
            <option value="confirmed">已确认（任意方式）</option>
            <option value="unconfirmed">未确认</option>
            {QSL_PROVIDERS.map((p) => <option key={p.id} value={`confirmed:${p.id}`}>{p.name} 已确认</option>)}
          </select>
          <select className="select" aria-label="排序" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'oldest')}>
            <option value="newest">最新在前</option>
            <option value="oldest">最早在前</option>
          </select>
          {activeFilterCount > 0 && <button className="btn ghost" onClick={clearFilters}><X size={13} />清除筛选（{activeFilterCount}）</button>}
        </div>
        <div className="result-line">
          <span>共 <strong>{filtered.length}</strong> 条结果{filtered.length !== data.qsos.length ? `（全部 ${data.qsos.length} 条）` : ''}</span>
          <span className="faint">当前显示 {Math.min(filtered.length, visibleCount)} 条</span>
        </div>
      </div>

      {data.qsos.length === 0 ? (
        <div className="card">
          <EmptyState icon={<BookOpen size={34} />} title="日志簿还是空的" text="手动新增第一条 QSO，或导入已有的 ADIF 文件。时间统一使用 UTC。"
            action={<div className="btn-row"><button className="btn primary" onClick={selectLogbookForNew}><Plus size={16} />新增 QSO</button>{adifEnabled && <button className="btn" onClick={() => setShowImport(true)}><Upload size={15} />导入 ADIF</button>}</div>} />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card"><EmptyState icon={<Search size={32} />} title="没有符合条件的 QSO" text="调整搜索关键词或筛选条件，或清除筛选查看全部记录。" action={<button className="btn" onClick={clearFilters}>清除筛选</button>} /></div>
      ) : (
        <>
          <div className="qso-table-wrap card only-desktop">
            <table className="qso-table">
              <thead><tr><th>呼号</th><th>UTC 时间</th><th>波段 / 模式</th><th>信号</th><th>卫星 / 网格</th><th>QSL 确认</th><th></th></tr></thead>
              <tbody>
                {filtered.slice(0, visibleCount).map((qso) => {
                  const count = callCounts.get(normalizeCall(qso.call)) || 0;
                  const lb = logbookById.get(qso.logbookId);
                  return (
                    <tr key={qso.id} onClick={() => setDetailId(qso.id)} className="clickable-row">
                      <td>
                        <div className="call-cell"><span className="mono call-main">{qso.call}</span>{count > 1 && <span className="worked-tag">曾通联 ×{count}</span>}</div>
                        <div className="faint small">{qso.country || '—'}{qso.name ? ` · ${qso.name}` : ''}</div>
                      </td>
                      <td><div className="mono">{formatUtcForDisplay(qso.qsoDate, qso.timeOn).replace(' UTC', '')}</div><div className="faint small">UTC{lb && selectedLogbookId === 'all' ? ` · ${lb.name}` : ''}</div></td>
                      <td><div className="btn-row tight"><span className="pill teal">{qso.band}</span><span className="pill neutral">{qso.mode}</span></div>{qso.freq ? <div className="faint small" style={{ marginTop: 4 }}>{qso.freq} MHz</div> : null}</td>
                      <td><div className="mono small">{qso.rstSent} / {qso.rstRcvd}</div><div className="faint small">发送 / 收到</div></td>
                      <td>{qso.satellite ? <div className="btn-row tight"><span className="pill blue"><Satellite size={11} />{qso.satellite}</span>{qso.satMode && <span className="faint small">{qso.satMode}</span>}</div> : <span className="faint small">—</span>}{qso.grid && <div className="faint small mono" style={{ marginTop: 4 }}><MapPin size={11} style={{ verticalAlign: -1 }} /> {qso.grid}</div>}</td>
                      <td>{qslBadges(qso)}</td>
                      <td>
                        <div className="row-actions">
                          <button className="icon-btn sm" title="编辑 QSO" onClick={(e) => { e.stopPropagation(); onEditQso(qso); }}><Pencil size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="qso-cards only-mobile">
            {filtered.slice(0, visibleCount).map((qso) => {
              const count = callCounts.get(normalizeCall(qso.call)) || 0;
              return (
                <button key={qso.id} className="qso-card card" onClick={() => setDetailId(qso.id)}>
                  <div className="qso-card-top">
                    <div><div className="call-cell"><span className="mono call-main">{qso.call}</span>{count > 1 && <span className="worked-tag">曾通联 ×{count}</span>}</div><div className="faint small">{qso.country || '—'}{qso.name ? ` · ${qso.name}` : ''}</div></div>
                    <div className="qso-card-right"><span className="mono small">{formatUtcForDisplay(qso.qsoDate, qso.timeOn).replace(' UTC', '')}</span><span className="faint small">UTC</span></div>
                  </div>
                  <div className="qso-card-pills">
                    <span className="pill teal">{qso.band}</span><span className="pill neutral">{qso.mode}</span>
                    {qso.satellite && <span className="pill blue"><Satellite size={11} />{qso.satellite}</span>}
                    {qso.grid && <span className="pill neutral"><MapPin size={11} />{qso.grid}</span>}
                  </div>
                  <div className="qso-card-bottom">
                    <span className="small mono">RST {qso.rstSent} / {qso.rstRcvd}</span>
                    {qslBadges(qso)}
                  </div>
                </button>
              );
            })}
          </div>

          {filtered.length > visibleCount && (
            <div className="load-more"><button className="btn" onClick={() => setVisibleCount((v) => v + 50)}>显示更多（还有 {filtered.length - visibleCount} 条）</button></div>
          )}
        </>
      )}

      {/* QSO 详情 */}
      {detailQso && (
        <Modal title={detailQso.call} subtitle={`${detailQso.country || '未知实体'} · ${formatUtcQso(detailQso)}`} size="lg" onClose={() => setDetailId(null)}
          footer={
            <>
              <button className="btn danger" onClick={() => setConfirmDeleteId(detailQso.id)}><Trash2 size={14} />删除</button>
              <div style={{ flex: 1 }} />
              <button className="btn ghost" onClick={() => setDetailId(null)}>关闭</button>
              <button className="btn primary" onClick={() => { onEditQso(detailQso); setDetailId(null); }}><Pencil size={14} />编辑 QSO</button>
            </>
          }
        >
          <div className="detail-top">
            <div className="detail-call-row">
              <span className="mono detail-call">{detailQso.call}</span>
              <button className="icon-btn sm" title="复制呼号" onClick={() => void copyText(detailQso.call).then((ok) => notify(ok ? '呼号已复制' : '复制失败', ok ? 'ok' : 'err'))}><Copy size={13} /></button>
              {callCounts.get(normalizeCall(detailQso.call))! > 1 && <span className="worked-tag">曾通联 ×{callCounts.get(normalizeCall(detailQso.call))}</span>}
            </div>
            <div className="detail-tags">
              <span className="pill teal">{detailQso.band}</span>
              <span className="pill neutral">{detailQso.mode}</span>
              {detailQso.satellite && <span className="pill blue"><Satellite size={12} />{detailQso.satellite}{detailQso.satMode ? ` · ${detailQso.satMode}` : ''}</span>}
              {detailQso.iota && <span className="pill amber">IOTA {detailQso.iota}</span>}
              {detailQso.grid && <span className="pill neutral"><MapPin size={12} />{detailQso.grid}</span>}
              {detailQso.confirmations && isConfirmedAny(detailQso) ? <span className="pill green"><Check size={12} />已确认</span> : <span className="pill">未确认</span>}
            </div>
          </div>
          <div className="detail-grid">
            <div><span className="detail-k">UTC 日期</span><span className="detail-v mono">{detailQso.qsoDate}</span></div>
            <div><span className="detail-k">UTC 时间</span><span className="detail-v mono">{detailQso.timeOn.slice(0, 2)}:{detailQso.timeOn.slice(2, 4)}:{detailQso.timeOn.slice(4, 6)}</span></div>
            <div><span className="detail-k">本地时间</span><span className="detail-v">{formatLocalTime(`${detailQso.qsoDate}T${detailQso.timeOn.slice(0, 2)}:${detailQso.timeOn.slice(2, 4)}:${detailQso.timeOn.slice(4, 6)}Z`)}</span></div>
            <div><span className="detail-k">频率</span><span className="detail-v">{detailQso.freq ? `${detailQso.freq} MHz` : '—'}</span></div>
            <div><span className="detail-k">信号报告（发送 / 收到）</span><span className="detail-v mono">{detailQso.rstSent} / {detailQso.rstRcvd}</span></div>
            <div><span className="detail-k">DXCC / CQ / ITU</span><span className="detail-v">{detailQso.dxcc ?? '—'} · {detailQso.cqZone ?? '—'} · {detailQso.ituZone ?? '—'}</span></div>
            <div><span className="detail-k">大洲 / WPX 前缀</span><span className="detail-v">{detailQso.continent || '—'} · {detailQso.prefix || '—'}</span></div>
            <div><span className="detail-k">州 / 省</span><span className="detail-v">{detailQso.state || '—'}</span></div>
            <div><span className="detail-k">对方姓名 / QTH</span><span className="detail-v">{[detailQso.name, detailQso.qth].filter(Boolean).join(' · ') || '—'}</span></div>
            <div><span className="detail-k">QSL 路由 / 功率</span><span className="detail-v">{[detailQso.qslVia, detailQso.txPower].filter(Boolean).join(' · ') || '—'}</span></div>
            <div><span className="detail-k">日志簿</span><span className="detail-v">{logbookById.get(detailQso.logbookId)?.name || '—'}</span></div>
            <div><span className="detail-k">记录时间</span><span className="detail-v">{formatLocalTime(detailQso.createdAt)}</span></div>
          </div>
          {detailWorked.length > 0 && (
            <div className="detail-block">
              <div className="detail-block-title"><Clock size={14} />此前与 {detailQso.call} 的通联（{detailWorked.length} 次）</div>
              <div className="worked-list">
                {detailWorked.slice(0, 5).map((q) => (
                  <div className="worked-row" key={q.id}>
                    <span className="mono small">{formatUtcForDisplay(q.qsoDate, q.timeOn).replace(' UTC', '')}</span>
                    <span className="pill neutral">{q.band}</span><span className="pill neutral">{q.mode}</span>
                    {q.satellite && <span className="pill blue">{q.satellite}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="detail-block">
            <div className="detail-block-title"><Check size={14} />QSL 确认状态</div>
            <div className="qsl-detail-grid">
              {QSL_PROVIDERS.map((p) => {
                const status = detailQso.confirmations?.[p.id];
                return (
                  <div key={p.id} className={`qsl-detail-item ${status?.status === 'confirmed' ? 'confirmed' : ''}`}>
                    <span className="qsl-dot" style={{ background: p.color }} />
                    <span className="qsl-name">{p.name}</span>
                    <span className={`qsl-state ${status?.status || 'none'}`}>{QSL_STATUS_LABELS[status?.status || 'none']}</span>
                    <span className="faint small">{status?.date || '—'}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {(detailQso.notes || detailQso.comment) && (
            <div className="detail-block">
              <div className="detail-block-title"><FileText size={14} />备注</div>
              <div className="detail-notes">{detailQso.notes || detailQso.comment}</div>
            </div>
          )}
          {Object.keys(detailQso.extra || {}).length > 0 && (
            <details className="detail-extra">
              <summary>ADIF 附加字段（{Object.keys(detailQso.extra || {}).length} 个，导入导出时保留）</summary>
              <div className="extra-grid">
                {Object.entries(detailQso.extra || {}).map(([k, v]) => <div key={k}><span className="mono">{k}</span><span>{v}</span></div>)}
              </div>
            </details>
          )}
        </Modal>
      )}

      {confirmDeleteId && (
        <ConfirmModal title="删除这条 QSO？" danger confirmLabel="确认删除" message="删除后该 QSO 会从本地日志和奖项统计中移除，且无法恢复。涉及该 QSO 的云端同步状态也会被清除。" busy={false}
          onCancel={() => setConfirmDeleteId(null)} onConfirm={() => { deleteQso(confirmDeleteId); setConfirmDeleteId(null); setDetailId(null); notify('QSO 已删除', 'ok'); }} />
      )}

      {/* 导入 ADIF */}
      {showImport && (
        <Modal title="导入 ADIF" subtitle="支持 ADIF 2.x / 3.x；长度标签、未知字段与类型标记会被保留" size="lg" onClose={closeImport}
          footer={
            <>
              <button className="btn ghost" onClick={closeImport} disabled={importing}>取消</button>
              {preview && <button className="btn" onClick={() => { setImportFile(null); setPreview(null); setImportError(''); }} disabled={importing}>更换文件</button>}
              {preview && <button className="btn primary" onClick={runImport} disabled={importing || preview.validCount === 0}><Upload size={15} />{importing ? '导入中…' : `确认导入${preview.validCount > 0 ? `（${importSkipDuplicates ? preview.validCount - preview.duplicateIds.size : preview.validCount} 条）` : ''}`}</button>}
            </>
          }
        >
          {importError && <div className="form-error">{importError}</div>}
          <div className="field">
            <label>导入到日志簿</label>
            <select className="select" value={importTarget} onChange={(e) => setImportTarget(e.target.value)} disabled={importing}>
              {data.logbooks.map((lb) => <option key={lb.id} value={lb.id}>{lb.name}</option>)}
            </select>
          </div>
          {!preview ? (
            <label className="file-drop">
              <input type="file" accept=".adi,.adif,.txt,text/plain" onChange={(e) => void handleImportFile(e.target.files?.[0] || null)} style={{ display: 'none' }} />
              <Upload size={30} />
              <strong>{importFile ? `正在分析 ${importFile.name}…` : '选择 ADIF 文件（.adi / .adif / .txt）'}</strong>
              <span>文件只会在本机解析，不会上传到服务器。最多会读取全部文本内容用于导入。</span>
            </label>
          ) : (
            <>
              <div className="import-summary">
                <div className="stat-mini"><span className="stat-mini-value">{preview.validCount}</span><span>可导入 QSO</span></div>
                <div className="stat-mini"><span className="stat-mini-value">{preview.skippedCount}</span><span>无效记录</span></div>
                <div className="stat-mini"><span className="stat-mini-value">{preview.duplicateIds.size}</span><span>与现有日志重复</span></div>
                <div className="stat-mini"><span className="stat-mini-value">{preview.uniqueCalls}</span><span>不同呼号</span></div>
              </div>
              <div className="file-meta"><FileText size={14} /><span className="mono">{preview.fileName}</span>{preview.programId && <span className="pill neutral">来源：{preview.programId}</span>}<span className="faint small">{preview.parsed.records.length} 条原始记录</span></div>
              {preview.errors.length > 0 && <div className="form-error">{preview.errors.slice(0, 3).map((e, i) => <div key={i}>· {e}</div>)}</div>}
              {preview.warnings.length > 0 && <div className="warn-box"><AlertTriangle size={16} /><div>{preview.warnings.slice(0, 4).map((w, i) => <div key={i}>· {w}</div>)}{preview.warnings.length > 4 && <div>…另有 {preview.warnings.length - 4} 条提示</div>}</div></div>}
              {preview.parsed.hasHeader && Object.keys(preview.parsed.header).length > 0 && (
                <div className="import-header-info">
                  {Object.entries(preview.parsed.header).filter(([k]) => !/PASSWORD|PSWD|USER|KEY/i.test(k)).slice(0, 8).map(([k, v]) => <span key={k} className="chip">{k}: {String(v).slice(0, 40)}</span>)}
                </div>
              )}
              {preview.previewQsos.length > 0 && (
                <div className="import-preview-list">
                  {preview.previewQsos.slice(0, 5).map((q) => (
                    <div className="import-preview-row" key={q.id}>
                      <span className="mono">{q.call}</span>
                      <span>{formatUtcForDisplay(q.qsoDate, q.timeOn).replace(' UTC', '')}</span>
                      <span className="pill neutral">{q.band || '—'}</span><span className="pill neutral">{q.mode}</span>
                      {preview.duplicateIds.has(q.id) && <span className="pill amber">重复</span>}
                      {Object.keys(q.confirmations || {}).length > 0 && <span className="pill green">含 QSL 状态</span>}
                    </div>
                  ))}
                  {preview.previewQsos.length > 5 && <div className="faint small">…以及另外 {preview.previewQsos.length - 5} 条记录</div>}
                </div>
              )}
              <label className="checkbox-line"><input type="checkbox" checked={importSkipDuplicates} onChange={(e) => setImportSkipDuplicates(e.target.checked)} /><span>跳过与现有日志重复的 QSO（依据呼号、日期、UTC 分钟、波段、模式）</span></label>
              <div className="form-hint-box">已导入的每条记录会获得新的本地 ID，并保留原始日期、呼号、信号报告、卫星信息和 ADIF 附加字段。导入 LoTW / eQSL / QRZ 格式的确认报告时，会按文件来源识别对应的 QSL 确认状态。</div>
            </>
          )}
        </Modal>
      )}

      {/* 导出 */}
      {showExport && (
        <Modal title="导出日志" subtitle="ADIF 用于与 LoTW、eQSL、Club Log、Wavelog 等交换；CSV 便于表格统计" size="md" onClose={() => { if (!exporting) setShowExport(false); }}
          footer={<><button className="btn ghost" onClick={() => setShowExport(false)} disabled={exporting}>取消</button><button className="btn primary" onClick={() => void runExport()} disabled={exporting || exportQsos.length === 0}><Download size={15} />{exporting ? '正在生成…' : `导出 ${exportQsos.length} 条 QSO`}</button></>}
        >
          <div className="field">
            <label>范围</label>
            <div className="radio-cards">
              <label className={`radio-card ${exportScope === 'filtered' ? 'active' : ''}`}><input type="radio" name="export-scope" checked={exportScope === 'filtered'} onChange={() => setExportScope('filtered')} /><strong>当前筛选结果</strong><small>{filtered.length} 条 QSO（受搜索、波段、模式、QSL 筛选影响）</small></label>
              <label className={`radio-card ${exportScope === 'logbook' ? 'active' : ''}`}><input type="radio" name="export-scope" checked={exportScope === 'logbook'} onChange={() => setExportScope('logbook')} /><strong>{selectedLogbookId === 'all' ? '全部日志簿' : `日志簿「${logbookById.get(selectedLogbookId)?.name || ''}」`}</strong><small>{selectedLogbookId === 'all' ? data.qsos.length : data.qsos.filter((q) => q.logbookId === selectedLogbookId).length} 条 QSO</small></label>
              <label className={`radio-card ${exportScope === 'all' ? 'active' : ''}`}><input type="radio" name="export-scope" checked={exportScope === 'all'} onChange={() => setExportScope('all')} /><strong>所有日志簿的全部 QSO</strong><small>{data.qsos.length} 条 QSO</small></label>
            </div>
          </div>
          <div className="field">
            <label>格式</label>
            <div className="btn-row">
              <button type="button" className={`btn ${exportFormat === 'adif' ? 'primary' : ''}`} onClick={() => setExportFormat('adif')}><FileText size={14} />ADIF (.adi)</button>
              <button type="button" className={`btn ${exportFormat === 'csv' ? 'primary' : ''}`} onClick={() => setExportFormat('csv')}><FileText size={14} />CSV (.csv，UTF-8 BOM)</button>
            </div>
          </div>
          {exportFormat === 'adif' ? (
            <div className="form-hint-box">ADIF 导出包含 ADIF 3.1.4 文件头、标准 QSO 字段、五次 QSL 字段与未知字段（含类型标记），可用于上传 LoTW / eQSL / Club Log 或在其他日志软件中导入。TingboLog 私有扩展字段为 <span className="mono">APP_TB_*</span>。</div>
          ) : (
            <div className="form-hint-box">CSV 导出带有 UTF-8 BOM，便于 Excel 直接打开中文内容；包含呼号、UTC 时间、波段、模式、信号报告、卫星、QSL 状态、备注与附加字段 JSON。CSV 不用于平台上传，平台上传请使用 ADIF。</div>
          )}
        </Modal>
      )}

      {/* 日志簿管理 */}
      {showLogbooks && (
        <Modal title="日志簿管理" subtitle="用日志簿分隔不同的通联场景（例如日常、卫星、比赛、便携）" size="lg" onClose={() => setShowLogbooks(false)}
          footer={<button className="btn" onClick={() => setShowLogbooks(false)}>完成</button>}
        >
          <div className="logbook-add">
            <div className="field"><label>新日志簿名称</label><input className="input" placeholder="例如 卫星通联 / 2026 CQWW" value={newLogbookName} onChange={(e) => setNewLogbookName(e.target.value)} maxLength={40} /></div>
            <div className="field"><label>说明（可选）</label><input className="input" placeholder="简单描述这个日志簿的用途" value={newLogbookDesc} onChange={(e) => setNewLogbookDesc(e.target.value)} maxLength={80} /></div>
            <button className="btn primary" onClick={createLogbook}><Plus size={15} />新建日志簿</button>
          </div>
          <div className="logbook-list">
            {data.logbooks.map((lb) => {
              const count = data.qsos.filter((q) => q.logbookId === lb.id).length;
              const editing = editingLogbook?.id === lb.id;
              return (
                <div className="logbook-row" key={lb.id}>
                  {editing ? (
                    <div className="logbook-edit">
                      <input className="input" value={editingLogbook.name} onChange={(e) => setEditingLogbook({ ...editingLogbook, name: e.target.value })} maxLength={40} placeholder="日志簿名称" autoFocus />
                      <input className="input" value={editingLogbook.description} onChange={(e) => setEditingLogbook({ ...editingLogbook, description: e.target.value })} maxLength={80} placeholder="说明（可选）" />
                      <div className="btn-row"><button className="btn sm primary" onClick={saveLogbookEdit}>保存</button><button className="btn sm ghost" onClick={() => setEditingLogbook(null)}>取消</button></div>
                    </div>
                  ) : (
                    <>
                      <div className="logbook-info"><div className="logbook-color" style={{ background: lb.color || '#35d0ba' }} /><div><strong>{lb.name}</strong>{lb.description && <div className="faint small">{lb.description}</div>}</div></div>
                      <div className="logbook-right"><span className="pill neutral">{count} 条</span><button className="icon-btn sm" title="重命名/编辑说明" onClick={() => setEditingLogbook({ id: lb.id, name: lb.name, description: lb.description || '' })}><Pencil size={13} /></button><button className="icon-btn sm" title="删除日志簿" disabled={data.logbooks.length <= 1} onClick={() => setDeleteLogbookId(lb.id)}><Trash2 size={13} /></button></div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div className="form-hint-box">删除日志簿时，其中的 QSO 会自动移动到其他日志簿，不会被删除。至少保留一个日志簿。</div>
        </Modal>
      )}

      {deleteLogbookId && deleteLogbookTarget && (
        <ConfirmModal title={`删除日志簿「${deleteLogbookTarget.name}」？`} danger confirmLabel="删除日志簿"
          message={`日志簿中有 ${data.qsos.filter((q) => q.logbookId === deleteLogbookTarget.id).length} 条 QSO。删除后这些 QSO 会移动到其他日志簿，不会被删除。`}
          onCancel={() => setDeleteLogbookId(null)} onConfirm={confirmDeleteLogbook} />
      )}
    </>
  );
}
