import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp, type CreatedApp } from '../src/app.js';
import { CaptchaService } from '../src/captcha.js';
import { decryptJson } from '../src/security.js';

let created: CreatedApp;
let server: Server;
let baseUrl = '';
let dataDir = '';
let adminToken = '';
let aliceId = '';
let bobId = '';
let aliceToken = '';
let bobToken = '';
let adminPassword = '';

async function http(pathname: string, options: { method?: string; token?: string; body?: unknown; rawBody?: BodyInit; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(options.headers || {}) };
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
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function getCaptcha(): Promise<string> {
  const res = await http('/api/auth/captcha');
  expect(res.status).toBe(200);
  expect(res.json.image).toMatch(/^data:image\/svg\+xml;base64,/);
  return res.json.captchaId;
}

async function userLogin(username: string, password: string, captchaAnswer = 'ABCD') {
  const captchaId = await getCaptcha();
  return http('/api/auth/login', { method: 'POST', body: { username, password, captchaId, captchaAnswer } });
}

async function adminLogin(username: string, password: string, captchaAnswer = 'ABCD') {
  const captchaId = await getCaptcha();
  return http('/api/admin/auth/login', { method: 'POST', body: { username, password, captchaId, captchaAnswer } });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
}

function waitForWsMessage(ws: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 3000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('WebSocket message timeout')); }, timeoutMs);
    const onMessage = (data: WebSocket.RawData) => {
      let msg: any;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (predicate(msg)) {
        cleanup();
        resolve(msg);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
    };
    ws.on('message', onMessage);
  });
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tingbo-api-test-'));
  const captchaService = new CaptchaService({ factory: () => 'ABCD' });
  created = createApp({ dataDir, captchaService, quiet: true });
  server = createServer(created.app);
  created.attachServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  adminPassword = created.bootstrap.password || '';
});

