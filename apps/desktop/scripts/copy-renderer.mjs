import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const source = path.resolve(appRoot, '..', 'client', 'dist');
const target = path.join(appRoot, 'renderer');

if (!fs.existsSync(path.join(source, 'index.html'))) {
  console.error(`未找到客户端构建产物：${source}\\index.html`);
  console.error('请先在项目根目录运行 `npm run build -w @tingbo/client`。');
  process.exit(1);
}
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
fs.cpSync(source, target, { recursive: true });
console.log(`已复制客户端资源到 ${target}`);
