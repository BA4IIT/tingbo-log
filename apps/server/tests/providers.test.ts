import { describe, expect, it, vi } from 'vitest';
import {
  adifTextToConfirmations, fetchProvider, findEqslAdifLinks, mergeIntegrationConfig, normalizeClublogBand,
  parseClublogMatches, parseEqslImportResult, parseQrzResponse, testProvider, uploadProvider, validateIntegrationConfig,
  type ProviderDeps,
} from '../src/providers.js';

const ADIF_SINGLE = '<CALL:4>W1AW<QSO_DATE:8>20261226<TIME_ON:6>120000<BAND:3>20m<MODE:3>FT8<QSL_RCVD:1>Y<QSLRDATE:8>20261227<EOR>';
const ADIF_REPORT = `<PROGRAMID:4>LoTW<EOH>${ADIF_SINGLE}`;

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): typeof fetch {
  return vi.fn(async (input: any, init?: RequestInit) => handler(String(input), init)) as unknown as typeof fetch;
}

function deps(fetchImpl: typeof fetch): ProviderDeps {
  return { fetchImpl, appVersion: '1.0.0', sleep: async () => {}, clublogPollMs: 1, timeoutMs: 5000 };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function textResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}
function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html' } });
}

describe('integration config merge and validation', () => {
  it('keeps existing secrets when blank and redacts them from the merged view', () => {
    const existing = { username: 'u', password: 'secret', callsign: 'BA4IIT' };
    const merged = mergeIntegrationConfig('lotw', existing, { username: 'u2', password: '', callsign: 'ba4iit' });
    expect(merged).toMatchObject({ username: 'u2', password: 'secret', callsign: 'BA4IIT' });
    expect(validateIntegrationConfig('lotw', merged)).toBeNull();
    const replaced = mergeIntegrationConfig('lotw', existing, { password: 'new-secret' });
    expect(replaced.password).toBe('new-secret');
  });

  it('validates each provider', () => {
    expect(validateIntegrationConfig('lotw', { username: 'u', password: 'p' })).toContain('呼号');
    expect(validateIntegrationConfig('eqsl', { username: 'u', password: 'p', callsign: 'CALL' })).toBeNull();
    expect(validateIntegrationConfig('qrz', { apiKey: 'k', callsign: 'CALL' })).toBeNull();
    expect(validateIntegrationConfig('qrz', { apiKey: '', callsign: 'CALL' })).not.toBeNull();
    expect(validateIntegrationConfig('clublog', { apiToken: 'bad', callsign: 'CALL' })).toContain('cl_');
    expect(validateIntegrationConfig('clublog', { apiToken: 'cl_good', callsign: 'CALL' })).toBeNull();
    expect(validateIntegrationConfig('cloud', { kind: 'cloudlog', baseUrl: 'not-a-url', apiKey: 'k', stationProfileId: '1' })).not.toBeNull();
    expect(validateIntegrationConfig('cloud', { kind: 'cloudlog', baseUrl: 'https://log.example.com', apiKey: 'k', stationProfileId: '1' })).toBeNull();
    expect(validateIntegrationConfig('cloud', { kind: 'other' as any, baseUrl: 'https://x.test', apiKey: 'k', stationProfileId: '1' })).not.toBeNull();
  });

  it('merges cloud config and preserves apiKey', () => {
    const existing = { kind: 'wavelog' as const, baseUrl: 'https://old.example', apiKey: 'old', stationProfileId: '1' };
    const merged = mergeIntegrationConfig('cloud', existing, { kind: 'cloudlog', baseUrl: 'https://new.example', apiKey: '', stationProfileId: '2' });
    expect(merged).toMatchObject({ kind: 'cloudlog', baseUrl: 'https://new.example', apiKey: 'old', stationProfileId: '2' });
  });
});