afterAll(async () => {
  try { created?.ctx.hub.close(); } catch { /* ignore */ }
  await new Promise<void>((resolve) => { if (server) server.close(() => resolve()); else resolve(); });
  try { created?.close(); } catch { /* ignore */ }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('bootstrap, captcha and admin login', () => {
  it('writes a random initial admin credential and requires captcha', async () => {
    expect(created.bootstrap.created).toBe(true);
    expect(created.bootstrap.username).toMatch(/^tbadmin_\d{4}$/);
    expect(adminPassword.length).toBeGreaterThanOrEqual(16);
    const file = path.join(dataDir, 'INITIAL_ADMIN.txt');
    expect(fs.existsSync(file)).toBe(true);
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain(created.bootstrap.username!);
    expect(content).toContain(adminPassword);

    const health = await http('/api/health');
    expect(health.status).toBe(200);
    expect(health.json).toMatchObject({ ok: true, name: '听波日志' });

    // Wrong captcha fails and is consumed.
    const bad = await adminLogin(created.bootstrap.username!, adminPassword, 'ZZZZ');
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe('captcha_invalid');

    const ok = await adminLogin(created.bootstrap.username!, adminPassword);
    expect(ok.status).toBe(200);
    expect(ok.json.token).toBeTruthy();
    expect(ok.json.admin.username).toBe(created.bootstrap.username);
    adminToken = ok.json.token;

    const me = await http('/api/admin/me', { token: adminToken });
    expect(me.status).toBe(200);
    expect(me.json.admin.username).toBe(created.bootstrap.username);

    // Admin tokens cannot access user APIs and vice versa.
    expect((await http('/api/me', { token: adminToken })).status).toBe(401);
    expect((await http('/api/admin/overview')).status).toBe(401);
  });
});

describe('invite-only accounts, friends by ID, chat audit and bans', () => {
  it('creates accounts and logs in with captcha', async () => {
    const createAlice = await http('/api/admin/users', {
      token: adminToken,
      body: { username: 'alice', password: 'AlicePass123', displayName: 'Alice', callsign: 'ba4iit' },
    });
    expect(createAlice.status).toBe(201);
    expect(createAlice.json.user.id).toMatch(/^\d{8}$/);
    expect(createAlice.json.user.callsign).toBe('BA4IIT');
    expect(createAlice.json.generatedPassword).toBeNull();
    aliceId = createAlice.json.user.id;

    const createBob = await http('/api/admin/users', {
      token: adminToken,
      body: { displayName: 'Bob', callsign: 'W1AW' },
    });
    expect(createBob.status).toBe(201);
    bobId = createBob.json.user.id;
    expect(bobId).not.toBe(aliceId);
    expect(createBob.json.generatedUsername).toMatch(/^tb\d{6}$/);
    expect(createBob.json.generatedPassword).toBeTruthy();
    const bobUsername = createBob.json.generatedUsername;
    const bobPassword = createBob.json.generatedPassword;

    const dup = await http('/api/admin/users', { token: adminToken, body: { username: 'alice', password: 'AnotherPass123' } });
    expect(dup.status).toBe(409);
    const weak = await http('/api/admin/users', { token: adminToken, body: { username: 'weakling', password: '123' } });
    expect(weak.status).toBe(400);
    const invalidName = await http('/api/admin/users', { token: adminToken, body: { username: '1bad', password: 'GoodPass123' } });
    expect(invalidName.status).toBe(400);

    // Wrong captcha first.
    const badCaptcha = await userLogin('alice', 'AlicePass123', 'NOPE');
    expect(badCaptcha.status).toBe(400);
    const alice = await userLogin('alice', 'AlicePass123');
    expect(alice.status).toBe(200);
    expect(alice.json.user.id).toBe(aliceId);
    expect(alice.json.features.ft8).toBe(true);
    aliceToken = alice.json.token;

    const wrongPassword = await userLogin('alice', 'wrong-password');
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.json.error).toBe('invalid_credentials');

    const bob = await userLogin(bobUsername, bobPassword);
    expect(bob.status).toBe(200);
    expect(bob.json.user.id).toBe(bobId);
    bobToken = bob.json.token;

    // Users cannot call admin APIs.
    expect((await http('/api/admin/overview', { token: aliceToken })).status).toBe(401);
    // Account lookup must be by numeric ID.
    expect((await http('/api/users/lookup?id=alice', { token: aliceToken })).status).toBe(400);
    expect((await http(`/api/users/lookup?id=${bobId}`, { token: aliceToken })).json.relationship).toBe('none');
    expect((await http(`/api/users/lookup?id=${aliceId}`, { token: aliceToken })).json.isSelf).toBe(true);
  });

  it('adds friends only by ID and chats with admin visibility', async () => {
    const request = await http('/api/friends/request', { token: aliceToken, body: { userId: bobId } });
    expect(request.status).toBe(200);
    expect(request.json.ok).toBe(true);
    // Duplicate request is idempotent; reverse request is rejected while pending.
    expect((await http('/api/friends/request', { token: aliceToken, body: { userId: bobId } })).json.alreadyPending).toBe(true);
    expect((await http('/api/friends/request', { token: bobToken, body: { userId: aliceId } })).status).toBe(409);
    // Lookup reports the pending relationship.
    expect((await http(`/api/users/lookup?id=${bobId}`, { token: aliceToken })).json.relationship).toBe('outgoing');

    // Not friends yet → chat must be refused.
    const before = await http('/api/chat/messages', { token: aliceToken, body: { toId: bobId, body: 'too early' } });
    expect(before.status).toBe(403);

    const bobFriends = await http('/api/friends', { token: bobToken });
    expect(bobFriends.json.incoming).toHaveLength(1);
    const requestId = bobFriends.json.incoming[0].requestId;
    const accepted = await http(`/api/friends/requests/${requestId}/respond`, { token: bobToken, body: { action: 'accept' } });
    expect(accepted.status).toBe(200);
    expect(accepted.json.status).toBe('accepted');
    expect((await http(`/api/users/lookup?id=${bobId}`, { token: aliceToken })).json.relationship).toBe('friends');

    const msg = await http('/api/chat/messages', { token: aliceToken, body: { toId: bobId, body: '你好 Bob，这是第一条消息', clientId: 'client-1' } });
    expect(msg.status).toBe(200);
    expect(msg.json.message.body).toBe('你好 Bob，这是第一条消息');
    const msgId = msg.json.message.id;
    const dup = await http('/api/chat/messages', { token: aliceToken, body: { toId: bobId, body: '你好 Bob，这是第一条消息', clientId: 'client-1' } });
    expect(dup.json.duplicate).toBe(true);
    expect(dup.json.message.id).toBe(msgId);

    const bobMessages = await http(`/api/chat/messages?friendId=${aliceId}`, { token: bobToken });
    expect(bobMessages.status).toBe(200);
    expect(bobMessages.json.messages).toHaveLength(1);
    expect(bobMessages.json.messages[0].body).toBe('你好 Bob，这是第一条消息');
    // Fetching marks incoming messages as read.
    expect((await http('/api/friends', { token: bobToken })).json.friends.find((f: any) => f.id === aliceId).unread).toBe(0);

    const reply = await http('/api/chat/messages', { token: bobToken, body: { toId: aliceId, body: '收到，73！', clientId: 'client-2' } });
    expect(reply.status).toBe(200);
    const tooLong = await http('/api/chat/messages', { token: bobToken, body: { toId: aliceId, body: 'x'.repeat(2001) } });
    expect(tooLong.status).toBe(400);

    // Admin overview and chat audit.
    const overview = await http('/api/admin/overview', { token: adminToken });
    expect(overview.status).toBe(200);
    expect(overview.json.counts.users).toBe(2);
    expect(overview.json.counts.messages).toBe(2);
    expect(overview.json.counts.conversations).toBe(1);
    const conversations = await http('/api/admin/conversations', { token: adminToken });
    expect(conversations.status).toBe(200);
    expect(conversations.json.conversations).toHaveLength(1);
    const conv = conversations.json.conversations[0];
    expect(conv.messageCount).toBe(2);
    const auditMessages = await http(`/api/admin/conversations/${aliceId}/${bobId}/messages`, { token: adminToken });
    expect(auditMessages.status).toBe(200);
    expect(auditMessages.json.messages.map((m: any) => m.body)).toEqual(['你好 Bob，这是第一条消息', '收到，73！']);
    const search = await http(`/api/admin/conversations?query=${encodeURIComponent('收到')}`, { token: adminToken });
    expect(search.json.conversations).toHaveLength(1);
    const noMatch = await http('/api/admin/conversations?query=zzzz-no-such-message', { token: adminToken });
    expect(noMatch.json.conversations).toHaveLength(0);
  });

  it('bans, unbans and resets passwords, revoking sessions', async () => {
    const ban = await http(`/api/admin/users/${aliceId}`, { token: adminToken, method: 'PATCH', body: { status: 'banned', bannedReason: '测试封禁' } });
    expect(ban.status).toBe(200);
    expect(ban.json.user.status).toBe('banned');
    // Existing sessions are revoked.
    const afterBan = await http('/api/me', { token: aliceToken });
    expect([401, 403]).toContain(afterBan.status);
    // Login is refused while banned.
    const bannedLogin = await userLogin('alice', 'AlicePass123');
    expect(bannedLogin.status).toBe(403);
    expect(bannedLogin.json.error).toBe('account_banned');
    // Friends cannot send to a banned account.
    const toBanned = await http('/api/chat/messages', { token: bobToken, body: { toId: aliceId, body: 'hello?' } });
    expect(toBanned.status).toBe(400);
    expect(toBanned.json.error).toBe('target_banned');

    const unban = await http(`/api/admin/users/${aliceId}`, { token: adminToken, method: 'PATCH', body: { status: 'active' } });
    expect(unban.status).toBe(200);
    expect(unban.json.user.status).toBe('active');
    const aliceAgain = await userLogin('alice', 'AlicePass123');
    expect(aliceAgain.status).toBe(200);
    aliceToken = aliceAgain.json.token;

    const reset = await http(`/api/admin/users/${aliceId}`, { token: adminToken, method: 'PATCH', body: { password: 'NewAlicePass456' } });
    expect(reset.status).toBe(200);
    expect((await userLogin('alice', 'AlicePass123')).status).toBe(401);
    const relogin = await userLogin('alice', 'NewAlicePass456');
    expect(relogin.status).toBe(200);
    aliceToken = relogin.json.token;
    // Profile edits are persisted.
    const edit = await http(`/api/admin/users/${aliceId}`, { token: adminToken, method: 'PATCH', body: { displayName: 'Alice BA4IIT', callsign: 'bg7xxx' } });
    expect(edit.json.user).toMatchObject({ displayName: 'Alice BA4IIT', callsign: 'BG7XXX' });

    const logs = await http('/api/admin/audit', { token: adminToken });
    expect(logs.status).toBe(200);
    expect(logs.json.logs.some((l: any) => l.action === 'admin.user.create')).toBe(true);
    expect(logs.json.logs.some((l: any) => l.action === 'admin.user.update')).toBe(true);
    expect(logs.text).not.toContain('NewAlicePass456');
  });

  it('changes own password while keeping the current session', async () => {
    const change = await http('/api/me/password', { token: aliceToken, body: { currentPassword: 'NewAlicePass456', newPassword: 'AliceFinalPass789' } });
    expect(change.status).toBe(200);
    expect((await http('/api/me', { token: aliceToken })).status).toBe(200);
    const oldLogin = await userLogin('alice', 'NewAlicePass456');
    expect(oldLogin.status).toBe(401);
    const newLogin = await userLogin('alice', 'AliceFinalPass789');
    expect(newLogin.status).toBe(200);
    aliceToken = newLogin.json.token;
    // Bob's session was not affected.
    expect((await http('/api/me', { token: bobToken })).status).toBe(200);
  });

  it('removes friends and blocks further chat', async () => {
    const del = await http(`/api/friends/${aliceId}`, { token: bobToken, method: 'DELETE' });
    expect(del.status).toBe(200);
    const blocked = await http('/api/chat/messages', { token: bobToken, body: { toId: aliceId, body: 'after unfriend' } });
    expect(blocked.status).toBe(403);
    // Admin can still read the historical conversation.
    const auditMessages = await http(`/api/admin/conversations/${aliceId}/${bobId}/messages`, { token: adminToken });
    expect(auditMessages.json.messages.length).toBe(2);
    // Restore friendship for later tests.
    const req = await http('/api/friends/request', { token: bobToken, body: { userId: aliceId } });
    expect(req.status).toBe(200);
    const incoming = await http('/api/friends', { token: aliceToken });
    expect((await http(`/api/friends/requests/${incoming.json.incoming[0].requestId}/respond`, { token: aliceToken, body: { action: 'accept' } })).status).toBe(200);
  });
});

describe('WebSocket real-time delivery', () => {
  it('delivers chat messages to the recipient in real time', async () => {
    const aliceLogin = await userLogin('alice', 'AliceFinalPass789');
    expect(aliceLogin.status).toBe(200);
    aliceToken = aliceLogin.json.token;
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=${bobToken}`);
    try {
      // Attach the listener before the handshake finishes: the server sends its "hello"
      // frame immediately and it could otherwise arrive before an "open" listener attaches.
      const helloPromise = waitForWsMessage(ws, (m) => m.type === 'hello');
      await waitForOpen(ws);
      const hello = await helloPromise;
      expect(hello.kind).toBe('user');
      expect(hello.id).toBe(bobId);
      const pending = waitForWsMessage(ws, (m) => m.type === 'message' && m.message.body === '实时消息测试');
      const send = await http('/api/chat/messages', { token: aliceToken, body: { toId: bobId, body: '实时消息测试' } });
      expect(send.status).toBe(200);
      const event = await pending;
      expect(event.message.fromId).toBe(aliceId);
      expect(event.message.toId).toBe(bobId);
    } finally {
      ws.close();
    }
    // Unauthenticated websocket is rejected.
    const bad = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=bad`);
    await new Promise<void>((resolve) => {
      bad.once('error', () => resolve());
      bad.once('open', () => resolve());
    });
    bad.terminate();
  });
});

