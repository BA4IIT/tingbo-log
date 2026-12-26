import { useEffect, useRef, useState } from 'react';
import {
  SSTV_MODE_IDS, SSTV_MODES, decodeSstv, decodeWav, encodeSstv, encodeWav, fitImageForSstv, makeSstvTestImage, resampleLinear,
  sstvModeInfo, type RgbaImage, type SstvModeId,
} from '@tingbo/core';
import {
  AlertTriangle, CheckCircle2, Download, Image as ImageIcon, Info, Mic, Play, Radio, RefreshCw, Save, Square, Upload, Volume2,
} from 'lucide-react';
import { audioErrorMessage, makeAudioContext, playSamples, stopMediaStream, type PlaybackHandle } from '../../audio';
import { errorText } from '../../api';
import { downloadFilename, saveFile } from '../../platform';
import { notify } from '../../ui';

const SSTV_ENCODE_SR = 16000;
const SSTV_MAX_RECORD_SECONDS = 300;

interface DecodedImage {
  image: RgbaImage;
  modeName: string;
  visCode: number;
  linesDecoded: number;
  duration: number;
  sourceName: string;
  sampleRate: number;
}

function drawRgbaToCanvas(canvas: HTMLCanvasElement, image: RgbaImage): void {
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const copy = new Uint8ClampedArray(image.data.length);
  copy.set(image.data);
  ctx.putImageData(new ImageData(copy, image.width, image.height), 0, 0);
}

function imageToPngBlob(image: RgbaImage): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    drawRgbaToCanvas(canvas, image);
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG 编码失败')), 'image/png');
  });
}

