# 在阿里云 + 宝塔面板部署听波日志服务端

本文以 **Alibaba Cloud ECS（Linux，Ubuntu 22.04/24.04 或 Alibaba Cloud Linux 3）+ 宝塔面板** 为例，部署听波日志的服务端、管理后台、网页版客户端与 WebSocket 聊天。服务端对宿主机的要求只有 **Node.js ≥ 22.13**（推荐 Node 24 LTS），不需要额外数据库服务：数据存储使用 Node.js 内置的 `node:sqlite`。

> 听波日志服务端包含「注册申请审核与账户管理 + 安全管理 + 管理后台 + 聊天与论坛 + ADIF/QSL 平台代理 + 台网展示与通联证书 + 版本发布」，因此必须部署在可被客户端访问的 HTTPS 域名下。Android 与 iOS 端已在 WebView 中允许 HTTP，但**正式使用强烈建议开启 HTTPS**（宝塔面板可一键申请 Let's Encrypt 免费证书）。

---

## 1. 准备

1. 一台阿里云 ECS，至少 1 核 2 GB 内存、20 GB 系统盘。
   - 构建时 Vite/TypeScript 与 Electron 不相关，但 `npm ci` 会占用较多内存和磁盘；建议 2 GB 内存 + 2 GB Swap。
   - 如果只部署服务端，推荐 **2 核 4 GB**。
2. 已安装宝塔面板（免费版即可）。
3. 一个已解析到 ECS 公网 IP 的域名，例如 `log.example.com`。
   - 中国内地地域的 ECS 绑定域名对外提供网站服务，需要完成 ICP 备案；请按阿里云要求办理。香港及海外地域通常不需要备案。
4. 云服务器安全组与宝塔防火墙只放行 **80 / 443**（SSH 22 按需限制来源）。**不要把 8787 端口直接暴露公网**。
5. 在宝塔「软件商店」安装 **Node.js 版本管理器**，安装 **Node 24 LTS**（至少 22.13）。
6. 在宝塔「软件商店」安装 **Nginx**（推荐 1.24 或更高）。PM2 可选（也可以用 systemd）。

---

## 2. 上传代码与构建

推荐用 Git：

```bash
cd /www/wwwroot
git clone https://github.com/BA4IIT/tingbo-log.git
cd tingbo-log
# 服务端不需要 Electron / Android 的二进制，跳过 Electron 下载可节省 ~100 MB
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
npm ci
npm run build
```

如果网络无法访问 GitHub，可在本地构建后打包上传，或使用你自己镜像的仓库地址。

> `npm ci` 会安装全部 workspace 依赖并执行构建所需的工具链。**构建时不要设置 `NODE_ENV=production`，也不要加 `--omit=dev`**，否则 Vite/TypeScript 等构建依赖会被跳过。`npm ci` 只安装依赖，不会启动桌面/移动端构建或下载 Android SDK。
>
> 服务端生产运行只依赖 `express`、`multer`、`ws` 与 `@tingbo/core`。构建完成后可执行 `npm prune --omit=dev` 减少体积；但再次升级重新构建前需要重新 `npm ci`。如果 npm 11 拦截了安装脚本，请按其提示执行 `npm install-scripts approve`（通常需要放行 esbuild；Electron 下载已在前面跳过）。

构建产物包括：

- 服务端：`apps/server/dist/`
- 管理后台：`apps/admin/dist/`
- 网页/桌面/Android/iOS 共用客户端：`apps/client/dist/`
- 核心库：`packages/core/dist/`

如只需重新构建某一部分：

```bash
npm run build:core
npm run build:server
npm run build:admin
npm run build:client
```

---

## 3. 数据目录与环境变量

> **重要**：数据目录不要放在会随代码更新被删除的位置。推荐：
>
> ```bash
> mkdir -p /www/wwwroot/tingbo-data
> chown -R www:www /www/wwwroot/tingbo-data   # 若服务以 www 用户运行
> chmod 700 /www/wwwroot/tingbo-data
> ```

创建环境变量文件，例如 `/www/wwwroot/tingbo.env`：

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=8787
TB_DATA_DIR=/www/wwwroot/tingbo-data
TB_PUBLIC_URL=https://log.example.com

# 反向代理（Nginx）下保持 1；直接用端口访问时可设为 0 以减少伪造 X-Forwarded-* 的影响
TB_TRUST_PROXY=1

# 版本发布包上传上限（字节），默认 500 MiB
TB_MAX_UPLOAD_BYTES=524288000