describe('provider response parsing', () => {
  it('parses QRZ insert responses', () => {
    const parsed = parseQrzResponse('RESULT=OK&LOGID=123&COUNT=1');
    expect(parsed.result).toBe('OK');
    expect(parsed.count).toBe(1);
    expect(parsed.logid).toBe('123');
    const fail = parseQrzResponse('RESULT=FAIL&REASON=Invalid%20key');
    expect(fail.reason).toBe('Invalid key');
  });

  it('parses QRZ FETCH responses with URL-encoded ADIF', () => {
    const raw = `RESULT=OK&COUNT=1&ADIF=${encodeURIComponent(ADIF_REPORT)}`;
    const parsed = parseQrzResponse(raw);
    expect(parsed.result).toBe('OK');
    expect(parsed.adif).toContain('<CALL:4>W1AW');
    const confirmations = adifTextToConfirmations(parsed.adif!, 'qrz');
    expect(confirmations.confirmations).toHaveLength(1);
    expect(confirmations.confirmations[0]).toMatchObject({ source: 'qrz', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'FT8', qslDate: '2026-12-27' });
  });

  it('handles plus signs in unencoded ADIF reports (QRZ)', () => {
    const adif = '<CALL:4>W1AW<QSO_DATE:8>20261226<TIME_ON:4>1200<BAND:3>20m<MODE:3>FT8<RST_SENT:3>+03<EOR>';
    const parsed = parseQrzResponse(`RESULT=OK&ADIF=${encodeURIComponent(adif)}`);
    expect(parsed.adif).toContain('<RST_SENT:3>+03');
    expect(adifTextToConfirmations(parsed.adif!, 'qrz').confirmations).toHaveLength(1);
  });

  it('converts ADIF reports to confirmations and honors QSL flags', () => {
    const adif = `<EOH>${ADIF_SINGLE}<CALL:4>K1ABC<QSO_DATE:8>20261226<TIME_ON:4>1200<BAND:3>20m<MODE:3>FT8<QSL_RCVD:1>N<EOR>`;
    const lotw = adifTextToConfirmations(adif, 'lotw', { requireQslFlag: true });
    expect(lotw.rawCount).toBe(2);
    expect(lotw.confirmations).toHaveLength(1);
    expect(lotw.confirmations[0]).toMatchObject({ source: 'lotw', call: 'W1AW', qslDate: '2026-12-27' });
  });

  it('parses eQSL import results', () => {
    const ok = parseEqslImportResult('<html><!-- Reply form eQSL.cc ADIF Real-time Interface --><br>Result: 2 out of 2 records added<br>Information: Received 123 bytes</html>');
    expect(ok).toMatchObject({ ok: true, added: 2, total: 2 });
    const dup = parseEqslImportResult('<html>Result: 0 out of 1 records added<br>Warning: Y=2026 M=12 D=26 Bad record: Duplicate</html>');
    expect(dup.ok).toBe(false);
    expect(dup.warnings[0]).toContain('Duplicate');
    const err = parseEqslImportResult('<html>Error: No match on eQSL_User/eQSL_Pswd</html>');
    expect(err.ok).toBe(false);
    expect(err.errors[0]).toContain('No match');
    const empty = parseEqslImportResult('<html>nothing useful</html>');
    expect(empty.ok).toBe(false);
  });

  it('finds eQSL ADIF links', () => {
    const links = findEqslAdifLinks('<a href="../DownloadedFiles/TEST.adi">ADI</a><a href="../DownloadedFiles/TEST.txt">TXT</a><a href="/help">Help</a>');
    expect(links).toEqual(['../DownloadedFiles/TEST.adi', '../DownloadedFiles/TEST.txt']);
  });

  it('normalizes Club Log bands and matches', () => {
    expect(normalizeClublogBand('20')).toBe('20m');
    expect(normalizeClublogBand('70')).toBe('70cm');
    expect(normalizeClublogBand('23')).toBe('23cm');
    expect(normalizeClublogBand('2')).toBe('2m');
    expect(normalizeClublogBand('20m')).toBe('20m');
    const parsed = parseClublogMatches({
      matches: [
        { dxcall: 'W1AW', datetime: '2026-12-26T12:00:00Z', band: '20', mode: 'FT8', matched_at: '2026-12-27T01:02:03Z' },
        { other_call: 'JA1XYZ', qso_datetime: '2026-12-25 10:30:00', band: '70cm', mode: 'CW' },
        { dxcall: '', datetime: '2026-12-25T10:30:00Z' },
      ],
      next_cursor: 'abc',
    });
    expect(parsed.rawCount).toBe(3);
    expect(parsed.confirmations).toHaveLength(2);
    expect(parsed.confirmations[0]).toMatchObject({ source: 'clublog', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'FT8', qslDate: '2026-12-27' });
    expect(parsed.confirmations[1]).toMatchObject({ call: 'JA1XYZ', qsoDate: '2026-12-25', timeOn: '103000', band: '70cm', mode: 'CW' });
    expect(parsed.nextCursor).toBe('abc');
  });
});