function concatChunks(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

export function SstvPanel() {
  const [mode, setMode] = useState<SstvModeId>('martin1');
  const [baseImage, setBaseImage] = useState<RgbaImage | null>(null);
  const [imageName, setImageName] = useState('');
  const [encoding, setEncoding] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [encodeError, setEncodeError] = useState('');
  const [audioInfo, setAudioInfo] = useState<{ mode: SstvModeId; seconds: number; sampleRate: number } | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplesRef = useRef<{ samples: Float32Array; sampleRate: number; mode: SstvModeId } | null>(null);
  const playHandleRef = useRef<PlaybackHandle | null>(null);

  const [decoding, setDecoding] = useState(false);
  const [decodeError, setDecodeError] = useState('');
  const [decodeResult, setDecodeResult] = useState<DecodedImage | null>(null);
  const [audioName, setAudioName] = useState('');
  const resultCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const recordRef = useRef<{ ctx: AudioContext; stream: MediaStream; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode; sink: GainNode; chunks: Float32Array[]; total: number; sampleRate: number; timer: number | null } | null>(null);
  const finishRecordingRef = useRef<() => void>(() => undefined);
  const mountedRef = useRef(true);

  const info = sstvModeInfo(mode);

  function stopPlayback(): void {
    const h = playHandleRef.current;
    playHandleRef.current = null;
    if (h) { try { h.stop(); } catch { /* ignore */ } }
    if (mountedRef.current) setPlaying(false);
  }

  function clearEncodedAudio(): void {
    samplesRef.current = null;
    if (mountedRef.current) setAudioInfo(null);
  }

  // Render the selected image preview fitted to the current SSTV mode.
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !baseImage) return;
    try {
      const fitted = fitImageForSstv(baseImage, mode);
      drawRgbaToCanvas(canvas, fitted);
    } catch { /* preview only */ }
  }, [baseImage, mode]);

  useEffect(() => {
    const canvas = resultCanvasRef.current;
    if (!canvas || !decodeResult) return;
    drawRgbaToCanvas(canvas, decodeResult.image);
  }, [decodeResult]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const h = playHandleRef.current; playHandleRef.current = null;
      try { h?.stop(); } catch { /* ignore */ }
      const rec = recordRef.current;
      recordRef.current = null;
      if (rec) {
        if (rec.timer) window.clearInterval(rec.timer);
        try { rec.processor.onaudioprocess = null; rec.source.disconnect(); rec.processor.disconnect(); rec.sink.disconnect(); } catch { /* ignore */ }
        stopMediaStream(rec.stream);
        void rec.ctx.close().catch(() => undefined);
      }
    };
  }, []);

  async function loadImageFile(file: File | null): Promise<void> {
    if (!file) return;
    setEncodeError('');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new window.Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('无法读取图片，请选择 PNG / JPG / WebP 图片'));
        el.src = url;
      });
      const maxSide = 720;
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建图像画布');
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      stopPlayback();
      clearEncodedAudio();
      setBaseImage({ width: w, height: h, data: imageData.data });
      setImageName(file.name);
    } catch (err: any) {
      setEncodeError(err?.message || '图片加载失败');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function useTestImage(): void {
    stopPlayback();
    clearEncodedAudio();
    setEncodeError('');
    setBaseImage(makeSstvTestImage(320, 240));
    setImageName('内置测试图（彩条 + 渐变 + 圆形）');
  }

  function changeMode(next: SstvModeId): void {
    if (next === mode) return;
    if (encoding) return;
    stopPlayback();
    clearEncodedAudio();
    setEncodeError('');
    setMode(next);
  }

  async function ensureAudio(): Promise<{ samples: Float32Array; sampleRate: number; mode: SstvModeId } | null> {
    if (!baseImage) { setEncodeError('请先选择一张图片（或使用内置测试图）'); return null; }
    if (samplesRef.current && samplesRef.current.mode === mode) return samplesRef.current;
    setEncodeError('');
    setEncoding(true);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 40));
    try {
      const rendered = encodeSstv(baseImage, mode, { sampleRate: SSTV_ENCODE_SR });
      const item = { samples: rendered.samples, sampleRate: rendered.sampleRate, mode };
      if (!mountedRef.current) return null;
      samplesRef.current = item;
      setAudioInfo({ mode, seconds: item.samples.length / item.sampleRate, sampleRate: item.sampleRate });
      return item;
    } catch (err: any) {
      if (mountedRef.current) setEncodeError(err?.message || 'SSTV 音频编码失败');
      return null;
    } finally {
      if (mountedRef.current) setEncoding(false);
    }
  }

  async function generateAndPlay(): Promise<void> {
    if (playing) return;
    const audio = await ensureAudio();
    if (!audio) return;
    try {
      stopPlayback();
      const handle = await playSamples(audio.samples, audio.sampleRate, {
        onEnded: () => { if (mountedRef.current) setPlaying(false); playHandleRef.current = null; },
      });
      playHandleRef.current = handle;
      setPlaying(true);
    } catch (err: any) {
      setPlaying(false);
      setEncodeError(`音频播放失败：${err?.message || 'Web Audio 错误'}`);
    }
  }

  async function saveWav(): Promise<void> {
    const audio = await ensureAudio();
    if (!audio) return;
    try {
      const wav = encodeWav(audio.samples, audio.sampleRate);
      const result = await saveFile(downloadFilename(`TingboLog-${SSTV_MODES[audio.mode].name.replace(/\s+/g, '')}`, 'wav'), wav, 'audio/wav');
      if (!result.canceled) notify(result.ok ? `WAV 已保存/分享（${(wav.byteLength / 1024 / 1024).toFixed(1)} MB）${result.path ? `：${result.path}` : ''}` : (result.message || '保存失败'), result.ok ? 'ok' : 'err');
    } catch (err: any) {
      notify(err?.message || 'WAV 保存失败', 'err');
    }
  }

  async function decodeSamples(samples: Float32Array, sampleRate: number, sourceName: string): Promise<void> {
    setDecoding(true);
    setDecodeError('');
    await new Promise<void>((resolve) => window.setTimeout(resolve, 40));
    try {
      const res = decodeSstv(samples, sampleRate);
      if (!mountedRef.current) return;
      setDecodeResult({ image: res.image, modeName: res.mode.name, visCode: res.visCode, linesDecoded: res.linesDecoded, duration: res.duration, sourceName, sampleRate: res.sampleRate });
    } catch (err: any) {
      if (!mountedRef.current) return;
      setDecodeResult(null);
      setDecodeError(err?.message || 'SSTV 解码失败');
    } finally {
      if (mountedRef.current) setDecoding(false);
    }
  }

  async function handleAudioFile(file: File | null): Promise<void> {
    if (!file) return;
    setDecodeError(''); setDecodeResult(null); setAudioName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      let samples: Float32Array;
      let sr: number;
      try {
        const wav = decodeWav(new Uint8Array(buffer));
        samples = wav.samples; sr = wav.sampleRate;
      } catch {
        // Compressed audio (MP3/M4A/OGG/…) via Web Audio.
        const ctx = makeAudioContext();
        try {
          const decoded = await ctx.decodeAudioData(buffer.slice(0));
          const channels = decoded.numberOfChannels;
          const mixed = new Float32Array(decoded.length);
          for (let c = 0; c < channels; c++) {
            const data = decoded.getChannelData(c);
            for (let i = 0; i < decoded.length; i++) mixed[i] += data[i] / channels;
          }
          samples = mixed; sr = decoded.sampleRate;
        } finally {
          void ctx.close().catch(() => undefined);
        }
      }
      if (!samples || samples.length < sr * 0.95) { setDecodeError('音频太短，至少需要约 1 秒的 SSTV 信号'); return; }
      await decodeSamples(samples, sr, file.name);
    } catch (err: any) {
      if (mountedRef.current) setDecodeError(`无法读取或解码音频：${err?.message || '格式不受支持'}`);
    }
  }

  async function saveDecodedPng(): Promise<void> {
    if (!decodeResult) return;
    try {
      const blob = await imageToPngBlob(decodeResult.image);
      const name = downloadFilename(`TingboLog-SSTV-${decodeResult.modeName.replace(/\s+/g, '')}`, 'png');
      const result = await saveFile(name, blob, 'image/png');
      if (!result.canceled) notify(result.ok ? `图片已保存/分享${result.path ? `：${result.path}` : ''}` : (result.message || '保存失败'), result.ok ? 'ok' : 'err');
    } catch (err: any) {
      notify(err?.message || 'PNG 保存失败', 'err');
    }
  }

  async function startRecording(): Promise<void> {
    if (recordRef.current) return;
    stopPlayback();
    setDecodeError(''); setDecodeResult(null); setAudioName('麦克风录音'); setRecSeconds(0);
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持麦克风采集（需要 HTTPS 或 localhost）');
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      ctx = makeAudioContext(SSTV_ENCODE_SR);
      const sr = ctx.sampleRate;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const sink = ctx.createGain(); sink.gain.value = 0;
      const state = { ctx, stream, source, processor, sink, chunks: [] as Float32Array[], total: 0, sampleRate: sr, timer: null as number | null };
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        state.chunks.push(copy);
        state.total += copy.length;
      };
      source.connect(processor); processor.connect(sink); sink.connect(ctx.destination);
      await ctx.resume().catch(() => undefined);
      if (!mountedRef.current) { stopMediaStream(stream); void ctx.close().catch(() => undefined); return; }
      const startedAt = Date.now();
      state.timer = window.setInterval(() => {
        const elapsed = (Date.now() - startedAt) / 1000;
        if (mountedRef.current) setRecSeconds(elapsed);
        if (elapsed >= SSTV_MAX_RECORD_SECONDS) finishRecordingRef.current();
      }, 250);
      recordRef.current = state as any;
      setRecording(true);
    } catch (err: any) {
      try { stream && stopMediaStream(stream); } catch { /* ignore */ }
      if (ctx) void ctx.close().catch(() => undefined);
      setRecording(false);
      setDecodeError(audioErrorMessage(err));
    }
  }

  function finishRecording(): void {
    const rec = recordRef.current;
    if (!rec) return;
    recordRef.current = null;
    if (rec.timer) window.clearInterval(rec.timer);
    try { rec.processor.onaudioprocess = null; } catch { /* ignore */ }
    try { rec.source.disconnect(); rec.processor.disconnect(); rec.sink.disconnect(); } catch { /* ignore */ }
    stopMediaStream(rec.stream);
    const { chunks, total, sampleRate } = rec;
    void rec.ctx.close().catch(() => undefined);
    if (mountedRef.current) { setRecording(false); setRecSeconds(0); }
    if (total < sampleRate * 1.2) { setDecodeError('录音太短，至少需要约 1 秒的 SSTV 信号'); return; }
    const samples = concatChunks(chunks, total);
    void decodeSamples(samples, sampleRate, '麦克风录音');
  }
  finishRecordingRef.current = finishRecording;

  let recordButtonLabel = '开始麦克风接收';
  if (recording) recordButtonLabel = '正在接收…';
  const modeDuration = Math.round(info.seconds);

  return (
    <div className="sstv-panel">
      <div className="sstv-grid">
        <div className="stack">
          <div className="card sstv-encode-card">
            <div className="card-title"><h3><ImageIcon size={16} />图片编码发射</h3><span className="hint">320×{SSTV_MODES[mode].height} · {modeDuration} 秒</span></div>
            <div className="sstv-mode-row">
              <div className="field"><label htmlFor="sstv-mode">SSTV 模式</label>
                <select id="sstv-mode" className="select" value={mode} disabled={encoding} onChange={(e) => changeMode(e.target.value as SstvModeId)}>
                  {SSTV_MODE_IDS.map((id) => <option key={id} value={id}>{SSTV_MODES[id].name} · {Math.round(SSTV_MODES[id].totalSeconds)}s · {SSTV_MODES[id].width}×{SSTV_MODES[id].height}</option>)}
                </select>
              </div>
              <div className="sstv-mode-desc"><span>{info.description}</span></div>
            </div>
            <div className="btn-row">
              <label className="btn file-btn"><ImageIcon size={15} />选择图片<input type="file" accept="image/png,image/jpeg,image/webp,image/*" onChange={(e) => { void loadImageFile(e.target.files?.[0] || null); e.currentTarget.value = ''; }} /></label>
              <button className="btn" onClick={useTestImage}><RefreshCw size={14} />使用内置测试图</button>
              {imageName && <span className="faint small">{imageName}</span>}
            </div>
            {encodeError && <div className="form-error" style={{ marginTop: 10 }}>{encodeError}</div>}
            <div className="sstv-preview-wrap">
              {baseImage ? (
                <div className="sstv-preview-frame">
                  <canvas ref={previewCanvasRef} className="sstv-canvas" aria-label="SSTV 发射预览" />
                  <div className="sstv-preview-caption">发射预览（居中裁切到 320×{SSTV_MODES[mode].height}，{SSTV_MODES[mode].name}）</div>
                </div>
              ) : (
                <div className="sstv-empty">
                  <ImageIcon size={34} />
                  <strong>选择一张图片开始</strong>
                  <p>图片会被居中裁切并缩放到 320×{SSTV_MODES[mode].height}，然后转换为 1500–2300 Hz 的音频。支持 Martin 1/2、Scottie 1/2/DX、Robot 36/72 全部七种模式（编码与解码）。</p>
                </div>
              )}
            </div>
            <div className="btn-row" style={{ marginTop: 14 }}>
              <button className="btn primary" disabled={!baseImage || encoding || playing || recording} onClick={() => void generateAndPlay()}><Play size={15} />{encoding ? '正在生成音频…' : playing ? '正在播放…' : '生成并播放发射音频'}</button>
              {playing && <button className="btn danger" onClick={stopPlayback}><Square size={14} />停止播放</button>}
              <button className="btn" disabled={!baseImage || encoding || recording} onClick={() => void saveWav()}><Save size={15} />保存 WAV</button>
            </div>
            {audioInfo && <div className="sstv-audio-info"><CheckCircle2 size={14} /><span>音频已就绪：{SSTV_MODES[audioInfo.mode].name} · {audioInfo.seconds.toFixed(1)} 秒 · {audioInfo.sampleRate} Hz 单声道 · 约 {(audioInfo.seconds * audioInfo.sampleRate * 2 / 1024 / 1024).toFixed(1)} MB WAV</span></div>}
            <div className="form-hint-box">发射音频使用 16 kHz 单声道 WAV，覆盖 1100–2300 Hz 的 SSTV 信号（VIS 1100/1300 Hz、同步 1200 Hz、黑 1500 Hz、白 2300 Hz）。将本机音频输出连接到电台麦克风/数据接口并手动控制 PTT/VOX。需要约 44.1/48 kHz 的电台接口，可在音频软件中重采样后播放；生成后的 WAV 也可以直接用于其他 SSTV 编码/发射软件。</div>
            <div className="sstv-mode-table">
              {SSTV_MODE_IDS.map((id) => (
                <button key={id} className={`sstv-mode-chip ${mode === id ? 'active' : ''}`} disabled={encoding} onClick={() => changeMode(id)}><strong>{SSTV_MODES[id].name}</strong><span>VIS {SSTV_MODES[id].visCode} · {Math.round(SSTV_MODES[id].totalSeconds)}s</span></button>
              ))}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card sstv-decode-card">
            <div className="card-title"><h3><Radio size={16} />解码接收</h3>{decoding ? <span className="pill amber"><span className="dot" />正在解码</span> : recording ? <span className="pill red"><span className="dot" />正在接收</span> : <span className="pill">待机</span>}</div>
            {decodeError && <div className="form-error"><AlertTriangle size={14} style={{ verticalAlign: -2, marginRight: 5 }} />{decodeError}</div>}
            <div className="btn-row">
              <label className="btn file-btn"><Upload size={15} />选择音频文件<input type="file" accept=".wav,.mp3,.m4a,.ogg,.flac,audio/*" disabled={decoding || recording} onChange={(e) => { void handleAudioFile(e.target.files?.[0] || null); e.currentTarget.value = ''; }} /></label>
              {!recording ? (
                <button className="btn" disabled={decoding || recording} onClick={() => void startRecording()}><Mic size={15} />开始麦克风接收</button>
              ) : (
                <button className="btn danger" onClick={finishRecording}><Square size={14} />停止并解码（{recSeconds.toFixed(1)}s / {SSTV_MAX_RECORD_SECONDS}s）</button>
              )}
              {audioName && !recording && <span className="faint small">{audioName}</span>}
            </div>
            {recording && <div className="sstv-record-banner"><span className="rec-dot" /><div><strong>正在接收 SSTV 音频…</strong><span>请让电台播放 SSTV 信号，从 VIS 头开始接收。最长 {SSTV_MAX_RECORD_SECONDS} 秒，停止后自动解码。</span></div><strong className="mono">{recSeconds.toFixed(1)}s</strong></div>}
            {decoding && <div className="loading-line"><span className="spinner" />正在搜索 VIS 并对齐同步脉冲…（长模式如 Scottie DX 可能需要数秒）</div>}
            <div className="sstv-result-area">
              {decodeResult ? (
                <>
                  <div className="sstv-result-head">
                    <div><strong>{decodeResult.modeName}</strong><span className="pill green"><CheckCircle2 size={12} />VIS {decodeResult.visCode} 已识别</span><span className="pill neutral">解码 {decodeResult.linesDecoded} 行</span><span className="pill neutral">{decodeResult.duration.toFixed(1)} 秒音频</span></div>
                    <button className="btn primary" onClick={() => void saveDecodedPng()}><Download size={15} />保存 PNG</button>
                  </div>
                  <div className="sstv-result-frame"><canvas ref={resultCanvasRef} className="sstv-canvas" aria-label="SSTV 解码结果" /></div>
                  <div className="faint small">来源：{decodeResult.sourceName} · {decodeResult.sampleRate} Hz 采样 · 图像 {decodeResult.image.width}×{decodeResult.image.height}</div>
                </>
              ) : (
                <div className="sstv-empty">
                  <Radio size={34} />
                  <strong>等待 SSTV 音频</strong>
                  <p>选择由电台录制的 WAV 音频，或使用麦克风接收。应用会自动识别 VIS 模式（Martin 1/2、Scottie 1/2/DX、Robot 36/72），对齐每行同步并解码为 PNG 图片。音频需从 VIS 起始部分开始，音量适中。</p>
                </div>
              )}
            </div>
            <div className="form-hint-box"><Info size={13} style={{ verticalAlign: -2, marginRight: 4 }} />接收使用 I/Q 低通鉴频器提取瞬时频率，并在每个行同步脉冲上锁定、做线性时序拟合，能容忍收发时钟的微小漂移。WAV 用内置解析器读取；MP3 / M4A / OGG 等压缩格式依赖浏览器/WebView 的音频解码能力。麦克风接收需要麦克风权限（HTTPS 或 localhost）并使用 16 kHz 或设备原生采样率。</div>
          </div>

          <div className="card sstv-info-card">
            <div className="card-title"><h3><Volume2 size={16} />SSTV 模式参考</h3></div>
            <div className="sstv-spec-grid">
              {SSTV_MODE_IDS.map((id) => {
                const m = SSTV_MODES[id];
                return (
                  <div key={id} className={`sstv-spec ${mode === id ? 'active' : ''}`}>
                    <div className="sstv-spec-head"><strong>{m.name}</strong><span className="mono">VIS {m.visCode}</span></div>
                    <div className="sstv-spec-meta">320×{m.height} · 约 {Math.round(m.totalSeconds)} 秒</div>
                    <div className="faint small">{m.color === 'YUV' ? (id === 'robot36' ? 'Y + 交替 R-Y / B-Y' : 'Y + R-Y + B-Y') : (m.color === 'GBR' ? 'G-B-R 顺序' : 'R-G-B 顺序')}</div>
                  </div>
                );
              })}
            </div>
            <div className="form-hint-box">SSTV 是模拟慢扫描电视：每行 1500 Hz 表示黑、2300 Hz 表示白，1200 Hz 为同步脉冲；VIS 头使用 1100/1300 Hz 表示数据位并以 1200 Hz 作为开始/停止。信号占用的音频带宽约 1.1–2.3 kHz，因此 16 kHz 采样即可无损表示。编码音频与解码文件都只在本地处理，不会上传服务器。</div>
          </div>
        </div>
      </div>
    </div>
  );
}
