# 听波日志 iOS 端

仓库包含一个完整的 Capacitor iOS 工程：

```text
apps/mobile/ios/
├─ App/Podfile
├─ App/App.xcworkspace
└─ App/App/
   ├─ AppDelegate.swift
   ├─ Info.plist
   ├─ Base.lproj/LaunchScreen.storyboard
   └─ Assets.xcassets/（AppIcon、Splash）
```

客户端界面来自 `apps/client`，使用 `@capacitor/browser`、`@capacitor/filesystem`、`@capacitor/share` 三个原生插件。

> 构建环境限制：本仓库的开发/交付环境是 Windows，**无法运行 Xcode，也无法生成或签名 IPA**。因此当前 GitHub Release 不包含 iOS 安装包。iOS 工程已经加入并通过 `cap sync ios` 的静态同步；真正的编译、签名与真机验收必须在 macOS 上完成。

## 1. 环境要求

- macOS + Xcode（建议 Xcode 16 或更高版本；最低部署版本 iOS 15.0，以保证 WKWebView 的麦克风采集与权限处理）
- CocoaPods（`brew install cocoapods` 或使用 Bundler）
- Node.js ≥ 22.13（推荐 Node 24 LTS）
- 真机安装需要 Apple ID（免费个人团队 7 天签名）；TestFlight / App Store 需要 Apple Developer Program 账号

## 2. 构建与运行

在 Mac 上，项目根目录：

```bash
npm ci
npm run ios:sync
npm run ios:open
```

`ios:sync` 会先构建客户端网页，然后执行 `npx cap sync ios`（即 Pods 安装与资源同步），最后 `ios:open` 打开 `apps/mobile/ios/App/App.xcworkspace`。

在 Xcode 中：

1. 选择项目 `App` → TARGET `App` → **Signing & Capabilities**；
2. 在 **Team** 中选择你的 Apple ID / 开发团队；
3. 把 **Bundle Identifier** 改成你自己的唯一反向域名，例如 `com.ba4iit.tingbolog`；
4. 如果要长期保留这个 Bundle ID，修改 `apps/mobile/capacitor.config.ts` 的 `appId` 后重新执行 `npm run ios:sync`；
5. 选择模拟器或已连接并信任的 iPhone，运行即可。

命令行访问 Xcode：

```bash
cd apps/mobile/ios/App
open App.xcworkspace
```

或者：

```bash
cd apps/mobile
npx cap run ios
```

## 3. 真机与 App Store

- **免费 Apple ID**：Xcode 个人团队签名只能在有限设备上运行，证书 7 天到期后需重新安装。
- **TestFlight / App Store**：需要 Apple Developer Program；在 Xcode 中 Product → Archive，再通过 Organizer 上传到 App Store Connect。
- App Store Connect 需要应用隐私信息与隐私政策链接。按 Apple 要求，如使用了需要声明原因的 API，还需要补充应用级 `PrivacyInfo.xcprivacy`；本项目当前已使用 Capacitor 自带的隐私清单，提交前应按 Xcode 的提示补全。
- **不要把签名证书、`AuthKey_*.p8`、Provisioning Profile 提交到仓库**。

## 3.1 未签名验证构建（GitHub Actions）

仓库提供手动工作流 `.github/workflows/ios-unsigned.yml`：

1. 在 GitHub 仓库的 **Actions → iOS unsigned build → Run workflow** 运行；
2. 它会在 macOS 15 runner 上执行 `npm ci`、`npm run ios:sync`、Xcode Release 编译并上传未签名 `TingboLog-iOS-unsigned.ipa` 作为 artifact。

未签名 IPA **不能直接安装到 iPhone**；它仅用于验证工程可编译，或交给后续签名工具/Apple 证书签名。正式分发仍应以 macOS + Xcode 的签名流程为准。

## 4. 更新机制

服务端版本中心已支持 `ios` 平台：

- `/api/app/latest?platform=ios`
- 管理后台「版本发布」可上传 `.ipa` 或填写外部下载地址。

不过 iOS 应用不能像 Android APK 一样直接通过浏览器下载安装。推荐发布方式：

1. 把新版本提交 App Store / TestFlight；
2. 在管理后台发布 `ios` 版本，填写版本号和 App Store 链接；
3. 客户端「设置 → 检查更新」会打开该链接。

如果使用企业签名/Ad Hoc 内部分发，也应提供对应的安装链接和签名说明。

## 5. 权限与网络

`Info.plist` 已配置，最低系统版本为 iOS 15.0（保证 WKWebView 的媒体采集权限回调可用）：

