import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type CreatedApp } from '../src/app.js';
import { CaptchaService } from '../src/captcha.js';

let created: CreatedApp;
let server: Server;
let baseUrl = '';
let dataDir = '';
let adminToken = '';
let normalAdminToken = '';
let adminUsername = '';
let adminPassword = '';

const ipIntel = new Map<string, any>();

function intel(ip: string, countryCode: string, country: string, city: string, proxy = false, hosting = false) {
  return {
    asn: 'AS64500 Test', provider: 'Test ISP', organisation: 'Test Org', country,
    isocode: countryCode, region: city, city, latitude: 0, longitude: 0, ip,
    proxy: proxy ? 'yes' : 'no', type: proxy ? 'VPN' : hosting ? 'Hosting' : 'Business',
    hosting, mobile: false,
  };
}

ipIntel.set('8.8.8.8', intel('8.8.8.8', 'US', 'United States', 'Ashburn', true, true));
ipIntel.set('203.0.113.10', intel('203.0.113.10', 'US', 'United States', 'Test City'));
ipIntel.set('198.51.100.20', intel('198.51.100.20', 'AU', 'Australia', 'Test City'));
ipIntel.set('192.0.2.30', intel('192.0.2.30', 'DE', 'Germany', 'Test City'));
ipIntel.set('203.0.113.40', intel('203.0.113.40', 'JP', 'Japan', 'Test City'));

