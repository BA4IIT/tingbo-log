'use strict';

const {
  app, BrowserWindow, Menu, dialog, ipcMain, shell, session, safeStorage,
} = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const pkg = require('./package.json');
const APP_NAME = '听波日志';
const APP_VERSION = pkg.version || '1.1.0';
const REPO_URL = 'https://github.com/BA4IIT/tingbo-log';
const SENSITIVE_STORAGE_KEY = /^tingbo\.session(?:\.|$)/;

let assetServer = null;
let baseUrl = '';
let allowedOrigin = '';
let mainWindow = null;
let storagePath = '';
let storage = {};
let logPath = '';
let appReady = false;

app.setName('TingboLog');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.platform === 'win32') {
  try { app.setAppUserModelId('com.tingbo.log'); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------
function logLine(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try { process.stdout.write(line); } catch { /* ignore */ }
  if (logPath) {
    try { fs.appendFileSync(logPath, line); } catch { /* ignore */ }
  }
}

function installLogging() {
  logPath = path.join(app.getPath('userData'), 'main.log');
  try { fs.mkdirSync(path.dirname(logPath), { recursive: true }); } catch { /* ignore */ }
  try {
    const stat = fs.statSync(logPath);
    if (stat.size > 2 * 1024 * 1024) {
      // Keep the log bounded: preserve the latest ~512 KiB.
      const text = fs.readFileSync(logPath, 'utf8');
      fs.writeFileSync(logPath, text.slice(-512 * 1024), 'utf8');
    }
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Local renderer asset server (http://127.0.0.1:<random>)
// Using a localhost HTTP origin gives us Web Workers, a secure context for
// microphone access, and reliable access to both http:// and https:// servers.
// ---------------------------------------------------------------------------
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

function startAssetServer() {
  const root = path.join(__dirname, 'renderer');
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) {
    throw new Error('客户端资源未找到。请先运行 npm run copy:renderer。');
  }
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
          res.end('Method Not Allowed');
          return;
        }
        let pathname;
        try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
        catch { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Bad Request'); return; }
        if (pathname.includes('\0')) { res.writeHead(400); res.end('Bad Request'); return; }
        if (pathname === '/' || pathname === '') pathname = '/index.html';
        let filePath = path.normalize(path.join(root, pathname));
        if (filePath !== root && !filePath.startsWith(root + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        try {
          const stat = fs.statSync(filePath);
          if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
        } catch {
          // SPA fallback for extensionless routes; missing assets stay 404.
          if (!path.extname(pathname)) filePath = indexFile;
          else { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
        }
        let stat;
        try { stat = fs.statSync(filePath); } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
        if (!stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
        const ext = path.extname(filePath).toLowerCase();
        const headers = {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Length': stat.size,
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'X-Frame-Options': 'DENY',
          'Cache-Control': ext === '.html' || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=3600',
          'Content-Security-Policy': [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "media-src 'self' data: blob:",
            "connect-src 'self' http: https: ws: wss:",
            "worker-src 'self' blob:",
            "child-src 'self' blob:",
            "font-src 'self' data:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'none'",
            "frame-ancestors 'none'",
          ].join('; '),
        };
        res.writeHead(200, headers);
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(filePath).pipe(res);
      } catch (err) {
        logLine(`asset server error: ${err && err.stack ? err.stack : err}`);
        try { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Internal Server Error'); } catch { /* ignore */ }
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      if (!port) { reject(new Error('无法启动本地客户端资源服务')); try { server.close(); } catch { /* ignore */ } return; }
      assetServer = server;
      baseUrl = `http://127.0.0.1:${port}/`;
      allowedOrigin = new URL(baseUrl).origin;
      logLine(`renderer served at ${baseUrl}`);
      resolve(baseUrl);
    });
  });
}

// ---------------------------------------------------------------------------
// IPC security helpers
// ---------------------------------------------------------------------------
function isTrustedUrl(url) {
  try { return Boolean(allowedOrigin) && new URL(url).origin === allowedOrigin; }
  catch { return false; }
}

function assertTrustedSender(event) {
  const senderUrl = (event && event.senderFrame && event.senderFrame.url) || (event && event.sender && event.sender.getURL()) || '';
  if (!isTrustedUrl(senderUrl)) {
    throw new Error('不允许的调用来源');
  }
}

// ---------------------------------------------------------------------------
// Desktop key/value storage (atomic JSON file under userData)
// ---------------------------------------------------------------------------
function loadStorage() {
  storagePath = path.join(app.getPath('userData'), 'desktop-storage.json');
  try { fs.mkdirSync(path.dirname(storagePath), { recursive: true }); } catch { /* ignore */ }
  try {
    const parsed = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    storage = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    storage = {};
  }
}

function encryptIfSensitive(key, value) {
  if (SENSITIVE_STORAGE_KEY.test(key) && safeStorage.isEncryptionAvailable()) {
    try { return { __enc: safeStorage.encryptString(value).toString('base64') }; }
    catch (err) { logLine(`safeStorage encrypt failed: ${err && err.message ? err.message : err}`); }
  }
  return value;
}

function decryptIfSensitive(raw) {
  if (raw && typeof raw === 'object' && typeof raw.__enc === 'string') {
    try { return safeStorage.decryptString(Buffer.from(raw.__enc, 'base64')); }
    catch (err) { logLine(`safeStorage decrypt failed: ${err && err.message ? err.message : err}`); return null; }
  }
  return typeof raw === 'string' ? raw : null;
}

function persistStorage() {
  if (!storagePath) return;
  const temp = `${storagePath}.${process.pid}.tmp`;
  const data = JSON.stringify(storage);
  try {
    fs.writeFileSync(temp, data, { encoding: 'utf8', mode: 0o600 });
    try { fs.renameSync(temp, storagePath); }
    catch (err) {
      // Windows can fail to replace a file held by indexers; fall back to direct write.
      try { fs.rmSync(storagePath, { force: true }); } catch { /* ignore */ }
      fs.renameSync(temp, storagePath);
    }
  } catch (err) {
    try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
  try { fs.chmodSync(storagePath, 0o600); } catch { /* Windows: best effort */ }
}

function validStorageKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 500 && !/[\x00-\x1f]/.test(key);
}

function installStorageHandlers() {
  ipcMain.handle('tingbo:storage:get', (event, key) => {
    assertTrustedSender(event);
    if (!validStorageKey(key)) throw new Error('无效的存储键');
    if (!Object.prototype.hasOwnProperty.call(storage, key)) return null;
    return decryptIfSensitive(storage[key]);
  });
  ipcMain.handle('tingbo:storage:set', (event, key, value) => {
    assertTrustedSender(event);
    if (!validStorageKey(key)) throw new Error('无效的存储键');
    if (typeof value !== 'string') throw new Error('无效的存储内容');
    if (value.length > 80 * 1024 * 1024) throw new Error('本地数据过大（上限 80 MB）');
    storage[key] = encryptIfSensitive(key, value);
    persistStorage();
    return true;
  });
  ipcMain.handle('tingbo:storage:remove', (event, key) => {
    assertTrustedSender(event);
    if (!validStorageKey(key)) throw new Error('无效的存储键');
    if (Object.prototype.hasOwnProperty.call(storage, key)) {
      delete storage[key];
      persistStorage();
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// File saving
// ---------------------------------------------------------------------------
function safeFilename(input) {
  let name = path.basename(String(input || 'download.bin')).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim();
  if (!name || name === '.' || name === '..') name = 'download.bin';
  if (name.length > 180) {
    const ext = path.extname(name);
    name = name.slice(0, 180 - ext.length) + ext;
  }
  return name;
}

function filtersForName(name) {
  const ext = path.extname(name).toLowerCase().replace('.', '');
  const map = {
    wav: 'WAV 音频', adi: 'ADIF 日志', adif: 'ADIF 日志', json: 'JSON 备份', csv: 'CSV 表格', png: 'PNG 图片',
    tq8: 'TQSL 签名日志', txt: '文本文件',
  };
  const label = map[ext];
  return label ? [{ name: label, extensions: [ext] }, { name: '所有文件', extensions: ['*'] }] : [{ name: '所有文件', extensions: ['*'] }];
}

function installFileHandlers() {
  ipcMain.handle('tingbo:file:save', async (event, name, data) => {
    assertTrustedSender(event);
    const fileName = safeFilename(name);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存文件',
      defaultPath: path.join(app.getPath('downloads'), fileName),
      filters: filtersForName(fileName),
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    let bytes;
    if (data && typeof data.base64 === 'string') {
      if (data.base64.length > 420 * 1024 * 1024) return { ok: false, message: '文件过大（上限约 300 MB）' };
      bytes = Buffer.from(data.base64, 'base64');
    } else if (data && typeof data.text === 'string') {
      if (data.text.length > 420 * 1024 * 1024) return { ok: false, message: '文件过大（上限约 300 MB）' };
      bytes = Buffer.from(data.text, 'utf8');
    } else {
      throw new Error('没有可保存的数据');
    }
    try {
      fs.writeFileSync(result.filePath, bytes);
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, message: err && err.message ? err.message : '写入文件失败' };
    }
  });

  ipcMain.handle('tingbo:shell:openExternal', async (event, url) => {
    assertTrustedSender(event);
    let parsed;
    try { parsed = new URL(String(url)); } catch { throw new Error('无效的链接'); }
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) throw new Error('不支持的链接类型');
    await shell.openExternal(parsed.toString());
    return true;
  });
}

// ---------------------------------------------------------------------------
// TQSL command line (sign + upload to LoTW)
// ---------------------------------------------------------------------------
function resolveTqslPath(userPath) {
  const exeName = process.platform === 'win32' ? 'tqsl.exe' : 'tqsl';
  if (userPath && String(userPath).trim()) {
    const candidate = path.resolve(String(userPath).trim());
    const base = path.basename(candidate).toLowerCase();
    if (base !== 'tqsl' && base !== 'tqsl.exe') throw new Error('TQSL 路径必须是 tqsl 或 tqsl.exe 可执行文件');
    if (!fs.existsSync(candidate)) throw new Error(`指定的 TQSL 路径不存在：${candidate}`);
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) throw new Error('指定的 TQSL 路径不是可执行文件');
    return candidate;
  }
  const candidates = process.platform === 'win32'
    ? [
      process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'TrustedQSL', exeName) : '',
      process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'TrustedQSL', exeName) : '',
      'C:\\Program Files\\TrustedQSL\\tqsl.exe',
      'C:\\Program Files (x86)\\TrustedQSL\\tqsl.exe',
    ]
    : process.platform === 'darwin'
      ? ['/Applications/TrustedQSL.app/Contents/MacOS/tqsl', '/usr/local/bin/tqsl', '/opt/homebrew/bin/tqsl']
      : ['/usr/bin/tqsl', '/usr/local/bin/tqsl', '/snap/bin/tqsl'];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function runProcess(exe, args, options, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    let settled = false;
    let stdout = '';
    let stderr = '';
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    try {
      child = spawn(exe, args, {
        cwd: options.cwd,
        env: process.env,
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ ok: false, message: err && err.message ? err.message : String(err), code: -1, stdout: '', stderr: '' });
      return;
    }
    const append = (current, chunk) => (current + String(chunk)).slice(-12000);
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (err) => finish({ ok: false, message: err && err.code === 'ENOENT' ? '未找到 TQSL 可执行文件' : (err && err.message ? err.message : String(err)), code: -1, stdout, stderr }));
    child.on('close', (code) => finish({ ok: code === 0, message: '', code: code === null ? -1 : code, stdout, stderr }));
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({ ok: false, message: 'TQSL 执行超时（120 秒）。请检查 TQSL 是否被对话框阻塞。', code: -2, stdout, stderr });
    }, timeoutMs);
  });
}

