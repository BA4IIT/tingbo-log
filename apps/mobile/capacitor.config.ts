import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tingbo.log',
  appName: '听波日志',
  webDir: '../client/dist',
  android: {
    // 允许连接到自建 HTTP 服务端（App 内会提示优先使用 HTTPS）；正式部署建议启用 SSL。
    allowMixedContent: true,
    backgroundColor: '#07131c',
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
