import { useMemo } from 'react';
import {
  AWARD_META, AWARD_ORDER, QSL_PROVIDERS, compareQsoChronological, computeAwards, countByCall, formatUtcForDisplay,
  isConfirmedAny, normalizeCall, type AwardId, type Qso,
} from '@tingbo/core';
import {
  Activity, ArrowRight, BarChart3, BookOpen, CheckCircle2, Clock, Cloud, Flag, Globe, LayoutGrid, MapPin, MessagesSquare,
  Plus, Radio, Satellite, Settings, Trophy, Upload,
} from 'lucide-react';
import { useAuth, useWorkspace } from '../state';
import { ProgressBar, useNow } from '../ui';
import type { PageKey } from '../nav';
import { featureEnabled } from '../api';

const AWARD_ICONS: Record<AwardId, any> = { DXCC: Globe, WAS: Flag, WAZ: MapPin, WPX: Radio, VUCC: LayoutGrid, IOTA: Trophy };

interface DashboardProps {
  onNavigate: (page: PageKey) => void;
  onNewQso: () => void;
  onSearchCall: (call: string) => void;
}

function lastMonths(count: number, now: Date): Array<{ key: string; label: string; count: number }> {
  const out: Array<{ key: string; label: string; count: number }> = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out.push({ key, label: `${d.getUTCMonth() + 1}月`, count: 0 });
  }
  return out;
}

