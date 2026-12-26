export interface PlaybackHandle {
  stop: () => void;
  finished: Promise<void>;
}

export function makeAudioContext(sampleRate?: number): AudioContext {
  const Ctor: typeof AudioContext | undefined = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) throw new Error('当前环境不支持 Web Audio');
  try {
    return sampleRate ? new Ctor({ sampleRate, latencyHint: 'interactive' }) : new Ctor({ latencyHint: 'interactive' });
  } catch {
    return new Ctor({ latencyHint: 'interactive' });
  }
}

export function makeAudioBuffer(ctx: AudioContext, samples: Float32Array, sampleRate: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sampleRate);
  // copyToChannel expects a Float32Array; some older WebViews may not implement it.
  try {
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  } catch {
    buffer.getChannelData(0).set(samples);
  }
  return buffer;
}

/** Play a mono Float32 buffer and return a handle that can stop it early. */
export async function playSamples(samples: Float32Array, sampleRate: number, options: { volume?: number; onEnded?: () => void } = {}): Promise<PlaybackHandle> {
  if (!samples || samples.length === 0) throw new Error('没有可播放的音频');
  const ctx = makeAudioContext();
  if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  const buffer = makeAudioBuffer(ctx, samples, sampleRate);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = Math.max(0, Math.min(1, options.volume ?? 1));
  source.connect(gain).connect(ctx.destination);
  let finishedResolve!: () => void;
  const finished = new Promise<void>((resolve) => { finishedResolve = resolve; });
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    options.onEnded?.();
    finishedResolve();
    window.setTimeout(() => { void ctx.close().catch(() => undefined); }, 80);
  };
  source.onended = cleanup;
  try {
    source.start();
  } catch (err) {
    cleanup();
    throw err;
  }
  return {
    finished,
    stop: () => {
      try { source.onended = null; source.stop(); } catch { /* already ended */ }
      try { source.disconnect(); gain.disconnect(); } catch { /* ignore */ }
      cleanup();
    },
  };
}

/** Stop and release tracks of a MediaStream. */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try { track.stop(); } catch { /* ignore */ }
  }
}

export function isSecureAudioContext(): boolean {
  if (typeof window === 'undefined') return false;
  return window.isSecureContext || /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
}

export function audioErrorMessage(err: any): string {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '无法访问麦克风/音频输入：权限被拒绝。请在系统或浏览器设置中允许麦克风后重试。';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '未找到可用的音频输入设备。请连接麦克风或电台声卡后重试。';
  if (name === 'NotReadableError') return '音频输入设备被其他程序占用，请关闭占用麦克风的软件后重试。';
  if (name === 'OverconstrainedError') return '当前音频设备不支持所需的采样率或声道配置，请更换输入设备后重试。';
  return `无法启动音频输入：${err?.message || name || '未知错误'}`;
}
