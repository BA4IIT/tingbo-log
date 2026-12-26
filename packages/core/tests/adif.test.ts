import { describe, expect, it } from 'vitest';
import {
  adifCharLength, exportAdif, exportAdifRecord, importAdifToQsos, parseAdif, qsoToAdifFields, APP_FIELD,
} from '../src/adif.js';
import { confirmedBy, mkQso } from './helpers.js';

describe('ADIF parser', () => {
  it('parses headers, records, unicode, embedded angle brackets and type indicators', () => {
    const adif = [
      'ADIF export test preamble',
      '<ADIF_VER:5>3.1.4',
      '<PROGRAMID:4>TEST',
      '<EOH>',
      '<CALL:6>BA4IIT<QSO_DATE:8>20261226<TIME_ON:4>1234<BAND:3>20m<MODE:3>FT8',
      '<RST_SENT:3>-10<RST_RCVD:3>-12<NAME:2>张三<NOTES:11>Hi <there>!',
      '<APP_FOO:3:abc>bar<X_CUSTOM:4>keep<EOR>',
      '<CALL:4>W1AW<QSO_DATE:8>20261225<TIME_ON:6>010203<BAND:3>40m<MODE:2>CW<RST_SENT:3>599<RST_RCVD:3>579<EOR>',
    ].join('\r\n');
    const parsed = parseAdif(adif);
    expect(parsed.errors).toEqual([]);
    expect(parsed.header.ADIF_VER).toBe('3.1.4');
    expect(parsed.header.PROGRAMID).toBe('TEST');
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].fields.CALL).toBe('BA4IIT');
    expect(parsed.records[0].fields.NAME).toBe('张三');
    expect(parsed.records[0].fields.NOTES).toBe('Hi <there>!');
    expect(parsed.records[0].fields.APP_FOO).toBe('bar');
    expect(parsed.records[0].types?.APP_FOO).toBe('ABC');
    expect(parsed.records[0].fields.X_CUSTOM).toBe('keep');
    expect(parsed.records[1].fields.TIME_ON).toBe('010203');
    expect(parsed.warnings).toEqual([]);
  });

  it('accepts header-less ADIF and lengthless fields', () => {
    const parsed = parseAdif('<call:6>BA4IIT <qso_date:8>20261226 <band:3>20m <mode:3>FT8 <eor>');
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].fields.CALL).toBe('BA4IIT');
    expect(parsed.records[0].fields.BAND).toBe('20m');
    const noHeader = parseAdif('<CALL:4>W1AW<QSO_DATE:8>20261226<MODE:2>CW<EOR>');
    expect(noHeader.records).toHaveLength(1);
    expect(noHeader.records[0].fields.CALL).toBe('W1AW');
    expect(noHeader.records[0].fields.QSO_DATE).toBe('20261226');
    const noTags = parseAdif('<CALL:4>W1AW<QSO_DATE:8>20261226<MODE:2>CW');
    expect(noTags.records).toHaveLength(1);
    expect(noTags.records[0].fields.CALL).toBe('W1AW');
  });

  it('counts lengths in Unicode code points, not UTF-16 units', () => {
    const value = '🎉 通联';
    const adif = `<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<MODE:2>CW<NOTES:${adifCharLength(value)}>${value}<EOR>`;
    const parsed = parseAdif(adif);
    expect(parsed.records[0].fields.NOTES).toBe(value);
    expect(parsed.errors).toEqual([]);
  });

  it('rejects HTML error pages with a helpful error', () => {
    const parsed = parseAdif('<!DOCTYPE html><html><body>Login failed</body></html>');
    expect(parsed.records).toEqual([]);
    expect(parsed.errors[0]).toContain('HTML');
  });

  it('warns on missing EOR but still returns the record', () => {
    const parsed = parseAdif('<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<MODE:2>CW');
    expect(parsed.records).toHaveLength(1);
    expect(parsed.warnings.join(' ')).toContain('EOR');
  });
});

