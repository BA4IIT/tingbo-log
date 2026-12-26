export interface DecodedSignal {
  freq: number;
  dt: number;
  snr: number;
  msg: string;
  sync?: number;
  ap?: number;
}

interface Pending {
  resolve: (value: DecodedSignal[]) => void;
  reject: (reason: Error) => void;
}

/**
 * Thin client for the FT8/FT4 Web Worker.  Keeps one worker alive across slots so
 * the hash call book and a7 history accumulate (important for weak-signal FT8).
 */
export class Ft8WorkerClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private failed = false;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./workers/ft8Worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data || {};
      const pending = this.pending.get(data.id);
      if (!pending) return;
      this.pending.delete(data.id);
      if (data.type === 'decoded') pending.resolve(Array.isArray(data.decoded) ? data.decoded : []);
      else pending.reject(new Error(data.message || 'FT8 解码失败'));
    };
    worker.onerror = (event) => {
      this.failed = true;
      const error = new Error(`FT8/FT4 解码引擎加载失败：${event.message || 'worker error'}`);
      for (const [, p] of this.pending) p.reject(error);
      this.pending.clear();
      try { worker.terminate(); } catch { /* ignore */ }
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  /**
   * Decode one slot.  The samples buffer is transferred to the worker (zero-copy),
   * so the caller must not reuse it afterwards.
   */
  decode(mode: 'FT8' | 'FT4', samples: Float32Array, depth: 1 | 2 | 3, slotStart?: number): Promise<DecodedSignal[]> {
    if (this.failed) throw new Error('解码引擎此前加载失败，请刷新页面或重启应用');
    const worker = this.ensureWorker();
    const id = ++this.seq;
    return new Promise<DecodedSignal[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        const transferable = samples.buffer as ArrayBuffer;
        worker.postMessage({ type: 'decode', id, mode, samples, depth, slotStart }, [transferable]);
      } catch (err: any) {
        this.pending.delete(id);
        reject(new Error(err?.message || '无法发送音频到解码引擎'));
      }
    });
  }

  reset(): void {
    try { this.worker?.postMessage({ type: 'reset' }); } catch { /* ignore */ }
  }

  terminate(): void {
    for (const [, p] of this.pending) p.reject(new Error('解码引擎已关闭'));
    this.pending.clear();
    try { this.worker?.terminate(); } catch { /* ignore */ }
    this.worker = null;
  }
}
