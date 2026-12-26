import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, CheckCircle2, Info, X } from 'lucide-react';
import type { Qso } from '@tingbo/core';

export type ToastKind = 'ok' | 'err' | 'info';
export function notify(message: string, kind: ToastKind = 'ok'): void {
  window.dispatchEvent(new CustomEvent('tb-client-toast', { detail: { message, kind } }));
}

export function ToastHost() {
  const [items, setItems] = useState<Array<{ id: number; message: string; kind: ToastKind }>>([]);
  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const id = Date.now() + Math.random();
      setItems((prev) => [...prev.slice(-2), { id, message: String(detail.message || ''), kind: (detail.kind || 'info') as ToastKind }]);
      window.setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 4200);
    };
    window.addEventListener('tb-client-toast', onToast);
    return () => window.removeEventListener('tb-client-toast', onToast);
  }, []);
  if (items.length === 0) return null;
  return createPortal(
    <div className="toast-wrap">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'ok' ? <CheckCircle2 size={17} color="#75e0a7" /> : t.kind === 'err' ? <AlertTriangle size={17} color="#ff8d8d" /> : <Info size={17} color="#71b6ff" />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M8 27c4-9 9-9 13 0s9 9 13 0 8-8 10-3" stroke="#04202a" strokeWidth="4" strokeLinecap="round" />
      <circle cx="9" cy="14" r="3" fill="#04202a" />
      <path d="M17 12c2-4 5-6 9-6" stroke="#04202a" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <div className="logo-tile"><BrandMark size={compact ? 20 : 24} /></div>
      {!compact && <div className="brand-text"><strong>听波日志</strong><small>TINGBOLOG</small></div>}
    </div>
  );
}

export function Spinner({ label = '加载中…' }: { label?: string }) {
  return <div className="loading-line"><span className="spinner" />{label}</div>;
}

export function Modal({
  title, subtitle, onClose, children, footer, size = 'md', headerExtra,
}: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'; headerExtra?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div className="modal-title">
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <div className="modal-head-extra">
            {headerExtra}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>
          </div>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmModal({
  title, message, confirmLabel = '确认', cancelLabel = '取消', danger = false, busy = false, onCancel, onConfirm,
}: {
  title: string; message: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean; busy?: boolean;
  onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel} size="sm"
      footer={<><button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>{cancelLabel}</button><button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy}>{busy ? '处理中…' : confirmLabel}</button></>}>
      <div className="confirm-message">{message}</div>
    </Modal>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (next: boolean) => void; label?: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`toggle-row ${disabled ? 'disabled' : ''}`}>
      {(label || hint) && <span className="toggle-text">{label && <strong>{label}</strong>}{hint && <small>{hint}</small>}</span>}
      <span className="switch"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span /></span>
    </label>
  );
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function formatUtcQso(qso: Pick<Qso, 'qsoDate' | 'timeOn'>): string {
  const t = qso.timeOn || '';
  return `${qso.qsoDate} ${t.slice(0, 2)}:${t.slice(2, 4)}${t.length >= 6 ? `:${t.slice(4, 6)}` : ''} UTC`;
}

export function formatLocalTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallback below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

export function ProgressBar({ value, max, segments }: { value?: number; max?: number; segments?: Array<{ value: number; className: string }> }) {
  if (segments) {
    const total = Math.max(1, max || 1);
    const widths = segments.map((s) => Math.max(0, (Math.max(0, s.value) / total) * 100));
    const used = widths.reduce((a, b) => a + b, 0);
    const overflow = used > 100 ? 100 / used : 1;
    return (
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total}>
        {segments.map((s, idx) => (
          <span key={idx} className={`progress-seg ${s.className}`} style={{ width: `${Math.min(100, widths[idx] * overflow)}%` }} />
        ))}
      </div>
    );
  }
  const pct = Math.max(0, Math.min(100, ((value || 0) / Math.max(1, max || 1)) * 100));
  return <div className="progress"><span className="progress-seg teal" style={{ width: `${pct}%` }} /></div>;
}

export function StatusPill({ tone = 'neutral', children }: { tone?: 'teal' | 'amber' | 'red' | 'blue' | 'neutral' | 'green'; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function CheckBox({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: ReactNode }) {
  return (
    <label className="checkbox-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="checkbox-box"><Check size={12} /></span>
      <span>{label}</span>
    </label>
  );
}