function installTqslHandler() {
  ipcMain.handle('tingbo:tqsl:upload', async (event, rawArgs) => {
    assertTrustedSender(event);
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    const adif = typeof args.adif === 'string' ? args.adif : '';
    const stationLocation = typeof args.stationLocation === 'string' ? args.stationLocation.trim() : '';
    const password = typeof args.password === 'string' && args.password ? args.password : undefined;
    const tqslPath = typeof args.tqslPath === 'string' ? args.tqslPath.trim() : '';
    if (!adif || adif.length > 20 * 1024 * 1024) return { ok: false, message: '待上传的 ADIF 为空或超过 20 MB 上限' };
    if (!stationLocation || stationLocation.length > 200) return { ok: false, message: '请填写有效的 TQSL Station Location 名称' };
    if (password && password.length > 512) return { ok: false, message: 'TQSL 密码过长' };
    if (tqslPath && tqslPath.length > 500) return { ok: false, message: 'TQSL 路径过长' };

    let exe;
    try { exe = resolveTqslPath(tqslPath); }
    catch (err) { return { ok: false, message: err && err.message ? err.message : 'TQSL 路径无效' }; }
    if (!exe) {
      return { ok: false, message: process.platform === 'win32'
        ? '未找到 TQSL。请先安装 ARRL TrustedQSL（默认 C:\\Program Files\\TrustedQSL\\tqsl.exe），或在“TQSL 可执行文件路径”中填写完整路径。'
        : '未找到 TQSL。请先安装 TrustedQSL 并在上方填写其可执行文件路径。' };
    }

    let tempDir = '';
    try {
      tempDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'tingbo-tqsl-'));
      const inputFile = path.join(tempDir, `tingbo-lotw-${Date.now()}.adi`);
      fs.writeFileSync(inputFile, adif, { encoding: 'utf8', mode: 0o600 });
      const tqslArgs = ['-d', '-a', 'compliant', '-u', '-l', stationLocation];
      if (password) tqslArgs.push('-p', password);
      // TQSL requires batch mode (-x) as the final command-line option.
      tqslArgs.push(inputFile, '-x');
      logLine(`TQSL upload starting (${path.basename(exe)}, location=${stationLocation})`);
      const result = await runProcess(exe, tqslArgs, { cwd: tempDir }, 120000);
      if (result.ok) {
        logLine('TQSL upload process exited with code 0');
        return { ok: true, message: 'TQSL 已完成签名并上传到 LoTW。LoTW 通常需要数分钟处理，请稍后点击“拉取确认”。', exitCode: 0 };
      }
      logLine(`TQSL upload failed: code=${result.code} ${result.message || ''}`);
      const detail = (result.stderr || result.stdout || '').trim().slice(-1200);
      return {
        ok: false,
        exitCode: result.code,
        stderrTail: detail,
        message: result.message || `TQSL 退出码 ${result.code}。请在 TQSL 图形界面中确认已导入呼号证书、已创建 Station Location，并已保存 LoTW 登录信息。`,
      };
    } catch (err) {
      return { ok: false, message: err && err.message ? err.message : 'TQSL 调用失败' };
    } finally {
      if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ } }
    }
  });
}