describe('provider network adapters with mocked fetch', () => {
  const lotwConfig = { username: 'u', password: 'p', callsign: 'BA4IIT' };
  const eqslConfig = { username: 'u', password: 'p', callsign: 'BA4IIT' };
  const qrzConfig = { apiKey: 'KEY', callsign: 'BA4IIT' };
  const clublogConfig = { apiToken: 'cl_secret', callsign: 'BA4IIT' };
  const cloudConfig = { kind: 'wavelog' as const, baseUrl: 'https://log.example.com', apiKey: 'KEY', stationProfileId: '1' };

  it('fetches LoTW confirmations and uses the documented query endpoint', async () => {
    const fetchImpl = mockFetch((url) => {
      expect(url).toContain('https://lotw.arrl.org/lotwuser/lotwreport.adi?');
      expect(url).toContain('qso_qsl=yes');
      expect(url).toContain('login=u');
      return textResponse(ADIF_REPORT);
    });
    const result = await fetchProvider('lotw', lotwConfig, {}, deps(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result.confirmations).toHaveLength(1);
    expect(result.confirmations[0].source).toBe('lotw');
  });

  it('reports LoTW auth/maintenance HTML pages without echoing secrets', async () => {
    const fetchImpl = mockFetch(() => htmlResponse('<html><body>Invalid login or password</body></html>'));
    const result = await fetchProvider('lotw', lotwConfig, {}, deps(fetchImpl));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('LoTW');
    expect(result.message).not.toContain('p');
    expect(result.message).not.toContain('password=p');
  });

  it('tests LoTW and eQSL through their real endpoints', async () => {
    const fetchImpl = mockFetch((url) => {
      if (url.includes('lotwreport.adi')) return textResponse('<PROGRAMID:4>LoTW<EOH>');
      if (url.includes('DownloadInBox.cfm')) return htmlResponse('<html>Your ADIF log file has been built<br><a href="../DownloadedFiles/TEST.adi">adi</a></html>');
      if (url.endsWith('/DownloadedFiles/TEST.adi')) return textResponse('<PROGRAMID:21>eQSL.cc DownloadInBox<EOH>');
      return textResponse('', 404);
    });
    expect((await testProvider('lotw', lotwConfig, deps(fetchImpl))).ok).toBe(true);
    expect((await testProvider('eqsl', eqslConfig, deps(fetchImpl))).ok).toBe(true);
  });

  it('uploads to eQSL and parses the response', async () => {
    let capturedBody = '';
    const fetchImpl = mockFetch(async (url, init) => {
      expect(url).toBe('https://www.eqsl.cc/qslcard/ImportADIF.cfm');
      expect(String(init?.method)).toBe('POST');
      capturedBody = String(init?.body || '');
      return htmlResponse('Result: 1 out of 1 records added');
    });
    const result = await uploadProvider('eqsl', eqslConfig, { adif: `<EOH>${ADIF_SINGLE}` }, deps(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ added: 1, total: 1 });
    expect(capturedBody).toContain('EQSL_USER=u');
    expect(capturedBody).toContain('ADIFData=');
    const bad = await uploadProvider('eqsl', eqslConfig, { adif: '' }, deps(fetchImpl));
    expect(bad.ok).toBe(false);
  });

  it('downloads eQSL InBox ADIF via the generated link', async () => {
    const fetchImpl = mockFetch((url) => {
      if (url.includes('DownloadInBox.cfm')) {
        return htmlResponse('<html>Your ADIF log file has been built<br><a href="../DownloadedFiles/INBOX.adi">adi</a><a href="../DownloadedFiles/INBOX.txt">txt</a></html>');
      }
      if (url.endsWith('.adi')) return textResponse(`<PROGRAMID:21>eQSL.cc DownloadInBox<EOH>${ADIF_SINGLE}`);
      return textResponse('', 404);
    });
    const result = await fetchProvider('eqsl', eqslConfig, { since: '2026-12-01T00:00:00Z' }, deps(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result.confirmations[0]).toMatchObject({ source: 'eqsl', call: 'W1AW' });
  });

  it('uploads QRZ records one by one and reports partial failures', async () => {
    let calls = 0;
    const fetchImpl = mockFetch(async (url, init) => {
      calls++;
      expect(String(init?.body)).toContain('ACTION=INSERT');
      if (calls === 1) return textResponse('RESULT=OK&LOGID=1&COUNT=1');
      return textResponse('RESULT=FAIL&REASON=Duplicate');
    });
    const result = await uploadProvider('qrz', qrzConfig, { records: ['<EOH><CALL:4>W1AW<EOR>', '<EOH><CALL:4>K1ABC<EOR>'] }, deps(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result.successCount).toBe(1);
    expect(result.failCount).toBe(1);
    expect(result.message).toContain('Duplicate');
    expect(result.items).toHaveLength(2);
    expect(calls).toBe(2);
  });

  it('tests QRZ status and fetches confirmations', async () => {
    const fetchImpl = mockFetch((url, init) => {
      const body = String(init?.body || '');
      if (body.includes('ACTION=STATUS')) return textResponse('RESULT=OK&DATA=Total%20QSOs%3D5');
      if (body.includes('ACTION=FETCH')) return textResponse(`RESULT=OK&COUNT=1&ADIF=${encodeURIComponent(ADIF_REPORT)}`);
      return textResponse('RESULT=FAIL&REASON=bad');
    });
    expect((await testProvider('qrz', qrzConfig, deps(fetchImpl))).ok).toBe(true);
    const fetched = await fetchProvider('qrz', qrzConfig, {}, deps(fetchImpl));
    expect(fetched.ok).toBe(true);
    expect(fetched.confirmations).toHaveLength(1);
  });

  it('does not attempt an unsigned LoTW upload', async () => {
    const fetchImpl = mockFetch(() => { throw new Error('should not call network'); });
    const result = await uploadProvider('lotw', lotwConfig, { adif: '<EOH>' }, deps(fetchImpl));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('TQSL');
  });

  it('uploads Club Log ADIF, polls slowly and reports finished totals', async () => {
    const calls: string[] = [];
    let sleeps = 0;
    const fetchImpl = mockFetch(async (url, init) => {
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (String(init?.method) === 'POST' && url.endsWith('/logs/BA4IIT/uploads')) {
        expect(init?.body).toBeInstanceOf(FormData);
        return jsonResponse({ upload_id: 'up-1', status: 'queued' }, 202);
      }
      if (url.endsWith('/logs/BA4IIT/uploads/up-1')) return jsonResponse({ status: 'finished', accepted: 3, duplicates: 1, faults: 0 });
      return jsonResponse({ error: { message: 'not found' } }, 404);
    });
    const result = await uploadProvider('clublog', clublogConfig, { adif: `<EOH>${ADIF_SINGLE}` }, {
      fetchImpl, appVersion: '1.0.0', timeoutMs: 5000, sleep: async () => { sleeps++; }, clublogPollMs: 5000,
    });
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ uploadId: 'up-1', successCount: 3, failCount: 0, queued: false });
    expect(result.message).toContain('新增 3');
    expect(sleeps).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it('stops Club Log polling on rate limit and explains 429', async () => {
    const fetchImpl = mockFetch(async (url, init) => {
      if (String(init?.method) === 'POST') return jsonResponse({ upload_id: 'up-2', status: 'queued' }, 202);
      return new Response(JSON.stringify({ error: { message: 'Too many requests', details: { retry_after: 60 } } }), { status: 429, headers: { 'Retry-After': '60' } });
    });
    const result = await uploadProvider('clublog', clublogConfig, { adif: `<EOH>${ADIF_SINGLE}` }, deps(fetchImpl));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('限流');
  });

  it('fetches Club Log matches using bearer token and callsign User-Agent', async () => {
    let seenAuth = '';
    let seenUa = '';
    const fetchImpl = mockFetch((url, init) => {
      seenAuth = String((init?.headers as any)?.Authorization || '');
      seenUa = String((init?.headers as any)?.['User-Agent'] || '');
      expect(url).toContain('/logs/BA4IIT/matches?since=');
      return jsonResponse({ matches: [{ dxcall: 'W1AW', datetime: '2026-12-26T12:00:00Z', band: '20', mode: 'FT8' }] });
    });
    const result = await fetchProvider('clublog', clublogConfig, { since: '2026-01-01T00:00:00Z' }, deps(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result.confirmations).toHaveLength(1);
    expect(seenAuth).toBe('Bearer cl_secret');
    expect(seenUa).toBe('TingboLog/1.0.0 (BA4IIT)');
  });

  it('tests Club Log token and uploads to Wavelog/Cloudlog', async () => {
    const fetchImpl = mockFetch(async (url, init) => {
      if (url.endsWith('/me/usage?days=1')) return jsonResponse({ usage: [] });
      if (url === 'https://log.example.com/index.php/api/qso') {
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({ key: 'KEY', station_profile_id: '1', type: 'adif' });
        expect(body.string).toContain('<CALL:4>W1AW');
        return jsonResponse({ status: 'created', imported_count: 1 }, 201);
      }
      return textResponse('nope', 404);
    });
    expect((await testProvider('clublog', clublogConfig, deps(fetchImpl))).ok).toBe(true);
    const uploaded = await uploadProvider('cloud', cloudConfig, { records: ['<CALL:4>W1AW<EOR>'] }, deps(fetchImpl));
    expect(uploaded.ok).toBe(true);
    expect(uploaded.successCount).toBe(1);
  });

  it('verifies the instance API for Wavelog/Cloudlog', async () => {
    const fetchImpl = mockFetch((url) => {
      if (url.includes('/index.php/api/station_info/KEY')) return jsonResponse([{ station_id: '1' }]);
      return textResponse('', 404);
    });
    expect((await testProvider('cloud', cloudConfig, deps(fetchImpl))).ok).toBe(true);
    const unauthorized = mockFetch(() => jsonResponse({ status: 'failed' }, 401));
    expect((await testProvider('cloud', cloudConfig, deps(unauthorized))).ok).toBe(false);
  });

  it('does not support pulling from Wavelog/Cloudlog in this version', async () => {
    const fetchImpl = mockFetch(() => { throw new Error('should not call network'); });
    const result = await fetchProvider('cloud', cloudConfig, {}, deps(fetchImpl));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('上传同步');
  });
});
