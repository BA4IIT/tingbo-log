import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tingbo.log',
  appName: '听波日志',
  webDir: '../client/dist',
  android: {
    // 允许连接到自建 HTTP 服务端（App 内会提示优先使用 HTTPS）；正式部署建议启用 SSL。
    allowMixedContent: true,
    backgroundColor: '#07131c',
    // Android 15 强制 edge-to-edge。由原生层为 WebView 让出状态栏/导航栏/刘海区域，
    // 避免页面内容滚到系统状态栏下方（Android 15 以下的页面仍按系统默认方式显示）。
    adjustMarginsForEdgeToEdge: 'auto',
  },
  ios: {
    // 与 Android 保持一致的深色背景，避免启动/切换时出现白色闪屏。
    backgroundColor: '#07131c',
    contentInset: 'never',
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      enabled: false,
    },
  },
};

export default config;
