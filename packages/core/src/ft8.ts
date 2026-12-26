import { formatSnrReport, parseSnrReport } from './modes.js';
import { normalizeGrid } from './util.js';

export type Ft8MessageKind = 'cq' | 'grid' | 'report' | 'rreport' | 'rr73' | 'rrr' | '73' | 'unknown';

export interface ParsedFt8Message {
  raw: string;
  kind: Ft8MessageKind;
  /** Station being called (for CQ messages: the CQ station). */
  to?: string;
  /** Station that transmitted this message. */
  from?: string;
  /** CQ station's call. */
  call?: string;
  /** CQ modifier: DX, NA, TEST, FD, RU, ... */
  cqModifier?: string;
  grid?: string;
  /** Signal report as integer dB (without the R prefix). */
  report?: number;
  /** Whether payload is an R-prefixed report (e.g. R-08). */
  roger?: boolean;
  /** True if the message is a CQ call. */
  isCq: boolean;
}

export const FT8_BANDS = ['160m', '80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m', '70cm', '23cm'];

const GRID_RE = /^[A-R]{2}\d{2}([A-X]{2})?$/;

/** Loose validation of a token as an FT8 callsign (standard call, /P, /MM, etc.). */
export function isFt8CallToken(token: string): boolean {
  const t = (token || '').trim().toUpperCase();
  if (!/^[A-Z0-9/]{3,13}$/.test(t)) return false;
  if (!/[A-Z]/.test(t) || !/[0-9]/.test(t)) return false;
  if (GRID_RE.test(t)) return false;
  return true;
}

/**
 * Parse a decoded FT8/FT4 standard message.  Direction convention: the first
 * callsign is the station being called (TO), the second is the sender (FROM),
 * e.g. "K1ABC W9XYZ R-08" is sent by W9XYZ to K1ABC.  CQ messages have the form
 * "CQ [MODIFIER] CALL [GRID]".
 */