export function DashboardPage({ onNavigate, onNewQso, onSearchCall }: DashboardProps) {
  const { session } = useAuth();
  const { data } = useWorkspace();
  const now = useNow(1000);
  const features = session?.features || {};
  const qsos = data.qsos;
  const awards = useMemo(
    () => computeAwards(qsos, data.awardApplications, { acceptEqsl: Boolean(data.preferences.awardAcceptEqsl), vuccGridChars: data.preferences.vuccGridChars || 4 }),
    [qsos, data.awardApplications, data.preferences],
  );
  const confirmed = useMemo(() => qsos.filter((q) => isConfirmedAny(q)).length, [qsos]);
  const confirmedRate = qsos.length ? Math.round((confirmed / qsos.length) * 100) : 0;
  const dxccWorked = useMemo(() => new Set(qsos.map((q) => q.dxcc).filter((x) => x !== undefined)).size, [qsos]);
  const satCount = useMemo(() => qsos.filter((q) => q.satellite).length, [qsos]);
  const recent = useMemo(() => [...qsos].sort(compareQsoChronological).slice(0, 6), [qsos]);
  const counts = useMemo(() => countByCall(qsos), [qsos]);
  const chart = useMemo(() => {
    const months = lastMonths(8, now);
    for (const q of qsos) {
      const m = months.find((x) => q.qsoDate.startsWith(x.key));
      if (m) m.count++;
    }
    return months;
  }, [qsos, now]);
  const chartMax = Math.max(1, ...chart.map((m) => m.count));
  const last30 = useMemo(() => {
    const threshold = new Date(now.getTime() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    return qsos.filter((q) => q.qsoDate >= threshold).length;
  }, [qsos, now]);
  const providerCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of QSL_PROVIDERS) map[p.id] = qsos.filter((q) => q.confirmations?.[p.id]?.status === 'confirmed').length;
    return map;
  }, [qsos]);
  const displayName = data.profile.name || session?.user.displayName || session?.user.username || '火腿';
  const utcClock = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')} ${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}:${String(now.getUTCSeconds()).padStart(2, '0')} UTC`;

  return (
    <>
      <div className="topbar dashboard-topbar">
        <div>
          <h1>你好，{displayName}</h1>
          <p>让每一次电波相遇都被认真记录。这里是你的通联全景。</p>
        </div>
        <div className="top-actions">
          <div className="utc-clock"><Clock size={14} /><span className="mono">{utcClock}</span></div>
          <button className="btn primary" onClick={onNewQso}><Plus size={16} />新增 QSO</button>
        </div>
      </div>

      {!data.profile.callsign && (
        <div className="soft-banner amber">
          <Satellite size={16} />
          <span>还没有设置本站呼号与网格。填写后才能在 QSO 表单中自动带入、并在 FT8/FT4 中发射标准消息。</span>
          <button className="btn sm" onClick={() => onNavigate('settings')}>去设置</button>
        </div>
      )}

      <div className="dash-stats">
        <div className="dash-stat">
          <div className="dash-stat-icon teal"><BookOpen size={18} /></div>
          <div><span>通联总数</span><strong>{qsos.length}</strong><small>{data.logbooks.length} 个日志簿 · 近 30 天 +{last30}</small></div>
        </div>
        <div className="dash-stat">
          <div className="dash-stat-icon green"><CheckCircle2 size={18} /></div>
          <div><span>已确认 QSO</span><strong>{confirmed}<em>{confirmedRate}%</em></strong><small>纸质卡片或任意电子确认</small></div>
        </div>
        <div className="dash-stat">
          <div className="dash-stat-icon blue"><Globe size={18} /></div>
          <div><span>已通联 DXCC 实体</span><strong>{dxccWorked}<em>/ 340</em></strong><small>其中 {awards.DXCC.counts.confirmed} 个已确认</small></div>
        </div>
        <div className="dash-stat">
          <div className="dash-stat-icon amber"><Satellite size={18} /></div>
          <div><span>卫星通联</span><strong>{satCount}</strong><small>已确认奖项 {AWARD_ORDER.filter((id) => awards[id].complete).length} 项</small></div>
        </div>
      </div>

      {qsos.length === 0 ? (
        <div className="dash-onboarding card">
          <div className="onboarding-glow" />
          <div className="onboarding-copy">
            <span className="eyebrow">开始你的听波日志</span>
            <h2>从第一条 QSO 开始，建立属于你的电台记忆。</h2>
            <p>手动录入或导入已有 ADIF；我们会在你输入呼号时自动识别 DXCC 实体与 CQ 分区，并在“曾通联”提示中告诉你是否与这位电台交流过。QSL 确认与六大奖项进度会随着记录实时更新。</p>
            <div className="btn-row">
              <button className="btn primary lg" onClick={onNewQso}><Plus size={17} />录入第一条 QSO</button>
              <button className="btn lg" onClick={() => onNavigate('log')}><Upload size={16} />导入 ADIF 日志</button>
            </div>
          </div>
          <div className="onboarding-steps">
            <div><b>01</b><span><strong>设置本站呼号与网格</strong><small>设置页填写，用于自动带入和 FT8/FT4</small></span></div>
            <div><b>02</b><span><strong>录入 / 导入 QSO</strong><small>ADIF 3.x 字段保真，手动表单更灵活</small></span></div>
            <div><b>03</b><span><strong>管理 QSL 与奖项</strong><small>纸质卡片、LoTW、eQSL、QRZ、Club Log</small></span></div>
            <div><b>04</b><span><strong>尝试内置数字模式</strong><small>FT8/FT4、CW 与 SSTV 工具</small></span></div>
          </div>
        </div>
      ) : (
        <div className="dash-grid">
          <div className="stack">
            <div className="card dash-awards">
              <div className="card-title"><h3>奖项进度</h3><button className="btn ghost sm" onClick={() => onNavigate('awards')}>全部奖项 <ArrowRight size={13} /></button></div>
              <div className="mini-awards">
                {AWARD_ORDER.map((id) => {
                  const p = awards[id];
                  const Icon = AWARD_ICONS[id];
                  return (
                    <button className="mini-award" key={id} onClick={() => onNavigate('awards')}>
                      <div className="mini-award-head"><span className="mini-award-icon"><Icon size={15} /></span><strong>{p.name}</strong><span className="mini-award-count"><b>{p.achieved}</b>/{p.target}</span></div>
                      <ProgressBar max={p.target} segments={[{ value: p.counts.confirmed, className: 'teal' }, { value: p.counts.applied, className: 'amber' }, { value: p.counts.pending, className: 'pending' }]} />
                      <div className="mini-award-foot"><span>已确认 {p.counts.confirmed}</span><span>已申请 {p.counts.applied}</span><span>待确认 {p.counts.pending}</span></div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="card dash-activity">
              <div className="card-title"><h3>通联活跃度</h3><span className="hint">最近 8 个月（按 UTC 日期）</span></div>
              <div className="bar-chart">
                {chart.map((m) => (
                  <div className="bar-col" key={m.key}>
                    <div className="bar-value">{m.count || ''}</div>
                    <div className="bar-track"><div className="bar-fill" style={{ height: `${Math.max(m.count ? 8 : 2, (m.count / chartMax) * 100)}%` }} /></div>
                    <div className="bar-label">{m.label}</div>
                  </div>
                ))}
              </div>
              <div className="activity-foot"><BarChart3 size={14} /><span>近 30 天新增 {last30} 条 · 累计 {qsos.length} 条通联</span></div>
            </div>

            <div className="card dash-recent">
              <div className="card-title"><h3>最近通联</h3><button className="btn ghost sm" onClick={() => onNavigate('log')}>查看日志 <ArrowRight size={13} /></button></div>
              <div className="recent-list">
                {recent.map((q) => {
                  const count = counts.get(normalizeCall(q.call)) || 0;
                  const confirmedProviders = QSL_PROVIDERS.filter((p) => q.confirmations?.[p.id]?.status === 'confirmed');
                  return (
                    <button className="recent-row" key={q.id} onClick={() => onSearchCall(q.call)}>
                      <div className="recent-call"><span className="mono">{q.call}</span>{count > 1 && <span className="worked-tag">曾通联 ×{count}</span>}</div>
                      <div className="recent-meta"><span>{q.country || '—'}</span><span className="faint">·</span><span className="mono small">{formatUtcForDisplay(q.qsoDate, q.timeOn).replace(' UTC', '')}</span></div>
                      <div className="recent-right">
                        <span className="pill teal">{q.band}</span><span className="pill neutral">{q.mode}</span>
                        {confirmedProviders.length > 0 ? confirmedProviders.slice(0, 3).map((p) => <span key={p.id} className="qsl-badge" style={{ borderColor: `${p.color}66`, color: p.color }}>{p.short}</span>) : <span className="faint small">未确认</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="stack">
            <div className="card dash-qsl">
              <div className="card-title"><h3>QSL 确认概览</h3><button className="btn ghost sm" onClick={() => onNavigate('qsl')}>QSL 中心 <ArrowRight size={13} /></button></div>
              <div className="qsl-summary-grid">
                {QSL_PROVIDERS.map((p) => (
                  <div className="qsl-summary-item" key={p.id}>
                    <span className="qsl-dot" style={{ background: p.color }} />
                    <span className="qsl-summary-name">{p.name}</span>
                    <strong>{providerCounts[p.id] || 0}</strong>
                  </div>
                ))}
              </div>
              <div className="qsl-summary-foot">{confirmed}/{qsos.length} 条 QSO 至少有一种确认；LoTW、eQSL、QRZ、Club Log 的平台集成可在 QSL 中心配置与同步。</div>
            </div>

            <div className="card dash-quick">
              <div className="card-title"><h3>快捷操作</h3></div>
              <div className="quick-grid">
                <button className="quick-tile" onClick={onNewQso}><Plus size={18} /><span>新增 QSO</span></button>
                <button className="quick-tile" onClick={() => onNavigate('log')}><Upload size={18} /><span>导入 / 导出</span></button>
                {featureEnabled(features, 'awards') && <button className="quick-tile" onClick={() => onNavigate('awards')}><Trophy size={18} /><span>奖项明细</span></button>}
                {featureEnabled(features, 'qsl') && <button className="quick-tile" onClick={() => onNavigate('qsl')}><CheckCircle2 size={18} /><span>QSL 管理</span></button>}
                {featureEnabled(features, 'ft8') || featureEnabled(features, 'cw') || featureEnabled(features, 'sstv') ? <button className="quick-tile" onClick={() => onNavigate('modes')}><Radio size={18} /><span>FT8 / CW / SSTV</span></button> : null}
                {featureEnabled(features, 'chat') && <button className="quick-tile" onClick={() => onNavigate('chat')}><MessagesSquare size={18} /><span>好友与聊天</span></button>}
                {featureEnabled(features, 'cloudSync') && <button className="quick-tile" onClick={() => onNavigate('cloud')}><Cloud size={18} /><span>云端与备份</span></button>}
                <button className="quick-tile" onClick={() => onNavigate('settings')}><Settings size={18} /><span>设置</span></button>
              </div>
            </div>

            <div className={`card dash-announce ${session?.announcement ? 'has-announce' : ''}`}>
              <div className="card-title"><h3>电波公告</h3><Activity size={15} className="faint" /></div>
              <p>{session?.announcement || '暂无公告。保持通联，保持好奇。'}</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
