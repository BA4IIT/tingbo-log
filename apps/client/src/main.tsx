import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

try {
  // Android 原生端由 Capacitor 处理系统栏安全区；其余平台（iOS/网页）使用 CSS env()。
  document.documentElement.classList.add(`platform-${Capacitor.getPlatform()}`);
} catch { /* 某些非 Capacitor 环境不提供 platform API，不影响页面 */ }

const container = document.getElementById('root');
if (!container) throw new Error('找不到应用挂载点 #root');
createRoot(container).render(<App />);
