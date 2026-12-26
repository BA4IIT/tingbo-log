import { useMemo, useState } from 'react';
import {
  AWARD_META, AWARD_ORDER, computeAwards, missingRequiredAwardKeys, toggleAwardApplication, US_STATES,
  type AwardGroup, type AwardId, type AwardItem, type AwardProgress,
} from '@tingbo/core';
import { CheckCircle2, ChevronRight, Clock, Flag, Globe, LayoutGrid, ListFilter, MapPin, Radio, Trophy, X } from 'lucide-react';
import { useWorkspace } from '../state';
import { EmptyState, Modal, ProgressBar, notify } from '../ui';

const AWARD_ICONS: Record<AwardId, any> = {
  DXCC: Globe, WAS: Flag, WAZ: MapPin, WPX: Radio, VUCC: LayoutGrid, IOTA: Trophy,
};

const AWARD_TONES: Record<AwardId, string> = {
  DXCC: 'teal', WAS: 'blue', WAZ: 'amber', WPX: 'violet', VUCC: 'green', IOTA: 'coral',
};

type DetailFilter = 'all' | 'confirmed' | 'applied' | 'pending';

function CountsPills({ counts }: { counts: AwardProgress['counts'] }) {
  return (
    <div className="award-counts">
      <div className="award-count confirmed"><span>已确认</span><strong>{counts.confirmed}</strong></div>
      <div className="award-count applied"><span>已申请</span><strong>{counts.applied}</strong></div>
      <div className="award-count pending"><span>待确认</span><strong>{counts.pending}</strong></div>
    </div>
  );
}

function missingLabels(awardId: AwardId, keys: string[]): string[] {
  if (awardId === 'WAS') return keys.map((k) => US_STATES.find((s) => s.code === k)?.name || k);
  if (awardId === 'WAZ') return keys.map((k) => `Zone ${k}`);
  return keys;
}