| 权限 | 用途 |
| --- | --- |
| 麦克风 | FT8/FT4、CW、SSTV 音频接收/解码 |
| 相机 | SSTV 图片选择/拍摄（系统文件选择器） |
| 照片 | SSTV 和导入图片 |
| 本地网络 | 连接局域网内自建的听波日志服务器 |

麦克风说明：Capacitor 的 `WebViewDelegationHandler` 会在 iOS 15+ 的 `WKUIDelegate.requestMediaCapturePermissionFor` 中授予 WKWebView 媒体采集权限，iOS 再使用 `NSMicrophoneUsageDescription` 弹出系统麦克风授权。首次在 FT8/FT4、CW 或 SSTV 页面点击接收时允许即可；拒绝后到“设置 → 隐私与安全性 → 麦克风”中重新开启。无法编译验证此流程，必须在 Mac/真机上验收。

日志服务器双存（本机 IndexedDB + 服务器 `/api/workspace`）与 iOS 原生工程无关，使用同一套 React 客户端；登录后会自动启用，无需额外原生配置。Wavelog/Cloudlog API Key 不会上传服务器。

网络配置：

- `NSAllowsArbitraryLoadsInWebContent = true`：允许 WKWebView 连接你自建服务器的 HTTP 地址；正式部署仍建议 HTTPS。
- `NSAllowsLocalNetworking = true`：允许局域网内服务器。
- `ITSAppUsesNonExemptEncryption = false`：应用只使用系统标准网络加密；如你的合规要求不同，请自行调整。

如果应用只连接 HTTPS 服务器，可以在 `Info.plist` 中去掉 ATS 的 HTTP 例外，以减少 App Store 审核询问。

## 6. 状态栏与屏幕适配

- iOS 版使用 `viewport-fit=cover` + CSS `env(safe-area-inset-*)` 处理刘海、灵动岛与底部手势条。
- `UIStatusBarStyle` 为浅色，与深色界面一致。
- Android 15 强制 edge-to-edge 的问题通过 `capacitor.config.ts` 的 `android.adjustMarginsForEdgeToEdge = auto` 和深色状态栏主题处理；Android 原生端不会再叠加一层 CSS 安全区。
- 单独访问网页版（PWA）时，WebKit 同样使用 CSS 安全区变量。

## 7. 已知限制

- 当前 Windows 开发环境未生成 iOS IPA，也未做模拟器/真机运行验证。
- iOS 端麦克风、相机权限以及 FT8/FT4 的 12 kHz Web Audio 需要真机测试。
- LoTW 上传仍需 TQSL；iOS 不能调用本地 TQSL，只能导出 ADIF 后在电脑上签名上传。
- 应用不控制电台 PTT；不提供后台持续音频解码。
- 未实现 APNs 推送；聊天/更新只在应用运行期间显示。
- 未接入 Apple 登录；听波日志使用自己服务器的注册申请审核账户。
- 如需上架 App Store，请自行完成开发者账号、App 隐私、审核资料与签名配置。

## 8. 故障排查

| 现象 | 排查 |
| --- | --- |
| Xcode 提示无签名团队 | 在 Signing & Capabilities 选择自己的 Apple ID/Team，或修改唯一 Bundle ID |
| Pod install 失败 | `sudo gem install cocoapods` 或 `brew install cocoapods`；确认打开的是 `.xcworkspace` 而不是 `.xcodeproj` |
| 真机提示不受信任的开发者 | iPhone 设置 → 通用 → VPN 与设备管理 → 信任开发者证书 |
| 麦克风不可用 | 确认 Info.plist 权限文本存在，并在 iOS 设置中允许听波日志使用麦克风；需要真机验证 |
| 页面顶部被状态栏遮住 | 确认运行的是最新构建，`viewport-fit=cover` 与安全区 CSS 已生效；不要修改 `UIViewControllerBasedStatusBarAppearance` |
| 更新检查提示"没有适用于 iOS 的安装包" | 在管理后台版本发布中为 `ios` 平台发布版本，并填写 App Store/TestFlight 链接 |

## 9. 相关文件

- 工程配置：[apps/mobile/capacitor.config.ts](../apps/mobile/capacitor.config.ts)
- Xcode 工程：[apps/mobile/ios/App/App.xcworkspace](../apps/mobile/ios/App/App.xcworkspace)
- 权限与网络配置：[apps/mobile/ios/App/App/Info.plist](../apps/mobile/ios/App/App/Info.plist)
- 网页客户端安全区样式：[apps/client/src/styles.css](../apps/client/src/styles.css)
