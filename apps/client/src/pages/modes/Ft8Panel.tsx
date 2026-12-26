import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { encodeFT4, encodeFT8 } from '@e04/ft8ts';
import {
  FT8_BANDS, Ft8AutoSequencer, buildCqMessage, buildGridMessage, isFt8CallToken, isoNow, normalizeCall, normalizeQso,
  parseFt8Message, timeToSeconds, utcDate, utcTime, validateFt8TransmitMessage,
  type Ft8QsoLogData, type Qso,
} from '@tingbo/core';
import {
  AlertTriangle, CheckCircle2, Info, Mic, MicOff, Play, Radio, RefreshCw, Send, Square, Target, Trash2, Volume2,
} from 'lucide-react';
import { useWorkspace } from '../../state';
import { useAutoUpload } from '../../sync';
import { errorText } from '../../api';
import { audioErrorMessage, makeAudioBuffer, makeAudioContext, stopMediaStream } from '../../audio';
import { notify, useNow } from '../../ui';
import { Ft8WorkerClient, type DecodedSignal } from '../../ft8Client';

const FT8_SR = 12000;
const FT8_KEEP_SAMPLES = 360000; // 30 s at 12 kHz
const AUTO_STATE_LABELS: Record<string, string> = {
  idle: '未启动', calling: '① 已发送网格，等待对方信号报告', waiting_rr73: '② 已发送 R+报告，等待 RR73', waiting_73: '③ 已发送 RR73，等待 73', done: '完成',
};
const KIND_LABELS: Record<string, string> = {
  cq: 'CQ', grid: '网格', report: '报告', rreport: 'R 报告', rr73: 'RR73', rrr: 'RRR', '73': '73', unknown: '其他',
};

interface DecodedRow {
  rowId: number;
  slotId: number;
  timeLabel: string;
  freq: number;
  dt: number;
  snr: number;
  snrRaw: number;
  msg: string;
  kind: string;
  call?: string;
  grid?: string;
  ap?: number;
}

interface DecodeSlotInfo { slotId: number; boundaryTs: number; }

function clampReport(v: number): number {
  if (!Number.isFinite(v)) return -10;
  return Math.max(-24, Math.min(30, Math.round(v)));
}

function readRecentFromChunks(chunks: Float32Array[], total: number, needed: number): Float32Array | null {
  if (total < needed) return null;
  const out = new Float32Array(needed);
  let pos = needed;
  for (let i = chunks.length - 1; i >= 0 && pos > 0; i--) {
    const c = chunks[i];
    const take = Math.min(pos, c.length);
    out.set(c.subarray(c.length - take), pos - take);
    pos -= take;
  }
  return pos > 0 ? null : out;
}

function trimChunkFront(chunks: Float32Array[], drop: number): void {
  let remaining = drop;
  while (remaining > 0 && chunks.length > 0) {
    const c = chunks[0];
    if (c.length <= remaining) { chunks.shift(); remaining -= c.length; }
    else { chunks[0] = c.subarray(remaining); remaining = 0; }
  }
}

function heatColor(t: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0, [4, 17, 26]], [0.25, [13, 48, 62]], [0.5, [26, 126, 134]], [0.72, [66, 208, 185]], [0.88, [255, 213, 102]], [1, [255, 108, 84]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = (t - t0) / (t1 - t0 || 1);
      return [Math.round(c0[0] + (c1[0] - c0[0]) * k), Math.round(c0[1] + (c1[1] - c0[1]) * k), Math.round(c0[2] + (c1[2] - c0[2]) * k)];
    }
  }
  return stops[stops.length - 1][1];
}
const HEAT_LUT: Array<[number, number, number]> = Array.from({ length: 256 }, (_, i) => heatColor(i / 255));

function SlotCountdown({ slotMs, mode }: { slotMs: number; mode: string }) {
  const now = useNow(200);
  const remain = Math.max(0, slotMs - (now.getTime() % slotMs));
  const pct = (remain / slotMs) * 100;
  return (
    <div className="ft8-slot">
      <div className="ft8-slot-top"><span><Radio size={13} />{mode} 时隙</span><strong>{Math.ceil(remain / 1000)}s</strong></div>
      <div className="ft8-slot-bar"><span style={{ width: `${pct}%` }} /></div>
      <div className="ft8-slot-sub">时隙长度 {slotMs / 1000}s · 与 UTC 对齐</div>
    </div>
  );
}

function Ft8Waterfall({ analyserRef, running, txFreq, mode }: { analyserRef: MutableRefObject<AnalyserNode | null>; running: boolean; txFreq: number; mode: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frames, setFrames] = useState(0);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#04131b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!running) return;
    const w = canvas.width;
    const h = canvas.height;
    const column = ctx.createImageData(1, h);
    const data = column.data;
    let tick = 0;
    const timer = window.setInterval(() => {
      const analyser = analyserRef.current;
      if (!analyser) return;
      const spectrum = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(spectrum);
      const binHz = FT8_SR / analyser.fftSize;
      const col = ctx.createImageData(1, h);
      const d = col.data;
      for (let y = 0; y < h; y++) {
        const freq = ((h - 1 - y) / (h - 1)) * 3000;
        const bin = Math.min(spectrum.length - 1, Math.max(0, Math.round(freq / binHz)));
        const db = Number.isFinite(spectrum[bin]) ? spectrum[bin] : -120;
        const t = Math.max(0, Math.min(1, (db + 96) / 68));
        const c = HEAT_LUT[Math.round(t * 255)];
        const i = y * 4;
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(canvas, -1, 0);
      ctx.putImageData(col, w - 1, 0);
      void data; void column;
      tick++;
      if (tick % 5 === 0) setFrames(tick);
    }, 90);
    return () => window.clearInterval(timer);
  }, [running, analyserRef, mode]);
  return (
    <div className="ft8-waterfall">
      <div className="ft8-waterfall-canvas">
        <canvas ref={canvasRef} width={760} height={200} aria-label="FT8/FT4 音频瀑布图" />
        <div className="wf-tx-marker" style={{ bottom: `${Math.max(0, Math.min(100, (txFreq / 3000) * 100))}%` }}><span>TX {txFreq} Hz</span></div>
        {!running && <div className="wf-empty"><span>开始接收后显示实时音频瀑布图</span><small>频率轴 0 – 3000 Hz · 时间从右向左滚动</small></div>}
      </div>
      <div className="wf-axis"><span>0 Hz</span><span>1000</span><span>2000</span><span>3000</span></div>
    </div>
  );
}