describe('ADIF QSO conversion and QSL mapping', () => {
  it('round-trips known, unknown, unicode and QSL fields', () => {
    const qso = mkQso({
      call: 'VP2E/W1AW',
      qsoDate: '2026-12-26',
      timeOn: '123456',
      timeOff: '130000',
      band: '20m',
      freq: 14.074,
      mode: 'FT8',
      rstSent: '-08',
      rstRcvd: '-12',
      satellite: 'RS-44',
      satMode: 'U/V',
      grid: 'FN31',
      vuccGrids: 'FN31,FN32',
      dxcc: 12,
      country: 'Anguilla',
      cqZone: 8,
      ituZone: 11,
      continent: 'NA',
      prefix: 'VP2E',
      state: 'CT',
      iota: 'NA-022',
      name: '张三',
      qth: 'The Valley',
      notes: '信号清晰 <强> & 稳定 🎉',
      comment: '测试',
      txPower: '100W',
      stationCallsign: 'BA4IIT',
      operator: 'BA4IIT',
      qslVia: 'W1AW',
      confirmations: {
        paper: { status: 'confirmed', date: '2026-12-26' },
        lotw: { status: 'confirmed', date: '2026-12-26' },
        eqsl: { status: 'sent', date: '2026-12-25' },
        qrz: { status: 'confirmed', date: '2026-12-26' },
        clublog: { status: 'requested', date: '2026-12-24' },
      },
      extra: { X_CUSTOM: 'preserve me', APP_LOTW_RXQSO: '2026-12-26 12:00:00', X_TYPED: 'typed' },
      extraTypes: { X_TYPED: 'S' },
    });
    const exported = exportAdif([qso], { createdAt: new Date('2026-12-26T12:00:00Z'), includeHeader: true });
    expect(exported).toContain('<ADIF_VER:5>3.1.4');
    expect(exported).toContain('<EOH>');
    expect(exported).toContain('<QSL_RCVD:1>Y');
    expect(exported).toContain('<LOTW_QSL_RCVD:1>Y');
    expect(exported).toContain('<EQSL_QSL_SENT:1>Y');
    expect(exported).toContain('<APP_TB_QRZ_QSL:9>confirmed');
    expect(exported).toContain('<APP_TB_CL_QSL:9>requested');
    expect(exported).not.toContain('<X_TYPED:2>S');
    expect(exported).toContain('<X_TYPED:5:S>typed');
    expect(exported).not.toContain('undefined');

    const parsed = parseAdif(exported);
    expect(parsed.errors).toEqual([]);
    const imported = importAdifToQsos(parsed, { logbookId: 'lb1', idFactory: (() => { let n = 0; return () => `id${++n}`; })() });
    expect(imported.errors).toEqual([]);
    expect(imported.skipped).toEqual([]);
    const q = imported.qsos[0];
    expect(q.id).toBe('id1');
    expect(q.call).toBe('VP2E/W1AW');
    expect(q.qsoDate).toBe('2026-12-26');
    expect(q.timeOn).toBe('123456');
    expect(q.timeOff).toBe('130000');
    expect(q.band).toBe('20m');
    expect(q.freq).toBe(14.074);
    expect(q.mode).toBe('FT8');
    expect(q.rstSent).toBe('-08');
    expect(q.rstRcvd).toBe('-12');
    expect(q.satellite).toBe('RS-44');
    expect(q.satMode).toBe('U/V');
    expect(q.propMode).toBe('SAT');
    expect(q.vuccGrids).toBe('FN31,FN32');
    expect(q.dxcc).toBe(12);
    expect(q.country).toBe('Anguilla');
    expect(q.cqZone).toBe(8);
    expect(q.ituZone).toBe(11);
    expect(q.continent).toBe('NA');
    expect(q.prefix).toBe('VP2E');
    expect(q.state).toBe('CT');
    expect(q.iota).toBe('NA-022');
    expect(q.name).toBe('张三');
    expect(q.qth).toBe('The Valley');
    expect(q.notes).toBe('信号清晰 <强> & 稳定 🎉');
    expect(q.comment).toBe('测试');
    expect(q.txPower).toBe('100W');
    expect(q.qslVia).toBe('W1AW');
    expect(q.confirmations.paper?.status).toBe('confirmed');
    expect(q.confirmations.lotw?.status).toBe('confirmed');
    expect(q.confirmations.eqsl?.status).toBe('sent');
    expect(q.confirmations.qrz?.status).toBe('confirmed');
    expect(q.confirmations.clublog?.status).toBe('requested');
    expect(q.extra.X_CUSTOM).toBe('preserve me');
    expect(q.extra.APP_LOTW_RXQSO).toBe('2026-12-26 12:00:00');
    expect(q.extra.X_TYPED).toBe('typed');
    expect(q.extraTypes?.X_TYPED).toBe('S');
    expect(q.extra.APP_TB_QRZ_QSL).toBeUndefined();
    // Re-export should be stable for the mapped fields.
    const again = exportAdif(imported.qsos, { createdAt: new Date('2026-12-26T12:00:00Z') });
    expect(again).toContain('<X_TYPED:5:S>typed');
    expect(again).toContain('<LOTW_QSL_RCVD:1>Y');
    expect(again).toContain('<APP_TB_QRZ_QSL:9>confirmed');
  });

  it('maps generic QSL_RCVD to paper, QSL_RCVD_VIA=E to eQSL, and source hints correctly', () => {
    const generic = parseAdif('<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<MODE:2>CW<QSL_RCVD:1>Y<QSL_SENT:1>Y<EOR>');
    const g = importAdifToQsos(generic, { logbookId: 'lb', sourceHint: 'generic' }).qsos[0];
    expect(g.confirmations.paper?.status).toBe('confirmed');
    expect(g.confirmations.eqsl).toBeUndefined();
    const viaE = parseAdif('<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<MODE:2>CW<QSL_RCVD:1>Y<QSL_RCVD_VIA:1>E<EOR>');
    const e = importAdifToQsos(viaE, { logbookId: 'lb', sourceHint: 'generic' }).qsos[0];
    expect(e.confirmations.eqsl?.status).toBe('confirmed');
    expect(e.confirmations.paper).toBeUndefined();
    const lotw = parseAdif('<PROGRAMID:4>LoTW<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<TIME_ON:4>1234<MODE:2>CW<QSL_RCVD:1>Y<QSLRDATE:8>20261227<APP_LoTW_RXQSO:19>2026-12-26 12:00:00<EOR>');
    const l = importAdifToQsos(lotw, { logbookId: 'lb' }).qsos[0];
    expect(l.confirmations.lotw?.status).toBe('confirmed');
    expect(l.confirmations.lotw?.date).toBe('2026-12-27');
    expect(l.confirmations.paper).toBeUndefined();
    const eqsl = parseAdif('<PROGRAMID:7>eQSL.cc<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<TIME_ON:4>1234<MODE:2>CW<QSL_RCVD:1>Y<EQSL_QSL_RCVD:1>Y<EQSL_QSLRDATE:8>20261228<EOR>');
    const eq = importAdifToQsos(eqsl, { logbookId: 'lb' }).qsos[0];
    expect(eq.confirmations.eqsl?.status).toBe('confirmed');
    expect(eq.confirmations.eqsl?.date).toBe('2026-12-28');
    expect(eq.confirmations.paper).toBeUndefined();
    const qrz = parseAdif('<PROGRAMID:9>QRZLogbook<EOH><CALL:4>W1AW<QSO_DATE:8>20261226<TIME_ON:4>1234<MODE:2>CW<QSL_RCVD:1>Y<EOR>');
    const qz = importAdifToQsos(qrz, { logbookId: 'lb' }).qsos[0];
    expect(qz.confirmations.qrz?.status).toBe('confirmed');
    expect(qz.confirmations.paper).toBeUndefined();
  });

  it('skips records without CALL or a valid QSO_DATE', () => {
    const parsed = parseAdif('<EOH><QSO_DATE:8>20261226<EOR><CALL:4>W1AW<QSO_DATE:3>bad<EOR><CALL:4>K1ABC<QSO_DATE:8>20261226<MODE:2>CW<EOR>');
    const res = importAdifToQsos(parsed, { logbookId: 'lb' });
    expect(res.qsos).toHaveLength(1);
    expect(res.skipped).toHaveLength(2);
    expect(res.qsos[0].timeOn).toBe('000000');
  });

  it('exports individual records with or without header', () => {
    const q = mkQso({ call: 'BA4IIT' });
    expect(exportAdifRecord(q, { includeHeader: false }).startsWith('<CALL:')).toBe(true);
    expect(exportAdifRecord(q, { includeHeader: true })).toContain('<EOH>');
    const fields = qsoToAdifFields(mkQso({ call: 'BA4IIT', confirmations: confirmedBy(['paper']) })).fields;
    expect(fields.CALL).toBe('BA4IIT');
    expect(fields.QSL_RCVD).toBe('Y');
    expect(fields[APP_FIELD.qrzStatus]).toBeUndefined();
  });

  it('exports empty logs and records without optional fields cleanly', () => {
    expect(exportAdif([])).toContain('<EOH>');
    const q = mkQso({ call: 'W1AW', timeOff: undefined, grid: undefined, iota: undefined, extra: {} });
    const doc = exportAdif([q], { includeHeader: false });
    expect(doc).not.toContain('undefined');
    expect(doc).toContain('<CALL:4>W1AW');
  });
});