export function AwardsPage() {
  const { data, update } = useWorkspace();
  const awards = useMemo(
    () => computeAwards(data.qsos, data.awardApplications, { acceptEqsl: Boolean(data.preferences.awardAcceptEqsl) }),
    [data.qsos, data.awardApplications, data.preferences.awardAcceptEqsl],
  );
  const [openAward, setOpenAward] = useState<AwardId | null>(null);
  const [vuccBand, setVuccBand] = useState<string>('');
  const [detailFilter, setDetailFilter] = useState<DetailFilter>('all');
  const [showMissing, setShowMissing] = useState(false);

  const progress = openAward ? awards[openAward] : null;
  const groups = progress?.groups || [];
  const activeGroup: AwardGroup | undefined = progress?.id === 'VUCC'
    ? groups.find((g) => g.key === vuccBand) || groups[0]
    : undefined;
  const detailCounts = activeGroup ? activeGroup.counts : progress?.counts;
  const detailItems: AwardItem[] = activeGroup ? activeGroup.items : progress?.items || [];
  const detailTarget = activeGroup ? activeGroup.target : progress?.target || 1;
  const filteredItems = useMemo(() => {
    if (detailFilter === 'all') return detailItems;
    return detailItems.filter((i) => i.status === detailFilter);
  }, [detailItems, detailFilter]);
  const missing = useMemo(() => (progress ? missingRequiredAwardKeys(progress) : []), [progress]);

  const closeDetail = () => { setOpenAward(null); setShowMissing(false); };
  const openDetail = (id: AwardId) => {
    setOpenAward(id); setDetailFilter('all'); setShowMissing(false);
    setVuccBand(awards[id].primaryGroup || '');
  };

  const toggleApplied = (item: AwardItem) => {
    if (!openAward) return;
    update((prev) => ({
      ...prev,
      awardApplications: toggleAwardApplication(prev.awardApplications || {}, openAward, item.key),
      updatedAt: new Date().toISOString(),
    }));
    notify(item.status === 'applied' ? `已取消「${item.label}」的申请标记` : `已将「${item.label}」标记为已申请`, 'ok');
  };

  const missingTitle = openAward === 'WAS' ? '尚未通联的美国州' : openAward === 'WAZ' ? '尚未通联的 CQ 分区' : '';
  const acceptEqsl = Boolean(data.preferences.awardAcceptEqsl);

  return (
    <>
      <div className="topbar">
        <div><h1>奖项追踪</h1><p>实时计算 DXCC、WAS、WAZ、WPX、VUCC、IOTA 的基础奖进度，展示已确认、已申请与待确认数量。</p></div>
        <div className="top-actions"><span className="badge-note"><Trophy size={14} />已确认 {AWARD_ORDER.reduce((sum, id) => sum + awards[id].counts.confirmed, 0)} 项</span></div>
      </div>

      <div className="award-rules-line">
        <div><strong>统计口径：</strong>已确认 = 纸质 QSL 卡片或 LoTW 确认{acceptEqsl ? '（当前设置在奖项统计中额外计入 eQSL 确认）' : ''}；已申请 = 你手动标记为已提交奖项申请；待确认 = 已通联但尚未确认。eQSL / QRZ / Club Log 的确认仍完整记录在 QSL 中心，但通常不被 ARRL / CQ 等奖项委员会采信。</div>
        <div className="faint small">奖项进度基于本地全部日志簿的 QSO 实时计算。VUCC 默认按 4 位 Maidenhead 网格统计，可在设置中切换为 6 位。</div>
      </div>

      <div className="award-grid">
        {AWARD_ORDER.map((id) => {
          const p = awards[id];
          const Icon = AWARD_ICONS[id];
          const bestGroup = p.id === 'VUCC' ? p.groups?.find((g) => g.key === p.primaryGroup) : undefined;
          return (
            <button key={id} className={`award-card award-${AWARD_TONES[id]} ${p.complete ? 'complete' : ''}`} onClick={() => openDetail(id)}>
              <div className="award-card-head">
                <div className="award-icon"><Icon size={20} /></div>
                <div className="award-titles"><strong>{p.name}</strong><span>{p.nameEn}</span></div>
                <ChevronRight size={18} className="award-arrow" />
              </div>
              <div className="award-desc">{p.description}</div>
              <div className="award-progress-line">
                <div><strong className="award-big">{p.achieved}</strong><span className="award-target">/ {p.target}</span></div>
                <div className="award-pct">{p.complete ? <span className="award-complete"><CheckCircle2 size={14} />已达基础奖</span> : `完成 ${Math.min(100, Math.round((p.counts.confirmed / p.target) * 100))}%`}</div>
              </div>
              <ProgressBar max={p.target} segments={[
                { value: p.counts.confirmed, className: 'teal' },
                { value: p.counts.applied, className: 'amber' },
                { value: p.counts.pending, className: 'pending' },
              ]} />
              <CountsPills counts={p.counts} />
              {p.id === 'VUCC' && bestGroup && (
                <div className="award-footnote">最佳波段：{bestGroup.label} · 共 {p.groups?.length || 0} 个波段有记录{p.complete ? '' : ` · 距 100 格还差 ${Math.max(0, 100 - bestGroup.counts.confirmed)} 格`}</div>
              )}
              {p.id !== 'VUCC' && !p.complete && (
                <div className="award-footnote">距基础奖目标还差 {Math.max(0, p.target - p.counts.confirmed)} 个{id === 'DXCC' ? '实体' : id === 'WAS' ? '州' : id === 'WAZ' ? '分区' : id === 'WPX' ? '前缀' : id === 'IOTA' ? '岛屿群' : '项目'}</div>
              )}
              {p.complete && p.id !== 'VUCC' && <div className="award-footnote">已达到基础奖目标；可继续冲击更高等级。</div>}
            </button>
          );
        })}
      </div>

      <div className="card award-table-card">
        <div className="card-title"><h3>进度总表</h3><span className="hint">点击任意奖项查看明细并标记“已申请”</span></div>
        <div className="table-wrap">
          <table className="award-table">
            <thead><tr><th>奖项</th><th>目标</th><th>已确认</th><th>已申请</th><th>待确认</th><th>已通联项目</th><th>进度</th><th></th></tr></thead>
            <tbody>
              {AWARD_ORDER.map((id) => {
                const p = awards[id];
                return (
                  <tr key={id} onClick={() => openDetail(id)} className="clickable-row">
                    <td><strong>{p.name}</strong><span className="faint small" style={{ marginLeft: 8 }}>{p.nameEn}</span></td>
                    <td>{p.target}</td>
                    <td className="num confirmed-num">{p.counts.confirmed}</td>
                    <td className="num applied-num">{p.counts.applied}</td>
                    <td className="num pending-num">{p.counts.pending}</td>
                    <td className="num">{p.counts.worked}</td>
                    <td style={{ minWidth: 150 }}><ProgressBar max={p.target} segments={[{ value: p.counts.confirmed, className: 'teal' }, { value: p.counts.applied, className: 'amber' }, { value: p.counts.pending, className: 'pending' }]} /></td>
                    <td><ChevronRight size={16} className="faint" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {progress && (
        <Modal title={`${progress.name} · ${progress.nameEn}`} subtitle={`${progress.description}${acceptEqsl ? '（计入 eQSL 确认）' : ''}`} size="xl" onClose={closeDetail}
          footer={<><button className="btn ghost" onClick={closeDetail}>关闭</button></>}>
          <div className="award-detail-head">
            <div>
              <div className="award-detail-big"><strong>{detailCounts?.confirmed ?? 0}</strong><span>/ {detailTarget}</span><em>{activeGroup ? `（${activeGroup.label}）` : '已确认项目'}</em></div>
              <div className="award-detail-counts">
                <span className="confirmed"><CheckCircle2 size={14} />已确认 {detailCounts?.confirmed ?? 0}</span>
                <span className="applied"><Clock size={13} />已申请 {detailCounts?.applied ?? 0}</span>
                <span className="pending"><span className="dot pending-dot" />待确认 {detailCounts?.pending ?? 0}</span>
                <span className="worked">已通联 {detailCounts?.worked ?? 0}</span>
              </div>
            </div>
            <div className="award-detail-bar-wrap">
              <ProgressBar max={detailTarget} segments={[
                { value: detailCounts?.confirmed || 0, className: 'teal' },
                { value: detailCounts?.applied || 0, className: 'amber' },
                { value: detailCounts?.pending || 0, className: 'pending' },
              ]} />
              <div className="faint small">已确认 + 已申请 + 待确认 的进度条按基础奖目标 {detailTarget} 缩放；“已申请”仍可能在等待奖项委员会确认。</div>
            </div>
          </div>

          {progress.id === 'VUCC' && (
            <div className="band-tabs">
              {progress.groups && progress.groups.length > 0 ? progress.groups.map((g) => (
                <button key={g.key} className={`band-tab ${activeGroup?.key === g.key ? 'active' : ''}`} onClick={() => { setVuccBand(g.key); setDetailFilter('all'); }}>
                  {g.label.split(' (')[0]}<span>{g.counts.worked}</span>
                </button>
              )) : <span className="faint small">尚无 50 MHz 及以上的网格记录</span>}
            </div>
          )}

          <div className="detail-filter-row">
            <div className="segmented">
              {([['all', '全部'], ['confirmed', '已确认'], ['applied', '已申请'], ['pending', '待确认']] as Array<[DetailFilter, string]>).map(([key, label]) => (
                <button key={key} className={detailFilter === key ? 'active' : ''} onClick={() => setDetailFilter(key)}>{label}<span>{key === 'all' ? detailItems.length : detailItems.filter((i) => i.status === key).length}</span></button>
              ))}
            </div>
            <span className="faint small">{progress.notes}</span>
          </div>

          {filteredItems.length === 0 ? (
            <EmptyState icon={<Trophy size={28} />} title={detailItems.length === 0 ? '还没有通联记录' : '该状态下暂无项目'}
              text={detailItems.length === 0
                ? (progress.id === 'WAS' ? '在 QSO 的“更多通联信息”中填写美国州代码（如 CA、TX），并按需导入或标记 QSL 确认。'
                  : progress.id === 'WAZ' ? '在 QSO 中填写 CQ 分区（或依赖呼号自动识别），并保持确认状态更新。'
                    : progress.id === 'IOTA' ? '在 QSO 的“更多通联信息”中填写 IOTA 编号（如 AS-150），并标记纸质卡片或 LoTW 确认。'
                      : progress.id === 'VUCC' ? '在 6m / 2m / 70cm 等波段的 QSO 中填写对方网格（Maidenhead），并标记纸质卡片或 LoTW 确认。'
                        : '新增 QSO 并标记纸质卡片或 LoTW 确认后，进度会自动更新。')
                : '切换上方筛选查看其他状态的项目。'} />
          ) : (
            <div className="award-item-list">
              {filteredItems.map((item) => (
                <div className={`award-item ${item.status}`} key={item.key}>
                  <div className="award-item-main">
                    {item.flag && <span className="award-item-flag">{item.flag}</span>}
                    <div><strong>{item.label}</strong><span className="faint small">{item.detail}</span></div>
                  </div>
                  <div className="award-item-status">
                    {item.status === 'confirmed' && <span className="status-chip confirmed"><CheckCircle2 size={13} />已确认</span>}
                    {item.status === 'applied' && <span className="status-chip applied"><Clock size={12} />已申请</span>}
                    {item.status === 'pending' && <span className="status-chip pending">待确认</span>}
                    {item.status !== 'confirmed' && (
                      <button className="btn sm" onClick={() => toggleApplied(item)}>{item.status === 'applied' ? '取消申请' : '标记已申请'}</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {missing.length > 0 && missingTitle && progress.id !== 'VUCC' && (
            <div className="missing-block">
              <button className="missing-toggle" onClick={() => setShowMissing((v) => !v)}>
                <Flag size={14} />{missingTitle}（{missing.length}）<span className="faint small">{showMissing ? '收起' : '展开查看'}</span>
              </button>
              {showMissing && <div className="missing-chips">{missingLabels(progress.id, missing).map((label) => <span key={label} className="pill">{label}</span>)}</div>}
            </div>
          )}
          <div className="form-hint-box">
            {progress.id === 'VUCC' ? 'VUCC 以“波段 + 网格”为统计单位；4 位网格把 6 位网格的前 4 位视为同一格。已确认要求纸质卡片或 LoTW。'
              : progress.id === 'IOTA' ? 'IOTA 编号必须符合 CC-XXX 格式；当前基础奖目标为 100 个岛屿群。'
                : '“已申请”只是本地追踪标记，并非向奖项委员会提交申请。正式申请仍需通过 ARRL / CQ / RSGB 等官方渠道。'}
          </div>
        </Modal>
      )}
    </>
  );
}