describe('release management, features and settings', () => {
  it('publishes versions, picks the semver-latest and enforces access', async () => {
    const v1 = await http('/api/admin/versions', {
      token: adminToken,
      body: { platform: 'windows', version: '1.0.0', releaseNotes: '首个版本', downloadUrl: 'https://example.com/TingboLog-1.0.0.exe', published: true },
    });
    expect(v1.status).toBe(201);
    expect(v1.json.version.published).toBe(true);
    const v110 = await http('/api/admin/versions', {
      token: adminToken,
      body: { platform: 'windows', version: '1.10.0', releaseNotes: '新功能', downloadUrl: 'https://example.com/TingboLog-1.10.0.exe', published: true },
    });
    expect(v110.status).toBe(201);
    const v19 = await http('/api/admin/versions', {
      token: adminToken,
      body: { platform: 'windows', version: '1.9.0', downloadUrl: 'https://example.com/TingboLog-1.9.0.exe', published: true },
    });
    expect(v19.status).toBe(201);
    const v2 = await http('/api/admin/versions', {
      token: adminToken,
      body: { platform: 'windows', version: '2.0.0', downloadUrl: 'https://example.com/TingboLog-2.0.0.exe', published: false },
    });
    expect(v2.status).toBe(201);
    expect((await http('/api/app/latest?platform=windows')).json.latest.version).toBe('1.10.0');
    expect((await http('/api/app/versions?platform=windows')).json.versions.map((v: any) => v.version)).toEqual(['1.10.0', '1.9.0', '1.0.0']);
    expect((await http('/api/app/latest?platform=android')).json.latest).toBeNull();
    expect((await http('/api/app/latest?platform=nope')).status).toBe(400);
    // Duplicate platform + version.
    expect((await http('/api/admin/versions', { token: adminToken, body: { platform: 'windows', version: '1.0.0', downloadUrl: 'https://example.com/x.exe' } })).status).toBe(409);
    expect((await http('/api/admin/versions', { token: adminToken, body: { platform: 'windows', version: 'not-a-version', downloadUrl: 'https://example.com/x.exe' } })).status).toBe(400);
    expect((await http('/api/admin/versions', { token: adminToken, body: { platform: 'windows', version: '3.0.0', published: true } })).status).toBe(400);
    // Publish the 2.0.0 draft, then latest becomes 2.0.0.
    const pub = await http(`/api/admin/versions/${v2.json.version.id}`, { token: adminToken, method: 'PATCH', body: { published: true } });
    expect(pub.json.version.published).toBe(true);
    expect((await http('/api/app/latest?platform=windows')).json.latest.version).toBe('2.0.0');
    // Unpublish 2.0.0 again.
    await http(`/api/admin/versions/${v2.json.version.id}`, { token: adminToken, method: 'PATCH', body: { published: false } });
    expect((await http('/api/app/latest?platform=windows')).json.latest.version).toBe('1.10.0');
    // Only admins can manage versions.
    expect((await http('/api/admin/versions', { token: aliceToken })).status).toBe(401);
  });

  it('uploads an Android APK file, serves it with the original name, and rejects bad files', async () => {
    const form = new FormData();
    form.append('platform', 'android');
    form.append('version', '1.0.0');
    form.append('published', 'true');
    form.append('releaseNotes', '安卓测试版');
    form.append('file', new Blob([new Uint8Array([1, 2, 3, 4, 5, 6])], { type: 'application/vnd.android.package-archive' }), 'TingboLog-1.0.0.apk');
    const res = await fetch(`${baseUrl}/api/admin/versions`, { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` }, body: form });
    const createdJson = await res.json() as any;
    expect(res.status).toBe(201);
    expect(createdJson.version.fileName).toBe('TingboLog-1.0.0.apk');
    expect(createdJson.version.downloadUrl).toMatch(/\/download\/ver_[0-9a-f]+$/);
    expect(createdJson.version.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(createdJson.version.fileSize).toBe(6);
    const latest = await http('/api/app/latest?platform=android');
    expect(latest.json.latest.version).toBe('1.0.0');
    expect(latest.json.latest.fileName).toBe('TingboLog-1.0.0.apk');
    const download = await fetch(latest.json.latest.downloadUrl);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toContain('TingboLog-1.0.0.apk');
    expect(Array.from(new Uint8Array(await download.arrayBuffer()))).toEqual([1, 2, 3, 4, 5, 6]);

    // Unsupported extensions are rejected.
    const badForm = new FormData();
    badForm.append('platform', 'android');
    badForm.append('version', '1.0.1');
    badForm.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
    const badRes = await fetch(`${baseUrl}/api/admin/versions`, { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` }, body: badForm });
    expect(badRes.status).toBe(400);

    // Deleting removes the version from public APIs.
    const del = await http(`/api/admin/versions/${createdJson.version.id}`, { token: adminToken, method: 'DELETE' });
    expect(del.status).toBe(200);
    expect((await http('/api/app/latest?platform=android')).json.latest).toBeNull();
    const gone = await fetch(latest.json.latest.downloadUrl);
    expect(gone.status).toBe(404);
  });

  it('accepts an iOS IPA release and exposes it through the iOS latest endpoint', async () => {
    const form = new FormData();
    form.append('platform', 'ios');
    form.append('version', '1.0.0');
    form.append('published', 'true');
    form.append('releaseNotes', 'iOS 测试版');
    form.append('file', new Blob([new Uint8Array([7, 8, 9, 10])], { type: 'application/octet-stream' }), 'TingboLog-1.0.0.ipa');
    const res = await fetch(`${baseUrl}/api/admin/versions`, { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` }, body: form });
    const createdJson = await res.json() as any;
    expect(res.status).toBe(201);
    expect(createdJson.version.fileName).toBe('TingboLog-1.0.0.ipa');
    expect(createdJson.version.downloadUrl).toMatch(/\/download\/ver_[0-9a-f]+$/);
    const latest = await http('/api/app/latest?platform=ios');
    expect(latest.status).toBe(200);
    expect(latest.json.latest.version).toBe('1.0.0');
    expect(latest.json.latest.fileName).toBe('TingboLog-1.0.0.ipa');
    const download = await fetch(latest.json.latest.downloadUrl);
    expect(download.status).toBe(200);
    expect(Array.from(new Uint8Array(await download.arrayBuffer()))).toEqual([7, 8, 9, 10]);
    expect((await http(`/api/admin/versions/${createdJson.version.id}`, { token: adminToken, method: 'DELETE' })).status).toBe(200);
    expect((await http('/api/app/latest?platform=ios')).json.latest).toBeNull();
  });

  it('manages feature flags, announcements and maintenance mode', async () => {
    const initial = await http('/api/features', { token: aliceToken });
    expect(initial.status).toBe(200);
    expect(initial.json.features).toMatchObject({ ft8: true, cw: true, sstv: true, chat: true, qsl: true, awards: true, cloudSync: true, adif: true });
    expect(initial.json.maintenance).toBe(false);
    const update = await http('/api/admin/settings', {
      token: adminToken,
      method: 'PUT',
      body: { features: { chat: false, ft8: false, cw: false, sstv: false }, announcement: '今晚 22:00 UTC 进行维护', maintenance: true },
    });
    expect(update.status).toBe(200);
    expect(update.json.features.chat).toBe(false);
    expect(update.json.maintenance).toBe(true);
    expect((await http('/api/features', { token: aliceToken })).json.announcement).toContain('维护');
    const blocked = await userLogin('alice', 'AliceFinalPass789');
    expect(blocked.status).toBe(503);
    expect(blocked.json.error).toBe('maintenance');
    // Admin can still use the panel and disable maintenance.
    expect((await http('/api/admin/overview', { token: adminToken })).status).toBe(200);
    const restore = await http('/api/admin/settings', {
      token: adminToken,
      method: 'PUT',
      body: { features: { chat: true, ft8: true, cw: true, sstv: true }, announcement: '', maintenance: false },
    });
    expect(restore.json.maintenance).toBe(false);
    const loginAgain = await userLogin('alice', 'AliceFinalPass789');
    expect(loginAgain.status).toBe(200);
    aliceToken = loginAgain.json.token;
    // Invalid inputs are rejected.
    expect((await http('/api/admin/settings', { token: adminToken, method: 'PUT', body: { features: { chat: 'yes' } } })).status).toBe(400);
  });
});

describe('server-side workspace log storage', () => {
  const now = '2026-12-26T00:00:00.000Z';
  const logbook = { id: 'main', name: '主日志', description: '', createdAt: now, updatedAt: now };
  const data = {
    schemaVersion: 1,
    profile: { callsign: 'BA4IIT', grid: 'PM95' },
    logbooks: [logbook],
    qsos: [{ id: 'q1', logbookId: 'main', call: 'W1AW', qsoDate: '2026-12-26', timeOn: '120000', band: '20m', mode: 'FT8', rstSent: '59', rstRcvd: '59', confirmations: {}, extra: {}, createdAt: now, updatedAt: now }],
    awardApplications: { dxcc: ['a'] },
    cloud: { kind: 'cloudlog', baseUrl: 'https://log.example', apiKey: 'must-not-be-stored', stationProfileId: '1' },
    cloudSync: { q1: { status: 'synced', updatedAt: now } },
    preferences: { theme: 'dark' },
    updatedAt: now,
  };

  it('requires login and starts empty', async () => {
    expect((await http('/api/workspace')).status).toBe(401);
    expect((await http('/api/workspace', { token: adminToken })).status).toBe(401);
    const empty = await http('/api/workspace', { token: aliceToken });
    expect(empty.status).toBe(200);
    expect(empty.json.workspace).toBeNull();
  });

  it('stores QSOs on the server, strips local secrets and keeps users isolated', async () => {
    const saved = await http('/api/workspace', { token: aliceToken, method: 'PUT', body: { data, baseRevision: null } });
    expect(saved.status).toBe(200);
    expect(saved.json.workspace).toMatchObject({ revision: 1, qsoCount: 1 });
    expect(saved.json.workspace.data.qsos).toHaveLength(1);
    expect(saved.json.workspace.data.cloud).toBeUndefined();
    expect(saved.text).not.toContain('must-not-be-stored');
    expect(saved.json.workspace.data.cloudSync.q1.status).toBe('synced');

    const row = created.ctx.db.prepare('SELECT data_json FROM user_workspaces WHERE user_id = ?').get(aliceId) as any;
    expect(row.data_json).not.toContain('must-not-be-stored');

    const fetched = await http('/api/workspace', { token: aliceToken });
    expect(fetched.status).toBe(200);
    expect(fetched.json.workspace.revision).toBe(1);
    expect(fetched.json.workspace.data.qsos[0].call).toBe('W1AW');

    // Another account has its own empty workspace.
    const other = await http('/api/workspace', { token: bobToken });
    expect(other.status).toBe(200);
    expect(other.json.workspace).toBeNull();
    const bobData = { ...data, qsos: [{ ...data.qsos[0], id: 'bob-q1', call: 'BG2BOB' }], cloudSync: {} };
    const bobSave = await http('/api/workspace', { token: bobToken, method: 'PUT', body: { data: bobData, baseRevision: null } });
    expect(bobSave.status).toBe(200);
    const aliceStill = await http('/api/workspace', { token: aliceToken });
    expect(aliceStill.json.workspace.data.qsos[0].call).toBe('W1AW');
  });

  it('enforces optimistic revisions and validates payloads', async () => {
    const conflict = await http('/api/workspace', {
      token: aliceToken,
      method: 'PUT',
      body: { data: { ...data, updatedAt: '2026-12-26T01:00:00.000Z' }, baseRevision: 0 },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error).toBe('workspace_conflict');

    const updatedData = { ...data, qsos: [{ ...data.qsos[0], call: 'BG2UPDATED' }], updatedAt: '2026-12-26T02:00:00.000Z' };
    const updated = await http('/api/workspace', { token: aliceToken, method: 'PUT', body: { data: updatedData, baseRevision: 1 } });
    expect(updated.status).toBe(200);
    expect(updated.json.workspace.revision).toBe(2);
    expect(updated.json.workspace.data.qsos[0].call).toBe('BG2UPDATED');
    expect(updated.json.workspace.updatedAt).toBe('2026-12-26T02:00:00.000Z');

    const invalid = await http('/api/workspace', {
      token: aliceToken,
      method: 'PUT',
      body: { data: { ...data, qsos: 'not-an-array' }, baseRevision: 2 },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.json.error).toBe('invalid_workspace');
  });
});

describe('platform integration configs by API', () => {
  it('stores secrets encrypted, masks them, preserves blank secrets and validates input', async () => {
    const save = await http('/api/integrations/lotw', {
      token: aliceToken,
      method: 'PUT',
      body: { username: 'alice-lotw', password: 'super-secret-password', callsign: 'ba4iit' },
    });
    expect(save.status).toBe(200);
    expect(save.json.integration).toMatchObject({ provider: 'lotw', configured: true, status: 'configured' });
    expect(save.json.integration.has.password).toBe(true);
    expect(save.text).not.toContain('super-secret-password');
    const list = await http('/api/integrations', { token: aliceToken });
    expect(list.status).toBe(200);
    expect(list.text).not.toContain('super-secret-password');
    expect(list.json.integrations.map((i: any) => i.provider).sort()).toEqual(['cloud', 'clublog', 'eqsl', 'lotw', 'qrz']);

    // Verify at-rest encryption and merge semantics directly.
    const row = created.ctx.db.prepare("SELECT config_enc FROM integrations WHERE user_id = ? AND provider = 'lotw'").get(aliceId) as any;
    expect(row.config_enc).not.toContain('super-secret-password');
    expect(row.config_enc.startsWith('v1:')).toBe(true);
    const decrypted = decryptJson<any>(row.config_enc, created.ctx.secretKey, `integration:${aliceId}:lotw`);
    expect(decrypted.password).toBe('super-secret-password');

    const edit = await http('/api/integrations/lotw', {
      token: aliceToken,
      method: 'PUT',
      body: { username: 'alice-lotw-2', password: '', callsign: 'BA4IIT' },
    });
    expect(edit.status).toBe(200);
    expect(edit.json.integration.fields.username).toBe('alice-lotw-2');
    expect(edit.json.integration.has.password).toBe(true);
    const row2 = created.ctx.db.prepare("SELECT config_enc FROM integrations WHERE user_id = ? AND provider = 'lotw'").get(aliceId) as any;
    expect(decryptJson<any>(row2.config_enc, created.ctx.secretKey, `integration:${aliceId}:lotw`)).toMatchObject({ username: 'alice-lotw-2', password: 'super-secret-password' });
    // Another user's AAD cannot decrypt this row.
    expect(() => decryptJson<any>(row2.config_enc, created.ctx.secretKey, `integration:${bobId}:lotw`)).toThrow();

    expect((await http('/api/integrations/qrz', { token: aliceToken, method: 'PUT', body: { apiKey: 'k', callsign: 'BA4IIT' } })).status).toBe(200);
    const badClub = await http('/api/integrations/clublog', { token: aliceToken, method: 'PUT', body: { callsign: 'BA4IIT', apiToken: 'not-cl' } });
    expect(badClub.status).toBe(400);
    expect(badClub.json.message).toContain('cl_');
    const badCloud = await http('/api/integrations/cloud', { token: aliceToken, method: 'PUT', body: { kind: 'wavelog', baseUrl: 'ftp://bad', apiKey: 'k', stationProfileId: '1' } });
    expect(badCloud.status).toBe(400);
    const goodCloud = await http('/api/integrations/cloud', { token: aliceToken, method: 'PUT', body: { kind: 'cloudlog', baseUrl: 'https://log.example.com', apiKey: 'cloud-key', stationProfileId: '2' } });
    expect(goodCloud.status).toBe(200);
    expect(goodCloud.text).not.toContain('cloud-key');
    expect((await http('/api/integrations/nope', { token: aliceToken, method: 'PUT', body: {} })).status).toBe(404);
    // Missing configuration cannot be tested/uploaded.
    expect((await http('/api/integrations/eqsl/test', { token: aliceToken, method: 'POST' })).status).toBe(404);
    // Delete removes config.
    expect((await http('/api/integrations/qrz', { token: aliceToken, method: 'DELETE' })).json.integration.configured).toBe(false);
    // Logs do not contain secrets.
    const logs = await http('/api/admin/audit', { token: adminToken });
    expect(logs.text).not.toContain('super-secret-password');
    expect(logs.text).not.toContain('cloud-key');
  });
});

describe('account roles and built-in super admin', () => {
  let deputyId = '';
  let deputyToken = '';
  let deputyUserToken = '';
  let relayId = '';
  let relayToken = '';
  let memberId = '';
  let charlieId = '';
  let charlieToken = '';
  let sessionId = '';
  let entryOneId = 0;

  it('keeps exactly one built-in super admin and supports normal admin console login', async () => {
    const adminCount = (created.ctx.db.prepare('SELECT COUNT(*) AS n FROM admins').get() as any).n;
    expect(adminCount).toBe(1);
    expect(created.ctx.db.prepare('SELECT 1 AS ok FROM admins WHERE id = 1').get()).toBeTruthy();

    const deputy = await http('/api/admin/users', {
      token: adminToken,
      body: { username: 'deputya', password: 'DeputyPass123', displayName: 'Deputy A', role: 'admin' },
    });
    expect(deputy.status).toBe(201);
    expect(deputy.json.user.role).toBe('admin');
    deputyId = deputy.json.user.id;

    const deputyLogin = await adminLogin('deputya', 'DeputyPass123');
    expect(deputyLogin.status).toBe(200);
    expect(deputyLogin.json.admin.role).toBe('admin');
    deputyToken = deputyLogin.json.token;
    const me = await http('/api/admin/me', { token: deputyToken });
    expect(me.json.admin).toMatchObject({ username: 'deputya', role: 'admin' });

    const deputyUserLogin = await userLogin('deputya', 'DeputyPass123');
    expect(deputyUserLogin.status).toBe(200);
    expect(deputyUserLogin.json.user.role).toBe('admin');
    deputyUserToken = deputyUserLogin.json.token;

    expect((await http('/api/admin/users', { token: deputyToken })).status).toBe(200);
    expect((await http('/api/admin/overview', { token: deputyToken })).status).toBe(403);
    expect((await http('/api/admin/versions', { token: deputyToken })).status).toBe(403);
    expect((await http('/api/admin/conversations', { token: deputyToken })).status).toBe(403);
    expect((await http('/api/admin/settings', { token: deputyToken })).status).toBe(403);
    expect((await http('/api/admin/audit', { token: deputyToken })).status).toBe(403);

    const forbiddenAdmin = await http('/api/admin/users', {
      token: deputyToken,
      body: { username: 'forbiddenadmin', password: 'ForbiddenPass123', role: 'admin' },
    });
    expect(forbiddenAdmin.status).toBe(403);
    const forbiddenPromote = await http(`/api/admin/users/${deputyId}`, {
      token: deputyToken, method: 'PATCH', body: { displayName: 'Nope' },
    });
    expect(forbiddenPromote.status).toBe(403);
  });

  it('assigns relay and member tags and gates roll call access', async () => {
    const relay = await http('/api/admin/users', {
      token: adminToken,
      body: { username: 'relayone', password: 'RelayPass123', displayName: 'Relay One', callsign: 'BG4NET', role: 'relay' },
    });
    expect(relay.status).toBe(201);
    expect(relay.json.user.role).toBe('relay');
    relayId = relay.json.user.id;
    const relayLogin = await userLogin('relayone', 'RelayPass123');
    expect(relayLogin.status).toBe(200);
    expect(relayLogin.json.user.role).toBe('relay');
    relayToken = relayLogin.json.token;

    const member = await http('/api/admin/users', {
      token: deputyToken,
      body: { username: 'membertwo', password: 'MemberPass123', displayName: 'Member Two', role: 'member' },
    });
    expect(member.status).toBe(201);
    expect(member.json.user.role).toBe('member');
    memberId = member.json.user.id;

    const charlie = await http('/api/admin/users', {
      token: deputyToken,
      body: { username: 'charlie', password: 'CharliePass123', displayName: 'Charlie', role: 'member' },
    });
    expect(charlie.status).toBe(201);
    charlieId = charlie.json.user.id;
    const charlieLogin = await userLogin('charlie', 'CharliePass123');
    charlieToken = charlieLogin.json.token;

    const byRole = await http('/api/admin/users?role=relay', { token: deputyToken });
    expect(byRole.status).toBe(200);
    expect(byRole.json.users.every((u: any) => u.role === 'relay')).toBe(true);
    expect(byRole.json.users.some((u: any) => u.id === relayId)).toBe(true);

    const relayToMember = await http(`/api/admin/users/${relayId}`, { token: deputyToken, method: 'PATCH', body: { note: 'checked' } });
    expect(relayToMember.status).toBe(200);
    expect(relayToMember.json.user.role).toBe('relay');
  });

  it('lets relay accounts create a net session, add/edit entries, and exposes it to admins', async () => {
    const forbidden = await http('/api/net-sessions', {
      token: deputyUserToken,
      body: { relayCallsign: 'BG4NET', controlOps: ['BA4IIT'], relayParams: '439.000', startTime: new Date().toISOString() },
    });
    expect(forbidden.status).toBe(403);

    const create = await http('/api/net-sessions', {
      token: relayToken,
      body: {
        relayCallsign: 'bg4net',
        controlOps: ['ba4iit', 'bg4abc'],
        relayParams: '下行439.100 / 上行434.100 / 88.5Hz',
        startTime: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    expect(create.status).toBe(201);
    expect(create.json.session).toMatchObject({ relayCallsign: 'BG4NET', controlOps: ['BA4IIT', 'BG4ABC'], status: 'active' });
    sessionId = create.json.session.id;

    const entry1 = await http(`/api/net-sessions/${sessionId}/entries`, {
      token: relayToken,
      body: { callsign: 'bg1abc', qth: '北京', signalReport: '59', equipment: 'FT-818', antenna: 'GP', power: '5W' },
    });
    expect(entry1.status).toBe(201);
    expect(entry1.json.entry.callsign).toBe('BG1ABC');
    expect(entry1.json.entry.loggedAt).toBeTruthy();
    entryOneId = entry1.json.entry.id;
    const entry2 = await http(`/api/net-sessions/${sessionId}/entries`, { token: relayToken, body: { callsign: 'bg2xyz', qth: '天津' } });
    expect(entry2.status).toBe(201);

    const adminList = await http('/api/admin/net-sessions?status=active', { token: deputyToken });
    expect(adminList.status).toBe(200);
    expect(adminList.json.sessions.some((s: any) => s.id === sessionId && s.entryCount === 2)).toBe(true);
    const adminDetail = await http(`/api/admin/net-sessions/${sessionId}`, { token: deputyToken });
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.json.session.entries).toHaveLength(2);
    expect(adminDetail.json.session.owner.role).toBe('relay');
    expect((await http(`/api/admin/net-sessions/${sessionId}`, { token: aliceToken })).status).toBe(401);

    const edit = await http(`/api/net-sessions/${sessionId}/entries/${entryOneId}`, {
      token: relayToken, method: 'PATCH', body: { signalReport: '57', power: '10W' },
    });
    expect(edit.status).toBe(200);
    expect(edit.json.entry.signalReport).toBe('57');
    expect(edit.json.entry.loggedAt).toBe(entry1.json.entry.loggedAt);

    const complete = await http(`/api/net-sessions/${sessionId}/complete`, { token: relayToken, body: {} });
    expect(complete.status).toBe(200);
    expect(complete.json.session.status).toBe('completed');
    expect(complete.json.session.endTime).toBeTruthy();
    expect((await http(`/api/net-sessions/${sessionId}/entries`, { token: relayToken, body: { callsign: 'BG3LATE' } })).status).toBe(409);
    const editAfterComplete = await http(`/api/net-sessions/${sessionId}/entries/${entryOneId}`, { token: relayToken, method: 'PATCH', body: { qth: '北京市' } });
    expect(editAfterComplete.status).toBe(200);
  });

  it('supports broadcast and targeted system messages with read tracking', async () => {
    const all = await http('/api/admin/system-messages', {
      token: deputyToken,
      body: { title: '全体通知', body: '全体成员请查看新的功能说明', target: 'all' },
    });
    expect(all.status).toBe(201);
    expect(all.json.message.recipientCount).toBeGreaterThanOrEqual(4);

    const aliceBox = await http('/api/system-messages', { token: aliceToken });
    expect(aliceBox.status).toBe(200);
    expect(aliceBox.json.messages.some((m: any) => m.title === '全体通知')).toBe(true);
    expect(aliceBox.json.unread).toBeGreaterThanOrEqual(1);
    const broadcastId = aliceBox.json.messages.find((m: any) => m.title === '全体通知').id;
    expect((await http(`/api/system-messages/${broadcastId}/read`, { token: aliceToken, body: {} })).status).toBe(200);
    const aliceBoxAfter = await http('/api/system-messages', { token: aliceToken });
    expect(aliceBoxAfter.json.messages.find((m: any) => m.id === broadcastId).readAt).toBeTruthy();

    const specific = await http('/api/admin/system-messages', {
      token: deputyToken,
      body: { title: '给 Bob 的通知', body: '请查收', target: 'users', userIds: [bobId] },
    });
    expect(specific.status).toBe(201);
    expect(specific.json.message.recipientCount).toBe(1);
    const bobBox = await http('/api/system-messages', { token: bobToken });
    expect(bobBox.json.messages.some((m: any) => m.title === '给 Bob 的通知')).toBe(true);
    const aliceBox2 = await http('/api/system-messages', { token: aliceToken });
    expect(aliceBox2.json.messages.some((m: any) => m.title === '给 Bob 的通知')).toBe(false);
    expect((await http('/api/system-messages', { token: deputyToken })).status).toBe(401);
    expect((await http('/api/admin/system-messages', { token: deputyToken, body: { target: 'all', body: '' } })).status).toBe(400);
    expect((await http('/api/admin/system-messages', { token: deputyToken, body: { target: 'users', userIds: ['99999999'], body: 'x' } })).status).toBe(400);
    const history = await http('/api/admin/system-messages', { token: deputyToken });
    expect(history.status).toBe(200);
    expect(history.json.messages.some((m: any) => m.title === '全体通知' && m.recipientCount >= 4)).toBe(true);
  });

  it('sends and downloads chat images, files and stickers with participant authorization', async () => {
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZTy8AAAAASUVORK5CYII=', 'base64');
    const imageForm = new FormData();
    imageForm.append('toId', bobId);
    imageForm.append('kind', 'image');
    imageForm.append('clientId', 'image-test-1');
    imageForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'tiny.png');
    const image = await http('/api/chat/messages/attachment', { token: aliceToken, rawBody: imageForm });
    expect(image.status).toBe(201);
    expect(image.json.message.attachment).toMatchObject({ kind: 'image', name: 'tiny.png', mime: 'image/png' });
    const attachmentId = image.json.message.attachment.id;
    const download = await fetch(`${baseUrl}/api/chat/attachments/${attachmentId}`, { headers: { Authorization: `Bearer ${bobToken}` } });
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await download.arrayBuffer()).equals(pngBytes)).toBe(true);
    expect((await fetch(`${baseUrl}/api/chat/attachments/${attachmentId}`, { headers: { Authorization: `Bearer ${charlieToken}` } })).status).toBe(403);

    const fileForm = new FormData();
    fileForm.append('toId', bobId);
    fileForm.append('kind', 'file');
    fileForm.append('file', new Blob(['hello attachment'], { type: 'text/plain' }), 'notes.txt');
    const fileMessage = await http('/api/chat/messages/attachment', { token: aliceToken, rawBody: fileForm });
    expect(fileMessage.status).toBe(201);
    expect(fileMessage.json.message.attachment).toMatchObject({ kind: 'file', name: 'notes.txt' });

    const sticker = await http('/api/chat/messages', { token: aliceToken, body: { toId: bobId, stickerId: '73', clientId: 'sticker-test-1' } });
    expect(sticker.status).toBe(200);
    expect(sticker.json.message.attachment).toMatchObject({ kind: 'sticker', stickerId: '73' });
    expect((await http('/api/chat/messages', { token: aliceToken, body: { toId: bobId, stickerId: 'not-a-sticker' } })).status).toBe(400);

    const notFriendForm = new FormData();
    notFriendForm.append('toId', aliceId);
    notFriendForm.append('kind', 'file');
    notFriendForm.append('file', new Blob(['nope'], { type: 'text/plain' }), 'nope.txt');
    expect((await http('/api/chat/messages/attachment', { token: charlieToken, rawBody: notFriendForm })).status).toBe(403);
  });
});