const mockFetch = (async (input: any) => {
  const url = String(input);
  if (url.startsWith('https://proxycheck.io/v2/')) {
    const ip = decodeURIComponent(url.split('/v2/')[1].split('?')[0]);
    const entry = ipIntel.get(ip);
    return new Response(JSON.stringify(entry ? { status: 'ok', [ip]: entry } : { status: 'ok', [ip]: { proxy: 'no' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  throw new Error(`unexpected fetch in security test: ${url}`);
}) as typeof fetch;

async function http(pathname: string, options: {
  method?: string; token?: string; body?: unknown; rawBody?: BodyInit; headers?: Record<string, string>;
} = {}) {
  const headers: Record<string, string> = { 'User-Agent': 'TingboSecurityTest/1.0', ...(options.headers || {}) };
  let body: BodyInit | undefined;
  if (options.rawBody !== undefined) body = options.rawBody;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(baseUrl + pathname, { method: options.method || (body ? 'POST' : 'GET'), headers, body });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function getCaptcha(): Promise<string> {
  const res = await http('/api/auth/captcha');
  expect(res.status).toBe(200);
  return res.json.captchaId;
}

async function userLogin(username: string, password: string, headers: Record<string, string> = {}) {
  const captchaId = await getCaptcha();
  return http('/api/auth/login', { method: 'POST', body: { username, password, captchaId, captchaAnswer: 'ABCD' }, headers });
}

async function adminLogin(username: string, password: string) {
  const res = await http('/api/auth/captcha');
  return http('/api/admin/auth/login', { method: 'POST', body: { username, password, captchaId: res.json.captchaId, captchaAnswer: 'ABCD' } });
}

async function createUser(username: string, password: string, role: 'member' | 'relay' | 'admin' = 'member', callsign = 'BA4IIT') {
  const res = await http('/api/admin/users', {
    token: adminToken,
    body: { username, password, displayName: username, callsign, role },
  });
  expect(res.status).toBe(201);
  return res.json.user;
}

async function makeFriends(a: { token: string; id: string }, b: { token: string; id: string }) {
  const request = await http('/api/friends/request', { token: a.token, body: { userId: b.id } });
  expect(request.status).toBe(200);
  const incoming = await http('/api/friends', { token: b.token });
  const item = incoming.json.incoming.find((r: any) => r.user.id === a.id);
  expect(item).toBeTruthy();
  const accepted = await http(`/api/friends/requests/${item.requestId}/respond`, { token: b.token, body: { action: 'accept' } });
  expect(accepted.status).toBe(200);
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tingbo-security-test-'));
  const captchaService = new CaptchaService({ factory: () => 'ABCD' });
  created = createApp({ dataDir, captchaService, ipIntel: true, fetchImpl: mockFetch, quiet: true });
  server = createServer(created.app);
  created.attachServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  adminUsername = created.bootstrap.username || '';
  adminPassword = created.bootstrap.password || '';
  const login = await adminLogin(adminUsername, adminPassword);
  expect(login.status).toBe(200);
  adminToken = login.json.token;
  const normal = await createUser('normaladmin', 'NormalAdminPass123', 'admin', 'BA4ADM');
  expect(normal.role).toBe('admin');
  const normalLogin = await adminLogin('normaladmin', 'NormalAdminPass123');
  expect(normalLogin.status).toBe(200);
  normalAdminToken = normalLogin.json.token;
});

afterAll(async () => {
  try { created?.ctx.hub.close(); } catch { /* ignore */ }
  await new Promise<void>((resolve) => { if (server) server.close(() => resolve()); else resolve(); });
  try { created?.close(); } catch { /* ignore */ }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('security centre, registration and appeals', () => {
  it('lets a normal admin open the security centre endpoints', async () => {
    const summary = await http('/api/admin/security/summary', { token: normalAdminToken });
    expect(summary.status).toBe(200);
    expect(summary.json.counts).toBeTruthy();
    expect((await http('/api/admin/keywords', { token: normalAdminToken })).status).toBe(200);
    expect((await http('/api/admin/registration-applications', { token: normalAdminToken })).status).toBe(200);
    expect((await http('/api/admin/appeals', { token: normalAdminToken })).status).toBe(200);
    expect((await http('/api/admin/net-showcases', { token: normalAdminToken })).status).toBe(200);
    expect((await http('/api/admin/certificate-templates', { token: normalAdminToken })).status).toBe(200);
  });

  it('accepts a registration application and creates the account after approval', async () => {
    const missing = await http('/api/public/registration-applications', { body: { username: 'regalice' } });
    expect(missing.status).toBe(400);
    const submit = await http('/api/public/registration-applications', {
      body: {
        username: 'regalice', callsign: 'ba4reg', licenseLevel: 'B类', licenseNumber: 'LIC-001', callsignNumber: 'CALL-001',
        password: 'RegPass12345', confirmPassword: 'RegPass12345',
      },
    });
    expect(submit.status).toBe(201);
    expect(submit.json.application.status).toBe('pending');
    const duplicate = await http('/api/public/registration-applications', {
      body: {
        username: 'regalice', callsign: 'ba4reg', licenseLevel: 'B类', licenseNumber: 'LIC-001', callsignNumber: 'CALL-001',
        password: 'RegPass12345', confirmPassword: 'RegPass12345',
      },
    });
    expect(duplicate.status).toBe(409);
    const list = await http('/api/admin/registration-applications', { token: adminToken });
    const app = list.json.applications.find((a: any) => a.username === 'regalice');
    expect(app).toBeTruthy();
    expect(app.callsign).toBe('BA4REG');
    expect(app.licenseLevel).toBe('B类');
    const approve = await http(`/api/admin/registration-applications/${app.id}`, { token: adminToken, method: 'PATCH', body: { action: 'approve', note: '资料无误' } });
    expect(approve.status).toBe(200);
    expect(approve.json.status).toBe('approved');
    const login = await userLogin('regalice', 'RegPass12345');
    expect(login.status).toBe(200);
    const user = (await http('/api/admin/users?query=regalice', { token: adminToken })).json.users[0];
    expect(user.callsign).toBe('BA4REG');
    expect(user.licenseLevel).toBe('B类');
    expect(user.licenseNumber).toBe('LIC-001');
    expect(user.callsignNumber).toBe('CALL-001');
    await http('/api/admin/registration-applications', { token: adminToken });
    const rejectedSubmit = await http('/api/public/registration-applications', {
      body: { username: 'regreject', callsign: 'ba4rej', licenseLevel: 'A类', licenseNumber: 'LIC-REJ', callsignNumber: 'CALL-REJ', password: 'RegPass12345', confirmPassword: 'RegPass12345' },
    });
    expect(rejectedSubmit.status).toBe(201);
    const reject = await http(`/api/admin/registration-applications/${rejectedSubmit.json.application.id}`, { token: adminToken, method: 'PATCH', body: { action: 'reject', note: '资料待补充' } });
    expect(reject.status).toBe(200);
    expect((await userLogin('regreject', 'RegPass12345')).status).toBe(401);
  });

  it('puts banned accounts in the black room and handles ban appeals', async () => {
    const user = await createUser('appealuser', 'AppealPass12345', 'member', 'BG4APL');
    const banned = await http(`/api/admin/users/${user.id}`, { token: adminToken, method: 'PATCH', body: { status: 'banned', bannedReason: '测试封禁原因' } });
    expect(banned.status).toBe(200);
    const denied = await userLogin('appealuser', 'AppealPass12345');
    expect(denied.status).toBe(403);
    expect(denied.json.error).toBe('account_banned');
    expect(denied.json.appeal).toBe(true);
    const blackroom = await http('/api/public/banned-users');
    expect(blackroom.json.banned.some((b: any) => b.username === 'appealuser' && b.reason === '测试封禁原因')).toBe(true);
    const badAppeal = await http('/api/public/appeals', { body: { username: 'appealuser', callsign: 'WRONG', reason: '我没有违规，请求复核。' } });
    expect(badAppeal.status).toBe(400);
    const appeal = await http('/api/public/appeals', { body: { username: 'appealuser', callsign: 'BG4APL', reason: '我没有违规，请求管理员复核。' } });
    expect(appeal.status).toBe(201);
    const duplicate = await http('/api/public/appeals', { body: { username: 'appealuser', reason: '再次提交申诉。' } });
    expect(duplicate.status).toBe(409);
    const list = await http('/api/admin/appeals', { token: normalAdminToken });
    const item = list.json.appeals.find((a: any) => a.username === 'appealuser');
    expect(item.status).toBe('pending');
    const approve = await http(`/api/admin/appeals/${item.id}`, { token: adminToken, method: 'PATCH', body: { action: 'approve', reply: '已核实，解除封禁' } });
    expect(approve.status).toBe(200);
    expect((await userLogin('appealuser', 'AppealPass12345')).status).toBe(200);
  });

  it('scans keywords in chat and forum with warn and ban actions', async () => {
    const kwWarn = await http('/api/admin/keywords', { token: adminToken, body: { word: 'warnword', action: 'warn', note: '仅预警' } });
    expect(kwWarn.status).toBe(201);
    const kwBan = await http('/api/admin/keywords', { token: adminToken, body: { word: 'banword', action: 'ban', note: '直接封号' } });
    expect(kwBan.status).toBe(201);
    expect((await http(`/api/admin/keywords/${kwWarn.json.keyword.id}`, { token: adminToken, method: 'PATCH', body: { action: 'invalid' } })).status).toBe(400);
    const edit = await http(`/api/admin/keywords/${kwWarn.json.keyword.id}`, { token: adminToken, method: 'PATCH', body: { note: '仅后台预警' } });
    expect(edit.status).toBe(200);

    const warnUser = await createUser('chatterwarn', 'ChatPass12345', 'member', 'BG4CHW');
    const banUser = await createUser('chatterban', 'ChatPass12345', 'member', 'BG4CHB');
    const loginWarn = await userLogin('chatterwarn', 'ChatPass12345');
    const loginBan = await userLogin('chatterban', 'ChatPass12345');
    const warnAuth = { token: loginWarn.json.token, id: warnUser.id };
    const banAuth = { token: loginBan.json.token, id: banUser.id };
    await makeFriends(warnAuth, banAuth);
    expect((await http('/api/chat/messages', { token: warnAuth.token, body: { toId: banAuth.id, body: 'hello warnword' } })).status).toBe(200);
    const eventsAfterWarn = await http(`/api/admin/security/events?type=keyword&userId=${warnUser.id}`, { token: adminToken });
    expect(eventsAfterWarn.json.events.some((e: any) => e.level === 2 && e.username === 'chatterwarn')).toBe(true);
    const banReply = await http('/api/chat/messages', { token: banAuth.token, body: { toId: warnAuth.id, body: 'this contains banword' } });
    expect(banReply.status).toBe(403);
    expect(banReply.json.error).toBe('account_banned');
    const messages = await http(`/api/chat/messages?friendId=${banAuth.id}`, { token: warnAuth.token });
    expect(messages.json.messages.every((m: any) => !String(m.body).includes('banword'))).toBe(true);

    const forumWarn = await createUser('forumwarn', 'ForumPass12345', 'member', 'BG4FMW');
    const forumBan = await createUser('forumban', 'ForumPass12345', 'member', 'BG4FMB');
    const forumWarnAuth = await userLogin('forumwarn', 'ForumPass12345');
    const forumBanAuth = await userLogin('forumban', 'ForumPass12345');
    const threadWarn = await http('/api/forum/threads', { token: forumWarnAuth.json.token, body: { title: '有 warnword 的标题', body: '这是正常帖子内容' } });
    expect(threadWarn.status).toBe(201);
    const forumEvents = await http(`/api/admin/security/events?type=keyword&userId=${forumWarn.id}`, { token: adminToken });
    expect(forumEvents.json.events.some((e: any) => e.level === 2 && e.source === 'forum')).toBe(true);
    const reply = await http(`/api/forum/threads/${threadWarn.json.thread.id}/replies`, { token: forumWarnAuth.json.token, body: { body: '正常回复' } });
    expect(reply.status).toBe(201);
    const threadBan = await http('/api/forum/threads', { token: forumBanAuth.json.token, body: { title: '正常标题', body: '这里有 banword' } });
    expect(threadBan.status).toBe(403);
    const publicThreads = await http('/api/forum/threads', { token: forumWarnAuth.json.token });
    expect(publicThreads.json.threads.some((t: any) => String(t.body).includes('banword'))).toBe(false);
    // Delete the keyword to keep the fixture stack tidy and verify admin edit/delete.
    expect((await http(`/api/admin/keywords/${kwBan.json.keyword.id}`, { token: adminToken, method: 'DELETE' })).status).toBe(200);
    expect((await http(`/api/admin/keywords/${kwWarn.json.keyword.id}`, { token: adminToken, method: 'DELETE' })).status).toBe(200);
  });

  it('detects VPN, bot user agents, IP jumping and records visit counts', async () => {
    const vpn = await createUser('vpnuser', 'VpnPass12345', 'member', 'BG4VPN');
    const vpnLogin = await userLogin('vpnuser', 'VpnPass12345', { 'X-Forwarded-For': '8.8.8.8' });
    expect(vpnLogin.status).toBe(200);
    const vpnEvents = await http(`/api/admin/security/events?type=vpn&userId=${vpn.id}`, { token: adminToken });
    expect(vpnEvents.json.events.some((e: any) => e.level === 1)).toBe(true);
    const vpnLogins = await http(`/api/admin/security/logins?userId=${vpn.id}`, { token: adminToken });
    expect(vpnLogins.json.logins[0].ip).toBe('8.8.8.8');
    expect(vpnLogins.json.logins[0].isVpn).toBe(true);

    const bot = await createUser('botuser', 'BotPass12345', 'member', 'BG4BOT');
    const botLogin = await userLogin('botuser', 'BotPass12345', { 'User-Agent': 'curl/8.5.0' });
    expect(botLogin.status).toBe(200);
    const botEvents = await http(`/api/admin/security/events?type=bot&userId=${bot.id}`, { token: adminToken });
    expect(botEvents.json.events.some((e: any) => e.level === 2)).toBe(true);

    const jumper = await createUser('jumpuser', 'JumpPass12345', 'member', 'BG4JMP');
    const jumpLogins: number[] = [];
    for (const ip of ['203.0.113.10', '198.51.100.20', '192.0.2.30', '203.0.113.40']) {
      jumpLogins.push((await userLogin('jumpuser', 'JumpPass12345', { 'X-Forwarded-For': ip })).status);
    }
    expect(jumpLogins).toContain(403);
    const jumpEvents = await http(`/api/admin/security/events?type=ip_jump&userId=${jumper.id}`, { token: adminToken });
    expect(jumpEvents.json.events.some((e: any) => e.level === 3)).toBe(true);
    const jumpUserRow = (await http('/api/admin/users?query=jumpuser', { token: adminToken })).json.users[0];
    expect(jumpUserRow.status).toBe('banned');

    const visit = await createUser('visituser', 'VisitPass12345', 'member', 'BG4VIS');
    const visitLogin = await userLogin('visituser', 'VisitPass12345');
    expect(visitLogin.status).toBe(200);
    await http('/api/security/visit', { token: visitLogin.json.token, method: 'POST' });
    await http('/api/security/visit', { token: visitLogin.json.token, method: 'POST' });
    const visitRow = (await http('/api/admin/users?query=visituser', { token: adminToken })).json.users.find((u: any) => u.id === visit.id);
    expect(visitRow.accessCount).toBe(2);
    expect(visitRow.loginCount).toBeGreaterThanOrEqual(1);
  });

  it('publishes a net showcase, supports search and generates a certificate from a template', async () => {
    const relay = await createUser('relayshow', 'RelayPass12345', 'relay', 'BG4RLY');
    const relayLogin = await userLogin('relayshow', 'RelayPass12345');
    const relayToken = relayLogin.json.token;
    const sessionRes = await http('/api/net-sessions', { token: relayToken, body: { relayCallsign: 'BG4RLY', controlOps: ['BA4IIT', 'BG4CTL'], relayParams: '439.500 / 430.500 88.5Hz', startTime: new Date().toISOString() } });
    expect(sessionRes.status).toBe(201);
    const sessionId = sessionRes.json.session.id;
    const notYet = await http('/api/net-showcases', { token: relayToken, body: { sessionId, title: '未完成的点名' } });
    expect(notYet.status).toBe(409);
    const entryRes = await http(`/api/net-sessions/${sessionId}/entries`, { token: relayToken, body: { callsign: 'BG4TST', qth: 'Shandong', signalReport: '59', equipment: 'FT-818', antenna: 'DP', power: '5W' } });
    expect(entryRes.status).toBe(201);
    const done = await http(`/api/net-sessions/${sessionId}/complete`, { token: relayToken, body: {} });
    expect(done.status).toBe(200);

    // A relay account can upload its own background template.
    const ownForm = new FormData();
    ownForm.append('name', '中继专属证书');
    ownForm.append('file', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'relay-template.png');
    const ownUpload = await http('/api/certificate-templates', { token: relayToken, rawBody: ownForm, method: 'POST' });
    expect(ownUpload.status).toBe(201);
    const relayTemplateId = ownUpload.json.template.id;
    // An admin can also upload a global template.
    const globalForm = new FormData();
    globalForm.append('name', '全局证书');
    globalForm.append('file', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'global-template.png');
    const globalUpload = await http('/api/admin/certificate-templates', { token: adminToken, rawBody: globalForm, method: 'POST' });
    expect(globalUpload.status).toBe(201);
    const showcaseRes = await http('/api/net-showcases', {
      token: relayToken,
      body: { sessionId, title: '2027 元旦台网点名联欢', description: '欢迎参加本场点名。', templateId: relayTemplateId, published: true },
    });
    expect(showcaseRes.status).toBe(201);
    const showcase = showcaseRes.json.showcase;
    expect(showcase.publicUrl).toContain('/n/');
    expect(showcase.templateId).toBe(relayTemplateId);
    const publicApi = await http(`/api/public/net-showcases/${showcase.token}`);
    expect(publicApi.status).toBe(200);
    expect(publicApi.json.showcase.title).toBe('2027 元旦台网点名联欢');
    expect(publicApi.json.showcase.controlOps).toEqual(['BA4IIT', 'BG4CTL']);
    expect(publicApi.json.entries[0].callsign).toBe('BG4TST');
    const publicPage = await fetch(`${baseUrl}/n/${showcase.token}`);
    const pageText = await publicPage.text();
    expect(publicPage.status).toBe(200);
    expect(pageText).toContain('2027 元旦台网点名联欢');
    expect(pageText).toContain('BG4TST');
    expect(pageText).toContain('BA4IIT');
    const searchPage = await fetch(`${baseUrl}/n/${showcase.token}?q=Shandong`);
    expect(await searchPage.text()).toContain('BG4TST');
    const noMatchApi = await http(`/api/public/net-showcases/${showcase.token}/certificate-requests`, { body: { callsign: 'NO4CALL' } });
    expect(noMatchApi.status).toBe(404);
    const certRes = await http(`/api/public/net-showcases/${showcase.token}/certificate-requests`, { body: { callsign: 'bg4tst' } });
    expect(certRes.status).toBe(201);
    const serial = certRes.json.certificate.serial;
    expect(serial).toMatch(/^TB-/);
    const certSvg = await fetch(`${baseUrl}/n/${showcase.token}/certificate/${serial}.svg`);
    const svg = await certSvg.text();
    expect(certSvg.status).toBe(200);
    expect(certSvg.headers.get('content-type')).toContain('image/svg+xml');
    expect(svg).toContain('BG4TST');
    expect(svg).toContain('2027 元旦台网点名联欢');
    expect(svg).toContain(serial);
    expect(svg).toContain('data:image/png;base64');
    const certPage = await fetch(`${baseUrl}/n/${showcase.token}/certificate/${serial}`);
    expect(certPage.status).toBe(200);
    expect(await certPage.text()).toContain(serial);
    const adminList = await http('/api/admin/net-showcases', { token: adminToken });
    expect(adminList.json.showcases.some((s: any) => s.id === showcase.id && s.templateName === '中继专属证书')).toBe(true);
    const reqList = await http(`/api/admin/certificate-requests`, { token: adminToken });
    expect(reqList.json.requests.some((r: any) => r.serial === serial)).toBe(true);
  });
});