# 可选：首次初始化时指定管理后台初始账户。不设置则自动生成随机账户与密码。
# TB_ADMIN_USER=tbadmin_xxx
# TB_ADMIN_PASSWORD=请使用高强度随机密码

# 可选：VPN / 代理 IP 情报。默认启用 proxycheck.io（HTTPS）；设为 0 可关闭外部查询。
# TB_IP_INTEL=1
# 可选：IP 情报接口基地址。默认 https://proxycheck.io/v2，也可指向 ip-api.com 兼容的自建接口。
# TB_IP_INTEL_URL=https://proxycheck.io/v2
# 可选：proxycheck.io API Key（免费接口有额度限制，建议生产环境配置）。
# TB_PROXYCHECK_KEY=your_proxycheck_key
# 可选：IP 情报请求超时（毫秒），默认 2500。
# TB_IP_INTEL_TIMEOUT_MS=2500
```

环境变量说明：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `NODE_ENV` | 未设置 | 生产环境请设为 `production` |
| `HOST` | `127.0.0.1` | 监听地址。用 Nginx 反向代理时保留 `127.0.0.1`；直接对外时设 `0.0.0.0`（不推荐） |
| `PORT` | `8787` | 服务端端口 |
| `TB_DATA_DIR` | `apps/server/data` | SQLite、上传文件、密钥、初始管理员凭据文件所在目录 |
| `TB_DB_PATH` | `<data>/tingbo.sqlite` | SQLite 数据库路径（通常无需单独设置） |
| `TB_UPLOAD_DIR` | `<data>/uploads` | 版本发布包与聊天附件目录（聊天附件在 `uploads/chat/`，单文件上限 20 MB） |
| `TB_PUBLIC_URL` | 自动 | 对外访问地址，用于客户端下载链接与初始管理员文件中的后台地址，例如 `https://log.example.com` |
| `TB_TRUST_PROXY` | `1` | 是否信任反向代理的 `X-Forwarded-*`；设为 `0` 关闭 |
| `TB_MAX_UPLOAD_BYTES` | `524288000` | 上传版本包的最大字节数 |
| `TB_IP_INTEL` | `1` | 是否查询外部 IP 情报以识别 VPN/代理/托管；设为 `0` 关闭（仍记录 IP 变化与机器人行为） |
| `TB_IP_INTEL_URL` | `https://proxycheck.io/v2` | IP 情报接口基地址；默认调用 `proxycheck.io`，也可指向兼容 ip-api.com 字段的自建接口 |
| `TB_PROXYCHECK_KEY` | 空 | 可选 proxycheck.io API Key；免费接口有额度限制，生产建议配置 |
| `TB_IP_INTEL_TIMEOUT_MS` | `2500` | IP 情报请求超时（毫秒） |
| `TB_ADMIN_USER` | 自动生成 | **仅首次初始化**时生效的管理后台用户名 |
| `TB_ADMIN_PASSWORD` | 自动生成 | **仅首次初始化**时生效的管理后台初始密码 |

> `TB_PUBLIC_URL` 必须与实际访问协议和端口一致：例如仅通过 `http://服务器IP:8080` 提供页面时，应写 `http://服务器IP:8080`，不要写 `https://`，否则版本下载链接等会生成错误地址。需要 HTTPS 时请先在 Nginx 配置证书，再把这里改为 HTTPS。
>
> 升级代码后如果文件权限被压缩包覆盖（例如服务以 `www` 运行但出现 `Cannot read package config ... permission denied`），执行 `chmod -R a+rX /www/wwwroot/tingbo-log`，再重启服务。

`.env` 文件不会被服务端自动读取；请通过 PM2 的 `--node-args="--env-file=..."`、systemd `EnvironmentFile=`，或在 shell 中导出变量后启动。下文给出两种启动方式。

---

## 4. 启动服务端

### 方式 A：PM2（宝塔 Node 项目管理常用）

安装 PM2（用宝塔 Node 管理器或 `npm i -g pm2`），然后：

```bash
cd /www/wwwroot/tingbo-log
pm2 start apps/server/dist/index.js \
  --name tingbo-log \
  --node-args="--env-file=/www/wwwroot/tingbo.env"
pm2 save
pm2 startup
```

`pm2 startup` 会输出一条需要以 root 执行的命令，按提示执行即可开机自启。

查看日志（首次启动会打印随机管理后台账户与密码）：

```bash
pm2 logs tingbo-log --lines 100
pm2 status
```

### 方式 B：systemd