export function parseFt8Message(rawMessage: string): ParsedFt8Message {
  const raw = (rawMessage || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const tokens = raw ? raw.split(' ') : [];
  const base: ParsedFt8Message = { raw, kind: 'unknown', isCq: false };
  if (tokens.length === 0) return base;

  if (tokens[0] === 'CQ') {
    // CQ forms: CQ CALL [GRID] | CQ MODIFIER CALL [GRID]
    let idx = -1;
    let modifier: string | undefined;
    if (tokens.length >= 2 && isFt8CallToken(tokens[1])) {
      idx = 1;
    } else if (tokens.length >= 3 && isFt8CallToken(tokens[2])) {
      modifier = tokens[1];
      idx = 2;
    } else {
      // Possibly "CQ DX" / "CQ TEST" without a call yet
      return { ...base, kind: 'cq', isCq: true, ...(tokens[1] ? { cqModifier: tokens[1] } : {}) };
    }
    const call = tokens[idx];
    const maybeGrid = tokens[idx + 1];
    return {
      ...base,
      kind: 'cq',
      isCq: true,
      call,
      from: call,
      cqModifier: modifier,
      ...(maybeGrid && GRID_RE.test(maybeGrid) ? { grid: maybeGrid } : {}),
    };
  }

  if (tokens.length >= 2 && isFt8CallToken(tokens[0]) && isFt8CallToken(tokens[1])) {
    const to = tokens[0];
    const from = tokens[1];
    const payload = tokens.slice(2).join(' ');
    const parsed: ParsedFt8Message = { ...base, to, from };
    if (!payload) return { ...parsed, kind: 'unknown' };
    const upper = payload.toUpperCase();
    if (upper === 'RR73') return { ...parsed, kind: 'rr73' };
    if (upper === 'RRR') return { ...parsed, kind: 'rrr' };
    if (upper === '73') return { ...parsed, kind: '73' };
    const roger = upper.startsWith('R') && upper.length > 1 && /^R[+-]?\d{1,2}$/.test(upper.replace(/\s+/g, ''));
    const reportText = roger ? upper.slice(1) : upper;
    const report = /^[+-]?\d{1,2}$/.test(reportText) ? Number(reportText) : undefined;
    if (report !== undefined && Number.isFinite(report)) return { ...parsed, kind: roger ? 'rreport' : 'report', report, roger };
    if (GRID_RE.test(upper)) return { ...parsed, kind: 'grid', grid: upper };
    return { ...parsed, kind: 'unknown' };
  }

  return base;
}

export function buildCqMessage(myCall: string, myGrid: string, modifier?: string): string {
  const call = myCall.trim().toUpperCase();
  const grid = normalizeGrid(myGrid).slice(0, 4);
  const mod = (modifier || '').trim().toUpperCase();
  return ['CQ', mod, call, grid].filter(Boolean).join(' ');
}

export function buildGridMessage(toCall: string, myCall: string, myGrid: string): string {
  return [toCall.trim().toUpperCase(), myCall.trim().toUpperCase(), normalizeGrid(myGrid).slice(0, 4)].filter(Boolean).join(' ');
}

export function buildReportMessage(toCall: string, myCall: string, report: number, roger = false): string {
  return `${toCall.trim().toUpperCase()} ${myCall.trim().toUpperCase()} ${roger ? 'R' : ''}${formatSnrReport(report)}`;
}

export function buildFinalMessage(toCall: string, myCall: string, kind: 'RR73' | 'RRR' | '73'): string {
  return `${toCall.trim().toUpperCase()} ${myCall.trim().toUpperCase()} ${kind}`;
}

export function isCqMessage(msg: string): boolean {
  return parseFt8Message(msg).kind === 'cq';
}

/** Rough validation before passing to the encoder.  Returns a helpful error or null. */
export function validateFt8TransmitMessage(msg: string, myCall: string): string | null {
  const m = (msg || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!m) return '请输入要发射的消息';
  if (m.length > 13) {
    const p = parseFt8Message(m);
    if (p.kind === 'unknown' || p.kind === 'cq' || p.kind === 'grid') {
      // Standard CQ variants can be longer than 13 characters in some WSJT-X builds,
      // but ft8ts/FT8's free-text capacity is 13 characters. Leave encoding to the library.
    }
  }
  const my = myCall.trim().toUpperCase();
  if (!my) return '请先在设置中填写本站呼号';
  const p = parseFt8Message(m);
  if (p.kind === 'cq') {
    if (p.call && p.call !== my) return 'CQ 消息应使用本站呼号';
  } else if (p.kind !== 'unknown') {
    // Directed messages use TO FROM payload; the sender (second callsign) must be us.
    if (p.from && p.from !== my) return '消息的发送方（第二个呼号）应为本站呼号';
  }
  return null;
}

export type AutoAnswerState = 'idle' | 'calling' | 'waiting_report' | 'waiting_rr73' | 'waiting_73' | 'done';

export interface Ft8QsoLogData {
  call: string;
  rstSent: string;
  rstRcvd: string;
  theirReport?: number;
  myReport: number;
  slotCount: number;
}

export interface AutoStepResult {
  /** A new QSO completed in this step (only once). */
  log?: Ft8QsoLogData;
  /** Current TX message after processing. */
  tx?: string;
  /** Short human-readable description of what happened. */
  note?: string;
  state: AutoAnswerState;
}

/**
 * FT8/FT4 auto-answer state machine.
 *
 * Hunter flow (start by selecting a CQ station):
 *   calling        TX "TARGET ME MYGRID"
 *   waits for a signal report (Tx2) from the target
 *   waiting_rr73   TX "TARGET ME R+myReport", waits for RR73
 *   waits for a plain report again -> resend R+myReport
 *   waits for R-report (target uses Tx3 after our report) -> send RR73
 *   waiting_73     TX "TARGET ME RR73" or final "TARGET ME 73"
 *   waits for 73 -> log the QSO.
 *
 * The sequencer is pure and deterministic; the UI feeds it decoded messages and calls
 * `nextTxForSlot()` at each slot boundary.
 */
export class Ft8AutoSequencer {
  readonly myCall: string;
  readonly myGrid: string;
  readonly maxTx: number;
  state: AutoAnswerState = 'idle';
  target = '';
  /** Signal report we send to the target (estimate of their signal). */
  myReport = -10;
  /** Report received from the target. */
  theirReport?: number;
  txMessage?: string;
  txCount = 0;
  logged?: Ft8QsoLogData;
  lastNote = '';
  protected pendingLog?: Ft8QsoLogData;

  constructor(options: { myCall: string; myGrid: string; myReport?: number; maxTx?: number }) {
    this.myCall = options.myCall.trim().toUpperCase();
    this.myGrid = normalizeGrid(options.myGrid).slice(0, 4);
    this.myReport = options.myReport ?? -10;
    this.maxTx = options.maxTx ?? 14;
  }

  /** Begin calling a target CQ station. Returns the first message to transmit. */
  start(target: string, myReport?: number): string {
    this.target = target.trim().toUpperCase();
    if (myReport !== undefined) this.myReport = myReport;
    this.state = 'calling';
    this.theirReport = undefined;
    this.logged = undefined;
    this.pendingLog = undefined;
    this.txCount = 0;
    this.txMessage = buildGridMessage(this.target, this.myCall, this.myGrid);
    this.lastNote = `开始呼叫 ${this.target}`;
    return this.txMessage;
  }

  /** Update the report we will send (e.g. from the decoder SNR of the target). */
  setMyReport(report: number): void {
    this.myReport = report;
    if (this.state === 'waiting_rr73' && this.txMessage) {
      this.txMessage = buildReportMessage(this.target, this.myCall, this.myReport, true);
    }
  }

  get active(): boolean {
    return this.state !== 'idle' && this.state !== 'done';
  }

  abort(): void {
    this.state = 'idle';
    this.txMessage = undefined;
    this.lastNote = '已停止自动应答';
  }

  /**
   * Returns the message to transmit in the next slot, or undefined if idle.
   * Repeats the current state's message until a decoded reply advances the state.
   */
  nextTxForSlot(): string | undefined {
    if (!this.txMessage) return undefined;
    if (this.txCount >= this.maxTx) {
      this.state = 'idle';
      this.txMessage = undefined;
      this.lastNote = `已发射 ${this.txCount} 次仍未完成，已停止自动应答`;
      return undefined;
    }
    const msg = this.txMessage;
    this.txCount++;
    if (this.state === 'waiting_73' && / (RR73|73)$/.test(msg)) {
      // The final message is sent once when it follows RR73 from the target.
      this.txMessage = undefined;
      this.state = 'done';
    } else if (this.state === 'done') {
      this.txMessage = undefined;
    }
    return msg;
  }

  private matchesMe(p: ParsedFt8Message): boolean {
    return !!p.to && p.to === this.myCall && !!p.from && p.from === this.target;
  }

  private makeLog(p: ParsedFt8Message): Ft8QsoLogData {
    const rstRcvd =
      this.theirReport !== undefined
        ? formatSnrReport(this.theirReport)
        : p.report !== undefined
          ? formatSnrReport(p.report)
          : '';
    return {
      call: this.target,
      rstSent: formatSnrReport(this.myReport),
      rstRcvd,
      theirReport: this.theirReport ?? p.report,
      myReport: this.myReport,
      slotCount: this.txCount,
    };
  }

  private complete(p: ParsedFt8Message, finalTx?: string, stateAfter: AutoAnswerState = 'done'): void {
    if (!this.logged) {
      this.logged = this.makeLog(p);
      this.pendingLog = this.logged;
    }
    if (finalTx) {
      this.txMessage = finalTx;
      this.state = 'waiting_73';
    } else {
      this.txMessage = undefined;
      this.state = stateAfter;
    }
  }

  /** Feed one decoded message.  Call nextTxForSlot() before the next transmission. */
  onDecode(input: string | ParsedFt8Message): AutoStepResult {
    const p = typeof input === 'string' ? parseFt8Message(input) : input;
    if (this.state === 'idle' || this.state === 'done') {
      return { state: this.state, tx: this.txMessage };
    }
    if (!this.matchesMe(p)) {
      return { state: this.state, tx: this.txMessage };
    }
    const log = this.pendingLog;
    this.pendingLog = undefined;
    const result = (extra: Partial<AutoStepResult> = {}): AutoStepResult => ({
      state: this.state,
      tx: this.txMessage,
      ...(log ? { log } : {}),
      ...extra,
    });

    if (p.kind === 'rr73' || p.kind === 'rrr' || p.kind === '73') {
      if (p.kind === '73' && this.state === 'waiting_73') {
        // We already logged when RR73 was queued; finish silently.
        this.state = 'done';
        this.txMessage = undefined;
        this.lastNote = `与 ${this.target} 完成 QSO（收到 73）`;
        return result({ note: this.lastNote });
      }
      const final =
        (p.kind === 'rr73' || p.kind === 'rrr') &&
        (this.state === 'calling' || this.state === 'waiting_rr73');
      if (!this.logged) {
        if (p.report !== undefined) this.theirReport = p.report;
        this.logged = this.makeLog(p);
        this.pendingLog = this.logged;
      }
      this.state = 'done';
      this.txMessage = final ? buildFinalMessage(this.target, this.myCall, '73') : undefined;
      this.lastNote = `收到 ${p.kind.toUpperCase()}，发送 73 并记录 QSO`;
      const logNow = this.pendingLog;
      this.pendingLog = undefined;
      return {
        state: this.state,
        tx: this.txMessage,
        ...(logNow ? { log: logNow } : {}),
        note: this.lastNote,
      };
    }

    if (p.kind === 'report' || p.kind === 'rreport') {
      if (p.report === undefined) return { state: this.state, tx: this.txMessage };
      if (this.state === 'calling') {
        this.theirReport = p.report;
        // Answer a signal report with "R" + our own report (WSJT-X Tx3).
        this.txMessage = buildReportMessage(this.target, this.myCall, this.myReport, true);
        this.state = 'waiting_rr73';
        this.lastNote = `收到 ${formatSnrReport(p.report)}，发送 R${formatSnrReport(this.myReport)}`;
        return result({ note: this.lastNote });
      }
      if (this.state === 'waiting_rr73') {
        this.theirReport = p.report;
        if (p.kind === 'rreport') {
          // Target acknowledged our report and sent theirs; send RR73.
          this.txMessage = buildFinalMessage(this.target, this.myCall, 'RR73');
          this.state = 'waiting_73';
          if (!this.logged) {
            this.logged = this.makeLog(p);
            this.pendingLog = this.logged;
          }
          const logNow = this.pendingLog;
          this.pendingLog = undefined;
          this.lastNote = `收到 R${formatSnrReport(p.report)}，发送 RR73`;
          return {
            state: this.state,
            tx: this.txMessage,
            ...(logNow ? { log: logNow } : {}),
            note: this.lastNote,
          };
        }
        // Plain report repeated: keep sending R+report.
        this.txMessage = buildReportMessage(this.target, this.myCall, this.myReport, true);
        this.lastNote = `再次收到 ${formatSnrReport(p.report)}，重发 R${formatSnrReport(this.myReport)}`;
        return result({ note: this.lastNote });
      }
      return { state: this.state, tx: this.txMessage };
    }

    if (p.kind === 'grid') {
      // Both sides sent grids (e.g. target answered our CQ).  As a hunter we still need
      // to get the target's signal report; keep calling until a report arrives.
      this.lastNote = `收到 ${this.target} 的网格 ${p.grid}`;
      return { state: this.state, tx: this.txMessage };
    }

    return { state: this.state, tx: this.txMessage };
  }
}

/**
 * Helper to feed a list of decoded messages from one slot: only messages addressed to
 * us from the target matter, but multiple may be present.  Returns the last result.
 */
export function feedAutoSequencer(
  seq: Ft8AutoSequencer,
  messages: Array<string | ParsedFt8Message>,
): AutoStepResult {
  let last: AutoStepResult = { state: seq.state, tx: seq.txMessage };
  for (const msg of messages) {
    last = seq.onDecode(msg);
    if (last.log) {
      // Keep the log event; later messages in the same slot cannot change it.
    }
  }
  return last;
}

/** Best-effort extraction of a station to answer from a decoded CQ message. */
export function cqStationCall(msg: string): string | undefined {
  const p = parseFt8Message(msg);
  return p.kind === 'cq' ? p.call : undefined;
}

/** SNR string -> number and back, tolerant of R prefixes and missing signs. */
export function parseReportValue(rst: string): number | undefined {
  return parseSnrReport(rst);
}

/** Convenience: standard CQ message with optional grid. */
export function formatCq(call: string, grid: string, modifier?: string): string {
  return buildCqMessage(call, grid, modifier);
}
