import { useEffect, useRef, useState } from 'react';
import {
  decodeMorseFromAudio, decodeWav, encodeMorseAudio, generateMorsePractice, resampleLinear, textToMorse,
  type MorseDecodeResult,
} from '@tingbo/core';
import {
  AlertTriangle, Copy, Eye, EyeOff, Info, Mic, Play, RefreshCw, Shuffle, Square, Upload, Volume2,
} from 'lucide-react';
import { audioErrorMessage, makeAudioContext, playSamples, stopMediaStream, type PlaybackHandle } from '../../audio';
import { copyText, notify } from '../../ui';

type PracticeKind = 'letters' | 'numbers' | 'callsigns' | 'qso';
const PRACTICE_LABELS: Record<PracticeKind, string> = { letters: '随机字母组', numbers: '随机数字组', callsigns: '随机呼号', qso: '常用短句' };
const LIVE_SR = 16000;
const LIVE_MAX_SECONDS = 45;
const FILE_SR = 16000;

function makePractice(kind: PracticeKind): string {
  const count = kind === 'qso' ? 1 : kind === 'numbers' ? 2 : kind === 'letters' ? 4 : 4;
  return generateMorsePractice(kind, count).join('  ');
}

function flattenLast(chunks: Float32Array[], total: number, maxSamples: number): Float32Array {
  const take = Math.min(total, maxSamples);
  const out = new Float32Array(take);
  let pos = take;
  for (let i = chunks.length - 1; i >= 0 && pos > 0; i--) {
    const c = chunks[i];
    const n = Math.min(pos, c.length);
    out.set(c.subarray(c.length - n), pos - n);
    pos -= n;
  }
  return out;
}

function masked(text: string): string {
  return text.replace(/[^\s]/g, '·').replace(/\s{2,}/g, ' / ');
}

function DecodeResultBox({ result, toneHz, title }: { result: MorseDecodeResult | null; toneHz?: number; title?: string }) {
  if (!result) return null;
  const confidence = Math.round((result.confidence || 0) * 100);
  return (
    <div className="cw-result">
      <div className="cw-result-head">
        <strong>{title || '解码结果'}</strong>
        <div className="btn-row">
          {result.wpm > 0 && <span className="pill neutral">速度 {result.wpm.toFixed(1)} WPM</span>}
          <span className={`pill ${confidence >= 90 ? 'green' : confidence >= 60 ? 'amber' : 'red'}`}>置信度 {confidence}%</span>
          {toneHz && <span className="pill neutral">{toneHz} Hz</span>}
        </div>
      </div>
      <pre className="cw-result-text">{result.text || '（尚未抄收到可识别的电码）'}</pre>
      {result.morse && <div className="cw-result-morse mono">{result.morse}</div>}
      <div className="cw-result-foot">
        <button className="btn sm" disabled={!result.text} onClick={() => void copyText(result.text).then((ok) => notify(ok ? '已复制解码文本' : '复制失败', ok ? 'ok' : 'err'))}><Copy size={13} />复制文本</button>
        <span className="faint small">自动检测点长 {result.dotMs ? `${result.dotMs.toFixed(0)} ms` : '—'}。如结果杂乱，请调整音调或提高信噪比。</span>
      </div>
    </div>
  );
}