创建 `/etc/systemd/system/tingbo-log.service`（按实际 Node 路径修改）：

```ini
[Unit]
Description=TingboLog server
After=network.target

[Service]
Type=simple
User=www
Group=www
WorkingDirectory=/www/wwwroot/tingbo-log
EnvironmentFile=/www/wwwroot/tingbo.env
ExecStart=/www/server/nodejs/v24/bin/node apps/server/dist/index.js
Restart=on-failure
RestartSec=3
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now tingbo-log
systemctl status tingbo-log
journalctl -u tingbo-log -n 100 --no-pager
```

### 首次启动

首次启动（数据库中没有管理员）时，服务端会：

1. 创建一个**随机用户名与随机密码**的管理员；
2. 在控制台打印；
3. 同时写入 `<TB_DATA_DIR>/INITIAL_ADMIN.txt`（权限 `0600`）。

请立即：

```bash
cat /www/wwwroot/tingbo-data/INITIAL_ADMIN.txt
```

登录 `https://log.example.com/admin/`，在后台 **系统设置** 中修改管理员密码，之后**删除该文件**：

```bash
shred -u /www/wwwroot/tingbo-data/INITIAL_ADMIN.txt 2>/dev/null || rm -f /www/wwwroot/tingbo-data/INITIAL_ADMIN.txt
```

如果忘记管理员密码，可在服务器上重新生成（会让所有管理员会话失效）：

```bash
cd /www/wwwroot/tingbo-log
node --env-file=/www/wwwroot/tingbo.env apps/server/dist/cli/reset-admin.js
```

> 管理后台登录需要图形验证码（SVG），验证码不区分大小写，5 分钟内有效。登录失败次数过多会触发 15 分钟限流。

在管理后台完成：

- **账户管理**：新增账户，系统会生成唯一 8 位账户 ID 与随机密码，并弹窗展示一次；请安全转交用户。可为账户设置**普通成员 / 中继台专用账户 / 普通管理员**标签；**超级管理员**是唯一的内置后台账户，不能由用户账户获得。
- **普通管理员**：将用户标签设为“普通管理员”后，该用户可用自己的登录名与密码登录 `/admin/`。普通管理员可管理普通成员与中继台专用账户、查看台网点名、发送系统消息；不能管理管理员账户，也不能进入概览、版本发布、功能开关、聊天审计、系统设置等超级管理员页面。普通管理员自己的密码可在客户端“设置”中修改。
- **台网点名**：查看进行中/已完成的点名场次、中继参数、主控台与逐条登记明细，页面每 5 秒自动刷新。
- **系统消息**：向全体正常成员或指定成员发送通知，并查看接收人数、已读人数。
- **功能管理**：按需关闭/开启聊天、数字模式、QSL、奖项、云同步、ADIF 等功能；也可以发布公告、开启维护模式（维护模式阻止新的用户登录，但不影响管理员）。
- **版本发布**：发布 Android APK / iOS IPA / Windows 安装包 / 其他平台版本，填写版本号、更新说明、下载地址（也可上传文件）。客户端会自动读取 `/api/app/latest` 并提示更新；iOS 推荐填写 App Store / TestFlight 链接。
- **聊天审计**（仅超级管理员）：查看好友之间的聊天记录与附件元数据。
- **操作日志**：查看管理员敏感操作记录。

健康检查：

```bash
curl http://127.0.0.1:8787/api/health
```

---

## 5. 宝塔 Nginx 反向代理 + HTTPS

在宝塔中新建网站（纯静态站点即可），域名填 `log.example.com`，然后进入该网站的 **配置文件**，将 `location /` 相关的 PHP/默认配置替换为下面的反向代理配置（端口与上面的 `PORT` 一致）：

```nginx
# 允许上传较大的 Android APK / iOS IPA / 桌面安装包（与 TB_MAX_UPLOAD_BYTES 匹配）
client_max_body_size 512m;

# WebSocket：好友聊天与实时通知
location ^~ /ws {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    # 客户端 WebSocket 用 ?token= 传递登录令牌，关闭该路径访问日志避免令牌写入日志
    access_log off;
}

location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
    # 大版本包上传时避免代理先把请求体落盘/缓冲；不设置也可
    proxy_request_buffering off;
}
```

