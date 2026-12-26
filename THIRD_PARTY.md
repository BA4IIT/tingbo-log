# 第三方组件与许可证

听波日志以 **GPL-3.0-or-later** 发布。以下为主要直接依赖；完整的依赖树见 `package-lock.json` 与各 `package.json`。版本号为撰写交付时锁定的版本。

## 运行时（客户端、服务端、共享库）

| 组件 | 版本 | 许可证 | 用途 / 链接 |
| --- | --- | --- | --- |
| @e04/ft8ts | 0.0.18 | **GPL-3.0** | FT8/FT4 编解码、a7 历史、哈希呼号表；<https://github.com/e04/ft8ts>；许可证副本 [licenses/ft8ts-GPL-3.0.txt](licenses/ft8ts-GPL-3.0.txt) |
| @ham2k/lib-callsigns | 1.0.2 | MIT | 呼号解析；<https://github.com/ham2k/ham-js-libs>；[licenses/ham2k-MIT.txt](licenses/ham2k-MIT.txt) |
| @ham2k/lib-country-files | 1.1.20260530 | MIT | 国家/实体数据；同上 |
| @ham2k/lib-dxcc-data | 1.1.1 | MIT | DXCC 实体数据；[licenses/ham2k-dxcc-MIT.txt](licenses/ham2k-dxcc-MIT.txt) |
| React / React DOM | 19.3.1 | MIT | 客户端与管理后台界面 |
| lucide-react | 1.96.0 | ISC | 图标 |
| @capacitor/core / android / ios / browser / filesystem / share | 7.6.11 / 7.6.11 / 7.6.11 / 7.0.5 / 7.1.9 / 7.0.4 | MIT | Android / iOS 容器与系统能力 |
| Electron | 40.10.6 | MIT | 桌面运行环境 |
| Express | 4.22.3 | MIT | 服务端 HTTP 框架 |
| ws | 8.23.4 | MIT | WebSocket 服务端 |
| multer | 2.5.0 | MIT | 版本包上传 |
| Node.js 内置模块（`node:sqlite` 等） | ≥ 22.13 | MIT（Node.js） | 数据库、HTTP、加密等 |

Node.js 自带模块随 Node 发布，不单独打包；服务器宿主需自行安装兼容的 Node.js。

## 仅开发 / 构建时

| 组件 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| Vite | 7.3.8 | MIT | 客户端/管理后台构建与开发服务器 |
| TypeScript | 5.9.3 | Apache-2.0 | 类型系统与编译 |
| @vitejs/plugin-react | 5.2.0 | MIT | React 构建支持 |
| Terser | 5.51.4 | BSD-2-Clause | 客户端压缩（减少产物体积） |
| electron-builder | 26.18.0 | MIT | 桌面安装包 |
| Vitest | 5.1.2 | MIT | 单元测试 |
| tsx | 4.21.0 | MIT | 服务端开发运行 |
| @capacitor/cli | 7.6.11 | MIT | Android / iOS 工程同步 |

## 数据与标准

- ADIF 规范由 ADIF 组织维护（<https://www.adif.org/>）。本项目的 ADIF 实现为独立编写，字段/枚举值来自公开规范；未捆绑 ADIF 的官方文档。
- 呼号、DXCC、CQ 分区等数据由 `@ham2k` 库提供，其数据来源与更新规则见上游项目。ARRL DXCC、WAS、VUCC、CQ WAZ/WPX、IOTA 名称与规则归各组织所有；本项目仅作个人日志进度参考。
- ARRL LoTW、eQSL、QRZ、Club Log、Wavelog、Cloudlog 为其各自所有者的商标或服务名称；本项目与这些组织无隶属或背书关系。

## 许可证文本

- GPLv3 全文：[LICENSE](LICENSE)
- FT8TS GPL-3.0 副本：[licenses/ft8ts-GPL-3.0.txt](licenses/ft8ts-GPL-3.0.txt)
- ham2k MIT 副本：[licenses/ham2k-MIT.txt](licenses/ham2k-MIT.txt)、[licenses/ham2k-dxcc-MIT.txt](licenses/ham2k-dxcc-MIT.txt)
- MIT / ISC / BSD / Apache 等其它组件使用其标准许可证；完整文本随各 npm 包分发，并可在 `node_modules` 对应目录中查看。

## GPL 合规说明

`@e04/ft8ts` 采用 GPL-3.0，本项目将其与客户端一起分发，因此整个项目按 GPL-3.0-or-later 发布。源代码、构建脚本、许可证与第三方声明均在 <https://github.com/BA4IIT/tingbo-log> 提供。下载安装包后，若需要对应源代码，可直接从该仓库获取与安装包相同版本的源码（GitHub Releases 的每个版本都会标注其对应源码版本/提交）。