export function Ft8Panel({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { data, addQso } = useWorkspace();
  const autoUpload = useAutoUpload();
  const [mode, setMode] = useState<'FT8' | 'FT4'>('FT8');
  const [band, setBand] = useState('20m');
  const [txFreq, setTxFreq] = useState(1000);
  const [rxRunning, setRxRunning] = useState(false);
  const [rxError, setRxError] = useState('');
  const [decoding, setDecoding] = useState(false);
  const [decodedRows, setDecodedRows] = useState<DecodedRow[]>([]);
  const [autoOn, setAutoOn] = useState(false);
  const [autoStep, setAutoStep] = useState('idle');
  const [autoTxPreview, setAutoTxPreview] = useState('');
  const [autoStatus, setAutoStatus] = useState('自动应答未启动');
  const [targetInput, setTargetInput] = useState('');
  const [reportInput, setReportInput] = useState('-10');
  const [autoLog, setAutoLog] = useState(true);
  const [manualInput, setManualInput] = useState('');
  const [queuedManual, setQueuedManual] = useState<string | null>(null);
  const [txInfo, setTxInfo] = useState<{ msg: string; slotId: number; endsAt: number } | null>(null);

  const slotMs = mode === 'FT8' ? 15000 : 7500;
  const decodeAtMs = mode === 'FT8' ? 13000 : 5600;
  const profile = data.profile;
  const myCall = (profile.callsign || '').trim().toUpperCase();
  const myGridFull = (profile.grid || '').trim().toUpperCase();
  const myGrid = myGridFull.slice(0, 4);
  const gridOk = /^[A-R]{2}[0-9]{2}$/.test(myGrid);
  const callOk = Boolean(myCall && /^[A-Z0-9/]{3,13}$/.test(myCall) && /[A-Z]/.test(myCall) && /[0-9]/.test(myCall));
  const canTransmit = callOk && gridOk;
  const depth = (data.preferences.ft8Depth || 2) as 1 | 2 | 3;

  // ------------------------------------------------------------------
  // Refs (scheduler / async callbacks read these to avoid stale closures)
  // ------------------------------------------------------------------
  const workerRef = useRef<Ft8WorkerClient | null>(null);
  const mountedRef = useRef(true);
  const modeRef = useRef<'FT8' | 'FT4'>(mode);
  const bandRef = useRef(band);
  const txFreqRef = useRef(1000);
  const depthRef = useRef<1 | 2 | 3>(depth);
  const profileRef = useRef({ call: myCall, grid: myGrid, gridFull: myGridFull });
  const autoLogRef = useRef(autoLog);
  const dataRef = useRef(data);
  const addQsoRef = useRef(addQso);
  const autoUploadRef = useRef(autoUpload);
  const selectedBandRef = useRef(band);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rowCounterRef = useRef(1);
  const rxRef = useRef<{ ctx: AudioContext; stream: MediaStream; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode; sink: GainNode; analyser: AnalyserNode } | null>(null);
  const rxRunningRef = useRef(false);
  const chunksRef = useRef<Float32Array[]>([]);
  const totalSamplesRef = useRef(0);
  const txCtxRef = useRef<AudioContext | null>(null);
  const txSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const txInfoTimerRef = useRef<number | null>(null);
  const autoSeqRef = useRef<Ft8AutoSequencer | null>(null);
  const autoActiveRef = useRef(false);
  const autoParityRef = useRef<number | null>(null);
  const manualQueueRef = useRef<{ message: string } | null>(null);
  const currentSlotRef = useRef<{ id: number; boundaryTs: number; decodeStarted: boolean } | null>(null);
  const txSlotsRef = useRef<Set<number>>(new Set());
  const decodeInFlightRef = useRef<Promise<void> | null>(null);
  const decodingCountRef = useRef(0);
  const autoStartRef = useRef<{ date: string; time: string } | null>(null);
  const autoTargetGridRef = useRef<string | undefined>(undefined);
  const autoBandRef = useRef<string>(band);
  const autoModeRef = useRef<'FT8' | 'FT4'>(mode);
  const loggedKeysRef = useRef<Set<string>>(new Set());

  modeRef.current = mode;
  bandRef.current = band;
  selectedBandRef.current = band;
  txFreqRef.current = Math.max(200, Math.min(2900, Number.isFinite(txFreq) ? Math.round(txFreq) : 1000));
  depthRef.current = depth;
  profileRef.current = { call: myCall, grid: myGrid, gridFull: myGridFull };
  autoLogRef.current = autoLog;
  dataRef.current = data;
  addQsoRef.current = addQso;
  autoUploadRef.current = autoUpload;

  // ------------------------------------------------------------------
  // Core helpers (function declarations are hoisted and read refs)
  // ------------------------------------------------------------------
  function stopCurrentTx(): void {
    const source = txSourceRef.current;
    if (source) {
      try { source.onended = null; source.stop(); source.disconnect(); } catch { /* already ended */ }
      txSourceRef.current = null;
    }
    if (txInfoTimerRef.current) { window.clearTimeout(txInfoTimerRef.current); txInfoTimerRef.current = null; }
    if (mountedRef.current) setTxInfo(null);
  }

  function stopCapture(): void {
    const rx = rxRef.current;
    rxRef.current = null;
    rxRunningRef.current = false;
    analyserRef.current = null;
    chunksRef.current = [];
    totalSamplesRef.current = 0;
    if (rx) {
      try { rx.processor.onaudioprocess = null; } catch { /* ignore */ }
      try { rx.source.disconnect(); } catch { /* ignore */ }
      try { rx.processor.disconnect(); } catch { /* ignore */ }
      try { rx.sink.disconnect(); } catch { /* ignore */ }
      stopMediaStream(rx.stream);
      void rx.ctx.close().catch(() => undefined);
    }
  }

  function cancelAutoInternal(statusText: string): void {
    const seq = autoSeqRef.current;
    if (seq) seq.abort();
    autoSeqRef.current = null;
    autoActiveRef.current = false;
    autoParityRef.current = null;
    autoStartRef.current = null;
    autoModeRef.current = modeRef.current;
    autoBandRef.current = bandRef.current;
    autoTargetGridRef.current = undefined;
    if (mountedRef.current) {
      setAutoOn(false);
      setAutoStep('idle');
      setAutoTxPreview('');
      setAutoStatus(statusText);
    }
  }

  function syncAutoUi(note?: string): void {
    const seq = autoSeqRef.current;
    if (!seq) {
      setAutoOn(false); setAutoStep('idle'); setAutoTxPreview('');
      return;
    }
    setAutoStep(seq.state);
    setAutoTxPreview(seq.txMessage || '');
    if (note) setAutoStatus(note);
    else if (seq.lastNote) setAutoStatus(seq.lastNote);
    const needsMore = Boolean(seq.txMessage) || seq.active;
    if (!needsMore) {
      setAutoStatus(note || `${seq.lastNote || '自动应答完成'}（自动应答结束）`);
      autoSeqRef.current = null;
      autoActiveRef.current = false;
      autoParityRef.current = null;
      autoStartRef.current = null;
      autoTargetGridRef.current = undefined;
      setAutoOn(false);
      setAutoTxPreview('');
    } else {
      autoActiveRef.current = true;
      setAutoOn(true);
    }
  }

  async function primeTxContext(): Promise<AudioContext> {
    if (!txCtxRef.current) txCtxRef.current = makeAudioContext();
    if (txCtxRef.current.state === 'suspended') await txCtxRef.current.resume().catch(() => undefined);
    return txCtxRef.current;
  }

  function logAutoQso(log: Ft8QsoLogData): void {
    if (!autoLogRef.current) return;
    const start = autoStartRef.current || { date: utcDate(), time: utcTime() };
    const seqMode = autoModeRef.current;
    const seqBand = autoBandRef.current;
    const p = profileRef.current;
    const key = `${normalizeCall(log.call)}|${seqMode}|${seqBand}|${start.date}|${start.time.slice(0, 4)}`;
    if (loggedKeysRef.current.has(key)) return;
    const already = dataRef.current.qsos.some((q) => normalizeCall(q.call) === normalizeCall(log.call) && q.qsoDate === start.date && q.band === seqBand && q.mode === seqMode && Math.abs(timeToSeconds(q.timeOn) - timeToSeconds(start.time)) <= 300);
    loggedKeysRef.current.add(key);
    if (already) { notify('日志中已存在相同的 QSO，自动写入已跳过', 'info'); return; }
    try {
      const qso = normalizeQso({
        id: '', logbookId: dataRef.current.logbooks[0]?.id || 'main', call: normalizeCall(log.call), qsoDate: start.date, timeOn: start.time,
        band: seqBand, mode: seqMode, rstSent: log.rstSent || '-10', rstRcvd: log.rstRcvd || '', stationCallsign: p.call, operator: p.call,
        myGrid: p.gridFull || p.grid, ...(autoTargetGridRef.current ? { grid: autoTargetGridRef.current } : {}),
        confirmations: {}, extra: {}, createdAt: isoNow(), updatedAt: isoNow(), source: seqMode === 'FT8' ? 'ft8' : 'ft4',
      } as Qso, new Date());
      const saved = addQsoRef.current(qso);
      notify(`${seqMode} QSO 已自动记录：${log.call}（RST ${log.rstSent} / ${log.rstRcvd || '—'}）`, 'ok');
      void autoUploadRef.current?.(saved).catch(() => undefined);
    } catch (err) {
      notify(`自动记录 QSO 失败：${errorText(err)}`, 'err');
    }
  }

  function transmitMessage(message: string, slotId: number, boundaryTs: number): void {
    void (async () => {
      try {
        const ctx = await primeTxContext();
        const msgMode = modeRef.current;
        const samples = msgMode === 'FT8'
          ? encodeFT8(message, { sampleRate: FT8_SR, baseFrequency: txFreqRef.current })
          : encodeFT4(message, { sampleRate: FT8_SR, baseFrequency: txFreqRef.current });
        const buffer = makeAudioBuffer(ctx, samples, FT8_SR);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = 0.9;
        source.connect(gain).connect(ctx.destination);
        const previous = txSourceRef.current;
        if (previous) { try { previous.stop(); previous.disconnect(); } catch { /* ignore */ } }
        txSourceRef.current = source;
        source.onended = () => { if (txSourceRef.current === source) txSourceRef.current = null; };
        const delaySec = Math.max(0, (boundaryTs - Date.now()) / 1000);
        const startAt = ctx.currentTime + Math.max(0.006, delaySec);
        source.start(startAt);
        const durMs = (samples.length / FT8_SR) * 1000;
        const endAt = Date.now() + Math.max(0, (boundaryTs - Date.now())) + durMs;
        setTxInfo({ msg: message, slotId, endsAt: endAt });
        if (txInfoTimerRef.current) window.clearTimeout(txInfoTimerRef.current);
        txInfoTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setTxInfo((cur) => (cur && cur.slotId === slotId ? null : cur));
        }, Math.max(200, endAt - Date.now() + 250));
      } catch (err: any) {
        notify(`无法发射：${err?.message || 'FT8/FT4 编码失败（请检查消息是否为标准格式）'}`, 'err');
      }
    })();
  }

  // ------------------------------------------------------------------
  // Scheduler: boundary detection, auto/manual TX selection, early decode
  // ------------------------------------------------------------------
  const handleBoundaryRef = useRef<(slotId: number, boundaryTs: number) => void>(() => undefined);
  handleBoundaryRef.current = (slotId: number, boundaryTs: number) => {
    for (const id of Array.from(txSlotsRef.current)) if (id < slotId - 4) txSlotsRef.current.delete(id);
    let message: string | undefined;
    let fromAuto = false;
    const seq = autoSeqRef.current;
    if (autoActiveRef.current && seq) {
      const parityOk = autoParityRef.current === null || autoParityRef.current === (slotId % 2);
      if (parityOk && !decodeInFlightRef.current) {
        const next = seq.nextTxForSlot();
        if (next) {
          message = next; fromAuto = true;
          if (autoParityRef.current === null) autoParityRef.current = slotId % 2;
          if (!autoStartRef.current) autoStartRef.current = { date: utcDate(), time: utcTime() };
        }
        syncAutoUi();
      }
    } else if (!autoActiveRef.current && manualQueueRef.current) {
      message = manualQueueRef.current.message;
      manualQueueRef.current = null;
      if (mountedRef.current) setQueuedManual(null);
    }
    if (message) {
      txSlotsRef.current.add(slotId);
      transmitMessage(message, slotId, boundaryTs);
    }
  };

  const startEarlyDecodeRef = useRef<(slotId: number, boundaryTs: number, slotMs: number) => void>(() => undefined);
  startEarlyDecodeRef.current = (slotId: number, boundaryTs: number, slotMsLocal: number) => {
    const worker = workerRef.current;
    if (!worker || !rxRunningRef.current) return;
    if (decodeInFlightRef.current) return; // never queue more than one decode; the next slot will decode
    const decodeMode = modeRef.current;
    const decodeAt = decodeMode === 'FT8' ? 13000 : 5600;
    const samples = readRecentFromChunks(chunksRef.current, totalSamplesRef.current, Math.round((decodeAt / 1000) * FT8_SR));
    if (!samples) return;
    decodingCountRef.current++;
    setDecoding(true);
    let p: Promise<void>;
    try {
      const decodePromise = worker.decode(decodeMode, samples, depthRef.current, boundaryTs);
      p = decodePromise.then((results) => {
        if (!mountedRef.current) return;
        if (decodeMode !== modeRef.current) return;
        // Late results from a finished slot are still shown for the mode that decoded them.
        handleDecodedRef.current(decodeMode, results, { slotId, boundaryTs });
      }).catch((err) => {
        if (mountedRef.current) notify(`解码失败：${errorText(err)}`, 'err');
      }).finally(() => {
        decodingCountRef.current = Math.max(0, decodingCountRef.current - 1);
        if (mountedRef.current) setDecoding(decodingCountRef.current > 0);
        if (decodeInFlightRef.current === p) decodeInFlightRef.current = null;
      });
    } catch (err) {
      decodingCountRef.current = Math.max(0, decodingCountRef.current - 1);
      setDecoding(decodingCountRef.current > 0);
      notify(`解码失败：${errorText(err)}`, 'err');
      return;
    }
    decodeInFlightRef.current = p;
    void slotMsLocal;
  };

  const handleDecodedRef = useRef<(decodeMode: 'FT8' | 'FT4', results: DecodedSignal[], info: DecodeSlotInfo) => void>(() => undefined);
  handleDecodedRef.current = (decodeMode, results, info) => {
    if (!results || results.length === 0) {
      // Still let auto-sequencing know a slot elapsed (no state change is needed).
      return;
    }
    const timeLabel = `${String(Math.floor((info.boundaryTs / 3600000) % 24)).padStart(2, '0')}:${String(new Date(info.boundaryTs).getUTCMinutes()).padStart(2, '0')}:${String(new Date(info.boundaryTs).getUTCSeconds()).padStart(2, '0')}`;
    const rows: DecodedRow[] = [...results].sort((a, b) => a.freq - b.freq).map((sig) => {
      const parsed = parseFt8Message(sig.msg);
      const snrDisplay = Math.max(-30, Math.min(60, Math.round(Number(sig.snr) || 0)));
      return {
        rowId: rowCounterRef.current++, slotId: info.slotId, timeLabel, freq: Math.round(sig.freq), dt: Number(sig.dt) || 0,
        snr: snrDisplay, snrRaw: Number(sig.snr) || 0, msg: sig.msg, kind: parsed.kind,
        ...(parsed.kind === 'cq' ? { call: parsed.call } : parsed.from ? { call: parsed.from } : {}),
        ...(parsed.grid ? { grid: parsed.grid } : {}), ...(sig.ap ? { ap: sig.ap } : {}),
      };
    });
    setDecodedRows((prev) => [...rows, ...prev].slice(0, 160));
    const seq = autoSeqRef.current;
    if (autoActiveRef.current && seq) {
      let note = '';
      for (const sig of results) {
        const cur = autoSeqRef.current;
        if (!cur) break;
        const res = cur.onDecode(sig.msg);
        if (res.note) note = res.note;
        if (res.log) logAutoQso(res.log);
      }
      syncAutoUi(note || undefined);
    }
    void decodeMode;
  };

  // Mount/unmount: create worker, scheduler, cleanup.
  useEffect(() => {
    mountedRef.current = true;
    try { workerRef.current = new Ft8WorkerClient(); } catch { workerRef.current = null; }
    return () => {
      mountedRef.current = false;
      const seq = autoSeqRef.current;
      if (seq) seq.abort();
      autoSeqRef.current = null; autoActiveRef.current = false;
      manualQueueRef.current = null;
      stopCapture();
      stopCurrentTx();
      try { workerRef.current?.terminate(); } catch { /* ignore */ }
      workerRef.current = null;
      if (txCtxRef.current) { void txCtxRef.current.close().catch(() => undefined); txCtxRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const slot = mode === 'FT8' ? 15000 : 7500;
    const mountNow = Date.now();
    currentSlotRef.current = { id: Math.floor(mountNow / slot), boundaryTs: Math.floor(mountNow / slot) * slot, decodeStarted: true };
    txSlotsRef.current = new Set();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const id = Math.floor(now / slot);
      const boundary = id * slot;
      let cur = currentSlotRef.current;
      if (!cur || cur.id !== id) {
        currentSlotRef.current = { id, boundaryTs: boundary, decodeStarted: false };
        handleBoundaryRef.current(id, boundary);
        cur = currentSlotRef.current;
      }
      if (cur && !cur.decodeStarted && rxRunningRef.current && !txSlotsRef.current.has(id) && now >= boundary + (mode === 'FT8' ? 13000 : 5600)) {
        cur.decodeStarted = true;
        startEarlyDecodeRef.current(id, boundary, slot);
      }
    }, 20);
    return () => window.clearInterval(timer);
  }, [mode]);

  // ------------------------------------------------------------------
  // User actions
  // ------------------------------------------------------------------
  async function startRx(): Promise<void> {
    if (rxRunningRef.current) return;
    setRxError('');
    // Create/resume the playback context inside the user gesture (autoplay policy).
    try { await primeTxContext(); } catch { /* playback context errors are shown when transmitting */ }
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let processor: ScriptProcessorNode | null = null;
    let sink: GainNode | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持麦克风采集（需要 HTTPS 或 localhost）');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      } catch (err: any) {
        if (err?.name === 'OverconstrainedError' || err?.name === 'TypeError') stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        else throw err;
      }
      const Ctor: typeof AudioContext | undefined = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) throw new Error('当前环境不支持 Web Audio');
      try { ctx = new Ctor({ sampleRate: FT8_SR, latencyHint: 'interactive' } as AudioContextOptions); } catch { ctx = new Ctor({ latencyHint: 'interactive' } as AudioContextOptions); }
      if (Math.abs(ctx.sampleRate - FT8_SR) > 1) {
        throw new Error(`当前设备的音频上下文采样率为 ${ctx.sampleRate} Hz，无法使用内置 FT8/FT4 解码（需要 12000 Hz）。请更换浏览器或设备。`);
      }
      source = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(1024, 1, 1);
      sink = ctx.createGain();
      sink.gain.value = 0;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.35;
      chunksRef.current = [];
      totalSamplesRef.current = 0;
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        chunksRef.current.push(copy);
        totalSamplesRef.current += copy.length;
        if (totalSamplesRef.current > FT8_KEEP_SAMPLES + 60000) {
          const drop = totalSamplesRef.current - FT8_KEEP_SAMPLES;
          trimChunkFront(chunksRef.current, drop);
          totalSamplesRef.current = FT8_KEEP_SAMPLES;
        }
      };
      source.connect(analyser);
      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);
      await ctx.resume().catch(() => undefined);
      if (!mountedRef.current) { stopMediaStream(stream); void ctx.close().catch(() => undefined); return; }
      rxRef.current = { ctx, stream, source, processor, sink, analyser } as any;
      analyserRef.current = analyser;
      rxRunningRef.current = true;
      setRxRunning(true);
      setTxInfo(null);
      // Skip the current partial slot; the scheduler starts fresh decoding at the next boundary.
      const now = Date.now();
      const slot = modeRef.current === 'FT8' ? 15000 : 7500;
      currentSlotRef.current = { id: Math.floor(now / slot), boundaryTs: Math.floor(now / slot) * slot, decodeStarted: true };
    } catch (err: any) {
      try { processor && (processor.onaudioprocess = null); } catch { /* ignore */ }
      try { source?.disconnect(); processor?.disconnect(); sink?.disconnect(); } catch { /* ignore */ }
      stopMediaStream(stream);
      if (ctx) void ctx.close().catch(() => undefined);
      rxRunningRef.current = false;
      if (mountedRef.current) {
        setRxRunning(false);
        setRxError(audioErrorMessage(err));
      }
    }
  }

  function stopRx(): void {
    stopCapture();
    if (mountedRef.current) setRxRunning(false);
    if (autoActiveRef.current) {
      stopCurrentTx();
      cancelAutoInternal('接收已停止，自动应答已终止');
    }
  }

  async function startAuto(targetRaw: string, opts: { grid?: string; snr?: number; slotId?: number } = {}): Promise<void> {
    if (!canTransmit) { notify('请先在“设置”中填写本站呼号与 4 位 Maidenhead 网格', 'err'); onOpenSettings?.(); return; }
    const target = normalizeCall(targetRaw);
    if (!isFt8CallToken(target)) { notify('目标呼号不是 FT8 可编码的标准呼号格式', 'err'); return; }
    if (!rxRunningRef.current) { notify('请先点击“开始接收”。自动应答需要持续接收对方的回复。', 'err'); return; }
    const report = clampReport(opts.snr !== undefined ? opts.snr : Number(String(reportInput).replace(',', '.')));
    try { await primeTxContext(); } catch (err: any) { notify(`无法准备音频输出：${err?.message || 'Web Audio 错误'}`, 'err'); return; }
    stopCurrentTx();
    manualQueueRef.current = null; setQueuedManual(null);
    const seq = new Ft8AutoSequencer({ myCall: myCall, myGrid, myReport: report, maxTx: 24 });
    seq.start(target, report);
    autoSeqRef.current = seq;
    autoActiveRef.current = true;
    autoParityRef.current = opts.slotId !== undefined ? ((1 - (opts.slotId % 2)) + 2) % 2 : null;
    autoStartRef.current = null;
    autoTargetGridRef.current = opts.grid ? opts.grid.slice(0, 4) : undefined;
    autoBandRef.current = bandRef.current;
    autoModeRef.current = modeRef.current;
    setReportInput(String(report));
    setTargetInput(target);
    setAutoOn(true);
    setAutoStep(seq.state);
    setAutoTxPreview(seq.txMessage || '');
    setAutoStatus(`已启动自动应答：${target}${autoParityRef.current === null ? '（将根据首次发射锁定时隙奇偶）' : `（将在${autoParityRef.current === 0 ? '偶' : '奇'}数时隙发射）`}`);
  }

  function stopAuto(): void {
    stopCurrentTx();
    cancelAutoInternal('自动应答已手动停止');
  }

  async function queueManual(): Promise<void> {
    if (!canTransmit) { notify('请先在“设置”中填写本站呼号与 4 位 Maidenhead 网格', 'err'); onOpenSettings?.(); return; }
    if (autoActiveRef.current) { notify('自动应答进行中，请先停止自动应答再手动发射', 'err'); return; }
    if (manualQueueRef.current) { notify('已有消息在等待下一时隙，请先取消排队', 'info'); return; }
    const msg = manualInput.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!msg) { notify('请输入要发射的消息', 'err'); return; }
    const verr = validateFt8TransmitMessage(msg, myCall);
    if (verr) { notify(verr, 'err'); return; }
    try {
      if (mode === 'FT8') encodeFT8(msg, { sampleRate: FT8_SR, baseFrequency: txFreqRef.current });
      else encodeFT4(msg, { sampleRate: FT8_SR, baseFrequency: txFreqRef.current });
    } catch {
      notify('无法编码：请使用标准 FT8/FT4 消息（例如 CQ BA4IIT PM95、W1AW BA4IIT PM95 或 13 字符以内的自由文本）', 'err');
      return;
    }
    try { await primeTxContext(); } catch (err: any) { notify(`无法准备音频输出：${err?.message || 'Web Audio 错误'}`, 'err'); return; }
    manualQueueRef.current = { message: msg };
    setQueuedManual(msg);
    setManualInput('');
    notify(`已排队：将在下一个时隙发射「${msg}」`, 'info');
  }

  function cancelQueuedManual(): void {
    manualQueueRef.current = null;
    setQueuedManual(null);
    notify('已取消排队发射', 'info');
  }

  function changeMode(next: 'FT8' | 'FT4'): void {
    if (next === mode) return;
    if (rxRunningRef.current || autoActiveRef.current || manualQueueRef.current || decodeInFlightRef.current) {
      notify('请先停止接收、自动应答或排队发射，再切换 FT8 / FT4', 'err');
      return;
    }
    stopCurrentTx();
    cancelAutoInternal('');
    setAutoStatus('自动应答未启动');
    setDecodedRows([]);
    workerRef.current?.reset();
    setMode(next);
  }

  function applyCqTemplate(kind: 'cq' | 'cqdx' | 'callTarget'): void {
    if (!canTransmit) { notify('请先在“设置”中填写本站呼号与 4 位网格', 'err'); return; }
    if (kind === 'cq') setManualInput(buildCqMessage(myCall, myGrid));
    else if (kind === 'cqdx') setManualInput(buildCqMessage(myCall, myGrid, 'DX'));
    else {
      const t = normalizeCall(targetInput);
      if (!isFt8CallToken(t)) { notify('请先填写目标呼号', 'err'); return; }
      setManualInput(buildGridMessage(t, myCall, myGrid));
    }
  }

  function clearDecoded(): void {
    setDecodedRows([]);
    workerRef.current?.reset();
  }

  const rowAnswer = (row: DecodedRow): void => {
    if (!row.call) return;
    const report = clampReport(row.snrRaw);
    setReportInput(String(report));
    setTargetInput(row.call);
    void startAuto(row.call, { grid: row.grid, snr: report, slotId: row.slotId });
  };

  const modeLocked = rxRunning || autoOn || Boolean(queuedManual) || decoding;
  const slotText = `${Math.round(slotMs / 1000)} 秒`;
  const decodeLabel = decoding ? '正在解码上一时隙…' : rxRunning ? '接收中 · 等待时隙' : '未接收';

  return (
    <div className="ft8-panel">
      {!canTransmit && (
        <div className="soft-banner amber">
          <AlertTriangle size={16} />
          <span>本站呼号或 4 位网格未填写/格式不正确。请先在“设置”中填写{onOpenSettings ? '（' : ''}{onOpenSettings && <button className="link-btn" onClick={onOpenSettings}>去设置</button>}{onOpenSettings ? '）' : ''}。当前可以接收和解码，但无法发射或使用自动应答。</span>
        </div>
      )}
      {rxError && <div className="form-error">{rxError}</div>}

      <div className="ft8-control card">
        <div className="ft8-control-row">
          <div className="segmented">
            {(['FT8', 'FT4'] as const).map((m) => (
              <button key={m} className={mode === m ? 'active' : ''} disabled={modeLocked && mode !== m} onClick={() => changeMode(m)}>{m}<span>{m === 'FT8' ? '15s' : '7.5s'}</span></button>
            ))}
          </div>
          <div className="ft8-field"><label htmlFor="ft8-band">波段</label><select id="ft8-band" className="select" value={band} onChange={(e) => setBand(e.target.value)}>{FT8_BANDS.map((b) => <option key={b} value={b}>{b}</option>)}</select></div>
          <div className="ft8-field"><label htmlFor="ft8-freq">发射音频频率 (Hz)</label><input id="ft8-freq" className="input mono" type="number" min={200} max={2900} step={50} value={txFreq} disabled={autoOn} onChange={(e) => setTxFreq(Number(e.target.value) || 1000)} onBlur={() => setTxFreq(Math.max(200, Math.min(2900, Math.round(txFreq))))} /></div>
          <div className="ft8-field"><label>解码深度</label><span className="ft8-static"><strong>{depth}</strong> · {depth === 1 ? '快速' : depth === 2 ? '标准' : '深度'}</span></div>
          <div className="ft8-field"><label>本站</label><span className="ft8-static mono">{myCall || '未设置'}{myGrid ? ` · ${myGrid}` : ''}</span></div>
          <div className="ft8-control-spacer" />
          {!rxRunning ? (
            <button className="btn primary" onClick={() => void startRx()}><Mic size={16} />开始接收</button>
          ) : (
            <button className="btn danger" onClick={stopRx}><Square size={15} />停止接收</button>
          )}
        </div>
        <div className="ft8-control-foot">
          <span className={`ft8-rx-state ${rxRunning ? 'on' : ''}`}><span className="dot" />{decodeLabel}</span>
          <span className="faint small">解码窗口：时隙结束前约 {(slotMs - decodeAtMs) / 1000}s 开始；FT8 使用 a7 历史与哈希呼号表</span>
          <SlotCountdown slotMs={slotMs} mode={mode} />
        </div>
      </div>

      <div className="ft8-grid">
        <div className="stack">
          <div className="card ft8-waterfall-card">
            <div className="card-title"><h3><Volume2 size={16} />音频瀑布图</h3><span className="hint">0–3000 Hz · 滚动速度约 90 ms/列</span></div>
            <Ft8Waterfall analyserRef={analyserRef} running={rxRunning} txFreq={txFreq} mode={mode} />
            <div className="ft8-waterfall-tip"><Info size={13} />将电台音频输出接入本机麦克风/线路输入；发射时把本机音频输出接入电台麦克风/数据口，并自行控制 PTT 或 VOX。本应用不控制硬件 PTT。</div>
          </div>

          <div className="card ft8-decoded-card">
            <div className="card-title">
              <h3>解码消息 <span className="count-badge">{decodedRows.length}</span></h3>
              <div className="btn-row">
                {autoOn && <span className="pill green"><span className="dot" />自动应答中</span>}
                <button className="btn sm ghost" onClick={clearDecoded} disabled={decodedRows.length === 0}><Trash2 size={13} />清空</button>
              </div>
            </div>
            {decodedRows.length === 0 ? (
              <div className="ft8-empty">
                <Radio size={30} />
                <strong>等待解码第一时隙…</strong>
                <p>点击右上角“开始接收”。{mode} 的时隙为 {slotText}，解码结果会按 UTC 时隙出现在这里。CQ 行可以直接点击“应答”进入自动序列。</p>
              </div>
            ) : (
              <div className="ft8-decode-wrap">
                <table className="ft8-decode-table">
                  <thead><tr><th>UTC</th><th>SNR</th><th>Δt</th><th>Hz</th><th>消息</th><th>类型</th><th></th></tr></thead>
                  <tbody>
                    {decodedRows.map((row) => (
                      <tr key={row.rowId} className={row.kind === 'cq' ? 'is-cq' : ''}>
                        <td className="mono small">{row.timeLabel}</td>
                        <td className="mono small">{row.snr > 0 ? `+${row.snr}` : row.snr}{row.ap ? <span className="ap-tag" title={`a priori 解码类型 ${row.ap}`}>a{row.ap}</span> : null}</td>
                        <td className="mono small">{row.dt.toFixed(1)}</td>
                        <td className="mono small">{row.freq}</td>
                        <td className="mono ft8-msg-cell">{row.msg}</td>
                        <td><span className={`pill ${row.kind === 'cq' ? 'teal' : row.kind === '73' || row.kind === 'rr73' || row.kind === 'rrr' ? 'green' : 'neutral'}`}>{KIND_LABELS[row.kind] || row.kind}</span></td>
                        <td>
                          <div className="row-actions nowrap">
                            {row.kind === 'cq' && row.call && <button className="btn sm primary" disabled={!rxRunning || !canTransmit} onClick={() => rowAnswer(row)} title={!rxRunning ? '请先开始接收' : '以该 CQ 为目标启动自动应答'}><Target size={12} />应答</button>}
                            {row.kind !== 'cq' && row.call && <button className="btn sm" onClick={() => setTargetInput(row.call!)}>填入目标</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="ft8-callbook-note">SNR 为解码器估计值（dB）；FT8/FT4 通联报告范围约 −24 至 +30 dB，CQ 应答时默认取该解码的 SNR 作为“我发给对方的报告”，可在右侧修改。</div>
          </div>
        </div>

        <div className="stack">
          <div className="card ft8-auto-card">
            <div className="card-title"><h3><Target size={16} />自动应答</h3>{autoOn ? <span className="pill green"><span className="dot" />运行中</span> : <span className="pill">未启动</span>}</div>
            <div className="ft8-auto-status">
              <div className="ft8-auto-step">{autoOn ? (AUTO_STATE_LABELS[autoStep] || autoStep) : '选择一条 CQ 解码后点击“应答”，或手动填写目标呼号后启动自动序列。'}</div>
              {autoOn && autoTxPreview && <div className="ft8-auto-tx"><span>待发/当前消息</span><code>{autoTxPreview}</code></div>}
              <div className="ft8-auto-note">{autoStatus}</div>
            </div>
            <div className="field"><label htmlFor="ft8-target">目标呼号</label><input id="ft8-target" className="input mono" placeholder="例如 W1AW" value={targetInput} onChange={(e) => setTargetInput(e.target.value.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 13))} disabled={autoOn} /></div>
            <div className="form-grid cols-2">
              <div className="field"><label htmlFor="ft8-report">我发给对方的报告 (dB)</label><input id="ft8-report" className="input mono" type="number" min={-24} max={30} step={1} value={reportInput} disabled={autoOn} onChange={(e) => setReportInput(e.target.value)} /></div>
              <div className="field"><label>时隙奇偶</label><span className="ft8-static">{autoOn ? (autoParityRef.current === null ? '待首次发射锁定' : autoParityRef.current === 0 ? '偶数时隙发射' : '奇数时隙发射') : '启动时决定'}</span></div>
            </div>
            <div className="btn-row">
              {!autoOn ? (
                <button className="btn primary" disabled={!rxRunning || !canTransmit || !targetInput.trim()} onClick={() => void startAuto(targetInput)}><Play size={15} />开始自动应答</button>
              ) : (
                <button className="btn danger" onClick={stopAuto}><Square size={14} />停止自动应答</button>
              )}
              {!rxRunning && <span className="faint small">需先开始接收</span>}
            </div>
            <label className="checkbox-line"><input type="checkbox" checked={autoLog} onChange={(e) => setAutoLog(e.target.checked)} /><span>QSO 完成后自动写入日志（呼号、波段、模式、RST、UTC 起始时间）</span></label>
            <div className="form-hint-box">自动序列按 WSJT-X 标准流程：网格/应答 → 对方报告 → R+我方报告 → 对方 RR73 → 我方 73。只在我方时隙奇偶上发射；若解码引擎在一个时隙内未完成，会跳过该发射时隙，等待下一个合适时隙。自动应答不会与手动发射同时进行。</div>
          </div>

          <div className="card ft8-manual-card">
            <div className="card-title"><h3><Send size={16} />手动发射</h3>{txInfo ? <span className="pill amber"><span className="dot" />{mode === 'FT8' ? 'FT8' : 'FT4'} 发射中</span> : queuedManual ? <span className="pill amber">已排队</span> : <span className="pill">空闲</span>}</div>
            <div className="field"><label htmlFor="ft8-manual">消息</label><input id="ft8-manual" className="input mono" placeholder={mode === 'FT8' ? '例如 CQ BA4IIT PM95' : '例如 CQ BA4IIT PM95'} value={manualInput} onChange={(e) => setManualInput(e.target.value.toUpperCase().slice(0, 32))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void queueManual(); } }} disabled={autoOn} /></div>
            <div className="ft8-template-row">
              <button className="chip-btn" disabled={!canTransmit || autoOn} onClick={() => applyCqTemplate('cq')}>CQ</button>
              <button className="chip-btn" disabled={!canTransmit || autoOn} onClick={() => applyCqTemplate('cqdx')}>CQ DX</button>
              <button className="chip-btn" disabled={!canTransmit || autoOn} onClick={() => applyCqTemplate('callTarget')}>呼叫目标</button>
              <button className="chip-btn" disabled={autoOn || !manualInput} onClick={() => setManualInput('')}>清空消息</button>
            </div>
            {queuedManual ? (
              <div className="queued-box">
                <div><span className="faint small">将在下一时隙发射</span><code>{queuedManual}</code></div>
                <button className="btn sm" onClick={cancelQueuedManual}>取消排队</button>
              </div>
            ) : (
              <div className="btn-row">
                <button className="btn primary" disabled={!canTransmit || autoOn || !manualInput.trim()} onClick={() => void queueManual()}><Send size={15} />排队到下一时隙发射</button>
                {txInfo && <button className="btn danger" onClick={stopCurrentTx}><Square size={14} />停止当前发射</button>}
              </div>
            )}
            {txInfo && <div className="tx-info-line"><Volume2 size={13} /><span>正在发射「{txInfo.msg}」 · 约 {Math.max(0, Math.ceil((txInfo.endsAt - Date.now()) / 1000))} 秒结束</span></div>}
            <div className="form-hint-box">
              {mode} 信号只在时隙起点对齐发射；手动消息会等待下一个时隙开头。标准消息示例：
              <div className="mono example-lines">
                <div>CQ {myCall || 'BA4IIT'} {myGrid || 'PM95'}</div>
                <div>{targetInput || 'W1AW'} {myCall || 'BA4IIT'} {myGrid || 'PM95'}</div>
                <div>{myCall || 'BA4IIT'} {targetInput || 'W1AW'} R-08</div>
                <div>{myCall || 'BA4IIT'} {targetInput || 'W1AW'} RR73</div>
              </div>
              自由文本最多约 13 个字符，但并非所有自由文本都能被 FT8 编码；如果编码失败，应用会提示并且不会发射。
            </div>
          </div>

          <div className="card ft8-info-card">
            <div className="card-title"><h3><Info size={16} />使用提示与限制</h3></div>
            <ul className="ft8-info-list">
              <li><CheckCircle2 size={14} />FT8 时隙 15 秒，信号约 12.64 秒；FT4 时隙 7.5 秒，信号约 5.04 秒。本应用在时隙结束前提前启动解码，以便在下一时隙开始前完成自动应答决策。</li>
              <li><CheckCircle2 size={14} />内置引擎来自开源项目 <span className="mono">@e04/ft8ts</span>（WSJT-X 3.0.1 算法的 TypeScript 移植，GPL-3.0），支持 FT8/FT4 编解码、a7 历史解码与哈希呼号表。</li>
              <li><AlertTriangle size={14} />本应用只处理音频，不直接控制电台频率、PTT 或天线；请遵守所在国家/地区的无线电法规与频率规划，并确保发射功率、频率和呼号合法。</li>
              <li><AlertTriangle size={14} />浏览器/WebView 的自动播放策略要求先点击按钮以启用音频。若麦克风权限被拒绝，或音频上下文无法使用 12 kHz，请检查系统权限并使用最新版 Chrome / WebView。</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