export function CwPanel() {
  const [wpm, setWpm] = useState(20);
  const [toneHz, setToneHz] = useState(700);
  const [volume, setVolume] = useState(0.45);
  const [question, setQuestion] = useState(() => makePractice('callsigns'));
  const [questionKind, setQuestionKind] = useState<PracticeKind>('callsigns');
  const [showAnswer, setShowAnswer] = useState(false);
  const [customText, setCustomText] = useState('');
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState('');
  const playHandleRef = useRef<PlaybackHandle | null>(null);

  const [liveTone, setLiveTone] = useState(700);
  const [live, setLive] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [liveSeconds, setLiveSeconds] = useState(0);
  const [liveNotice, setLiveNotice] = useState('');
  const [liveResult, setLiveResult] = useState<MorseDecodeResult | null>(null);
  const liveToneRef = useRef(liveTone);
  liveToneRef.current = liveTone;
  const liveRef = useRef<{ ctx: AudioContext; stream: MediaStream; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode; sink: GainNode; sampleRate: number; chunks: Float32Array[]; total: number } | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const liveAutoStopRef = useRef(false);

  const [fileResult, setFileResult] = useState<{ name: string; result: MorseDecodeResult; toneHz: number; seconds: number } | null>(null);
  const [fileError, setFileError] = useState('');
  const [fileDecoding, setFileDecoding] = useState(false);
  const mountedRef = useRef(true);

  function stopPlayback(): void {
    const h = playHandleRef.current;
    playHandleRef.current = null;
    if (h) { try { h.stop(); } catch { /* ignore */ } }
    if (mountedRef.current) setPlaying(false);
  }

  function newQuestion(kind: PracticeKind): void {
    stopPlayback();
    setQuestionKind(kind);
    setQuestion(makePractice(kind));
    setShowAnswer(false);
    setPlayError('');
  }

  async function playPractice(): Promise<void> {
    if (playing) return;
    const text = question.trim();
    if (!text) { notify('练习文本为空，请先生成或输入内容', 'err'); return; }
    setPlayError('');
    stopPlayback();
    try {
      const samples = encodeMorseAudio(text, { sampleRate: FILE_SR, wpm, toneHz, amplitude: Math.max(0.05, Math.min(0.9, volume)) });
      setPlaying(true);
      const handle = await playSamples(samples, FILE_SR, { onEnded: () => { if (mountedRef.current) setPlaying(false); playHandleRef.current = null; } });
      playHandleRef.current = handle;
    } catch (err: any) {
      setPlaying(false);
      setPlayError(err?.message || '侧音播放失败');
    }
  }

  function useCustom(): void {
    const text = customText.trim().toUpperCase();
    if (!text) { notify('请先输入自定义文本', 'err'); return; }
    stopPlayback();
    setQuestion(text);
    setQuestionKind('qso');
    setShowAnswer(true);
    setPlayError('');
  }

  function decodeLiveNow(): void {
    const liveState = liveRef.current;
    if (!liveState) return;
    try {
      const samples = flattenLast(liveState.chunks, liveState.total, liveState.sampleRate * LIVE_MAX_SECONDS);
      const res = decodeMorseFromAudio(samples, liveState.sampleRate, liveToneRef.current);
      if (mountedRef.current) {
        setLiveResult(res);
        setLiveSeconds(liveState.total / liveState.sampleRate);
      }
    } catch {
      // Ignore transient decode errors while streaming; the next tick will retry.
    }
  }

  async function startLive(): Promise<void> {
    if (liveRef.current) return;
    setLiveError('');
    setLiveNotice('');
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let processor: ScriptProcessorNode | null = null;
    let sink: GainNode | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持麦克风采集（需要 HTTPS 或 localhost）');
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      ctx = makeAudioContext(LIVE_SR);
      const sr = ctx.sampleRate;
      source = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(2048, 1, 1);
      sink = ctx.createGain();
      sink.gain.value = 0;
      const liveState = { ctx, stream, source, processor, sink, sampleRate: sr, chunks: [] as Float32Array[], total: 0 };
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        liveState.chunks.push(copy);
        liveState.total += copy.length;
      };
      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);
      await ctx.resume().catch(() => undefined);
      if (!mountedRef.current) { stopMediaStream(stream); void ctx.close().catch(() => undefined); return; }
      liveRef.current = liveState;
      setLive(true);
      setLiveSeconds(0);
      setLiveResult(null);
      liveAutoStopRef.current = false;
      liveTimerRef.current = window.setInterval(() => {
        const cur = liveRef.current;
        if (!cur) return;
        if (cur.total >= cur.sampleRate * LIVE_MAX_SECONDS) {
          liveAutoStopRef.current = true;
          stopLive();
          return;
        }
        decodeLiveNow();
      }, 700);
    } catch (err: any) {
      try { processor && (processor.onaudioprocess = null); } catch { /* ignore */ }
      try { source?.disconnect(); processor?.disconnect(); sink?.disconnect(); } catch { /* ignore */ }
      stopMediaStream(stream);
      if (ctx) void ctx.close().catch(() => undefined);
      setLiveError(audioErrorMessage(err));
      setLive(false);
    }
  }

  function cleanupLiveResources(): void {
    if (liveTimerRef.current) { window.clearInterval(liveTimerRef.current); liveTimerRef.current = null; }
    const cur = liveRef.current;
    liveRef.current = null;
    if (!cur) return;
    try { cur.processor.onaudioprocess = null; } catch { /* ignore */ }
    try { cur.source.disconnect(); cur.processor.disconnect(); cur.sink.disconnect(); } catch { /* ignore */ }
    stopMediaStream(cur.stream);
    void cur.ctx.close().catch(() => undefined);
  }

  function stopLive(): void {
    decodeLiveNow();
    const auto = liveAutoStopRef.current;
    liveAutoStopRef.current = false;
    cleanupLiveResources();
    if (mountedRef.current) {
      setLive(false);
      setLiveNotice(auto ? `已达到 ${LIVE_MAX_SECONDS} 秒上限，自动停止。可点击“开始抄收”继续下一段。` : '');
    }
  }

  function clearLive(): void {
    const cur = liveRef.current;
    if (cur) { cur.chunks = []; cur.total = 0; setLiveSeconds(0); }
    setLiveResult(null);
    setLiveNotice('');
  }

  async function handleAudioFile(file: File | null): Promise<void> {
    if (!file) return;
    setFileError('');
    setFileResult(null);
    setFileDecoding(true);
    try {
      const buffer = await file.arrayBuffer();
      let samples: Float32Array;
      let sr: number;
      try {
        const wav = decodeWav(new Uint8Array(buffer));
        samples = wav.samples; sr = wav.sampleRate;
      } catch (wavErr) {
        // Fall back to Web Audio decoding for MP3/M4A/OGG/AAC/FLAC.
        const ctx = makeAudioContext();
        try {
          const decoded = await ctx.decodeAudioData(buffer.slice(0));
          const channels = decoded.numberOfChannels;
          const length = decoded.length;
          const mixed = new Float32Array(length);
          for (let c = 0; c < channels; c++) {
            const data = decoded.getChannelData(c);
            for (let i = 0; i < length; i++) mixed[i] += data[i] / channels;
          }
          samples = mixed; sr = decoded.sampleRate;
        } finally {
          void ctx.close().catch(() => undefined);
        }
      }
      if (!samples || samples.length < sr * 0.3) throw new Error('音频太短，无法解码');
      if (sr !== FILE_SR) {
        samples = resampleLinear(samples, sr, FILE_SR);
        sr = FILE_SR;
      }
      // Limit very long files to three minutes to keep the UI responsive.
      const maxSamples = sr * 180;
      if (samples.length > maxSamples) samples = samples.subarray(0, maxSamples);
      const res = decodeMorseFromAudio(samples, sr, toneHz);
      if (!mountedRef.current) return;
      setFileResult({ name: file.name, result: res, toneHz, seconds: samples.length / sr });
      if (!res.text) setFileError('未在音频中识别到有效的 CW 信号。请检查音调频率、音频音量和文件内容。');
    } catch (err: any) {
      if (mountedRef.current) setFileError(`无法解码该音频：${err?.message || '格式不受支持或音频损坏'}`);
    } finally {
      if (mountedRef.current) setFileDecoding(false);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const h = playHandleRef.current; playHandleRef.current = null;
      try { h?.stop(); } catch { /* ignore */ }
      cleanupLiveResources();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const practiceMorse = showAnswer ? textToMorse(question) : '';
  const liveConfidence = liveResult ? Math.round(liveResult.confidence * 100) : 0;

  return (
    <div className="cw-panel">
      <div className="cw-grid">
        <div className="stack">
          <div className="card cw-practice-card">
            <div className="card-title"><h3><Volume2 size={16} />电码练习与侧音</h3><span className="hint">先听后抄，再核对原文</span></div>
            <div className="cw-kind-row">
              {(Object.keys(PRACTICE_LABELS) as PracticeKind[]).map((k) => (
                <button key={k} className={`chip-btn ${questionKind === k ? 'active' : ''}`} onClick={() => newQuestion(k)}><Shuffle size={12} />{PRACTICE_LABELS[k]}</button>
              ))}
              <button className="btn sm ghost" onClick={() => newQuestion(questionKind)}><RefreshCw size={13} />换一题</button>
            </div>
            <div className="cw-question-box">
              <div className="cw-question-label"><span>练习题面</span><span className="faint small">{questionKind === 'qso' ? '短句' : `${question.replace(/\s+/g, '').length} 个字符`}</span></div>
              {showAnswer ? (
                <div className="cw-question-answer">
                  <div className="cw-question-text">{question}</div>
                  <div className="cw-question-morse mono">{practiceMorse}</div>
                </div>
              ) : (
                <div className="cw-question-masked" aria-label="题面已隐藏">{masked(question)}</div>
              )}
              <div className="btn-row" style={{ marginTop: 12 }}>
                <button className="btn primary" disabled={playing} onClick={() => void playPractice()}><Play size={15} />{playing ? '侧音播放中…' : '播放侧音'}</button>
                {playing && <button className="btn danger" onClick={stopPlayback}><Square size={14} />停止</button>}
                <button className="btn" onClick={() => setShowAnswer((v) => !v)}>{showAnswer ? <EyeOff size={14} /> : <Eye size={14} />}{showAnswer ? '隐藏原文' : '显示原文'}</button>
              </div>
              {playError && <div className="form-error" style={{ marginTop: 10 }}>{playError}</div>}
            </div>
            <div className="cw-controls">
              <div className="field"><label htmlFor="cw-wpm">速度 <strong>{wpm} WPM</strong></label><input id="cw-wpm" type="range" min={5} max={40} step={1} value={wpm} onChange={(e) => setWpm(Number(e.target.value))} disabled={playing} /><div className="cw-range-ends"><span>5 慢</span><span>40 快</span></div></div>
              <div className="field"><label htmlFor="cw-tone">侧音音调 <strong>{toneHz} Hz</strong></label><input id="cw-tone" type="range" min={400} max={1000} step={10} value={toneHz} onChange={(e) => setToneHz(Number(e.target.value))} disabled={playing} /><div className="cw-range-ends"><span>400 Hz</span><span>1000 Hz</span></div></div>
              <div className="field"><label htmlFor="cw-volume">音量 <strong>{Math.round(volume * 100)}%</strong></label><input id="cw-volume" type="range" min={0.1} max={0.8} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} disabled={playing} /><div className="cw-range-ends"><span>轻</span><span>响</span></div></div>
            </div>
            <div className="form-hint-box">侧音按 PARIS 标准生成：点 = 1 单位、划 = 3 单位、字符内间隔 1 单位、字符间间隔 3 单位、词间间隔 7 单位。速度 WPM 与真实电键速度对应；可用 Farnsworth 速率的电台请从 20 WPM 左右开始。</div>
            <div className="cw-custom">
              <div className="field"><label htmlFor="cw-custom-text">自定义练习文本</label><input id="cw-custom-text" className="input mono" placeholder="输入想听/想学的呼号、句子或数字组合" value={customText} onChange={(e) => setCustomText(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); useCustom(); } }} /></div>
              <button className="btn" onClick={useCustom}>用作练习题</button>
            </div>
          </div>

          <div className="card cw-file-card">
            <div className="card-title"><h3><Upload size={16} />从音频文件抄收</h3><span className="hint">WAV / MP3 / M4A / OGG 等</span></div>
            <div className="btn-row">
              <label className={`btn file-btn ${fileDecoding ? 'disabled' : ''}`}><Upload size={15} />{fileDecoding ? '正在解码…' : '选择音频文件'}<input type="file" accept=".wav,.mp3,.m4a,.ogg,.aac,.flac,audio/*" disabled={fileDecoding} onChange={(e) => { void handleAudioFile(e.target.files?.[0] || null); e.currentTarget.value = ''; }} /></label>
              <span className="faint small">按当前“音调频率” {toneHz} Hz 检测</span>
            </div>
            {fileError && <div className="form-error" style={{ marginTop: 10 }}>{fileError}</div>}
            {fileResult && (
              <>
                <div className="file-meta" style={{ marginTop: 10 }}><span className="pill neutral">{fileResult.name}</span><span className="faint small">时长 {fileResult.seconds.toFixed(1)} 秒 · {fileResult.toneHz} Hz</span></div>
                <DecodeResultBox result={fileResult.result} toneHz={fileResult.toneHz} title="文件解码结果" />
              </>
            )}
            <div className="form-hint-box">WAV 由内置解析器读取（支持 8/16/24/32 位 PCM 与浮点）；其他格式依赖浏览器/WebView 的音频解码能力。文件只在本地处理，不会上传。长音频会被截取前 3 分钟。</div>
          </div>
        </div>

        <div className="stack">
          <div className="card cw-live-card">
            <div className="card-title"><h3><Mic size={16} />实时解码（从音频中抄收）</h3>{live ? <span className="pill green"><span className="dot" />正在抄收</span> : <span className="pill">未开始</span>}</div>
            <div className="cw-live-controls">
              <div className="field"><label htmlFor="cw-live-tone">接收音调 <strong>{liveTone} Hz</strong></label><input id="cw-live-tone" type="range" min={400} max={1200} step={10} value={liveTone} disabled={live} onChange={(e) => setLiveTone(Number(e.target.value))} /><div className="cw-range-ends"><span>400 Hz</span><span>1200 Hz</span></div></div>
              <div className="btn-row">
                {!live ? <button className="btn primary" onClick={() => void startLive()}><Mic size={15} />开始抄收</button> : <button className="btn danger" onClick={stopLive}><Square size={14} />停止并保留结果</button>}
                <button className="btn" onClick={clearLive} disabled={live && liveSeconds === 0}><RefreshCw size={14} />清空</button>
              </div>
            </div>
            {liveError && <div className="form-error" style={{ marginTop: 10 }}>{liveError}</div>}
            <div className="cw-live-status">
              <div className="cw-live-meter"><span className="dot" style={{ background: live ? '#75e0a7' : '#5f7a84' }} /><strong>{live ? '正在监听麦克风/线路输入' : '麦克风未启动'}</strong><span className="faint small">{live ? `已抄收 ${liveSeconds.toFixed(1)} 秒 / 最多 ${LIVE_MAX_SECONDS} 秒` : '开始后将把解码结果实时显示在下方'}</span></div>
              {liveResult && liveResult.wpm > 0 && <div className="cw-live-badges"><span className="pill neutral">约 {liveResult.wpm.toFixed(1)} WPM</span><span className={`pill ${liveConfidence >= 90 ? 'green' : liveConfidence >= 60 ? 'amber' : 'red'}`}>置信度 {liveConfidence}%</span><span className="pill neutral">音调 {liveTone} Hz</span></div>}
            </div>
            {liveNotice && <div className="soft-banner amber" style={{ marginTop: 10 }}><AlertTriangle size={15} /><span>{liveNotice}</span></div>}
            {live && liveSeconds === 0 && <div className="cw-live-progress"><span className="spinner" /><span>正在等待电码信号…请将电台音频输出接入麦克风/线路输入</span></div>}
            <div className="cw-live-text-wrap">
              <div className="cw-live-text-head"><span>实时抄收文本</span><button className="btn sm" disabled={!liveResult?.text} onClick={() => void copyText(liveResult?.text || '').then((ok) => notify(ok ? '已复制抄收文本' : '复制失败', ok ? 'ok' : 'err'))}><Copy size={13} />复制</button></div>
              <pre className="cw-live-text" aria-live="polite">{liveResult?.text || (live ? '……' : '点击“开始抄收”后，这里会随着信号出现而更新。')}</pre>
            </div>
            <div className="form-hint-box"><Info size={13} style={{ verticalAlign: -2, marginRight: 4 }} />实时解码会自动估计点长与 WPM（约 4–100 WPM），并把连续音频累积到 45 秒后自动停止。背景噪声、音乐或语音可能导致误码；请尽量使用清晰的 CW 侧音、合适的音量，并把“接收音调”调到与电台侧音一致。此功能需要麦克风权限（HTTPS 或 localhost）。</div>
          </div>

          <div className="card cw-info-card">
            <div className="card-title"><h3><Info size={16} />CW 小贴士</h3></div>
            <ul className="ft8-info-list">
              <li><strong>常用缩语：</strong>CQ（呼叫）、DE（来自）、K（请回答）、UR（你的）、RST（信号报告）、TNX（谢谢）、73（致敬）、QSL（确认）。</li>
              <li><strong>发报节奏：</strong>保持字符内各元素均匀，比追求极限速度更重要。用侧音练习时可以先以 20 WPM 播放，再尝试跟读。</li>
              <li><strong>抄收建议：</strong>听完整字符再判断，不要逐点逐划回忆；常用呼号前缀（BA/BG/BD/BI/BY、K/W/N、JA、VK、DL、G 等）能显著提高识别速度。</li>
              <li><strong>侧音输出：</strong>把本机耳机/扬声器对准电台麦克风仅供练习；实际发射请使用电台的 CW 键控或电子键，并遵守当地法规与功率限制。</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