**重要**：宝塔新建纯静态站点时通常会生成 `location ~ .*\.(js|css|png|jpg...)$` 之类的本地静态缓存规则，以及 `root` / PHP 配置。这些规则会抢在 `location /` 前匹配 `/app/assets/...` 并把请求交给本地文件，导致页面 404 或仍显示旧文件。请**删除这些静态缓存、PHP 与默认根目录规则**（保留 `#SSL-START` 到 `#SSL-END`、`/.well-known` 证书验证等面板自动生成的片段），只留下上面的 `/ws` 与 `/` 代理规则。然后保存并重载 Nginx。

### SSL

1. 宝塔网站→SSL→Let's Encrypt，申请免费证书，选择域名并开启「强制 HTTPS」。
2. 确认 `TB_PUBLIC_URL` 已改为 `https://log.example.com`，然后重启服务端。
3. 用浏览器打开 `https://log.example.com/admin/` 与 `https://log.example.com/app/` 测试。
4. WebSocket 测试：登录客户端后，打开浏览器开发者工具 Network → WS，确认 `wss://log.example.com/ws` 连接成功。宝塔的「防跨站攻击/防火墙」可能干扰 WebSocket；如连接失败请检查 Nginx 是否包含上面的 Upgrade/Connection 配置与超时设置。
5. 客户端（Android/iOS/桌面）服务器地址填写 `https://log.example.com`，**不要**填 `:8787`（8787 仅监听本机/内网）。

### 验证清单

- [ ] `curl https://log.example.com/api/health` 返回 `{"ok":true...}`
- [ ] `https://log.example.com/admin/` 能打开管理后台并登录
- [ ] `https://log.example.com/app/` 能打开网页版并登录
- [ ] 客户端能拉取图形验证码、登录、发起 WebSocket 连接
- [ ] 版本发布上传一个文件，公开首页 `/` 能显示下载卡片
- [ ] 重启服务后数据仍在（`TB_DATA_DIR` 正确）
- [ ] 只开放 80/443，8787 未暴露公网

---

## 6. 备份、升级与排错

### 备份

需要备份的只有 `TB_DATA_DIR`：

- `tingbo.sqlite`（及运行时的 `-wal` / `-shm` 文件；其中 `user_workspaces` 表保存登录用户的服务器日志，新增了台网点名、系统消息、聊天附件等表）
- `uploads/`（版本发布包 `releases/`、聊天附件 `chat/`、证书模板 `cert-templates/`；聊天文件单件上限 20 MB，证书模板单件上限 8 MB）
- 建议将 `tingbo.env` 也纳入安全备份（含初始管理员信息时尤其注意）

**最稳妥**的做法是短暂停止服务后复制整个数据目录：

```bash
systemctl stop tingbo-log
tar czf /www/backup/tingbo-$(date +%F-%H%M).tar.gz -C /www/wwwroot tingbo-data
systemctl start tingbo-log
```

### 升级

先停服务并备份 `TB_DATA_DIR`，再更新代码并构建：

```bash
# 以 systemd 为例
systemctl stop tingbo-log
tar czf /www/backup/tingbo-data-$(date +%F-%H%M).tar.gz -C /www/wwwroot tingbo-data

cd /www/wwwroot/tingbo-log
git pull --ff-only
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run build
# 如之前执行过 npm prune --omit=dev，构建前需要先 npm ci（开发依赖）
# 可选：npm prune --omit=dev
systemctl start tingbo-log
```

升级服务端不会影响客户端本地日志与云端实例（Wavelog/Cloudlog）中的数据。启动新版本时会自动创建 `user_workspaces`、`chat_attachments`、`net_sessions`、`net_entries`、`system_messages`、`system_message_recipients` 等表，并为旧数据库补充 `users.role` 与 `messages.attachment_json` 列；不需要手工迁移。建议升级前备份 `TB_DATA_DIR`；如果构建后出现接口异常，可回退到上一提交并恢复数据目录。日志同步接口为 `GET/PUT /api/workspace`，使用用户的 Bearer 会话，只能访问自己的数据；每个账户在服务器上的日志副本是完整 JSON 快照并带单调递增修订号。

> **从 v1.0.0 升级到 v1.1.0**：启动一次新服务端即可完成数据库列/表迁移。旧用户默认标签为“普通成员”；超级管理员原有账户保持不变，请登录后台把需要点名功能的账户设为“中继台专用账户”，把需要管理用户权限的账户设为“普通管理员”。聊天附件会写入 `TB_DATA_DIR/uploads/chat/`，请确认磁盘空间并纳入备份。