// ---------------------------------------------------------------------------
// Window / application lifecycle
// ---------------------------------------------------------------------------
function createApplicationMenu() {
  const template = [
    { label: '文件', submenu: [{ label: '退出', role: 'quit' }] },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
        { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', role: 'reload' }, { label: '强制重新加载', role: 'forceReload' },
        { label: '开发者工具', role: 'toggleDevTools' }, { type: 'separator' },
        { label: '实际大小', role: 'resetZoom' }, { label: '放大', role: 'zoomIn' }, { label: '缩小', role: 'zoomOut' },
        { type: 'separator' }, { label: '全屏', role: 'togglefullscreen' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: `关于${APP_NAME}`,
          click: async () => {
            await dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: `关于${APP_NAME}`,
              message: `${APP_NAME} TingboLog v${APP_VERSION}`,
              detail: [
                '业余无线电通联日志、QSL 与奖项追踪，以及 FT8/FT4、CW、SSTV 工具。',
                '',
                '开源许可证：GNU GPL-3.0-or-later',
                `项目主页：${REPO_URL}`,
                '',
                `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
              ].join('\n'),
              buttons: ['确定'],
              noLink: true,
            });
          },
        },
        { label: '项目主页（GitHub）', click: () => { void shell.openExternal(REPO_URL); } },
        { label: '数据与日志目录', click: () => { void shell.openPath(app.getPath('userData')); } },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconPath = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const windowOptions = {
    width: 1380,
    height: 900,
    minWidth: 960,
    minHeight: 680,
    show: false,
    title: `${APP_NAME} · TingboLog`,
    backgroundColor: '#05121a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      backgroundThrottling: false,
      devTools: true,
      spellcheck: false,
      additionalArguments: [`--tingbo-app-version=${encodeURIComponent(APP_VERSION)}`],
    },
  };
  if (fs.existsSync(iconPath)) windowOptions.icon = iconPath;
  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (['http:', 'https:', 'mailto:'].includes(parsed.protocol)) void shell.openExternal(parsed.toString());
    } catch { /* ignore invalid URL */ }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) {
      event.preventDefault();
      try {
        const parsed = new URL(url);
        if (['http:', 'https:', 'mailto:'].includes(parsed.protocol)) void shell.openExternal(parsed.toString());
      } catch { /* ignore */ }
    }
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logLine(`did-fail-load ${errorCode} ${errorDescription} ${validatedURL}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logLine(`render-process-gone: ${JSON.stringify(details)}`);
  });
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) logLine(`renderer console[${level}]: ${message} (${sourceId}:${line})`);
  });

  void mainWindow.loadURL(baseUrl).catch((err) => {
    logLine(`loadURL failed: ${err && err.message ? err.message : err}`);
    dialog.showErrorBox(`${APP_NAME} 启动失败`, `无法加载客户端界面：${err && err.message ? err.message : err}\n\n请查看日志：${logPath}`);
  });
  if (process.env.TINGBO_OPEN_DEVTOOLS === '1') {
    mainWindow.webContents.once('did-finish-load', () => { try { mainWindow.webContents.openDevTools({ mode: 'detach' }); } catch { /* ignore */ } });
  }
}

