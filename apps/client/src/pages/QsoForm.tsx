import { useMemo, useState } from 'react';
import {
  BANDS, BAND_IDS, MODES, QSL_PROVIDERS, SATELLITES, createEmptyQso, defaultRstForMode, findWorkedBefore, formatUtcForDisplay,
  lookupCallsign, normalizeBand, normalizeQso, normalizeTime, parseNumber, summarizeWorkedBefore, utcDate, utcTime, validateQso,
  type BandInfo, type Qso, type QslProvider, type QslStatusValue,
} from '@tingbo/core';
import { ChevronDown, ChevronUp, Clock, MapPin, Radio, Satellite, Save } from 'lucide-react';
import { useWorkspace } from '../state';
import { useAutoUpload } from '../sync';
import { Modal } from '../ui';
import { errorText } from '../api';

const CALL_ALLOWED = /[^A-Z0-9/\\-]/g;
const SAT_MODE_OPTIONS = ['U/V', 'V/U', 'V/V', 'U/U', 'S/X', 'X/S', 'L/S', 'L/V', 'U/L', 'V/L', 'U/U', 'S/S'];
const RST_PRESETS: Record<string, string[]> = { default: ['59', '599', '-10', '-15', '+05'] };

function timeInputValue(timeOn: string): string {
  const t = normalizeTime(timeOn) || '000000';
  return `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
}

function localTimeHint(qsoDate: string, timeOn: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(qsoDate) || !/^\d{6}$/.test(timeOn)) return '';
  const d = new Date(`${qsoDate}T${timeOn.slice(0, 2)}:${timeOn.slice(2, 4)}:${timeOn.slice(4, 6)}Z`);
  if (Number.isNaN(d.getTime())) return '';
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '本地时间';
    return `${tz} 本地时间：${d.toLocaleString('zh-CN', { hour12: false })}`;
  } catch { return ''; }
}

export function QsoFormModal({ qso, defaultLogbookId, onClose }: { qso?: Qso | null; defaultLogbookId?: string; onClose: () => void }) {
  const { data, addQso, updateQso } = useWorkspace();
  const autoUpload = useAutoUpload();
  const editing = Boolean(qso?.id);
  const [draft, setDraft] = useState<Qso>(() => {
    if (qso) return { ...qso, confirmations: { ...(qso.confirmations || {}) }, extra: { ...(qso.extra || {}) } };
    return createEmptyQso({ logbookId: defaultLogbookId || data.logbooks[0]?.id || 'main', profile: data.profile });
  });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [showMore, setShowMore] = useState(Boolean(qso && (qso.grid || qso.state || qso.iota || qso.name || qso.qth || qso.qslVia || qso.txPower || qso.notes)));
  const [showQsl, setShowQsl] = useState(Boolean(qso && Object.values(qso.confirmations || {}).some((s) => s && s.status !== 'none')));
  const [customSat, setCustomSat] = useState(Boolean(qso?.satellite && !SATELLITES.some((s) => s.name === qso.satellite)));

  const lookup = useMemo(() => lookupCallsign(draft.call), [draft.call]);
  const workedBefore = useMemo(() => findWorkedBefore(data.qsos, draft.call, draft.id), [data.qsos, draft.call, draft.id]);
  const priorSummary = useMemo(() => summarizeWorkedBefore(workedBefore), [workedBefore]);

  const bandKnown = BAND_IDS.includes(draft.band);
  const modeKnown = MODES.some((m) => m.id === draft.mode);
  const satKnown = Boolean(draft.satellite && SATELLITES.some((s) => s.name === draft.satellite));
  const satSelectValue = customSat ? '__custom__' : !draft.satellite ? '' : satKnown ? draft.satellite! : '__custom__';
  const isDigital = draft.mode === 'FT8' || draft.mode === 'FT4';
  const isCw = draft.mode === 'CW';
  const localHint = localTimeHint(draft.qsoDate, draft.timeOn);

  const set = <K extends keyof Qso>(key: K, value: Qso[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleCallChange = (raw: string) => {
    const call = raw.toUpperCase().replace(CALL_ALLOWED, '').slice(0, 24);
    const info = lookupCallsign(call);
    setDraft((prev) => ({
      ...prev,
      call,
      dxcc: info.dxccCode,
      country: info.country,
      cqZone: info.cqZone,
      ituZone: info.ituZone,
      continent: info.continent,
      prefix: info.wpxPrefix,
    }));
  };

  const handleModeChange = (mode: string) => {
    setDraft((prev) => {
      const oldDefault = defaultRstForMode(prev.mode);
      const nextDefault = defaultRstForMode(mode);
      const shouldUpdateSent = !prev.rstSent || prev.rstSent === oldDefault;
      const shouldUpdateRcvd = !prev.rstRcvd || prev.rstRcvd === oldDefault;
      return {
        ...prev, mode,
        rstSent: shouldUpdateSent ? nextDefault : prev.rstSent,
        rstRcvd: shouldUpdateRcvd ? nextDefault : prev.rstRcvd,
      };
    });
  };

  const handleBandChange = (band: string) => {
    setDraft((prev) => {
      const info = BANDS.find((b) => b.id === band);
      const freqEmpty = prev.freq === undefined || prev.freq === null || Number.isNaN(prev.freq);
      return { ...prev, band, ...(freqEmpty && info?.hintMhz ? { freq: info.hintMhz } : {}) };
    });
  };

  const handleSatSelect = (value: string) => {
    if (!value) {
      setCustomSat(false);
      setDraft((prev) => ({ ...prev, satellite: undefined, satMode: undefined, propMode: undefined }));
      return;
    }
    if (value === '__custom__') {
      setCustomSat(true);
      setDraft((prev) => ({ ...prev, satellite: prev.satellite && !satKnown ? prev.satellite : undefined, satMode: prev.satMode || 'U/V', propMode: 'SAT' }));
      return;
    }
    setCustomSat(false);
    const sat = SATELLITES.find((s) => s.name === value);
    setDraft((prev) => ({ ...prev, satellite: value, satMode: prev.satMode || sat?.satModes?.[0] || '', propMode: 'SAT' }));
  };

  const setNowUtc = () => {
    const now = new Date();
    setDraft((prev) => ({ ...prev, qsoDate: utcDate(now), timeOn: utcTime(now) }));
  };

  const setConfirmation = (provider: QslProvider, status: QslStatusValue) => {
    setDraft((prev) => {
      const confirmations = { ...(prev.confirmations || {}) };
      if (status === 'none') delete confirmations[provider];
      else confirmations[provider] = { ...(confirmations[provider] || {}), status, date: confirmations[provider]?.date || utcDate(), source: 'manual' };
      return { ...prev, confirmations };
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const list = validateQso(draft);
    if (satSelectValue === '__custom__' && !draft.satellite?.trim()) list.unshift('请填写自定义卫星名称，或从列表中选择卫星');
    if (list.length) { setErrors(list); return; }
    setErrors([]);
    setBusy(true);
    try {
      const normalized = normalizeQso({ ...draft, extra: { ...draft.extra } }, new Date());
      let saved: Qso;
      if (editing) {
        saved = updateQso({ ...normalized, id: draft.id, createdAt: draft.createdAt, logbookId: draft.logbookId, source: draft.source });
      } else {
        saved = addQso({ ...normalized, id: '', logbookId: draft.logbookId, source: 'manual' });
      }
      onClose();
      // Fire-and-forget auto-upload to enabled platforms; the modal can close immediately.
      if (saved?.id) void autoUpload(saved);
    } catch (err) {
      setErrors([errorText(err)]);
      setBusy(false);
    }
  };

  const satModeChoices = Array.from(new Set([
    ...(SATELLITES.find((s) => s.name === draft.satellite)?.satModes || []),
    ...SAT_MODE_OPTIONS,
    ...(draft.satMode ? [draft.satMode] : []),
  ]));
  const callValid = draft.call.trim().length >= 3;

  return (
    <Modal
      title={editing ? '编辑 QSO' : '新增 QSO'}
      subtitle="所有日期与时间均为 UTC（协调世界时）"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>取消</button>
          <button type="submit" form="qso-form" className="btn primary" disabled={busy}><Save size={16} />{busy ? '保存中…' : editing ? '保存修改' : '保存 QSO'}</button>
        </>
      }
    >
      <form id="qso-form" className="qso-form" onSubmit={submit} noValidate>
        {errors.length > 0 && (
          <div className="form-error">
            {errors.map((err, idx) => <div key={idx}>· {err}</div>)}
          </div>
        )}

        <section className="qso-section">
          <div className="qso-section-title"><Radio size={15} /><span>通联对象</span></div>
          <div className="field">
            <label htmlFor="qso-call">对方呼号 <span className="req">必填</span></label>
            <input id="qso-call" className="input call-input" placeholder="例如 BA4IIT / W1AW / VP2E" value={draft.call} onChange={(e) => handleCallChange(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoFocus />
            {callValid && (
              <div className="entity-line">
                {lookup.flag && <span className="flag">{lookup.flag}</span>}
                <span className="entity-country">{lookup.country || '未能识别实体'}</span>
                {lookup.entityPrefix && <span className="chip">前缀 {lookup.entityPrefix}</span>}
                {lookup.dxccCode && <span className="chip">DXCC {lookup.dxccCode}</span>}
                {lookup.cqZone && <span className="chip">CQ {lookup.cqZone}</span>}
                {lookup.ituZone && <span className="chip">ITU {lookup.ituZone}</span>}
                {lookup.continent && <span className="chip">{lookup.continent}</span>}
                {lookup.wpxPrefix && <span className="chip">WPX {lookup.wpxPrefix}</span>}
              </div>
            )}
          </div>

          {callValid && (
            <div className={`worked-hint ${workedBefore.length > 0 ? 'has-worked' : 'new-call'}`}>
              {workedBefore.length > 0 ? (
                <>
                  <div className="worked-head">
                    <span className="worked-badge">曾通联</span>
                    <strong>与 {draft.call} 通联过 {workedBefore.length} 次</strong>
                    <span className="worked-last">最近：{formatUtcForDisplay(workedBefore[0].qsoDate, workedBefore[0].timeOn)}</span>
                  </div>
                  <div className="worked-meta">
                    {priorSummary.bands.length > 0 && <span>波段：{priorSummary.bands.join(' / ')}</span>}
                    {priorSummary.modes.length > 0 && <span>模式：{priorSummary.modes.join(' / ')}</span>}
                    {priorSummary.satellites.length > 0 && <span>卫星：{priorSummary.satellites.join(' / ')}</span>}
                    {priorSummary.confirmed && <span className="confirmed-text">已有确认：{priorSummary.confirmedSources.map((p) => QSL_PROVIDERS.find((x) => x.id === p)?.short || p).join(' / ')}</span>}
                  </div>
                  <div className="worked-list">
                    {workedBefore.slice(0, 3).map((q) => (
                      <div className="worked-row" key={q.id}>
                        <span className="mono">{formatUtcForDisplay(q.qsoDate, q.timeOn).replace(' UTC', '')}</span>
                        <span className="pill neutral">{q.band}</span>
                        <span className="pill neutral">{q.mode}</span>
                        {q.satellite && <span className="pill blue">{q.satellite}</span>}
                        {Object.entries(q.confirmations || {}).filter(([, s]) => s?.status === 'confirmed').map(([p]) => (
                          <span className="pill green" key={p}>{QSL_PROVIDERS.find((x) => x.id === p)?.short || p} ✓</span>
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="worked-tip">再次通联请确认波段、时间与信号报告，避免重复记录。</div>
                </>
              ) : (
                <div className="worked-head"><span className="worked-badge new">新呼号</span><span>日志中还没有 {draft.call} 的通联记录，这将是首次通联。</span></div>
              )}
            </div>
          )}
        </section>

        <section className="qso-section">
          <div className="qso-section-title"><Clock size={15} /><span>UTC 时间与波段</span></div>
          <div className="form-grid cols-4">
            <div className="field">
              <label htmlFor="qso-date">UTC 日期 <span className="req">必填</span></label>
              <input id="qso-date" className="input" type="date" value={draft.qsoDate} onChange={(e) => set('qsoDate', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="qso-time">UTC 时间 <span className="req">必填</span></label>
              <input id="qso-time" className="input" type="time" step={1} value={timeInputValue(draft.timeOn)} onChange={(e) => setDraft((prev) => ({ ...prev, timeOn: normalizeTime(e.target.value) || '000000' }))} />
            </div>
            <div className="field field-now">
              <label>&nbsp;</label>
              <button type="button" className="btn" onClick={setNowUtc}><Clock size={14} />现在（UTC）</button>
            </div>
            <div className="field">
              <label htmlFor="qso-band">波段 <span className="req">必填</span></label>
              <select id="qso-band" className="select" value={draft.band} onChange={(e) => handleBandChange(e.target.value)}>
                {!bandKnown && draft.band && <option value={draft.band}>{draft.band}</option>}
                {BANDS.map((b: BandInfo) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
            </div>
          </div>
          {localHint && <div className="field-hint">{localHint}</div>}
          <div className="form-grid cols-3" style={{ marginTop: 12 }}>
            <div className="field">
              <label htmlFor="qso-freq">频率（MHz，可选）</label>
              <input id="qso-freq" className="input" inputMode="decimal" placeholder="例如 14.074" value={draft.freq ?? ''} onChange={(e) => {
                const value = parseNumber(e.target.value.replace(',', '.'));
                setDraft((prev) => {
                  const band = value && (prev.freq === undefined || prev.freq === null) ? normalizeBand(prev.band) : prev.band;
                  return { ...prev, freq: value, band };
                });
              }} />
            </div>
            <div className="field">
              <label htmlFor="qso-mode">模式 <span className="req">必填</span></label>
              <select id="qso-mode" className="select" value={draft.mode} onChange={(e) => handleModeChange(e.target.value)}>
                {!modeKnown && <option value={draft.mode}>{draft.mode}</option>}
                {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="qso-logbook">保存到日志簿</label>
              <select id="qso-logbook" className="select" value={draft.logbookId} onChange={(e) => set('logbookId', e.target.value)}>
                {data.logbooks.map((lb) => <option key={lb.id} value={lb.id}>{lb.name}</option>)}
              </select>
            </div>
          </div>
          <div className="form-grid cols-2" style={{ marginTop: 12 }}>
            <div className="field">
              <label htmlFor="qso-rst-sent">{isDigital ? '己方发送的 SNR（dB）' : isCw ? '己方发送的 RST' : '己方发送的 RST'} <span className="req">必填</span></label>
              <input id="qso-rst-sent" className="input" placeholder={isDigital ? '例如 -10 或 +05' : isCw ? '例如 599' : '例如 59'} value={draft.rstSent} onChange={(e) => set('rstSent', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="qso-rst-rcvd">{isDigital ? '对方发来的 SNR（dB）' : '对方发来的 RST'} <span className="req">必填</span></label>
              <input id="qso-rst-rcvd" className="input" placeholder={isDigital ? '例如 -12 或 +03' : isCw ? '例如 579' : '例如 57'} value={draft.rstRcvd} onChange={(e) => set('rstRcvd', e.target.value)} />
            </div>
          </div>
          <div className="rst-presets">
            <span className="faint small">快捷填入：</span>
            {RST_PRESETS.default.map((r) => (
              <button type="button" key={r} className="chip-btn" onClick={() => setDraft((prev) => ({ ...prev, rstSent: r, rstRcvd: r }))}>{r}</button>
            ))}
            {isDigital && <span className="faint small">FT8/FT4 报告单位为 dB，范围约 −24 至 +30</span>}
          </div>
        </section>

        <section className="qso-section">
          <div className="qso-section-title"><Satellite size={15} /><span>业余卫星</span><span className="optional">可选</span></div>
          <div className="form-grid cols-2">
            <div className="field">
              <label htmlFor="qso-sat">卫星</label>
              <select id="qso-sat" className="select" value={satSelectValue} onChange={(e) => handleSatSelect(e.target.value)}>
                <option value="">无（非卫星通联）</option>
                {SATELLITES.map((s) => <option key={s.name} value={s.name}>{s.name} · {s.label.replace(`${s.name} `, '')}</option>)}
                <option value="__custom__">其他（手动输入）</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="qso-sat-mode">卫星模式</label>
              <select id="qso-sat-mode" className="select" value={draft.satMode || ''} disabled={!draft.satellite} onChange={(e) => set('satMode', e.target.value || undefined)}>
                <option value="">未指定</option>
                {satModeChoices.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>
          {satSelectValue === '__custom__' && (
            <div className="field">
              <label htmlFor="qso-sat-custom">自定义卫星名称</label>
              <input id="qso-sat-custom" className="input" placeholder="例如 SO-50 / AO-91，或按 ADIF SAT_NAME 填写" value={draft.satellite || ''} onChange={(e) => setDraft((prev) => ({ ...prev, satellite: e.target.value.trim() || undefined, propMode: 'SAT' }))} />
            </div>
          )}
          {satKnown && (
            <div className="sat-note"><Satellite size={14} /><span>{SATELLITES.find((s) => s.name === draft.satellite)?.note || SATELLITES.find((s) => s.name === draft.satellite)?.label}。已自动将 PROP_MODE 设为 SAT。</span></div>
          )}
          {draft.satellite && !satKnown && satSelectValue !== '__custom__' && <div className="field-hint">已保留导入的卫星名称：{draft.satellite}</div>}
        </section>

        <div className="qso-collapse">
          <button type="button" className="collapse-toggle" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}>
            <span><MapPin size={15} />更多通联信息（网格 / 州省 / IOTA / 姓名 / 备注）</span>
            {showMore ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
          </button>
          {!showMore && <div className="collapse-preview">网格、美国州/省与 IOTA 编号用于 VUCC / WAS / IOTA 奖项统计，可在展开后填写。</div>}
          {showMore && (
            <div className="collapse-body">
              <div className="form-grid cols-3">
                <div className="field">
                  <label htmlFor="qso-grid">对方网格（Maidenhead）</label>
                  <input id="qso-grid" className="input" placeholder="例如 PM95 / FN31pr" value={draft.grid || ''} onChange={(e) => set('grid', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || undefined)} />
                </div>
                <div className="field">
                  <label htmlFor="qso-state">对方州 / 省 {draft.country === 'United States' || draft.dxcc === 291 ? <span className="field-extra">WAS 用两位州代码</span> : null}</label>
                  <input id="qso-state" className="input" placeholder={draft.country === 'United States' || draft.dxcc === 291 ? '例如 CA / TX' : '例如 州 / 省代码（可选）'} value={draft.state || ''} onChange={(e) => set('state', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || undefined)} />
                </div>
                <div className="field">
                  <label htmlFor="qso-iota">IOTA 编号</label>
                  <input id="qso-iota" className="input" placeholder="例如 AS-150 / EU-005" value={draft.iota || ''} onChange={(e) => set('iota', e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8) || undefined)} />
                </div>
              </div>
              <div className="form-grid cols-3">
                <div className="field">
                  <label htmlFor="qso-name">对方姓名</label>
                  <input id="qso-name" className="input" placeholder="例如 Zhang / Li" value={draft.name || ''} onChange={(e) => set('name', e.target.value || undefined)} />
                </div>
                <div className="field">
                  <label htmlFor="qso-qth">对方 QTH</label>
                  <input id="qso-qth" className="input" placeholder="例如 Beijing" value={draft.qth || ''} onChange={(e) => set('qth', e.target.value || undefined)} />
                </div>
                <div className="field">
                  <label htmlFor="qso-qsl-via">QSL 路由（Via）</label>
                  <input id="qso-qsl-via" className="input" placeholder="例如 BURO / DIRECT / 呼号" value={draft.qslVia || ''} onChange={(e) => set('qslVia', e.target.value || undefined)} />
                </div>
              </div>
              <div className="form-grid cols-3">
                <div className="field">
                  <label htmlFor="qso-power">发射功率</label>
                  <input id="qso-power" className="input" placeholder="例如 100W / 5W" value={draft.txPower || ''} onChange={(e) => set('txPower', e.target.value || undefined)} />
                </div>
                <div className="field span-2">
                  <label htmlFor="qso-notes">备注</label>
                  <input id="qso-notes" className="input" placeholder="设备、天线、天气或通联细节" value={draft.notes || ''} onChange={(e) => set('notes', e.target.value || undefined)} />
                </div>
              </div>
              <div className="derived-row">
                <span>自动识别：</span>
                <span className="chip">DXCC {draft.dxcc ?? '—'} {draft.country ? `· ${draft.country}` : ''}</span>
                <span className="chip">CQ {draft.cqZone ?? '—'}</span>
                <span className="chip">ITU {draft.ituZone ?? '—'}</span>
                <span className="chip">{draft.continent || '—'}</span>
                <span className="chip">WPX {draft.prefix || '—'}</span>
              </div>
            </div>
          )}
        </div>

        <div className="qso-collapse">
          <button type="button" className="collapse-toggle" onClick={() => setShowQsl((v) => !v)} aria-expanded={showQsl}>
            <span><Save size={15} />QSL 确认状态（可选）</span>
            {showQsl ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
          </button>
          {!showQsl && <div className="collapse-preview">纸质卡片与 LoTW / eQSL / QRZ / Club Log 的确认状态可以稍后在“QSL”页面管理；这里可预先标记。</div>}
          {showQsl && (
            <div className="collapse-body">
              <div className="qsl-mini-grid">
                {QSL_PROVIDERS.map((p) => {
                  const current = draft.confirmations?.[p.id]?.status || 'none';
                  return (
                    <div className="field" key={p.id}>
                      <label htmlFor={`qso-qsl-${p.id}`}><span className="qsl-dot" style={{ background: p.color }} />{p.name}</label>
                      <select id={`qso-qsl-${p.id}`} className="select" value={current} onChange={(e) => setConfirmation(p.id, e.target.value as QslStatusValue)}>
                        <option value="none">未记录</option>
                        <option value="requested">已申请</option>
                        <option value="sent">已发出 / 已上传</option>
                        <option value="confirmed">已确认</option>
                      </select>
                    </div>
                  );
                })}
              </div>
              <div className="field-hint">选择“已确认”时会自动填入今天的 UTC 日期；详细日期可在“QSL”页面修改。平台同步得到的确认会单独标记来源。</div>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