> **从 v1.1.0 升级到 v1.2.x**：启动一次新服务端会自动补充 `users` 的证照/访问计数列并创建 `login_events`、`security_events`、`keywords`、`appeals`、`registration_applications`、`forum_threads`、`forum_posts`、`net_showcases`、`certificate_templates`、`certificate_requests` 表，无需手工迁移。旧的 `forum` 功能开关默认开启；管理员可在“功能管理”中关闭。IP 情报默认依赖服务器访问 `https://proxycheck.io/v2`（可用 `TB_IP_INTEL=0` 关闭、通过 `TB_IP_INTEL_URL` 替换，或配置 `TB_PROXYCHECK_KEY`；服务器访问不通时会降级为不查询 IP 情报）；证书模板写入 `TB_DATA_DIR/uploads/cert-templates/`，请纳入备份。公开台网页面使用 `/n/<token>`，因此 Nginx 需要将 `/n` 与 `/app`、`/api` 一同反代到服务端，`TB_PUBLIC_URL` 必须与浏览器实际访问的协议/域名/端口一致。

### 首次管理员重置（忘记密码时）

```bash
cd /www/wwwroot/tingbo-log
# 请用与服务相同的 Node 路径和运行用户
sudo -u www /usr/bin/node --env-file=/www/wwwroot/tingbo.env \
  apps/server/dist/cli/reset-admin.js
```

该命令会生成新的随机管理员账号/密码并写入 `<TB_DATA_DIR>/INITIAL_ADMIN.txt`，同时让现有管理员会话全部失效。

### 常见问题

- **登录时提示验证码错误/过期**：验证码保存在内存中，服务端重启会清除；刷新验证码即可。多个服务端实例/多进程负载均衡不共享内存验证码，**不要**在未做会话粘滞的情况下横向扩容。
- **浏览器能上网但客户端连不上**：服务端监听在 `127.0.0.1` 时只有 Nginx 能访问；客户端必须用域名 HTTPS，不能访问 `127.0.0.1`。
- **版本发布上传失败 413**：增大 Nginx `client_max_body_size`，并确认 `TB_MAX_UPLOAD_BYTES` 足够大。
- **WebSocket 断开/重连**：检查 Nginx `/ws` 的 `proxy_read_timeout` 与 `Upgrade`/`Connection` 头；不要用普通 TCP 负载均衡直接转发而不带 WebSocket 配置。
- **Android / iOS 无法连接 HTTP 地址**：两端已允许 WebView 连接 HTTP 自建服务器，但强烈建议使用 HTTPS；若使用 HTTP 请确认服务端没有被浏览器/网络策略拦截（登录页会显示明文传输警告）。iOS 还需要在 `Info.plist` 中保留 ATS 的 `NSAllowsArbitraryLoadsInWebContent` 配置。
- **设置页提示“当前服务器不支持日志同步”**：线上服务端还是旧版本，未包含 `/api/workspace` 路由；更新并重启服务端后，客户端点击“立即同步”即可，期间本机日志不受影响。
- **日志同步 413 / 体积过大**：客户端会把 QSO、日志簿、站台资料、偏好与奖项状态作为完整快照上传；单次请求过大时检查 Nginx 的 `client_max_body_size` 与 Node 的 `express.json({ limit: '30mb' })`。日志很大时建议先导出备份、归档旧日志本。
- **管理员忘记密码**：使用上面的 `reset-admin.js`；该脚本会重置管理员并为所有管理员会话失效。
- **`node:sqlite` 报错/找不到**：确认 Node.js 版本 ≥ 22.13；宝塔 Node 管理器安装 24 LTS 最稳妥。
- **构建报 `Cannot find module @rollup/rollup-linux-x64-gnu`（或缺少 `@esbuild/linux-x64`）**：这是 npm 可选依赖的已知问题，常见于 Windows 生成的 package-lock 未包含 Linux 原生包。主分支的 `package-lock.json` 已补齐各平台可选依赖；如果使用旧源码包，可在项目根目录执行：
  ```bash
  npm install --no-save --package-lock=false \
    @rollup/rollup-linux-x64-gnu@$(node -p "require('./node_modules/rollup/package.json').version") \
    @esbuild/linux-x64@$(node -p "require('./node_modules/esbuild/package.json').version")
  ```
  然后重新构建客户端。若仍失败，删除旧的 `node_modules` 和 `package-lock.json` 后执行 `npm install`，再构建。
- **npm 警告 `Unknown global config "--init.module"`**：这是 npm 全局配置中的无效项，与本项目无关，一般不影响构建；可在 `~/.npmrc` 或 `npm config list -l` 中检查并删除。