function installPermissions() {
  const ses = session.defaultSession;
  const isTrusted = (url) => isTrustedUrl(url);
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission !== 'media') { callback(false); return; }
    if (!isTrusted(webContents.getURL())) { callback(false); return; }
    const mediaTypes = details && Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
    callback(!mediaTypes.includes('video'));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (permission !== 'media') return false;
    const origin = requestingOrigin || (webContents ? webContents.getURL() : '');
    return Boolean(origin) && origin.startsWith(allowedOrigin);
  });
}

function bootstrap() {
  installLogging();
  loadStorage();
  installStorageHandlers();
  installFileHandlers();
  installTqslHandler();
  createApplicationMenu();
  return startAssetServer()
    .then(() => {
      installPermissions();
      createWindow();
      appReady = true;
    })
    .catch((err) => {
      logLine(`bootstrap failed: ${err && err.stack ? err.stack : err}`);
      dialog.showErrorBox(`${APP_NAME} 启动失败`, `${err && err.message ? err.message : err}\n\n请查看日志：${logPath}`);
      app.quit();
    });
}

// ---------------------------------------------------------------------------
// Single-instance + app events
// ---------------------------------------------------------------------------
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(bootstrap).catch((err) => {
    logLine(`whenReady failed: ${err && err.stack ? err.stack : err}`);
    dialog.showErrorBox(`${APP_NAME} 启动失败`, String(err && err.message ? err.message : err));
    app.quit();
  });

  app.on('activate', () => {
    if (appReady && BrowserWindow.getAllWindows().length === 0 && baseUrl) createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    try { if (assetServer) assetServer.close(); } catch { /* ignore */ }
  });

  process.on('uncaughtException', (err) => {
    logLine(`uncaughtException: ${err && err.stack ? err.stack : err}`);
  });
  process.on('unhandledRejection', (reason) => {
    logLine(`unhandledRejection: ${reason && reason.stack ? reason.stack : String(reason)}`);
  });
}
