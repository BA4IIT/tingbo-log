# 听波日志 · TingboLog

**本地优先、支持本机与服务器双存储的业余无线电通联日志。Android、iOS、Windows、macOS、Linux 与 Web 共用一套数据格式与界面。**

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3%20or%20later-35d0ba.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.13-35d0ba.svg)](https://nodejs.org/)
[![Platforms](https://img.shields.io/badge/Android%20%7C%20iOS%20%7C%20Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-35d0ba.svg)](#)

听波日志（**TingboLog**）把 QSO 录入与检索、ADIF 3.1.4 交换、**曾通联**提示、纸质与电子 QSL、DXCC/WAS/WAZ/WPX/VUCC/IOTA 奖项进度，以及内置的 FT8/FT4、CW、SSTV 工具整合在一起。日志默认保存在你的设备上；登录后可参加经管理员审核的社区、通过账户 ID 添加好友聊天，并使用台网点名登记、台网公开展示与自动签发的通联证书、系统消息、火腿论坛、带文件/图片/表情包的聊天和四类账号标签。管理员后台支持普通管理员登录、安全中心（登录 IP、访问次数、VPN / IP 跳动 / 机器人检测、三级处置、关键词、申诉、注册审核与小黑屋）、台网点名实时查看、台网展示与证书模板、系统消息发送和论坛内容安全检测。

> 本项目采用 **GNU GPL-3.0-or-later**。源代码、构建脚本与许可证文本均在仓库中；详见 [LICENSE](LICENSE)、[NOTICE](NOTICE) 与 [THIRD_PARTY.md](THIRD_PARTY.md)。

![听波日志概览](docs/screenshots/dashboard.png)

## 下载

安装包发布在 [GitHub Releases v1.2.1](https://github.com/BA4IIT/tingbo-log/releases/tag/v1.2.1)（[所有发布](https://github.com/BA4IIT/tingbo-log/releases)）：

- **Android**：`TingboLog-1.2.1-android-debug.apk` —— Debug 签名，适合直接安装测试；正式分发前请按下文“发布签名”使用你自己的 keystore 重新构建 Release APK。
- **Windows**：`TingboLog-1.2.1-win-x64-setup.exe`（NSIS 安装版）与 `TingboLog-1.2.1-win-x64-portable.exe`（便携版）。未做代码签名，首次运行可能出现 SmartScreen 提示。
- **iOS**：仓库已包含完整的 Capacitor iOS 工程与 Xcode 项目，但本次构建环境是 Windows，未生成/签名 IPA；需要在 macOS + Xcode 上构建（见 [docs/IOS.md](docs/IOS.md)）。当前 Release 暂不包含 IPA。
- **服务端**：不在这两个客户端安装包内；请按 [部署文档](docs/DEPLOYMENT-BAOTA.md) 在服务器上运行，并由管理员在后台创建账户后才能登录使用客户端。
- macOS / Linux 桌面安装包需在对应平台用仓库内脚本构建（见“桌面包与 Android 包”）。iOS 需在 macOS 上构建。

---

## 功能

### 日志与 ADIF

- **手动 QSO 录入与编辑**：呼号（输入时自动识别 DXCC 实体、CQ/ITU 分区、WPX 前缀与网格）、UTC 日期/时间、波段与频率、模式与子模式、双向 RST、卫星名称与卫星模式、网格/VUCC 网格、州/省、IOTA、姓名、QTH、备注、设备/发射功率、QSL 渠道状态等。
- **“曾通联”提示**：输入呼号时即时查询本地日志，显示是否通过、通联次数、最近一次时间/波段/模式与各渠道确认情况；新呼号会明确标记为“新呼号”。
- **日志簿**：多日志簿、颜色区分、每个 QSO 归属、新增/重命名/删除；可按日志簿、波段、模式、QSL 状态、文本搜索与时间倒序/正序筛选。
- **ADIF 3.1.4 导入/导出**：解析器读取 ADIF 头、字段长度与类型指示符，支持 Unicode 长度按字符计算，保留未知字段及其 ADIF 类型；导入前预览，按呼号/日期/时间/波段/模式识别重复记录；导出带标准头（`PROGRAMID TINGBOLOG`、`PROGRAMVERSION`、`ADIF_VER 3.1.4`）。详见 [docs/ADIF.md](docs/ADIF.md)。
- **本机 + 服务器双存储**：QSO、日志簿、站台资料、偏好与奖项标记自动保存在本机，并同步到当前账户的服务器 SQLite 存储。离线时继续写本机，恢复网络后自动补传；多设备修改按修订号检测并自动合并（删除与修改冲突时保留修改）。Wavelog/Cloudlog API Key 只保存在本机，不上传服务器。设置页可查看同步状态、服务器修订号并手动触发同步。
- **CSV / JSON 备份与合并**：CSV 用于表格分析；JSON 备份保留站台设置、日志簿、QSO 全部数据、奖项申请标记与偏好（出于安全不包含云端/平台 API Key）。导入 JSON 可选合并或替换。

### QSL 与奖项

- **五个确认渠道**：纸质卡片、ARRL LoTW、eQSL、QRZ Logbook、Club Log，各自可记录状态（未记录 / 已请求 / 已寄出 / 已确认）与日期。
- **在线平台集成**（服务端代理，凭据使用 AES-256-GCM 加密存储）：
  - **ARRL LoTW**：拉取已确认记录；上传需 TQSL 签名——桌面端可一键调用本机 TQSL，其他平台可导出待上传 ADIF 给 TQSL。
  - **eQSL**：上传 ADIF、下载 InBox 确认。
  - **QRZ Logbook**：单条写入（自动分批）并拉取已确认记录（需要有效 QRZ Logbook 订阅/API Key）。
  - **Club Log**：REST API 上传 ADIF 并查询上传结果与 Log Matches。
  - **Wavelog / Cloudlog**：上传 ADIF，管理云端同步状态（见“云端与备份”）。
- **自动上传**：保存新 QSO 后可自动送往 eQSL / QRZ / Club Log / Wavelog-Cloudlog；LoTW 因需 TQSL 签名不在此列。
- **六大奖项基础奖实时进度**：DXCC、WAS、WAZ、WPX、VUCC、IOTA；展示已确认、已申请、待确认数量，支持手动把条目标记为“已申请”，并可查看缺失项清单。VUCC 支持 4 位 / 6 位网格口径。详见 [docs/AWARDS.md](docs/AWARDS.md)。

### 数字模式（全部本地处理）

- **FT8 / FT4**：
  - 内置开源 `@e04/ft8ts` 编解码引擎（WSJT-X 3.0.1 算法的 TypeScript 移植），支持 a7 历史解码、哈希呼号表与 1/2/3 解码深度；
  - 与 UTC 对齐的 15 s / 7.5 s 时隙调度；接收瀑布图、解码列表、CQ 一键应答；
  - 自动应答状态机：网格 → 信号报告 → R+报告 → RR73/73；只在正确奇偶时隙发射；
  - 手动消息排队、CQ 模板、发射音频频率、自动写入 QSO 日志；
  - 仅处理音频，不控制电台 PTT（请自行使用 VOX/手动 PTT 与音频线）。
- **CW 莫尔斯**：随机字母/数字/呼号/短句练习与侧音播放、可调 WPM/音调/音量、实时抄收（麦克风）与 WAV/MP3 等音频文件解码（自动估计 WPM 与置信度）。
- **SSTV**：完整支持 **Martin 1/2、Scottie 1/2/DX、Robot 36/72** 的图像编码与音频解码；选择图片、内置测试图、发射预览、播放与 WAV 保存；从文件或麦克风接收、自动识别 VIS、保存 PNG。

![FT8 面板](docs/screenshots/ft8.png)

### 社区、账户与管理后台

- **注册申请与账号标签**：不开放无审核注册。用户可在登录页提交注册申请（账户名称、呼号、操作证等级/编号、呼号编号、密码与确认密码），管理员在后台审核后开通普通成员账户；管理员也可直接新增账户。账号标签分为**超级管理员、普通管理员、中继台专用账户、普通成员**。超级管理员是首次构建/启动时生成的唯一内置后台账户；普通管理员账户可登录管理后台，管理普通成员与中继台专用账户，但不能管理其他管理员或访问版本发布、功能开关、聊天审计等超级管理员功能。
- **安全管理与三级处置**：
  - **一级安全记录**：VPN/代理登录、IP 变化等仅写入安全事件与登录记录，不阻断；
  - **二级后台预警**：异常 UA / 机器人特征、多国 IP 跳动、频繁 VPN、关键词“后台预警”命中时记录事件、导航角标与后台预警；聊天/论坛的预警关键词内容默认放行；
  - **三级自动封号**：高度异常的 IP 跳动、超高频请求、命中“直接封号”关键词时自动封禁。被封账户登录时收到`account_banned`，可提交申诉；关键词封号/机器人封号会阻止当前内容发送。
  - 后台可查看每个用户的登录 IP、登录次数、客户端启动访问次数（`/api/security/visit`，每次客户端启动计一次）、登录记录中的地区/运营商/UA/标记，以及安全事件。IP 情报默认使用 `proxycheck.io`（HTTPS；可用 `TB_IP_INTEL=0` 关闭，用 `TB_IP_INTEL_URL` 替换接口，用 `TB_PROXYCHECK_KEY` 提供 API Key），也兼容 ip-api.com 字段格式的自建接口；外部服务不可用时退化为仅记录 IP 变化与请求行为，不会阻断登录。
- **封号申诉与小黑屋**：被封用户可公开提交申诉理由和呼号核对；普通管理员/超级管理员可在后台通过（立即解封）或拒绝并填写回复。小黑屋公开列出当前封禁账户与封禁理由；不暴露其他敏感信息。
- **关键词管理**：后台新增、编辑、删除关键词，动作分为“后台预警（二级）”与“直接封号（三级）”。聊天正文/附件附言和论坛标题/正文/回复都会进行不区分大小写的包含匹配；命中后台预警会记录安全事件并放行内容，命中直接封号会拒绝当前请求并自动封禁账户。可在后台“安全管理”查看命中内容摘要并标记事件已处理。
- **火腿论坛**：支持新帖、回复、查看与删除自己的帖子/回复；论坛受关键词检测和功能开关控制。客户端导航与聊天一样显示“内容会经过安全检测”的提示。
- **台网展示与通联证书**：中继台专用账户在已完成的点名场次中选择“展示”，填写标题/说明后可生成公开且无需登录的 `/n/<token>` 网页。页面展示本场点名名称、主控台、中继信息、登记名单，支持按呼号/QTH/信号报告/设备等查询，并可输入已登记呼号申请通联证书。证书由上传的图片模板（管理员上传为全局模板，中继账户可上传自己的专属模板）或内置模板自动生成，使用点名信息、中继/主控、登记台站信息、登记日期与证书编号；服务端同时提供 SVG 下载与打印/保存 PDF。证书模板为 PNG/JPG/WebP（≤8 MB）；无模板时使用内置设计。
- **台网点名登记**：中继台专用账户可按点名开始时间新建场次，填写中继呼号、一个或多个主控台呼号、中继参数；开始后依次登记呼号、QTH、信号报告、设备、天馈、功率，登记时间由服务器自动写入当前时间，插入后可修改。登记数据实时保存在服务端，普通管理员和超级管理员可在后台“台网点名”中查看场次与登记明细。点名结束后可导出 TXT 点名册（首行为“中继呼号 + 业余中继台点名活动”，含主控台、中继参数及下方登记信息）或 CSV 明细。
- **系统消息**：管理员可在后台向全体正常成员或指定成员发送系统消息；成员登录客户端后在“系统消息”中查看、标记已读，导航与顶部会显示未读提示。后台保留发送记录、接收人数与已读人数。
- **好友与聊天**：只能通过账户 ID 查找并添加好友，对方接受后才能聊天；WebSocket 实时消息、未读提示、在线状态；支持发送不超过 20 MB 的文件、图片（JPG/PNG/GIF/WebP/BMP）和内置表情包；聊天记录与附件元数据保存在服务端，超级管理员可在“聊天审计”中查看。
- **管理后台**：概览统计、账户管理（新增/编辑/角色标签/封禁/重置密码，显示最近登录 IP 与访问次数，普通管理员不能操作管理员账户）、**安全管理中心**（安全事件、登录记录、用户访问统计、关键词、封号申诉、注册申请、小黑屋）、台网点名监控（5 秒自动刷新）、台网展示与证书模板/证书申请管理、系统消息、版本发布（上传 APK/安装包或外链、发布/取消发布、强制更新标记）、功能开关（FT8/CW/SSTV/聊天/**论坛**/QSL/奖项/云同步/ADIF）、公告、维护模式、聊天审计、操作日志、超级管理员密码修改。
- **客户端更新**：登录后自动查询 `/api/app/latest`，发现新版本时在客户端顶部提示下载；Android、iOS 与桌面端支持从服务端发布的安装包/下载链接。
- **安全**：密码使用 scrypt 哈希；登录需 SVG 图形验证码，失败过多限流；会话只保存令牌哈希；首次启动随机生成管理员账户与密码并写入仅本人可读的 `INITIAL_ADMIN.txt`；平台凭据 AES-256-GCM 加密。

---

## 架构

```
tingbo-log/
├─ packages/core/       # 领域核心：ADIF、呼号/DXCC、QSO、奖项、FT8/FT4、CW、SSTV、WAV、备份
├─ apps/server/         # Express + ws + node:sqlite：账户/管理后台/聊天/QSL 代理/版本发布/日志同步/安全管理/论坛/台网展示与证书
├─ apps/admin/          # React + Vite 管理后台
├─ apps/client/         # React + Vite 客户端（Web / Electron / Capacitor 共用）
├─ apps/desktop/        # Electron 桌面壳（Windows/macOS/Linux）
├─ apps/mobile/         # Capacitor Android / iOS 工程
├─ docs/                # 部署、ADIF、奖项与使用说明
└─ licenses/            # 第三方许可证副本
```

- 客户端数据存储：Web 版、Android 与 iOS 使用 IndexedDB（按服务端 + 账户 ID 隔离）；Electron 通过安全的 preload 桥写入本地 JSON 文件。
- 服务端日志存储：`user_workspaces` 表按用户保存脱敏后的完整工作区快照（QSO/日志簿/资料/偏好等），使用单调递增的修订号做乐观并发控制；接口为 `GET/PUT /api/workspace`。客户端保存本机与服务器两份，并保存上次同步快照用于三方合并。`cloud` 配置（含 API Key）在上传前与服务器端均会被剔除。
- 服务端无需独立数据库服务，仅使用 Node.js 内置 `node:sqlite`。
- 认证：Bearer 令牌；客户端在服务器临时不可达时可用尚未过期的缓存会话离线使用日志，恢复网络后重新校验并自动补传日志。
- 版本：Node 24.22.2、Electron 40、React 19、Vite 7、Express 4、TypeScript 5.9。

---

## 快速开始

### 环境要求

- **Node.js ≥ 22.13**（推荐 Node 24 LTS）；npm 11+。
- 桌面端打包：Electron / electron-builder；Windows 安装包在 Windows 上构建。
- Android 构建：**JDK 21**（Capacitor 7.6 的 Android 插件以 Java 21 工具链编译）、Android SDK Platform 35、Build-Tools 35.0.0。命令 `npm run android:build` 会自动发现常见 JDK 21 安装目录并读取 `ANDROID_HOME` / `ANDROID_SDK_ROOT`；也可手动设置 `JAVA_HOME`。
- iOS 构建：需要 macOS + Xcode（本工程最低 iOS 15.0，以保证 WKWebView 的麦克风采集与权限处理）与 CocoaPods，真机/App Store 还需要 Apple ID 或 Apple Developer 账号签名。详见 [docs/IOS.md](docs/IOS.md)。
- Web：现代 Chromium 浏览器（Web 版页面本身需要先从服务器加载；登录后日志数据可离线使用）。FT8/FT4 需要设备支持 12 kHz Web Audio 上下文，CW/SSTV 需要麦克风权限。

### 安装、构建、运行本地服务端

```bash
git clone https://github.com/BA4IIT/tingbo-log.git
cd tingbo-log
npm ci
npm run build
NODE_ENV=production node apps/server/dist/index.js
```

默认监听 `127.0.0.1:8787`。构建完成后：

- 网页客户端：<http://127.0.0.1:8787/app/>
- 管理后台：<http://127.0.0.1:8787/admin/>
- 下载首页：<http://127.0.0.1:8787/>
- 健康检查：<http://127.0.0.1:8787/api/health>

**首次启动**会生成随机管理员账户与密码，并写入 `apps/server/data/INITIAL_ADMIN.txt`（也可在控制台看到）。首次登录后在管理后台“系统设置”中修改密码；随后新增用户账户并在客户端登录。**听波日志客户端必须登录后才能使用**；登录所需账户由管理员后台创建。

> 安装 Electron 依赖时如果下载失败，可设置镜像后重试：
>
> ```bash
> # PowerShell
> $env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
> node node_modules/electron/install.js
> ```
>
> npm 11 默认阻止安装脚本时，可能需要执行 `npm install-scripts approve electron esbuild electron-winstaller`（或根据 npm 提示处理）。

生产部署（阿里云 + 宝塔、HTTPS、Nginx、WebSocket、初始管理员与备份）见 [docs/DEPLOYMENT-BAOTA.md](docs/DEPLOYMENT-BAOTA.md)。

### 开发与构建命令

```bash
npm run dev:server      # tsx watch
npm run dev:client      # Vite（代理 /api /ws 到 8787）
npm run dev:admin       # 管理后台 Vite
npm test                # core + server 单元测试
npm run typecheck       # 所有 workspace 类型检查
npm run build           # core → client → admin → server
npm run android:sync    # 构建客户端并 cap sync android
npm run android:build   # 构建 Debug APK
npm run ios:sync        # 构建客户端并 cap sync ios（需要 macOS 才能完成 CocoaPods/Xcode 步骤）
npm run ios:open        # 在 macOS 上打开 Xcode 工程
npm run desktop:build   # 构建客户端并打包 Windows 安装包/便携版
```

### 桌面包、Android 包与 iOS 工程

- **Windows**：`npm run desktop:build`，输出在 `apps/desktop/out/`（NSIS 安装版与 Portable 版）。macOS / Linux 可在对应系统上执行 `npm run build:mac -w @tingbo/desktop` / `npm run build:linux -w @tingbo/desktop`。
- **Android**：`npm run android:build`，Debug APK 在 `apps/mobile/android/app/build/outputs/apk/debug/`。发布前请配置自己的 release 签名（见下）。
- **iOS**：`npm run ios:sync` 构建网页并同步到 `apps/mobile/ios`，然后在 macOS 上用 Xcode 打开 `apps/mobile/ios/App/App.xcworkspace` 进行签名和构建；详见 [docs/IOS.md](docs/IOS.md)。仓库提供完整 iOS 工程，但本次环境无法构建/签名 IPA。
- 发布包可通过管理后台“版本发布”上传（支持 `.ipa`），客户端更新检查会自动读取并按平台展示下载地址。iOS 通常把下载地址填成 App Store / TestFlight 链接，而不是直接 IPA。

**Android 发布签名**（不要提交密钥到仓库）：

```bash
keytool -genkeypair -v -keystore tingbo-release.jks -alias tingbo -keyalg RSA -keysize 2048 -validity 10000
```

在 `apps/mobile/android/key.properties` 写入（已在 `.gitignore` 中忽略）：

```ini
storePassword=...
keyPassword=...
keyAlias=tingbo
storeFile=/absolute/path/tingbo-release.jks
```

然后在 `apps/mobile/android/app/build.gradle` 中配置 release `signingConfig`，再执行 `npm run build:release -w @tingbo/mobile`。请**妥善备份 keystore**——丢失后将无法为已安装的应用发布升级包。默认的 Debug APK 只适合测试/内部分发，不建议对外正式发布。

**Windows 代码签名**：当前构建未附带 Authenticode 证书，Windows SmartScreen 可能提示“未知发布者”。正式分发请购买/使用代码签名证书，并在 electron-builder 中配置 `win.sign`（或使用 CI 的签名服务）。

---

## QSL 平台配置

在客户端“QSL 确认”页面为各平台填写凭据。凭据由服务端加密保存，客户端不持久化保存密码/API Key；界面只显示非敏感字段与配置状态。

| 平台 | 客户端配置 | 获取确认 | 上传 | 说明 |
| --- | --- | --- | --- | --- |
| **LoTW** | LoTW 用户名 + 密码 | ✅ 下载已确认报告 | 需 **TQSL** 签名 | 服务端不保存 TQSL 证书；桌面端可调用本机 TQSL 签名上传；其他平台导出 ADIF 后用 TQSL 上传 |
| **eQSL** | eQSL 用户名 + 密码 | ✅ 下载 InBox | ✅ ImportADIF | 上传未确认 QSO；确认状态由同步拉取 |
| **QRZ** | QRZ Logbook API Key | ✅ FETCH STATUS:CONFIRMED | ✅ INSERT（逐条自动分批） | 需要有效 QRZ 订阅/Logbook API |
| **Club Log** | API Token（`cl_...`） + 呼号 | ✅ Log Matches | ✅ REST 上传并轮询结果 | 需要正确的呼号与 API 权限；遵守平台限额 |
| **Wavelog / Cloudlog** | 实例地址 + API Key + Station Profile ID | —（由实例端确认） | ✅ 批量上传 | 支持 Wavelog / Cloudlog 的 `api/qso`；确认可在实例中处理（当前版本不从中回拉确认） |

> 说明：平台适配器的解析与错误处理有单元测试（Mock 响应），但不同平台的线上行为、配额与接口变更需要真实账户进一步验证。LoTW 上传不能由服务端直接签名，必须经过 TQSL/呼号证书。QSL 平台凭据加密密钥保存在 `<TB_DATA_DIR>/secret.key`，此文件与数据目录一并备份；更换密钥会使已存凭据无法解密。

---

## 奖项口径

- **已确认**：纸质卡片或 LoTW 确认（默认）；可在“设置 → 奖项与数字模式”打开“eQSL 确认计入奖项进度”以纳入 eQSL。QRZ Logbook、Club Log 的确认不用于 ARRL/CQ 官方奖项统计。
- **已申请**：手工标记（保存在本地日志数据中），用于个人追踪提交进度。
- **待确认**：已经通联但按上述口径尚未确认。
- **已通联（仅供参考）**：不看确认状态的基础条目数。
- 基础目标：DXCC 100 个实体、WAS 50 个州（DC 不计入州数）、WAZ 40 个 CQ 分区、WPX 400 个前缀、VUCC 100 个网格（按波段分组，默认 4 位网格口径）、IOTA 100 个岛屿。
- 这是**基础奖**进度追踪，不等同于 ARRL/CQ 官方审核结果；Endorsement、QSL 抽查、卡片凭证要求等请以奖项主办方规则为准。

---

## 安全与隐私

- 聊天不是端到端加密：消息和聊天附件存储在服务端，管理员可按需求查看（“聊天审计”仅超级管理员可用）。页面内有明确提示。聊天附件大小上限 20 MB，保存在 `TB_DATA_DIR/uploads/chat/`，下载接口仅允许发送方与接收方访问；请把该目录一并备份。
- 系统消息保存在服务端，按接收人记录已读时间；发送对象为发送时状态正常的账户。普通管理员可发送系统消息，但不能查看聊天审计或修改版本/功能设置。
- 超级管理员是唯一的内置管理员账户（`admins` 表，仅一条）；普通管理员是用户账户上的角色标签，可在客户端设置页修改自己的密码。
- 远程部署请使用 HTTPS。登录页对未加密的 HTTP 服务器显示警告；Android 端为兼容自建服务器允许 HTTP 连接，iOS 的 WKWebView 也允许 Web 内容连接 HTTP 自建服务器，但仍建议启用 SSL。
- 管理员初始账户随机生成；请立即改密并删除 `INITIAL_ADMIN.txt`。管理员登录同样需要图形验证码并有限流。
- 登录令牌在服务端只保存哈希；Electron 本地存储中的会话值利用系统 `safeStorage` 加密（可用时）。日志以本地优先方式保留在本机，同时自动同步到当前账户的服务器 SQLite 存储；Wavelog/Cloudlog API Key 仅保存在本机。
- Android 已关闭系统备份（`allowBackup=false`），避免日志数据随系统云备份离开设备；请使用应用内 JSON/ADIF 备份。
- 版本发布、初始管理员、平台凭据等敏感数据均位于服务端 `TB_DATA_DIR`，请限制目录权限并做好备份。
- JSON 备份不包含云端/平台 API Key；恢复“替换”后需要重新配置云端凭据。
- 本应用不提供数据恢复服务；请定期导出备份。
- 登录安全中的 VPN/代理识别会把登录 IP 发送给第三方 IP 情报服务 `proxycheck.io`（除非设置 `TB_IP_INTEL=0`）。该查询仅用于生成安全事件；如不希望向第三方发送 IP，请关闭该功能（仍会记录 IP 变化与请求/UA 行为并产生相应安全事件）。
- 注册申请、封号申诉与通联证书申请均为公开表单，使用基于 IP 的内存级限流，不提供邮箱验证/邮件通知。生产环境建议配合 WAF、HTTPS 与管理员审核；公开台网展示链接应仅分享给本场参与者。

---

## 测试与已验证范围

自动化测试：

- `packages/core`：**83 项**（ADIF 解析/导出与字段保真、呼号/DXCC、QSO/曾通联/确认匹配、六奖项统计、莫尔斯编解码、FT8 消息与自动序列状态机、7 种 SSTV 模式编解码、WAV、备份合并、本机/服务器三方合并与删除冲突策略；详见测试文件）。
- `apps/server`：**51 项**（提供商适配器 Mock、账户/会话/好友/聊天/管理 API、普通管理员登录与权限边界、台网点名场次/登记/后台监控、系统消息广播/定向/已读、聊天图片/文件/表情包上传下载与参与方鉴权、版本选择与 iOS IPA 发布、服务器日志工作区存取/修订冲突/账户隔离/密钥剔除、旧数据库迁移，以及 v1.2.1 的 VPN/UA/IP 跳动检测、访问计数、关键词在聊天与论坛中的预警/封号、注册申请、封号申诉、小黑屋、台网展示、模板上传、公开页面查询与通联证书生成等）。
- 类型检查与生产构建：core、client、admin、server 均通过；Web 客户端与 admin 构建产物由服务端托管。

手工/端到端验证：

- 管理后台登录（验证码）与创建用户；
- 客户端登录、站台设置、手动新增 QSO、呼号自动识别与“曾通联”提示、日志检索；
- 本机 + 服务器双存：在本机测试服务器登录后自动建立 `user_workspaces` 记录；新增 QSO 后服务器修订号/ QSO 数更新；清空本机工作区与同步检查点后重新加载，能从服务器恢复 QSO；设置页显示“本机 + 服务器已同步”；`cloud` API Key 未进入服务器数据；
- ADIF 导入（含未知字段/类型、长度与来源预览、无效记录提示、重复检测）与带标准头导出；导出文件保留未知字段及类型指示符；
- QSL 页、奖项页、云端备份页、设置页、聊天页渲染；
- 两个用户经 **账户 ID** 添加好友、接受请求、WebSocket 实时互发消息；管理员聊天审计页面可见会话与消息摘要；
- 普通管理员使用自己的账户密码登录管理后台，验证了账户管理权限、禁止创建/修改管理员账户，以及访问概览/版本/聊天审计/设置的 403 边界；
- 台网点名场次创建、主控台多选、逐条登记、修改、完成，后台进行中列表与登记明细均可见（API 自动化测试与浏览器页面验收）；
- v1.2.1 浏览器验收：登录页“申请注册 / 封号申诉 / 小黑屋”公开入口与表单、论坛列表/帖子/回复页面、中继账户“台网展示”与证书申请列表、安全管理中心的统计卡片/事件/登录记录/关键词/申诉/注册/小黑屋分页、后台台网展示与模板卡片、公开台网页面查询、内置证书页面/打印与 SVG 下载；
- v1.2.1 API 自动化：注册申请审核创建账户、封禁账户登录被拒并返回申诉标记、小黑屋公开列表、申诉通过后解封、关键词“后台预警”放行与“直接封号”拦截、论坛关键词检测、VPN/机器人 UA/IP 跳动/访问计数、台网展示与自建模板上传、公开页搜索和 SVG 证书生成；
- 台网点名页面浏览器验收：多主控台、中继参数、登记记录、服务器写入的登记时间、结束点名与点名册导出入口；
- 系统消息浏览器验收：普通管理员发送全体消息、客户端未读提示与全部已读；API 覆盖指向指定成员与接收隔离；
- 聊天浏览器验收：浏览器上传图片/文件、内置表情包发送与显示；API 覆盖附件参与者鉴权与未读消息摘要；
- 管理后台版本发布（Android APK、iOS IPA 与 Windows 安装包上传、发布）、公开 `/api/app/latest` 与下载首页联动、客户端“检查更新”显示“已是最新版本”；
- FT8 手动消息模板、排队并在下一时隙成功启动发射（主线程编码、时隙调度与 Web Audio 播放）；
- CW 随机练习题与侧音播放；
- SSTV 使用内置测试图编码为 Martin 1 WAV，再解码回图像（视觉比对通过）。

**尚未/无法在本环境完整验证的部分**：

- 真实 LoTW/eQSL/QRZ/Club Log/Wavelog 账户的线上接口与确认回写（仅有适配器单元测试与 Mock 验证）；
- 真实 TQSL 命令行的签名上传（桌面端界面与 IPC 已实现，需安装 TQSL 并持有呼号证书）；
- 实际电台音频链路下的 FT8/FT4 自动应答（时隙调度、编解码与 Web Worker 已实现；建议先用两台设备/音频回环测试）；
- Android 真机上的麦克风/WebView/更新流程（APK 已构建并检查版本、权限与内置资源；已补上 WebView `getUserMedia` 所需的 `MODIFY_AUDIO_SETTINGS` 权限，但未连真机/华为设备运行验证）；
- Windows Electron 安装包在本宿主环境无法启动（Electron 二进制在构建宿主上初始化时崩溃；安装包已成功构建并完成结构/签名检查，但未进行本机运行截图验收）。
- iOS：工程、权限、图标/启动图、最低 iOS 15.0 与平台版本接口已实现并完成静态同步检查；本构建环境为 Windows，无法生成/签名 IPA，也未在 Xcode 模拟器或真机上验证。iOS 的麦克风/相机权限与 12 kHz Web Audio 需在 Mac + 真机上验收。GitHub Actions 的未签名 iOS 工作流已提供，但本次执行时 macOS runner 排队，未产出 IPA。
- Android 15 edge-to-edge 安全区修复：已加入原生 WebView 边距、深色状态栏主题与 iOS CSS 安全区样式，并重新构建 APK；本环境没有 Android 真机/模拟器，未做真机截图验收。

---

## 已知限制

1. **电子确认只作参考**：LoTW 通过 TQSL 上传；eQSL 确认默认不计入 ARRL/CQ 奖项；QRZ/Club Log 确认不进入官方奖项统计。
2. **不控制电台硬件**：FT8/FT4/CW/SSTV 的音频处理都在本机完成，不内置 CAT/PTT；请用音频线、VOX 或电台控制软件配合。FT8/FT4 当前依赖 12 kHz Web Audio 上下文，部分 iOS/旧 WebView 可能不支持。
3. **服务端单实例**：验证码与部分运行状态保存在内存；不要在没有会话粘滞的多进程/多实例后横向扩展。
4. **LoTW 官方确认可延迟**：上传成功只代表 TQSL 已接受并提交；请稍后回到 QSL 页面“拉取确认”。
5. **桌面构建**：本仓库配置了 Windows NSIS/Portable、macOS 与 Linux 构建目标，但本次交付环境主要产出/验证 Windows 构建；macOS/Linux 安装包需在对应系统上打包，且未签名构建可能被系统安全策略拦截。**Windows 构建产物未签名**（SmartScreen 提示属正常）。
6. **Android 签名**：默认 Debug 签名仅用于测试；正式发布请替换为你的 release keystore。**iOS** 必须在 macOS 上使用 Xcode/Apple 证书签名；当前仓库不包含签名 IPA。App Store / TestFlight 还需要 Apple Developer Program 账号，并遵守 App Store 的隐私与审核要求。
7. **UI 文案与平台**：部分平台仅提供简单表单/卡片布局，所有页面按移动端响应式设计；超长日志列表会分页/截断显示，完整数据保存在本地与服务器（服务器可用时）以及手工备份中。
8. **Electron 本机启动验证**：当前开发宿主上的 Electron 在初始化阶段崩溃（与系统/沙箱环境相关），因此未能在本机对桌面窗口做运行时验收；`electron-builder` 打包与本地客户端 Web 构建均已通过，v1.2.1 的 Windows 安装包/便携版已随 Release 提供。正式广泛分发前，建议先在目标 Windows 机器上启动运行检查（或重新执行 `npm run desktop:build`）。
9. **台网点名独立存储**：台网点名登记是独立于 QSO 日志的点名记录，不会自动写入“通联日志”或 QSO 数；这符合其“台网点名活动登记”的用途，如需将其中某条作为正式 QSO 记录，请在通联日志中另行录入。
10. **聊天附件**：附件不做病毒扫描，单文件上限 20 MB；请只接收信任好友的文件，并注意备份服务器上的 `uploads/chat/`。
11. **安全检测为启发式**：VPN/代理由第三方 IP 情报服务提供，IP 跳动、UA 与请求速率均为启发式规则，不是绝对的人机识别；公共代理出口、旅行/切换网络或误报可能导致预警或封号，管理员可通过申诉与后台事件复核。请在后台“安全管理”中按本场实际网络环境调整或关闭 IP 情报（`TB_IP_INTEL=0`）。
12. **证书模板**：模板是图片（PNG/JPG/WebP，≤8 MB）而非可编辑的 Word/PDF 模板；系统在图片上叠加自动生成内容。使用极小/极端宽高比的图片可能需要调整模板设计以获得最佳效果。
13. **公开台网链接与证书**：`/n/<token>` 链接为无登录公开链接，持有链接者均可查看与申请证书；请仅分享给本场活动参与者。关键词预警动作默认放行内容，管理员需在安全事件中查看摘要并自行决定后续处理（直接封号动作会阻止内容）。

---

## 许可证与第三方

本项目以 **GPL-3.0-or-later** 发布，完整条款见 [LICENSE](LICENSE)。第三方组件与许可证摘要在 [NOTICE](NOTICE) 和 [THIRD_PARTY.md](THIRD_PARTY.md)；FT8/FT4 使用的 `@e04/ft8ts`、呼号/DXCC 使用的 `@ham2k` 数据集许可证副本在 [licenses/](licenses/) 中。`@e04/ft8ts` 采用 GPL-3.0，本项目因此采用兼容的 GPL-3.0-or-later。

---

## 更多文档

- [在阿里云 + 宝塔面板部署服务端](docs/DEPLOYMENT-BAOTA.md)
- [iOS 构建与签名说明](docs/IOS.md)
- [ADIF 支持与字段保真](docs/ADIF.md)
- [奖项统计口径](docs/AWARDS.md)
- [客户端使用与 QSL/数字模式说明](docs/USER-GUIDE.md)

---

**73 de TingboLog Contributors** — 把每一次电波相遇，认真记下来。
